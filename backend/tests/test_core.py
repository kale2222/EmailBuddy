"""Tests for encryption, WAL mode, migrations, repositories, grounded briefings, feedback, and API."""

from __future__ import annotations

import base64
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient

from app.agent.analyzer import extract_json_object
from app.agent.briefing import BriefingOutput, enrich_and_verify_briefing
from app.agent.schemas import EmailAnalysisResult
from app.db.crypto import SecretCipher
from app.db.database import Database
from app.db.migrations import normalize_thread_subject
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.briefing_repo import BriefingRepository
from app.db.repositories.email_repo import EmailRepository
from app.db.repositories.feedback_repo import FeedbackRepository
from app.db.repositories.job_repo import SyncJobRepository
from app.db.repositories.rule_repo import RuleRepository
from app.db.repositories.settings_repo import SettingsRepository
from app.main import app
from app.providers.base import RawEmail
from app.providers.factory import build_mail_provider
from app.providers.gmail_provider import (
    GmailOAuthProvider,
    build_google_auth_url,
    parse_gmail_message,
    serialize_token_json,
)
from app.providers.imap_provider import IMAPProvider, html_to_clean_text, make_snippet
from app.services.rule_engine import evaluate_local_rules, match_vip_rule
from app.services.sync_service import analyze_pending_emails


def test_secret_cipher_roundtrip(tmp_path: Path) -> None:
    key_file = tmp_path / "secret.key"
    cipher = SecretCipher(key_path=key_file)
    secret = "qq-imap-auth-code-123456"
    encrypted = cipher.encrypt(secret)
    assert encrypted != secret
    assert cipher.decrypt(encrypted) == secret
    assert key_file.exists()


def test_wal_mode_and_versioned_migrations_idempotent(tmp_path: Path) -> None:
    test_db = Database(db_path=tmp_path / "wal.db")
    applied_first = test_db.init()
    assert applied_first == [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]

    applied_second = test_db.init()
    assert applied_second == []

    with test_db.connect() as conn:
        journal = conn.execute("PRAGMA journal_mode;").fetchone()[0]
        assert str(journal).lower() == "wal"
        versions = [r["version"] for r in conn.execute("SELECT version FROM schema_migrations ORDER BY version").fetchall()]
        assert versions == [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]
        email_cols = {r["name"] for r in conn.execute("PRAGMA table_info(emails)").fetchall()}
        assert {"in_reply_to", "references_header", "list_unsubscribe", "has_attachments", "thread_key", "notified_at"} <= email_cols
        acc_cols = {r["name"] for r in conn.execute("PRAGMA table_info(accounts)").fetchall()}
        assert "synced_days" in acc_cols
        analysis_cols = {r["name"] for r in conn.execute("PRAGMA table_info(email_analyses)").fetchall()}
        assert {"triage_source", "noise_type", "event_subtype", "relevance_score"} <= analysis_cols


