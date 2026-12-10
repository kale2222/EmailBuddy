"""Tests for encryption, WAL mode, migrations, repositories, grounded briefings, feedback, and API."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient

from app.agent.analyzer import extract_json_object
from app.agent.briefing import BriefingOutput, enrich_and_verify_briefing
from app.agent.schemas import EmailAnalysisResult
from app.db.crypto import SecretCipher
from app.db.database import Database
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.briefing_repo import BriefingRepository
from app.db.repositories.email_repo import EmailRepository
from app.db.repositories.feedback_repo import FeedbackRepository
from app.db.repositories.job_repo import SyncJobRepository
from app.main import app
from app.providers.base import RawEmail
from app.providers.imap_provider import html_to_clean_text, make_snippet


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
    assert applied_first == [1, 2, 3, 4]

    applied_second = test_db.init()
    assert applied_second == []

    with test_db.connect() as conn:
        journal = conn.execute("PRAGMA journal_mode;").fetchone()[0]
        assert str(journal).lower() == "wal"
        versions = [r["version"] for r in conn.execute("SELECT version FROM schema_migrations ORDER BY version").fetchall()]
        assert versions == [1, 2, 3, 4]
        email_cols = {r["name"] for r in conn.execute("PRAGMA table_info(emails)").fetchall()}
        assert {"in_reply_to", "references_header", "list_unsubscribe", "has_attachments"} <= email_cols
        acc_cols = {r["name"] for r in conn.execute("PRAGMA table_info(accounts)").fetchall()}
        assert "synced_days" in acc_cols


def test_repositories_time_filter_feedback_and_briefings(tmp_path: Path) -> None:
    test_db = Database(db_path=tmp_path / "repo.db")
    test_db.init()

    acc_repo = AccountRepository(test_db)
    email_repo = EmailRepository(test_db)
    job_repo = SyncJobRepository(test_db)
    fb_repo = FeedbackRepository(test_db)
    br_repo = BriefingRepository(test_db)

    acc = acc_repo.create(
        name="南科大邮箱",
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
        highlights=[{"email_id": email_id, "text": "周四图书馆 AI 讲座", "account_name": "南科大邮箱"}],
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
            "account_name": "南科大邮箱",
            "subject": "【讲座】AI Agent 实践",
            "analysis": {"event_time": "周四 14:30", "event_location": "图书馆"},
        }
    }
    verified = enrich_and_verify_briefing(raw, lookup)
    assert len(verified["highlights"]) == 1
    assert verified["highlights"][0]["account_name"] == "南科大邮箱"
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
    html = "<html><head><style>body{color:red}</style></head><body><script>alert(1)</script><p>你好 <b>南科大</b></p><p>周四讲座</p></body></html>"
    cleaned = html_to_clean_text(html)
    assert "alert" not in cleaned
    assert "color:red" not in cleaned
    assert "南科大" in cleaned
    assert len(make_snippet("a " * 200, max_len=50)) == 50


def test_v02_api_endpoints() -> None:
    with TestClient(app) as client:
        r_health = client.get("/api/health")
        assert r_health.status_code == 200
        assert r_health.json()["version"] == "0.2.0"

        r_settings = client.get("/api/settings")
        assert r_settings.status_code == 200
        assert "sync_days" in r_settings.json()
        assert "auto_sync_interval_minutes" in r_settings.json()

        r_br = client.get("/api/briefings?scope=week")
        assert r_br.status_code == 200
        assert "briefing" in r_br.json()

        r_fb = client.get("/api/emails/feedback/summary")
        assert r_fb.status_code == 200
        assert "total_corrections" in r_fb.json()
