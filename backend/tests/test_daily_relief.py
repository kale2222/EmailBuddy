"""Tests for the Daily Relief Trio: .ics export, batch sweep, local-only snooze,
progressive rule suggestions, and universal neutral defaults / high-stakes guards."""

from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.api.emails as emails_api
from app.config import DEFAULT_USER_PREFERENCE
from app.db.database import Database
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.email_repo import EmailRepository
from app.db.repositories.feedback_repo import FeedbackRepository
from app.db.repositories.rule_repo import RuleRepository
from app.main import app
from app.providers.base import RawEmail
from app.services.calendar_ics import build_email_ics
from app.services.rule_engine import evaluate_local_rules


def _seed_db(tmp_path: Path, name: str) -> tuple[Database, int]:
    test_db = Database(db_path=tmp_path / name)
    test_db.init()
    acc = AccountRepository(test_db).create(
        name="个人邮箱",
        email="me@example.com",
        imap_host="imap.example.com",
        imap_port=993,
        use_ssl=True,
        encrypted_password="enc",
    )
    return test_db, acc["id"]


def _insert_email(
    test_db: Database,
    account_id: int,
    *,
    uid: str,
    subject: str,
    sender_email: str = "sender@example.com",
    sender_name: str = "发件人",
    body_text: str = "正文内容",
    list_unsubscribe: str = "",
) -> int:
    EmailRepository(test_db).insert_batch(
        account_id,
        [
            RawEmail(
                uid=uid,
                message_id=f"<{uid}@example.com>",
                subject=subject,
                sender_name=sender_name,
                sender_email=sender_email,
                received_at=datetime.now(timezone.utc),
                snippet=subject[:50],
                body_text=body_text,
                body_html="",
                list_unsubscribe=list_unsubscribe,
            )
        ],
    )
    with test_db.connect() as conn:
        row = conn.execute("SELECT id FROM emails WHERE message_uid = ?", (uid,)).fetchone()
    return int(row["id"])


def _analyze(
    test_db: Database,
    email_id: int,
    *,
    category: str = "action_required",
    summary: str = "摘要",
    event_time: str | None = None,
    event_end_at: str | None = None,
    event_location: str | None = None,
) -> None:
    EmailRepository(test_db).upsert_analysis(
        email_id=email_id,
        category=category,
        summary=summary,
        reason="测试",
        event_time=event_time,
        event_end_at=event_end_at,
        event_location=event_location,
        tags=[],
        model_used="test-model",
        prompt_version="v-test",
        token_usage={},
    )


def _api(test_db: Database, monkeypatch) -> tuple[TestClient, list[dict]]:
    monkeypatch.setattr(emails_api, "email_repo", EmailRepository(test_db))
    monkeypatch.setattr(emails_api, "feedback_repo", FeedbackRepository(test_db))
    monkeypatch.setattr(emails_api, "RuleRepository", lambda: RuleRepository(test_db))
    refresh_calls: list[dict] = []
    monkeypatch.setattr(
        emails_api.briefing_refresher,
        "schedule_refresh",
        lambda **kwargs: refresh_calls.append(kwargs),
    )
    return TestClient(app), refresh_calls


def _detail(**overrides) -> dict:
    base = {
        "id": 42,
        "subject": "项目交付截止提醒",
        "sender_name": "项目团队",
        "sender_email": "team@corp.example",
        "analysis": {
            "category": "action_required",
            "summary": "请在周四 18:00 前提交交付物",
            "event_time": "周四 18:00",
            "event_end_at": "2026-12-24T18:00:00+08:00",
            "event_location": "线上会议室",
        },
    }
    base.update(overrides)
    return base


# ---------------------------------------------------------------------------
# .ics generation (unit)
# ---------------------------------------------------------------------------