def test_repositories_time_filter_feedback_and_briefings(tmp_path: Path) -> None:
    test_db = Database(db_path=tmp_path / "repo.db")
    test_db.init()

    acc_repo = AccountRepository(test_db)
    email_repo = EmailRepository(test_db)
    job_repo = SyncJobRepository(test_db)
    fb_repo = FeedbackRepository(test_db)
    br_repo = BriefingRepository(test_db)

    acc = acc_repo.create(
        name="示例高校邮箱",
        email="s@sustech.edu.cn",
        imap_host="imap.exmail.qq.com",
        imap_port=993,
        use_ssl=True,
        encrypted_password="enc",
    )
    now = datetime.now(timezone.utc)
    inserted = email_repo.insert_batch(
        acc["id"],
        [
            RawEmail(
                uid="201",
                message_id="<m201@sustech.edu.cn>",
                subject="Re: AI 讲座通知",
                sender_name="计算机系",
                sender_email="cse@sustech.edu.cn",
                received_at=now - timedelta(hours=2),
                snippet="snippet",
                body_text="正文内容",
                body_html="",
                in_reply_to="<m200@sustech.edu.cn>",
                references_header="<m199@sustech.edu.cn> <m200@sustech.edu.cn>",
                list_unsubscribe="<mailto:unsub@sustech.edu.cn>",
                has_attachments=True,
            ),
            RawEmail(
                uid="150",
                message_id="<m150@sustech.edu.cn>",
                subject="旧通知",
                sender_name="教务处",
                sender_email="jwc@sustech.edu.cn",
                received_at=now - timedelta(days=20),
                snippet="old",
                body_text="旧正文",
                body_html="",
            ),
        ],
    )
    assert inserted == 2
    assert len(email_repo.list_emails(days=7)) == 1
    assert len(email_repo.list_emails(days=None)) == 2

    recent_email = email_repo.list_emails(days=7)[0]
    email_id = recent_email["id"]
    email_repo.upsert_analysis(
        email_id=email_id,
        category="noise",
        summary="周四下午图书馆举办 AI Agent 讲座。",
        reason="误判测试",
        event_time="周四 14:30",
        event_end_at="2026-12-12T14:30:00+08:00",
        event_location="琳恩图书馆",
        tags=["学术讲座", "AI"],
        model_used="deepseek-chat",
        prompt_version="v0.2-range-aware",
        token_usage={"total_tokens": 320},
    )

    # Category override + feedback logging
    override_meta = email_repo.override_category(email_id, "event_opportunity")
    assert override_meta is not None
    assert override_meta["original_category"] == "noise"
    fb_id = fb_repo.log_correction(
        email_id=email_id,
        original_category=override_meta["original_category"],
        corrected_category="event_opportunity",
        model_used=override_meta["model_used"],
        prompt_version=override_meta["prompt_version"],
    )
    assert fb_id > 0
    fb_summary = fb_repo.summary()
    assert fb_summary["total_corrections"] == 1
    assert fb_summary["confusion_pairs"][0]["from_cat"] == "noise"

    # Briefing cache persistence
    saved_br = br_repo.upsert(
        scope="week",
        account_scope="all",
        headline="本周 1 场 AI 讲座",
        highlights=[{"email_id": email_id, "text": "周四图书馆 AI 讲座", "account_name": "示例高校邮箱"}],
        upcoming_events=[],
        upcoming_deadlines=[],
        source_email_count=1,
        model_used="deepseek-chat",
    )
    assert saved_br["headline"] == "本周 1 场 AI 讲座"
    assert br_repo.get("week", "all")["id"] == saved_br["id"]

    # Durable SyncJob lifecycle
    job = job_repo.create(job_id="job-test-1", job_type="sync", account_id=acc["id"])
    assert job["status"] == "running"


def test_grounded_briefing_drops_hallucinated_ids() -> None:
    raw = BriefingOutput.model_validate(
        {
            "headline": "今日要点",
            "highlights": [
                {"email_id": 10, "text": "真实存在的要点"},
                {"email_id": 99999, "text": "幻觉编造的邮件编号"},
            ],
            "upcoming_events": [
                {"email_id": 10, "title": "AI 讲座", "time": "周四 14:30", "location": "图书馆"},
                {"email_id": 88888, "title": "不存在的活动", "time": "周五", "location": None},
            ],
            "upcoming_deadlines": [],
        }
    )
    lookup = {
        10: {
            "id": 10,
            "account_name": "示例高校邮箱",
            "subject": "【讲座】AI Agent 实践",
            "analysis": {"event_time": "周四 14:30", "event_location": "图书馆"},
        }
    }
    verified = enrich_and_verify_briefing(raw, lookup)
    assert len(verified["highlights"]) == 1
    assert verified["highlights"][0]["account_name"] == "示例高校邮箱"
    assert len(verified["upcoming_events"]) == 1
    assert verified["upcoming_events"][0]["email_id"] == 10


