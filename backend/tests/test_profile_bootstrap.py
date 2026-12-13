"""TDD tests for v2.1 Cora-inspired Email Profile Bootstrap & preference compilation."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

from app.db.database import Database
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.email_repo import EmailRepository
from app.db.repositories.profile_repo import ProfileCardRepository
from app.providers.base import RawEmail


def _seed_mailbox_with_emails(db_path: Path, count: int = 20) -> Database:
    test_db = Database(db_path=db_path)
    test_db.init()
    acc_repo = AccountRepository(test_db)
    email_repo = EmailRepository(test_db)

    acc_uni = acc_repo.create(
        name="示例高校邮箱",
        email="student@mail.sustech.edu.cn",
        imap_host="imap.exmail.qq.com",
        imap_port=993,
        use_ssl=True,
        encrypted_password="enc",
    )
    acc_gmail = acc_repo.create(
        name="Gmail",
        email="student@gmail.com",
        imap_host="imap.gmail.com",
        imap_port=993,
        use_ssl=True,
        encrypted_password="enc",
    )

    now = datetime.now(timezone.utc)
    uni_batch: list[RawEmail] = []
    gmail_batch: list[RawEmail] = []

    templates = [
        ("计算机系教务", "cs@sustech.edu.cn", "AI 大模型课程作业提交提醒", "请在周五 23:59 前提交实验报告"),
        ("心理成长中心", "psy@sustech.edu.cn", "亲密关系心理卡牌团体招募", "限额 16 人，明天 17 点截止报名"),
        ("OpenRouter", "noreply@openrouter.ai", "Your OpenRouter API usage summary", "Monthly API routing credits and usage"),
        ("arXiv", "no-reply@arxiv.org", "Daily cs.AI preprint digest", "New papers on LLM agents and tool use"),
        ("DeepSeek 招聘", "jobs@deepseek.com", "AI 产品经理实习生一面邀请", "邀请您参加线上产品面试"),
        ("营销推送", "promo@shop-ads.example", "限时特惠满300减50", "双十二促销活动火热开启"),
    ]

    for i in range(count):
        sender_name, sender_email, subject, snippet = templates[i % len(templates)]
        raw = RawEmail(
            uid=f"u_{i}",
            message_id=f"<m_{i}>",
            sender_name=sender_name,
            sender_email=sender_email,
            subject=f"{subject} #{i + 1}",
            received_at=now - timedelta(hours=i + 1),
            snippet=snippet,
            body_text=f"{snippet}，详细内容见正文第 {i + 1} 条。",
            body_html="",
        )
        if sender_email.endswith("sustech.edu.cn"):
            uni_batch.append(raw)
        else:
            gmail_batch.append(raw)

    if uni_batch:
        email_repo.insert_batch(acc_uni["id"], uni_batch)
    if gmail_batch:
        email_repo.insert_batch(acc_gmail["id"], gmail_batch)
    return test_db


def test_profile_card_repository_lifecycle_and_deterministic_compilation(tmp_path: Path) -> None:
    """Slice 1: CRUD, status transitions, readiness stats, and byte-stable preference compilation."""
    test_db = _seed_mailbox_with_emails(tmp_path / "profile_repo.db", count=18)
    repo = ProfileCardRepository(test_db)

    # Initial readiness: 18 emails (>= 15), 0 cards -> eligible for bootstrap
    readiness = repo.get_bootstrap_readiness()
    assert readiness["total_emails"] == 18
    assert readiness["can_bootstrap"] is True
    assert readiness["pending_count"] == 0
    assert readiness["confirmed_count"] == 0

    # Insert inferred pending cards out of canonical card_type order
    inserted = repo.insert_inferred_batch(
        [
            {
                "card_type": "noise_patterns",
                "title": "电商促销推送",
                "description": "近期收到多封促销邮件，疑似低价值营销噪音。",
                "evidence_domains": ["shop-ads.example"],
                "triage_directive": "来自 shop-ads.example 等纯电商促销邮件归为 noise",
            },
            {
                "card_type": "identity_focus",
                "title": "AI 工具与计算机学习",
                "description": "你高频使用 OpenRouter 与 arXiv，并在示例高校计算机方向学习。",
                "evidence_domains": ["sustech.edu.cn", "openrouter.ai", "arxiv.org"],
                "triage_directive": "关注计算机/AI 方向课程、科研与 AI 工具动态",
            },
        ]
    )
    assert len(inserted) == 2
    assert all(c["status"] == "pending" for c in inserted)

    # Pending cards must NOT affect compiled active preference before confirmation
    assert repo.compile_active_preference("额外偏好：关注黑客松") == "额外偏好：关注黑客松"

    # Confirm both cards; identity_focus must compile before noise_patterns regardless of insertion order
    id_noise, id_identity = inserted[0]["id"], inserted[1]["id"]
    updated = repo.update_card(id_identity, status="confirmed", title="AI 工具与计算机科研")
    assert updated is not None
    assert updated["status"] == "confirmed"
    assert updated["title"] == "AI 工具与计算机科研"

    repo.update_card(id_noise, status="confirmed")
    compiled_a = repo.compile_active_preference("额外偏好：关注黑客松")
    compiled_b = repo.compile_active_preference("额外偏好：关注黑客松")
    assert compiled_a == compiled_b  # Byte-stable for LLM Prefix Caching
    assert "关注计算机/AI 方向课程" in compiled_a
    assert "shop-ads.example" in compiled_a
    assert compiled_a.index("关注计算机/AI 方向课程") < compiled_a.index("shop-ads.example")
    assert "额外偏好：关注黑客松" in compiled_a

    # Rejecting a card removes it from active compiled preference
    repo.update_card(id_noise, status="rejected")
    compiled_after_reject = repo.compile_active_preference("")
    assert "shop-ads.example" not in compiled_after_reject
    assert "关注计算机/AI 方向课程" in compiled_after_reject


def test_profile_bootstrap_guard_digest_and_hallucination_domain_filter(tmp_path: Path) -> None:
    """Slice 2: min-email guard, untrusted XML digest, and evidence_domains hallucination filtering."""
    import json
    from app.agent.profile_bootstrap import bootstrap_user_profile, build_mailbox_digest

    # 1. Too few emails (< 15) -> skip gracefully without calling LLM
    small_db = _seed_mailbox_with_emails(tmp_path / "small.db", count=6)
    called = False

    def fail_if_called(_sys: str, _usr: str) -> tuple[str, dict]:
        nonlocal called
        called = True
        return "{}", {}

    small_res = bootstrap_user_profile(
        small_db, include_remote_history=False, llm_callable=fail_if_called
    )
    assert called is False
    assert small_res["created_cards"] == []
    assert small_res["skipped_reason"] is not None

    # 2. Enough emails (>= 15) -> digest has real domains & untrusted fence; hallucinated domains stripped
    full_db = _seed_mailbox_with_emails(tmp_path / "full.db", count=20)
    digest = build_mailbox_digest(full_db, max_emails=200)
    assert "sustech.edu.cn" in digest.valid_domains
    assert "openrouter.ai" in digest.valid_domains
    assert "arxiv.org" in digest.valid_domains
    assert "<untrusted_email_content" in digest.fenced_prompt_text

    captured_prompts: list[str] = []

    def fake_llm(system_prompt: str, user_prompt: str) -> tuple[str, dict]:
        captured_prompts.append(user_prompt)
        payload = {
            "cards": [
                {
                    "card_type": "identity_focus",
                    "title": "AI 工具与高校计算机研究",
                    "description": "你高频收到来自 sustech.edu.cn、openrouter.ai 和 arxiv.org 的邮件。",
                    "evidence_domains": ["sustech.edu.cn", "openrouter.ai", "fake-hallucinated.io"],
                    "triage_directive": "重点关注计算机/AI 课程、arXiv 科研与 AI 工具动态",
                },
                {
                    "card_type": "noise_patterns",
                    "title": "电商促销群发",
                    "description": "shop-ads.example 频繁发送满减促销广告。",
                    "evidence_domains": ["shop-ads.example", "not-in-mailbox.cn"],
                    "triage_directive": "将 shop-ads.example 等纯促销广告归类为 noise",
                },
            ]
        }
        return json.dumps(payload, ensure_ascii=False), {"total_tokens": 1200}

    res = bootstrap_user_profile(full_db, include_remote_history=False, llm_callable=fake_llm)
    assert res["skipped_reason"] is None
    assert len(res["created_cards"]) == 2
    assert "<untrusted_email_content" in captured_prompts[0]

    by_type = {c["card_type"]: c for c in res["created_cards"]}
    assert by_type["identity_focus"]["status"] == "pending"
    # Hallucinated domains must be deterministically dropped
    assert "fake-hallucinated.io" not in by_type["identity_focus"]["evidence_domains"]
    assert set(by_type["identity_focus"]["evidence_domains"]) == {"sustech.edu.cn", "openrouter.ai"}
    assert by_type["noise_patterns"]["evidence_domains"] == ["shop-ads.example"]

    # 3. Incremental run sees rejected cards in prompt and skips duplicate titles
    repo = ProfileCardRepository(full_db)
    repo.update_card(by_type["noise_patterns"]["id"], status="rejected")
    res_inc = bootstrap_user_profile(full_db, include_remote_history=False, llm_callable=fake_llm)
    assert "电商促销群发" in captured_prompts[1]
    assert res_inc["created_cards"] == []


def test_profile_api_crud_and_noise_card_block_rule_bridge(tmp_path: Path, monkeypatch) -> None:
    """Slice 3: FastAPI /api/profile endpoints + optional 0-token block rule creation on noise confirm."""
    from fastapi.testclient import TestClient

    import app.api.profile as profile_api
    from app.db.repositories.rule_repo import RuleRepository
    from app.main import app

    test_db = _seed_mailbox_with_emails(tmp_path / "api_profile.db", count=16)
    monkeypatch.setattr(profile_api, "db", test_db)

    client = TestClient(app)

    # 1. Create a manual card
    r_create = client.post(
        "/api/profile/cards",
        json={
            "card_type": "priority_signals",
            "title": "AI 产品经理面试优先",
            "description": "所有来自科技公司招聘团队的面试与笔试邀请都非常重要。",
            "triage_directive": "科技公司 AI 产品经理笔试/面试邮件一律标为 action_required",
            "evidence_domains": ["deepseek.com"],
        },
    )
    assert r_create.status_code == 200
    created_card = r_create.json()["card"]
    assert created_card["status"] == "confirmed"

    # 2. Insert a pending noise card, then confirm it with apply_block_rules=True
    repo = ProfileCardRepository(test_db)
    pending_noise = repo.insert_inferred_batch(
        [
            {
                "card_type": "noise_patterns",
                "title": "电商满减广告",
                "description": "来自 shop-ads.example 的营销推送。",
                "evidence_domains": ["shop-ads.example"],
                "triage_directive": "shop-ads.example 归类为 noise",
            }
        ]
    )[0]

    r_patch = client.patch(
        f"/api/profile/cards/{pending_noise['id']}",
        json={"status": "confirmed", "apply_block_rules": True},
    )
    assert r_patch.status_code == 200
    body = r_patch.json()
    assert body["card"]["status"] == "confirmed"
    assert len(body["added_block_rules"]) == 1
    assert body["added_block_rules"][0]["match_value"] == "@shop-ads.example"
    assert body["added_block_rules"][0]["rule_type"] == "block"

    # Verify rule is actually persisted in rules table
    rules = RuleRepository(test_db).list_all()
    assert any(r["match_value"] == "@shop-ads.example" and r["rule_type"] == "block" for r in rules)

    # 3. GET /api/profile/cards returns grouped lists + compiled preference
    r_list = client.get("/api/profile/cards")
    assert r_list.status_code == 200
    data = r_list.json()
    assert len(data["confirmed"]) == 2
    assert len(data["pending"]) == 0
    assert "科技公司 AI 产品经理" in data["compiled_preference"]

    # 4. DELETE removes the manual card cleanly
    r_del = client.delete(f"/api/profile/cards/{created_card['id']}")
    assert r_del.status_code == 200
    assert r_del.json()["deleted"] is True


def test_profile_bootstrap_remote_history_500_stratified_sampling(tmp_path: Path) -> None:
    """Verify remote history header scan supports 200-500 emails and stratified per-domain sampling."""
    import json
    from app.agent.profile_bootstrap import bootstrap_user_profile, build_mailbox_digest
    from app.providers.base import HistoryHeaderItem

    # Local DB only has 6 recent emails (simulating default 7-day sync)
    small_db = _seed_mailbox_with_emails(tmp_path / "remote_500.db", count=6)
    now = datetime.now(timezone.utc)

    # Simulate 260 remote historical headers spanning 120 days:
    # 200 noisy bulk newsletters from one domain + 60 diverse high-signal emails
    remote_items: list[HistoryHeaderItem] = []
    for i in range(200):
        remote_items.append(
            HistoryHeaderItem(
                sender_name="Daily Digest",
                sender_email="news@bulk-newsletter.example",
                subject=f"Daily tech digest issue #{i + 1}",
                received_at=now - timedelta(days=10 + (i % 100)),
                snippet="Automated newsletter summary",
            )
        )
    for i in range(30):
        remote_items.append(
            HistoryHeaderItem(
                sender_name="导师实验室",
                sender_email="prof@lab.sustech.edu.cn",
                subject=f"组会论文讨论安排 #{i + 1}",
                received_at=now - timedelta(days=15 + i * 2),
                snippet="请准备本周实验进展汇报",
            )
        )
    for i in range(30):
        remote_items.append(
            HistoryHeaderItem(
                sender_name="Anthropic / Claude",
                sender_email="team@anthropic.com",
                subject=f"API developer update #{i + 1}",
                received_at=now - timedelta(days=20 + i * 3),
                snippet="Claude model updates and billing",
            )
        )

    digest = build_mailbox_digest(
        small_db,
        max_emails=500,
        remote_headers=remote_items,
    )
    assert digest.sampled_emails == 266
    assert digest.remote_fetched == 260
    assert "lab.sustech.edu.cn" in digest.valid_domains
    assert "anthropic.com" in digest.valid_domains
    assert "bulk-newsletter.example" in digest.valid_domains
    # Stratified sampling prevents the 200-email bulk domain from drowning out other domains
    assert digest.fenced_prompt_text.count("bulk-newsletter.example |") <= 5
    assert "anthropic.com |" in digest.fenced_prompt_text
    assert "lab.sustech.edu.cn |" in digest.fenced_prompt_text
    assert digest.date_span  # Non-empty date range across months

    def fake_llm(_sys: str, _usr: str) -> tuple[str, dict]:
        return (
            json.dumps(
                {
                    "cards": [
                        {
                            "card_type": "important_circles",
                            "title": "导师课题组与 AI 开发者生态",
                            "description": "过去数月高频收到 lab.sustech.edu.cn 与 anthropic.com 邮件。",
                            "evidence_domains": ["lab.sustech.edu.cn", "anthropic.com"],
                            "triage_directive": "来自 lab.sustech.edu.cn 的组会通知优先标为高相关",
                        }
                    ]
                },
                ensure_ascii=False,
            ),
            {"total_tokens": 1800},
        )

    res = bootstrap_user_profile(
        small_db,
        max_emails=500,
        include_remote_history=True,
        remote_fetcher=lambda _db, _limit: remote_items,
        llm_callable=fake_llm,
    )
    assert res["skipped_reason"] is None
    assert res["sampled_emails"] == 266
    assert res["remote_fetched"] == 260
    assert len(res["created_cards"]) == 1
    assert set(res["created_cards"][0]["evidence_domains"]) == {"lab.sustech.edu.cn", "anthropic.com"}


def test_parse_raw_header_bytes_decodes_rfc2047_chinese_headers() -> None:
    """Verify fast HEADER.FIELDS parser decodes UTF-8/GB18030 MIME subjects & senders cleanly."""
    import base64
    from app.providers.imap_provider import parse_raw_header_bytes

    b64_name = base64.b64encode("示例高校教务处".encode("utf-8")).decode("ascii")
    b64_subj = base64.b64encode("关于期末考试安排的通知".encode("gb18030")).decode("ascii")
    raw = (
        f"From: =?UTF-8?B?{b64_name}?= <jwc@sustech.edu.cn>\r\n"
        f"Subject: =?GB2312?B?{b64_subj}?=\r\n"
        "Date: Thu, 10 Dec 2026 09:30:00 +0800\r\n\r\n"
    ).encode("ascii")

    item = parse_raw_header_bytes(raw)
    assert item.sender_name == "示例高校教务处"
    assert item.sender_email == "jwc@sustech.edu.cn"
    assert item.subject == "关于期末考试安排的通知"
    assert item.received_at.year == 2026
    assert item.received_at.month == 12