def test_build_email_ics_deadline_window() -> None:
    ics, filename = build_email_ics(_detail())
    assert ics.startswith("BEGIN:VCALENDAR\r\n")
    assert "VERSION:2.0" in ics
    assert "PRODID:-//EmailBuddy//Calendar//CN" in ics
    assert "UID:emailbuddy-42@local" in ics
    assert re.search(r"DTSTAMP:\d{8}T\d{6}Z", ics)
    # Deadline style: 18:00+08:00 == 10:00Z -> [09:00Z, 10:00Z]
    assert "DTSTART:20261224T090000Z" in ics
    assert "DTEND:20261224T100000Z" in ics
    assert "LOCATION:" in ics
    assert "BEGIN:VALARM" in ics
    assert "TRIGGER:-PT15M" in ics
    assert "END:VALARM" in ics
    assert ics.endswith("END:VCALENDAR\r\n")
    # Strict CRLF line endings
    assert "\n" not in ics.replace("\r\n", "")
    assert filename.endswith(".ics")


def test_build_email_ics_start_time_event() -> None:
    lecture = _detail(
        subject="AI 前沿讲座",
        analysis={
            "category": "event_opportunity",
            "summary": "周四下午讲座",
            "event_time": "周四 14:00",
            "event_end_at": "2026-12-24T14:00:00+08:00",
            "event_location": "报告厅",
        },
    )
    ics, _ = build_email_ics(lecture)
    # Start-time style: [14:00+08, 15:00+08] == [06:00Z, 07:00Z]
    assert "DTSTART:20261224T060000Z" in ics
    assert "DTEND:20261224T070000Z" in ics

    # Meeting keyword also triggers start-time style even for action_required
    meeting = _detail(subject="团队会议时间确认")
    ics_m, _ = build_email_ics(meeting)
    assert "DTSTART:20261224T100000Z" in ics_m
    assert "DTEND:20261224T110000Z" in ics_m


def test_build_email_ics_all_day_for_date_only_deadline() -> None:
    detail = _detail()
    detail["analysis"]["event_end_at"] = "2026-12-24T23:59:59+08:00"
    ics, _ = build_email_ics(detail)
    assert "DTSTART;VALUE=DATE:20261224" in ics
    assert "DTEND;VALUE=DATE:20261225" in ics
    assert "DTSTART:" not in ics.replace("DTSTART;VALUE=DATE:", "")


def test_build_email_ics_escapes_and_folds() -> None:
    detail = _detail()
    detail["analysis"]["summary"] = (
        '交付物包括：报告\\终稿; 数据, 附件\n第二行说明，' + "很长很长的中文摘要内容" * 12
    )
    ics, _ = build_email_ics(detail)
    unfolded = ics.replace("\r\n ", "")
    assert "\\," in unfolded
    assert "\\;" in unfolded
    assert "\\\\" in unfolded
    assert "\\n" in unfolded
    # RFC 5545 folding: no physical line exceeds 75 octets
    assert all(len(line.encode("utf-8")) <= 75 for line in ics.split("\r\n"))


def test_build_email_ics_requires_parseable_time() -> None:
    with pytest.raises(ValueError):
        build_email_ics(_detail(analysis=None))
    with pytest.raises(ValueError):
        build_email_ics(
            _detail(analysis={"event_end_at": None, "event_time": "周四 14:30"})
        )
    # event_time alone (ISO) is an acceptable fallback
    ics, _ = build_email_ics(
        _detail(analysis={"event_end_at": None, "event_time": "2026-12-24T18:00:00+08:00"})
    )
    assert "DTEND:20261224T100000Z" in ics


def test_build_email_ics_safe_filename() -> None:
    _, fname = build_email_ics(_detail(subject="中文主题：截止提醒"))
    assert fname == "emailbuddy-event-42.ics"
    _, fname2 = build_email_ics(_detail(subject="Re: Q4 report / final*version?"))
    assert fname2 == "Re-Q4-report-final-version.ics"


# ---------------------------------------------------------------------------
# .ics endpoint (API)
# ---------------------------------------------------------------------------