def test_extract_json_and_pydantic_schema() -> None:
    fenced = """```json
    {
      "category": "action_required",
      "summary": "导师要求周四前提交修改后的开题报告。",
      "reason": "来自导师且有明确截止时间",
      "event_time": "周四 18:00",
      "event_end_at": "2026-12-12T18:00:00",
      "event_location": null,
      "tags": ["导师邮件", "论文开题", "DDL", "多余标签会被截断"]
    }
    ```"""
    raw = extract_json_object(fenced)
    parsed = EmailAnalysisResult.model_validate(raw)
    assert parsed.category == "action_required"
    assert parsed.event_end_at == "2026-12-12T18:00:00+08:00"
    assert len(parsed.tags) == 3

    date_only = EmailAnalysisResult.model_validate(
        {
            "category": "event_opportunity",
            "summary": "校园黑客松活动",
            "event_end_at": "2026-12-14",
        }
    )
    assert date_only.event_end_at == "2026-12-14T23:59:59+08:00"

    bad_date = EmailAnalysisResult.model_validate(
        {
            "category": "fyi",
            "summary": "常规通知",
            "event_end_at": "not-a-date",
        }
    )
    assert bad_date.event_end_at is None


def test_html_clean_and_snippet() -> None:
    html = "<html><head><style>body{color:red}</style></head><body><script>alert(1)</script><p>你好 <b>示例高校</b></p><p>周四讲座</p></body></html>"
    cleaned = html_to_clean_text(html)
    assert "alert" not in cleaned
    assert "color:red" not in cleaned
    assert "示例高校" in cleaned
    assert len(make_snippet("a " * 200, max_len=50)) == 50


def test_hybrid_rule_engine_and_edu_guard(tmp_path: Path) -> None:
    test_db = Database(db_path=tmp_path / "rules.db")
    test_db.init()
    rule_repo = RuleRepository(test_db)

    vip = rule_repo.upsert(rule_type="vip", match_value="advisor@sustech.edu.cn", note="导师")
    blk = rule_repo.upsert(rule_type="block", match_value="@spam-shop.com", note="广告")
    rules = rule_repo.list_all()
    assert len(rules) == 2

    # VIP bypasses Stage-1 blocking/short-circuiting so Stage-2 LLM extracts summary & deadline
    assert match_vip_rule("advisor@sustech.edu.cn", rules) is not None
    hit_vip = evaluate_local_rules(
        sender_email="advisor@sustech.edu.cn",
        sender_name="张老师",
        subject="组会时间确认（附验证码 123456）",
        body_text="明天下午三点见，验证码 123456",
        list_unsubscribe="<mailto:unsub@example.com>",
        rules=rules,
    )
    assert hit_vip is None

    # Block domain hit (0 token)
    hit_blk = evaluate_local_rules(
        sender_email="deals@spam-shop.com",
        sender_name="Shop",
        subject="限时折扣",
        body_text="全场 1 折",
        list_unsubscribe="",
        rules=rules,
    )
    assert hit_blk is not None
    assert hit_blk.category == "noise"
    assert hit_blk.triage_source == "rule_block"

    # OTP code hit (0 token)
    hit_otp = evaluate_local_rules(
        sender_email="noreply@github.com",
        sender_name="GitHub",
        subject="[GitHub] Please verify your device",
        body_text="Your verification code is 482910.",
        list_unsubscribe="",
        rules=rules,
    )
    assert hit_otp is not None
    assert hit_otp.triage_source == "rule_otp"
    assert hit_otp.noise_type == "otp"

    # High-recall guard: .edu.cn campus announcement with List-Unsubscribe MUST NOT be auto-blocked
    edu_keep = evaluate_local_rules(
        sender_email="seminar@sustech.edu.cn",
        sender_name="示例高校计算机系",
        subject="本周 AI 前沿讲座推广通知",
        body_text="欢迎参加周四下午图书馆讲座",
        list_unsubscribe="<mailto:unsub@sustech.edu.cn>",
        rules=rules,
    )
    assert edu_keep is None

    # Non-edu promotional newsletter with List-Unsubscribe IS intercepted (0 token)
    hit_unsub = evaluate_local_rules(
        sender_email="promo@cloud-vendor.com",
        sender_name="某云厂商",
        subject="双十二限时秒杀 1 折起",
        body_text="点击领取优惠券",
        list_unsubscribe="<mailto:unsub@cloud-vendor.com>",
        rules=rules,
    )
    assert hit_unsub is not None
    assert hit_unsub.triage_source == "rule_unsub"
    assert hit_unsub.noise_type == "promo"

    assert rule_repo.delete(vip["id"]) is True
    assert rule_repo.delete(blk["id"]) is True


