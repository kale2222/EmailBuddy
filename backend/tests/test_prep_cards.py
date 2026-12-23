"""Tests for v3.0a Pre-Meeting / Pre-Event Prep Cards (zero-side-effect proactive prep)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.db.database import Database
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.email_repo import EmailRepository
from app.db.repositories.prep_repo import PrepCardRepository
from app.providers.base import RawEmail
from app.services import prep_card_service as svc
from app.services.prep_card_service import (
    PrepSynthesis,
    build_deterministic_checklist,
    extract_meeting_info,
    get_or_build_prep_cards,
    list_upcoming_prep_candidates,
)

TENCENT_BODY = (
    "诚邀您参加 AI 产品实习线上面试。\n"
    "腾讯会议链接：https://meeting.tencent.com/dm/AbCdEf123456\n"
    "会议号：123 456 789 密码：ab12cd\n"
    "请提前 10 分钟入会并准备自我介绍。"
)


def _make_db(tmp_path: Path) -> Database:
    database = Database(tmp_path / "prep.db")
    database.init()
    return database


def _make_account(database: Database) -> dict[str, Any]:
    return AccountRepository(database).create(
        name="测试邮箱",
        email="user@mail-demo.example",
        imap_host="imap.mail-demo.example",
        imap_port=993,
        use_ssl=True,
        encrypted_password="enc",
    )


def _add_email(
    database: Database,
    account_id: int,
    *,
    uid: str,
    subject: str,
    body: str,
    received_at: datetime | None = None,
    has_attachments: bool = False,
    category: str | None = "action_required",
    event_subtype: str | None = None,
    relevance_score: int = 3,
    summary: str = "",
    event_time: str | None = None,
    event_end_at: str | None = None,
    event_location: str | None = None,
    matched_radar_ids: list[int] | None = None,
    is_starred: bool = False,
    is_handled: bool = False,
    snoozed_until: str | None = None,
) -> int:
    repo = EmailRepository(database)
    received_at = received_at or datetime.now(timezone.utc)
    repo.insert_batch(
        account_id,
        [
            RawEmail(
                uid=uid,
                message_id=f"<{uid}@mail-demo.example>",
                subject=subject,
                sender_name="招聘组",
                sender_email="hr@hr-demo.example",
                received_at=received_at,
                snippet=body[:80],
                body_text=body,
                body_html="",
                has_attachments=has_attachments,
            )
        ],
    )
    with database.connect() as conn:
        row = conn.execute(
            "SELECT id FROM emails WHERE account_id = ? AND message_uid = ?",
            (account_id, uid),
        ).fetchone()
    email_id = int(row["id"])
    if category is not None:
        repo.upsert_analysis(
            email_id=email_id,
            category=category,
            summary=summary or subject,
            reason="test",
            event_time=event_time,
            event_end_at=event_end_at,
            event_location=event_location,
            event_subtype=event_subtype,
            relevance_score=relevance_score,
            tags=[],
            model_used="test",
            prompt_version="test",
            token_usage={},
            matched_radar_ids=matched_radar_ids,
        )
    if is_starred or is_handled:
        repo.update_state(email_id, is_handled=is_handled, is_starred=is_starred)
    if snoozed_until:
        with database.connect() as conn:
            conn.execute(
                "UPDATE emails SET snoozed_until = ? WHERE id = ?",
                (snoozed_until, email_id),
            )
    return email_id


# ---------------------------------------------------------------------------
# 1. Deterministic meeting link & code extraction
# ---------------------------------------------------------------------------


def test_extract_tencent_meeting_with_id_and_passcode() -> None:
    info = extract_meeting_info(TENCENT_BODY)
    assert info["meeting_url"] == "https://meeting.tencent.com/dm/AbCdEf123456"
    assert info["meeting_platform"] == "tencent_meeting"
    assert info["meeting_code"] is not None
    assert "123456789" in info["meeting_code"]
    assert "ab12cd" in info["meeting_code"]


def test_extract_zoom_meeting_id_and_passcode() -> None:
    text = (
        "Join Zoom Meeting: https://us02web.zoom.us/j/81234567890?pwd=xyz\n"
        "Meeting ID: 812 3456 7890\nPasscode: 9z8x7y"
    )
    info = extract_meeting_info(text)
    assert info["meeting_url"] == "https://us02web.zoom.us/j/81234567890?pwd=xyz"
    assert info["meeting_platform"] == "zoom"
    assert "81234567890" in (info["meeting_code"] or "")
    assert "9z8x7y" in (info["meeting_code"] or "")


def test_extract_zoom_id_from_url_path_only() -> None:
    info = extract_meeting_info("入会链接 https://zoom.us/j/98765432101 请准时参加")
    assert info["meeting_platform"] == "zoom"
    assert info["meeting_code"] == "98765432101"


def test_extract_feishu_and_lark_vc() -> None:
    for url in ("https://vc.feishu.cn/j/123456789", "https://vc.larksuite.com/j/987654321"):
        info = extract_meeting_info(f"飞书会议：{url}")
        assert info["meeting_url"] == url
        assert info["meeting_platform"] == "feishu"


def test_extract_google_meet_teams_dingtalk_webex_voov() -> None:
    cases = [
        ("https://meet.google.com/abc-defg-hij", "google_meet"),
        ("https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc", "teams"),
        ("https://meeting.dingtalk.com/j/abc123456", "dingtalk"),
        ("https://company.webex.com/meet/room1", "webex"),
        ("https://voovmeeting.com/dm/XyZ987654", "voov"),
    ]
    for url, platform in cases:
        info = extract_meeting_info(f"会议链接：{url}，请提前入会。")
        assert info["meeting_url"] == url
        assert info["meeting_platform"] == platform


def test_extract_passcode_only_and_no_meeting() -> None:
    info = extract_meeting_info("线下会议，密码：Ab12Cd34，请携带材料。")
    assert info["meeting_url"] is None
    assert info["meeting_platform"] is None
    assert info["meeting_code"] == "Ab12Cd34"

    empty = extract_meeting_info("普通通知：明天停水，详见 https://example.com/notice")
    assert empty == {"meeting_url": None, "meeting_platform": None, "meeting_code": None}


# ---------------------------------------------------------------------------
# 2. 48h window filtering (read-only, high-value only)
# ---------------------------------------------------------------------------


def test_upcoming_window_filtering_and_sorting(tmp_path: Path) -> None:
    database = _make_db(tmp_path)
    acc = _make_account(database)
    now = datetime.now(timezone.utc)

    def iso(hours: float) -> str:
        return (now + timedelta(hours=hours)).isoformat()

    # Channel C: action_required
    e_recent_past = _add_email(
        database, acc["id"], uid="w-past", subject="项目复盘会议",
        body="复盘会", event_end_at=iso(-1),
    )
    e_interview = _add_email(
        database, acc["id"], uid="w-interview", subject="AI产品实习面试邀约",
        body=TENCENT_BODY, event_end_at=iso(3),
    )
    # Channel B: active radar + relevance >= 4
    e_radar = _add_email(
        database, acc["id"], uid="w-radar", subject="秋季招聘活动通知",
        body="招聘活动", category="fyip", matched_radar_ids=[7],
        relevance_score=4, event_end_at=iso(8),
    )
    # Channel D: real meeting URL + relevance >= 4
    e_meeting = _add_email(
        database, acc["id"], uid="w-meeting", subject="线上同步会",
        body="Zoom: https://us02web.zoom.us/j/81234567890",
        category="event_opportunity", relevance_score=4, event_end_at=iso(10),
    )
    # Channel A: explicitly starred
    e_starred = _add_email(
        database, acc["id"], uid="w-starred", subject="社团换届大会",
        body="换届大会", category="event_opportunity", is_starred=True, event_end_at=iso(20),
    )
    # Excluded cases
    _add_email(database, acc["id"], uid="w-far", subject="远期会议", body="远", event_end_at=iso(72))
    _add_email(database, acc["id"], uid="w-handled", subject="已处理会议", body="已处理", event_end_at=iso(5), is_handled=True)
    _add_email(database, acc["id"], uid="w-snoozed", subject="稍后处理会议", body="稍后", event_end_at=iso(6), snoozed_until=iso(24))
    _add_email(database, acc["id"], uid="w-noise", subject="面试技巧推广", body="广告", category="noise", event_end_at=iso(4))
    _add_email(database, acc["id"], uid="w-old", subject="过期会议", body="过期", event_end_at=iso(-3))
    _add_email(database, acc["id"], uid="w-lowvalue", subject="普通答辩安排", body="答辩", category="fyip", relevance_score=3, event_end_at=iso(12))

    candidates = list_upcoming_prep_candidates(database, now=now)
    assert [c["id"] for c in candidates] == [e_recent_past, e_interview, e_radar, e_meeting]

    wider = list_upcoming_prep_candidates(database, now=now, limit=10)
    assert [c["id"] for c in wider] == [e_recent_past, e_interview, e_radar, e_meeting, e_starred]

    # Strictly read-only: scanner must not create prep cards or mutate emails.
    with database.connect() as conn:
        assert conn.execute("SELECT COUNT(*) AS n FROM prep_cards").fetchone()["n"] == 0
        assert conn.execute("SELECT COUNT(*) AS n FROM emails").fetchone()["n"] == 11


def test_commitment_gate_vetos_and_channels(tmp_path: Path) -> None:
    database = _make_db(tmp_path)
    acc = _make_account(database)
    now = datetime.now(timezone.utc)
    soon = (now + timedelta(hours=6)).isoformat()

    # 1. Unstarred academic lecture with "1141会议室" and low relevance MUST be excluded.
    lec_id = _add_email(
        database, acc["id"], uid="cg-lec",
        subject="前沿讲座：1141会议室",
        body="欢迎参加本周学术讲座，地点：1141会议室。",
        category="event_opportunity",
        event_subtype="academic_lecture",
        event_location="1141会议室",
        relevance_score=2,
        event_end_at=soon,
        is_starred=False,
    )
    # 2. Unstarred academic lecture even with radar/action/meeting URL is vetoed.
    _add_email(
        database, acc["id"], uid="cg-lec-veto",
        subject="学术讲座（线上）",
        body=TENCENT_BODY,
        category="action_required",
        event_subtype="academic_lecture",
        matched_radar_ids=[1],
        relevance_score=5,
        event_end_at=soon,
        is_starred=False,
    )
    # 3. Unstarred event_opportunity with relevance=3 and no meeting URL MUST be excluded.
    _add_email(
        database, acc["id"], uid="cg-ev-low",
        subject="校园分享会",
        body="线下分享会，欢迎参与。",
        category="event_opportunity",
        relevance_score=3,
        event_end_at=soon,
        is_starred=False,
    )
    # 4. action_required upcoming email MUST be included (Channel C).
    action_id = _add_email(
        database, acc["id"], uid="cg-action",
        subject="提交中期检查材料",
        body="请按时参加评审并提交材料。",
        category="action_required",
        relevance_score=3,
        event_end_at=soon,
    )
    # 5. High-relevance (4) email with real Zoom URL MUST be included (Channel D).
    zoom_id = _add_email(
        database, acc["id"], uid="cg-zoom",
        subject="行业交流线上圆桌",
        body="参会链接：https://us02web.zoom.us/j/88887777666",
        category="event_opportunity",
        relevance_score=4,
        event_end_at=soon,
    )

    ids = [c["id"] for c in list_upcoming_prep_candidates(database, now=now, limit=10)]
    assert lec_id not in ids
    assert action_id in ids
    assert zoom_id in ids
    assert len(ids) == 2

    # Once user stars the academic lecture, Channel A includes it.
    EmailRepository(database).update_state(lec_id, is_starred=True)
    ids_after_star = [c["id"] for c in list_upcoming_prep_candidates(database, now=now, limit=10)]
    assert lec_id in ids_after_star
    assert len(ids_after_star) == 3


def test_build_deterministic_checklist_zero_fluff() -> None:
    assert (
        build_deterministic_checklist(
            meeting_url=None,
            meeting_code=None,
            location="1141会议室",
            related_count=0,
            has_attachments=False,
        )
        == []
    )
    assert build_deterministic_checklist(
        meeting_url="https://meeting.tencent.com/dm/AbCdEf123456",
        related_count=2,
        has_attachments=True,
    ) == [
        "核对会议链接与接入码",
        "回顾同主题往来邮件（2 封）",
        "查看邮件附件材料",
    ]
    assert build_deterministic_checklist(
        meeting_url=None,
        meeting_code="123456789",
        related_count=0,
        has_attachments=False,
    ) == ["核对会议链接与接入码"]


# ---------------------------------------------------------------------------
# 3. Cache hit via source_hash (0 extra LLM calls on second fetch)
# ---------------------------------------------------------------------------


def test_cache_hit_zero_extra_llm_calls(tmp_path: Path, monkeypatch) -> None:
    database = _make_db(tmp_path)
    acc = _make_account(database)
    now = datetime.now(timezone.utc)
    email_id = _add_email(
        database, acc["id"], uid="c1", subject="面试邀约：AI产品实习",
        body=TENCENT_BODY, event_end_at=(now + timedelta(hours=3)).isoformat(),
        event_location="线上", has_attachments=True,
    )

    calls = {"n": 0}

    def fake_client(database: Database):
        return (object(), "fake-model")

    def fake_synth(client, model, candidate, thread_rows):
        calls["n"] += 1
        return PrepSynthesis(
            event_title="AI产品实习一面",
            context_summary="线上面试，需提前准备自我介绍。",
            checklist=["确认腾讯会议链接与会议号", "复习项目经历与自我介绍"],
        )

    monkeypatch.setattr(svc, "_build_llm_client", fake_client)
    monkeypatch.setattr(svc, "_llm_synthesize", fake_synth)

    cards1 = get_or_build_prep_cards(database, now=now)
    assert calls["n"] == 1
    assert len(cards1) == 1
    assert cards1[0]["event_title"] == "AI产品实习一面"
    assert cards1[0]["has_attachments"] is True

    cards2 = get_or_build_prep_cards(database, now=now)
    assert calls["n"] == 1  # cache hit: 0 extra LLM calls
    assert cards2[0]["generated_at"] == cards1[0]["generated_at"]
    assert cards2[0]["checklist"] == cards1[0]["checklist"]

    # refresh=True forces rebuild
    get_or_build_prep_cards(database, now=now, refresh=True)
    assert calls["n"] == 2

    # New thread email changes source_hash -> exactly one rebuild
    EmailRepository(database).insert_batch(
        acc["id"],
        [
            RawEmail(
                uid="c1-prior",
                message_id="<c1-prior@mail-demo.example>",
                subject="Re: 面试邀约：AI产品实习",
                sender_name="招聘组",
                sender_email="hr@hr-demo.example",
                received_at=now - timedelta(days=1),
                snippet=" earlier scheduling",
                body_text=" earlier scheduling",
                body_html="",
            )
        ],
    )
    cards3 = get_or_build_prep_cards(database, now=now)
    assert calls["n"] == 3
    assert cards3[0]["related_count"] == 1
    assert cards3[0]["email_id"] == email_id


def test_meeting_info_extracted_from_thread_history(tmp_path: Path) -> None:
    database = _make_db(tmp_path)
    acc = _make_account(database)
    now = datetime.now(timezone.utc)
    # Older thread email carries the meeting link; newest reminder does not.
    _add_email(
        database, acc["id"], uid="t-old", subject="面试邀约：AI产品实习",
        body=TENCENT_BODY, received_at=now - timedelta(days=1),
    )
    _add_email(
        database, acc["id"], uid="t-new", subject="Re: 面试邀约：AI产品实习",
        body="提醒：请准时参加明天的面试。", received_at=now,
        event_end_at=(now + timedelta(hours=3)).isoformat(),
    )
    cards = get_or_build_prep_cards(database, now=now, use_llm=False)
    assert len(cards) == 1
    card = cards[0]
    assert card["meeting_platform"] == "tencent_meeting"
    assert card["meeting_url"] == "https://meeting.tencent.com/dm/AbCdEf123456"
    assert card["meeting_code"] and "123456789" in card["meeting_code"]
    assert card["related_count"] == 1


# ---------------------------------------------------------------------------
# 4. Dismiss hides card permanently (repo + API)
# ---------------------------------------------------------------------------


def test_dismiss_hides_card_permanently(tmp_path: Path) -> None:
    database = _make_db(tmp_path)
    acc = _make_account(database)
    now = datetime.now(timezone.utc)
    email_id = _add_email(
        database, acc["id"], uid="d1", subject="面试邀约",
        body=TENCENT_BODY, event_end_at=(now + timedelta(hours=3)).isoformat(),
    )
    repo = PrepCardRepository(database)
    assert len(get_or_build_prep_cards(database, now=now, use_llm=False)) == 1

    assert repo.dismiss(email_id) is True
    assert repo.get_by_email_id(email_id)["dismissed_at"] is not None
    assert get_or_build_prep_cards(database, now=now, use_llm=False) == []
    # Even a forced refresh must not resurrect a dismissed card.
    assert get_or_build_prep_cards(database, now=now, use_llm=False, refresh=True) == []

    assert repo.undismiss(email_id) is True
    assert len(get_or_build_prep_cards(database, now=now, use_llm=False)) == 1


def test_api_get_and_dismiss(tmp_path: Path, monkeypatch) -> None:
    database = _make_db(tmp_path)
    acc = _make_account(database)
    now = datetime.now(timezone.utc)
    email_id = _add_email(
        database, acc["id"], uid="a1", subject="面试邀约：AI产品实习",
        body=TENCENT_BODY, event_end_at=(now + timedelta(hours=3)).isoformat(),
        event_location="线上",
    )

    from app.api import prep_cards as api

    monkeypatch.setattr(api, "db", database)
    app = FastAPI()
    app.include_router(api.router)
    client = TestClient(app)

    r = client.get("/api/prep-cards")
    assert r.status_code == 200
    cards = r.json()["cards"]
    assert len(cards) == 1
    card = cards[0]
    for field in (
        "email_id", "account_name", "sender_name", "subject", "event_title",
        "event_time", "event_end_at", "location", "meeting_url", "meeting_platform",
        "meeting_code", "checklist", "context_summary", "related_count",
        "has_attachments", "generated_at",
    ):
        assert field in card
    assert card["email_id"] == email_id
    assert card["account_name"] == "测试邮箱"
    assert isinstance(card["checklist"], list) and card["checklist"]
    assert card["meeting_platform"] == "tencent_meeting"

    r2 = client.post(f"/api/prep-cards/{email_id}/dismiss")
    assert r2.status_code == 200
    assert r2.json() == {"ok": True}

    r3 = client.get("/api/prep-cards?window_hours=48&refresh=true")
    assert r3.status_code == 200
    assert r3.json()["cards"] == []


# ---------------------------------------------------------------------------
# 5. Deterministic fallback with 0 API key configured / on LLM error
# ---------------------------------------------------------------------------


def test_deterministic_fallback_without_api_key(tmp_path: Path, monkeypatch) -> None:
    database = _make_db(tmp_path)
    acc = _make_account(database)
    now = datetime.now(timezone.utc)
    _add_email(
        database, acc["id"], uid="f1", subject="面试邀约：AI产品实习",
        body=TENCENT_BODY, event_end_at=(now + timedelta(hours=3)).isoformat(),
        event_location="线上会议室", has_attachments=True,
    )

    def boom(*args, **kwargs):
        raise AssertionError("LLM must not be called without an API key")

    monkeypatch.setattr(svc, "_llm_synthesize", boom)

    cards = get_or_build_prep_cards(database, now=now)  # use_llm=True by default
    assert len(cards) == 1
    card = cards[0]
    assert card["meeting_platform"] == "tencent_meeting"
    assert 2 <= len(card["checklist"]) <= 4
    assert all(len(item) <= 35 for item in card["checklist"])
    assert card["context_summary"]
    assert card["event_title"]


def test_llm_error_falls_back_to_deterministic(tmp_path: Path, monkeypatch) -> None:
    database = _make_db(tmp_path)
    acc = _make_account(database)
    now = datetime.now(timezone.utc)
    _add_email(
        database, acc["id"], uid="f2", subject="答辩安排",
        body="请准时参加答辩。", event_end_at=(now + timedelta(hours=5)).isoformat(),
    )

    monkeypatch.setattr(svc, "_build_llm_client", lambda database: (object(), "fake-model"))

    def broken(*args, **kwargs):
        raise RuntimeError("simulated LLM outage")

    monkeypatch.setattr(svc, "_llm_synthesize", broken)

    cards = get_or_build_prep_cards(database, now=now)
    assert len(cards) == 1
    assert cards[0]["checklist"] == []
    assert cards[0]["event_title"] == "答辩安排"