def test_calendar_ics_endpoint(tmp_path: Path, monkeypatch) -> None:
    test_db, acc = _seed_db(tmp_path, "ics_api.db")
    eid = _insert_email(test_db, acc, uid="ics-1", subject="航班行程确认")
    _analyze(
        test_db,
        eid,
        summary="航班已出票，请提前值机",
        event_time="12月24日 09:00",
        event_end_at="2026-12-24T09:00:00+08:00",
        event_location="机场 T2",
    )
    no_time_eid = _insert_email(test_db, acc, uid="ics-2", subject="普通通知")

    client, _ = _api(test_db, monkeypatch)
    r = client.get(f"/api/emails/{eid}/calendar.ics")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/calendar")
    assert "attachment" in r.headers["content-disposition"]
    assert ".ics" in r.headers["content-disposition"]
    body = r.content.decode("utf-8")
    assert "BEGIN:VEVENT" in body
    assert f"UID:emailbuddy-{eid}@local" in body

    assert client.get("/api/emails/99999/calendar.ics").status_code == 404
    assert client.get(f"/api/emails/{no_time_eid}/calendar.ics").status_code == 400


# ---------------------------------------------------------------------------
# Local-only snooze: hide / resurface / clear
# ---------------------------------------------------------------------------


def test_snooze_hide_resurface_and_clear(tmp_path: Path) -> None:
    test_db, acc = _seed_db(tmp_path, "snooze.db")
    repo = EmailRepository(test_db)
    a = _insert_email(test_db, acc, uid="s1", subject="稍后处理 A")
    b = _insert_email(test_db, acc, uid="s2", subject="正常邮件 B")
    now = datetime.now(timezone.utc)
    future = (now + timedelta(hours=2)).isoformat()

    res = repo.update_state(a, snoozed_until=future)
    assert res is not None and res["snoozed_until"] is not None

    default_ids = {e["id"] for e in repo.list_emails(days=None)}
    assert a not in default_ids and b in default_ids
    only = repo.list_emails(days=None, only_snoozed=True)
    assert [e["id"] for e in only] == [a]
    assert only[0]["snoozed_until"] is not None
    both = repo.list_emails(days=None, include_snoozed=True)
    assert {e["id"] for e in both} == {a, b}

    # Backward compatibility: plain handled toggle preserves the snooze
    res2 = repo.update_state(a, is_handled=True)
    assert res2["is_handled"] is True and res2["snoozed_until"] is not None

    # Expired snooze automatically resurfaces in the normal inbox
    repo.update_state(a, snoozed_until=(now - timedelta(hours=1)).isoformat())
    assert a in {e["id"] for e in repo.list_emails(days=None)}
    assert repo.list_emails(days=None, only_snoozed=True) == []

    # Clear via flag and via explicit None
    repo.update_state(a, snoozed_until=future)
    assert repo.update_state(a, clear_snooze=True)["snoozed_until"] is None
    repo.update_state(a, snoozed_until=future)
    assert repo.update_state(a, snoozed_until=None)["snoozed_until"] is None
    assert a in {e["id"] for e in repo.list_emails(days=None)}

    assert repo.update_state(99999, is_handled=True) is None