def test_vip_floor_preserves_llm_summary_and_deadline(tmp_path: Path, monkeypatch) -> None:
    """VIP senders MUST still run through LLM for summary/DDL extraction, with action_required floor."""
    test_db = Database(db_path=tmp_path / "vip_llm.db")
    test_db.init()
    acc = AccountRepository(test_db).create(
        name="示例高校邮箱",
        email="me@sustech.edu.cn",
        imap_host="imap.exmail.qq.com",
        imap_port=993,
        use_ssl=True,
        encrypted_password="enc",
    )
    email_repo = EmailRepository(test_db)
    email_repo.insert_batch(
        acc["id"],
        [
            RawEmail(
                uid="vip-1",
                message_id="<vip-1@sustech.edu.cn>",
                sender_name="张教授",
                sender_email="advisor@sustech.edu.cn",
                subject="本周组会通知",
                received_at=datetime.now(timezone.utc),
                snippet="周三下午 3 点在工学院 302 开会",
                body_text="各位同学，明天周三下午 3 点在工学院 302 会议室开组会，请提前准备 PPT。",
                body_html="",
            )
        ],
    )
    RuleRepository(test_db).upsert(
        rule_type="vip", match_value="advisor@sustech.edu.cn", note="导师"
    )
    settings_repo = SettingsRepository(test_db)
    settings_repo.set_value("ai_base_url", "http://localhost:11434/v1")
    settings_repo.set_value("ai_model", "qwen2.5:7b")
    settings_repo.set_value("user_preference_prompt", "关注导师和 DDL")

    from app.agent.analyzer import EmailAnalyzer

    # Even if LLM misclassifies the email as "noise" or "fyi", VIP floor upgrades it
    # to action_required while preserving extracted summary, event_time, event_end_at & location.
    def fake_analyze(self, **_kwargs):
        return (
            EmailAnalysisResult(
                category="fyi",
                summary="张教授通知周三下午3点在工学院302开组会，需准备PPT",
                reason="常规组会通知",
                event_time="12月11日 15:00",
                event_end_at="2026-12-11T15:00:00+08:00",
                event_location="工学院 302 会议室",
                relevance_score=3,
                noise_type=None,
                tags=["组会"],
            ),
            {"prompt_tokens": 200, "completion_tokens": 80, "total_tokens": 280},
        )

    monkeypatch.setattr(EmailAnalyzer, "analyze", fake_analyze)

    ok, failed, skipped = analyze_pending_emails(database=test_db, max_workers=1)
    assert (ok, failed, skipped) == (1, 0, None)

    listed = email_repo.list_emails(days=None, limit=10)
    assert len(listed) == 1
    an = listed[0]["analysis"]
    assert an["category"] == "action_required"
    assert an["triage_source"] == "llm_vip"
    assert an["relevance_score"] == 5
    assert an["summary"] == "张教授通知周三下午3点在工学院302开组会，需准备PPT"
    assert an["event_time"] == "12月11日 15:00"
    assert an["event_end_at"] == "2026-12-11T15:00:00+08:00"
    assert an["event_location"] == "工学院 302 会议室"
    assert "VIP发件人" in an["tags"]
    assert "组会" in an["tags"]

    # Retroactive VIP rule application must ALSO preserve existing LLM summary & event times
    updated = email_repo.apply_sender_rule_retroactively(
        match_value="advisor@sustech.edu.cn", rule_type="vip", note="导师"
    )
    assert updated == 1
    listed_after = email_repo.list_emails(days=None, limit=10)
    an_after = listed_after[0]["analysis"]
    assert an_after["category"] == "action_required"
    assert an_after["triage_source"] == "llm_vip"
    assert an_after["summary"] == "张教授通知周三下午3点在工学院302开组会，需准备PPT"
    assert an_after["event_time"] == "12月11日 15:00"
    assert an_after["event_end_at"] == "2026-12-11T15:00:00+08:00"


def test_threading_search_and_notifications(tmp_path: Path) -> None:
    assert normalize_thread_subject("Re: 回复：Fwd: 深信服面试安排") == "深信服面试安排"

    test_db = Database(db_path=tmp_path / "thread.db")
    test_db.init()
    acc = AccountRepository(test_db).create(
        name="QQ 邮箱",
        email="u@qq.com",
        imap_host="imap.qq.com",
        imap_port=993,
        use_ssl=True,
        encrypted_password="enc",
    )
    email_repo = EmailRepository(test_db)
    now = datetime.now(timezone.utc)
    email_repo.insert_batch(
        acc["id"],
        [
            RawEmail(
                uid="301",
                message_id="<m301>",
                subject="深信服面试安排",
                sender_name="HR",
                sender_email="hr@sangfor.com",
                received_at=now - timedelta(hours=5),
                snippet="原定周三",
                body_text="原定周三下午两点面试",
                body_html="",
            ),
            RawEmail(
                uid="302",
                message_id="<m302>",
                subject="Re: 回复：深信服面试安排",
                sender_name="HR",
                sender_email="hr@sangfor.com",
                received_at=now - timedelta(hours=1),
                snippet="改期周五",
                body_text="面试改期到周五下午三点",
                body_html="",
            ),
        ],
    )

    # Grouped list collapses into 1 primary card (newest) with thread_count = 2
    grouped = email_repo.list_emails(group_threads=True)
    assert len(grouped) == 1
    assert grouped[0]["thread_count"] == 2
    assert "Re:" in grouped[0]["subject"]

    # Detail includes thread_history
    detail = email_repo.get_detail(grouped[0]["id"])
    assert detail is not None
    assert len(detail["thread_history"]) == 1
    assert detail["thread_history"][0]["subject"] == "深信服面试安排"

    # Keyword search matches body text
    hits = email_repo.list_emails(q="改期")
    assert len(hits) == 1

    # Notification deduplication
    email_repo.upsert_analysis(
        email_id=grouped[0]["id"],
        category="action_required",
        summary="面试改期到周五下午三点",
        reason="面试时间变更",
        event_time="周五 15:00",
        event_end_at=None,
        event_location=None,
        tags=["面试"],
        model_used="deepseek-chat",
        prompt_version="v0.3",
        token_usage={},
    )
    pending = email_repo.list_unnotified_urgent(hours=24)
    assert len(pending) == 1
    assert email_repo.mark_notified([pending[0]["id"]]) == 1
    assert email_repo.list_unnotified_urgent(hours=24) == []