def test_snooze_api_patch_and_query(tmp_path: Path, monkeypatch) -> None:
    test_db, acc = _seed_db(tmp_path, "snooze_api.db")
    a = _insert_email(test_db, acc, uid="sa1", subject="稍后处理 API")
    client, _ = _api(test_db, monkeypatch)
    future = (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat()

    r = client.patch(f"/api/emails/{a}/state", json={"snoozed_until": future})
    assert r.status_code == 200 and r.json()["snoozed_until"]
    assert a not in {e["id"] for e in client.get("/api/emails").json()["emails"]}
    only = client.get("/api/emails", params={"only_snoozed": "true"}).json()["emails"]
    assert [e["id"] for e in only] == [a]

    # Explicit null clears the snooze cleanly
    r_clear = client.patch(f"/api/emails/{a}/state", json={"snoozed_until": None})
    assert r_clear.json()["snoozed_until"] is None
    assert a in {e["id"] for e in client.get("/api/emails").json()["emails"]}

    # Absent snoozed_until field keeps the existing snooze
    client.patch(f"/api/emails/{a}/state", json={"snoozed_until": future})
    r_keep = client.patch(f"/api/emails/{a}/state", json={"is_starred": True})
    assert r_keep.json()["snoozed_until"] is not None
    assert r_keep.json()["is_starred"] is True

    # clear_snooze flag also works
    r_flag = client.patch(f"/api/emails/{a}/state", json={"clear_snooze": True})
    assert r_flag.json()["snoozed_until"] is None

    assert client.patch("/api/emails/99999/state", json={"is_handled": True}).status_code == 404


# ---------------------------------------------------------------------------
# Batch sweep
# ---------------------------------------------------------------------------


def test_batch_sweep_api_and_repo(tmp_path: Path, monkeypatch) -> None:
    test_db, acc = _seed_db(tmp_path, "batch.db")
    repo = EmailRepository(test_db)
    ids = [
        _insert_email(test_db, acc, uid=f"b{i}", subject=f"批量邮件 {i}")
        for i in range(3)
    ]
    assert repo.batch_update_state([], is_handled=True) == 0
    assert repo.batch_update_state(ids[:2], is_handled=True) == 2

    client, calls = _api(test_db, monkeypatch)
    r = client.post("/api/emails/batch-state", json={"email_ids": ids, "is_handled": True})
    assert r.status_code == 200 and r.json()["updated"] == 3
    assert any(
        c.get("reason") == "batch_sweep" and c.get("debounce_seconds") == 3.0 for c in calls
    )
    remaining = client.get("/api/emails", params={"hide_handled": "true"}).json()["emails"]
    assert all(e["id"] not in ids for e in remaining)

    # Sweep back to unhandled
    r2 = client.post("/api/emails/batch-state", json={"email_ids": ids, "is_handled": False})
    assert r2.json()["updated"] == 3

    # Empty batch: no update, no briefing refresh scheduled
    calls.clear()
    r3 = client.post("/api/emails/batch-state", json={"email_ids": [], "is_handled": True})
    assert r3.json()["updated"] == 0 and calls == []


# ---------------------------------------------------------------------------
# Progressive rule suggestion
# ---------------------------------------------------------------------------


def test_progressive_rule_suggestion_api(tmp_path: Path, monkeypatch) -> None:
    test_db, acc = _seed_db(tmp_path, "rules_hint.db")
    rule_repo = RuleRepository(test_db)
    ids = [
        _insert_email(
            test_db, acc, uid=f"r{i}", subject=f"推广推送 {i}", sender_email="promo@shop.example"
        )
        for i in range(3)
    ]
    for eid in ids:
        _analyze(test_db, eid, category="fyi", summary="营销推送")

    client, _ = _api(test_db, monkeypatch)
    r1 = client.patch(f"/api/emails/{ids[0]}/category", json={"category": "noise"})
    assert r1.status_code == 200
    assert r1.json()["rule_suggestion"] is None  # only 1 correction so far

    r2 = client.patch(f"/api/emails/{ids[1]}/category", json={"category": "noise"})
    sug = r2.json()["rule_suggestion"]
    assert sug is not None
    assert sug["rule_type"] == "block"
    assert sug["match_value"] == "promo@shop.example"
    assert sug["count"] == 2
    assert sug["reason"]

    # Suppressed once a matching rule already exists
    rule_repo.upsert(rule_type="block", match_value="promo@shop.example", note="广告")
    r3 = client.patch(f"/api/emails/{ids[2]}/category", json={"category": "noise"})
    assert r3.json()["rule_suggestion"] is None


def test_suggest_sender_rule_unit(tmp_path: Path) -> None:
    test_db, acc = _seed_db(tmp_path, "suggest_unit.db")
    fb = FeedbackRepository(test_db)
    repo = EmailRepository(test_db)
    ids = [
        _insert_email(
            test_db, acc, uid=f"v{i}", subject=f"重要邮件 {i}", sender_email="hr@corp.example"
        )
        for i in range(2)
    ]
    for eid in ids:
        _analyze(test_db, eid, category="fyi")
        meta = repo.override_category(eid, "action_required")
        fb.log_correction(
            email_id=eid,
            original_category=meta["original_category"],
            corrected_category="action_required",
        )

    sug = fb.suggest_sender_rule("HR@corp.example", "action_required", [])
    assert sug is not None
    assert sug["rule_type"] == "vip"
    assert sug["match_value"] == "hr@corp.example"
    assert sug["count"] == 2

    # Below threshold / non-target categories / empty sender
    assert fb.suggest_sender_rule("other@corp.example", "action_required", []) is None
    assert fb.suggest_sender_rule("hr@corp.example", "fyi", []) is None
    assert fb.suggest_sender_rule("hr@corp.example", "event_opportunity", []) is None
    assert fb.suggest_sender_rule("", "noise", []) is None

    # Exact / @domain / bare-domain rules of the same type suppress the hint
    for mv in ("hr@corp.example", "@corp.example", "corp.example"):
        assert (
            fb.suggest_sender_rule(
                "hr@corp.example", "action_required", [{"rule_type": "vip", "match_value": mv}]
            )
            is None
        )
    # Opposite-type rule does NOT suppress
    assert (
        fb.suggest_sender_rule(
            "hr@corp.example",
            "action_required",
            [{"rule_type": "block", "match_value": "hr@corp.example"}],
        )
        is not None
    )


# ---------------------------------------------------------------------------
# Universal neutral defaults & expanded high-stakes guard
# ---------------------------------------------------------------------------


def test_expanded_high_stakes_guard_prevents_auto_block() -> None:
    cases = [
        ("notify@airline.example", "机票行程单：限时优惠升舱", "您的航班已确认，点击 unsubscribe 退订"),
        ("billing@bank.example", "您的发票已开具", "本月账单已出，unsubscribe 退订"),
        ("legal@corp.example", "合同签约审批提醒", "请尽快完成 contract 审批，unsubscribe 退订"),
        ("clinic@health.example", "体检预约确认", "请按时参加预约，unsubscribe 退订"),
    ]
    for sender, subject, body in cases:
        hit = evaluate_local_rules(
            sender_email=sender,
            sender_name="服务通知",
            subject=subject,
            body_text=body,
            list_unsubscribe="<mailto:unsub@example.com>",
            rules=[],
        )
        assert hit is None, f"high-stakes email must not be auto-blocked: {subject}"

    # Pure promo without guard words is still intercepted at 0 tokens
    hit_promo = evaluate_local_rules(
        sender_email="promo@shop.example",
        sender_name="商店",
        subject="双十二限时秒杀 1 折起",
        body_text="点击领取优惠券",
        list_unsubscribe="<mailto:unsub@shop.example>",
        rules=[],
    )
    assert hit_promo is not None and hit_promo.triage_source == "rule_unsub"

    # Existing academic guard words are preserved
    hit_academic = evaluate_local_rules(
        sender_email="office@school.example",
        sender_name="教务",
        subject="论文答辩截止提醒",
        body_text="请在截止前提交，unsubscribe 退订",
        list_unsubscribe="<mailto:unsub@school.example>",
        rules=[],
    )
    assert hit_academic is None


def test_universal_neutral_default_preference() -> None:
    assert "高校学生" not in DEFAULT_USER_PREFERENCE
    assert "社团招募" not in DEFAULT_USER_PREFERENCE
    for kw in ("截止", "会议", "账单", "验证码", "营销", "噪音"):
        assert kw in DEFAULT_USER_PREFERENCE