def test_gmail_mime_parsing_and_provider_factory(tmp_path: Path) -> None:
    b64_text = base64.urlsafe_b64encode("你好，周五 15:00 面试".encode("utf-8")).decode("ascii")
    raw_msg = {
        "id": "19a8bc001234",
        "internalDate": "1796880000000",
        "snippet": "你好，周五 15:00 面试",
        "payload": {
            "headers": [
                {"name": "Subject", "value": "Re: Google Interview Invitation"},
                {"name": "From", "value": "Recruiter <hr@google.com>"},
                {"name": "Message-ID", "value": "<msg-1@mail.gmail.com>"},
                {"name": "In-Reply-To", "value": "<msg-0@mail.gmail.com>"},
                {"name": "List-Unsubscribe", "value": "<mailto:unsub@google.com>"},
            ],
            "parts": [
                {"mimeType": "text/plain", "body": {"data": b64_text}},
                {"mimeType": "application/pdf", "filename": "schedule.pdf", "body": {"attachmentId": "att-1"}},
            ],
        },
    }
    parsed = parse_gmail_message(raw_msg)
    assert parsed.uid == "19a8bc001234"
    assert parsed.sender_email == "hr@google.com"
    assert parsed.sender_name == "Recruiter"
    assert "周五 15:00 面试" in parsed.body_text
    assert parsed.has_attachments is True
    assert parsed.in_reply_to == "<msg-0@mail.gmail.com>"

    url = build_google_auth_url(
        client_id="cid-123", redirect_uri="http://127.0.0.1:8000/cb", state="st-1"
    )
    assert "gmail.readonly" in url
    assert "access_type=offline" in url

    # Factory switches cleanly between IMAPProvider and GmailOAuthProvider
    test_db = Database(db_path=tmp_path / "factory.db")
    test_db.init()
    cipher = SecretCipher(key_path=tmp_path / "k.key")
    SettingsRepository(test_db).set_value("gmail_oauth_client_id", "cid-123")
    SettingsRepository(test_db).set_value(
        "gmail_oauth_client_secret_encrypted", cipher.encrypt("csec-456")
    )
    acc_repo = AccountRepository(test_db)
    imap_acc = acc_repo.create(
        name="QQ",
        email="a@qq.com",
        imap_host="imap.qq.com",
        imap_port=993,
        use_ssl=True,
        encrypted_password=cipher.encrypt("pwd"),
    )
    gmail_acc = acc_repo.upsert_gmail_oauth(
        name="我的 Gmail",
        email="me@gmail.com",
        encrypted_token_json=cipher.encrypt(
            serialize_token_json({"access_token": "at", "refresh_token": "rt", "expires_at": 9999999999})
        ),
    )

    p1 = build_mail_provider(acc_repo.get_raw(imap_acc["id"]), database=test_db, cipher=cipher)
    p2 = build_mail_provider(acc_repo.get_raw(gmail_acc["id"]), database=test_db, cipher=cipher)
    assert isinstance(p1, IMAPProvider)
    assert isinstance(p2, GmailOAuthProvider)


def test_v12_recalled_receipts_dedup_and_briefing_filtering(tmp_path: Path) -> None:
    # 1. Recalled emails MUST be 0-token intercepted even when subject has high-stakes keywords like 讲座
    hit_recalled = evaluate_local_rules(
        sender_email="dept@sustech.edu.cn",
        sender_name="计算机系",
        subject="发件人已撤回邮件：【计算机系前沿讲座预告】12月11日AI讲座",
        body_text="该邮件已经被发件人撤回。",
        list_unsubscribe="",
        rules=[],
    )
    assert hit_recalled is not None
    assert hit_recalled.category == "noise"
    assert hit_recalled.triage_source == "rule_recalled"
    assert "已撤回" in hit_recalled.tags

    # 2. Routine system receipts intercepted at 0 tokens
    hit_login = evaluate_local_rules(
        sender_email="notice@exmail.qq.com",
        sender_name="企业微信邮箱",
        subject="企业微信邮箱登录提醒",
        body_text="您的账号在 Chrome 登录",
        list_unsubscribe="",
        rules=[],
    )
    assert hit_login is not None
    assert hit_login.triage_source == "rule_system"

    hit_oauth = evaluate_local_rules(
        sender_email="no-reply@accounts.google.com",
        sender_name="Google",
        subject="您与“T3 Code”共享了一些 Google 账号数据",
        body_text="已共享姓名和邮箱",
        list_unsubscribe="",
        rules=[],
    )
    assert hit_oauth is not None
    assert hit_oauth.triage_source == "rule_system"

    # 3. Campus event re-send / location-change update shares identical normalized thread_key
    k1 = normalize_thread_subject("【讲座预告】药学院/医药所“特邀学术讲座系列”第35期（严俊 研究员，12月10日）")
    k2 = normalize_thread_subject("【讲座地点变更】药学院/医药所“特邀学术讲座系列”第35期（复旦大学 严俊 研究员，12月10日）")
    assert k1 == k2

    # 4. Cross-account duplicate Google security alerts collapse in All view
    test_db = Database(db_path=tmp_path / "v12.db")
    test_db.init()
    acc_repo = AccountRepository(test_db)
    email_repo = EmailRepository(test_db)
    acc_gmail = acc_repo.create(
        name="谷歌邮箱",
        email="me@gmail.com",
        imap_host="imap.gmail.com",
        imap_port=993,
        use_ssl=True,
        encrypted_password="enc",
    )
    acc_qq = acc_repo.create(
        name="QQ 邮箱",
        email="me@qq.com",
        imap_host="imap.qq.com",
        imap_port=993,
        use_ssl=True,
        encrypted_password="enc",
    )
    now = datetime.now(timezone.utc)
    email_repo.insert_batch(
        acc_gmail["id"],
        [
            RawEmail(
                uid="g-alert",
                message_id="<g-alert>",
                sender_name="Google",
                sender_email="no-reply@accounts.google.com",
                subject="重要安全提醒",
                received_at=now,
                snippet="可疑活动",
                body_text="可疑活动",
                body_html="",
            )
        ],
    )
    email_repo.insert_batch(
        acc_qq["id"],
        [
            RawEmail(
                uid="q-alert",
                message_id="<q-alert>",
                sender_name="Google",
                sender_email="no-reply@accounts.google.com",
                subject="me@gmail.com 的重要安全提醒",
                received_at=now - timedelta(seconds=20),
                snippet="可疑活动",
                body_text="可疑活动",
                body_html="",
            )
        ],
    )
    all_items = email_repo.list_emails(account_id=None, days=7, group_threads=True)
    assert len(all_items) == 1
    assert all_items[0]["thread_count"] == 2

    # 5. event_subtype schema validation
    parsed = EmailAnalysisResult.model_validate(
        {
            "category": "event_opportunity",
            "event_subtype": "academic_lecture",
            "summary": "计算机学院 AI 伦理前沿讲座",
            "reason": "AI方向学术讲座",
            "relevance_score": 4,
            "tags": ["AI讲座"],
        }
    )
    assert parsed.event_subtype == "academic_lecture"


def test_v11_api_endpoints() -> None:
    with TestClient(app) as client:
        r_health = client.get("/api/health")
        assert r_health.status_code == 200
        assert r_health.json()["version"] == "2.1.0"
        assert r_health.json()["gmail_oauth"] is True
        assert r_health.json()["agent_enabled"] is True

        r_sessions = client.get("/api/agent/sessions")
        assert r_sessions.status_code == 200
        assert "sessions" in r_sessions.json()

        r_settings = client.get("/api/settings")
        assert r_settings.status_code == 200
        assert isinstance(r_settings.json()["fold_lectures"], bool)

        r_presets = client.get("/api/accounts/presets")
        assert r_presets.status_code == 200
        preset_ids = [p["id"] for p in r_presets.json()["presets"]]
        assert "gmail_app_password" in preset_ids

        r_gmail_cfg = client.get("/api/accounts/gmail/config")
        assert r_gmail_cfg.status_code == 200
        assert "redirect_uri" in r_gmail_cfg.json()

        r_export = client.get("/api/settings/export")
        assert r_export.status_code == 200
        backup = r_export.json()
        assert backup["schema_version"] == "emailbuddy-backup-v1"
        assert "ai_api_key" not in backup

        r_notif = client.get("/api/emails/notifications/pending")
        assert r_notif.status_code == 200
        assert "items" in r_notif.json()
