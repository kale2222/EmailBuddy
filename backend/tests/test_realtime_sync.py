"""Tests for backend-owned silent sync, global SSE EventBus, and auto-refreshed briefings."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

from app.db.database import Database
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.briefing_repo import BriefingRepository
from app.db.repositories.email_repo import EmailRepository
from app.db.repositories.job_repo import SyncJobRepository
from app.providers.base import RawEmail
from app.services.briefing_refresher import is_briefing_stale
from app.services.event_bus import EventBus


def test_event_bus_publishes_and_streams() -> None:
    bus = EventBus()
    gen = bus.stream(keepalive_seconds=1.0)
    first = next(gen)
    assert "event: connected" in first

    delivered = bus.publish("briefing_updated", {"reason": "stale_heal"})
    assert delivered == 1
    second = next(gen)
    assert "event: briefing_updated" in second
    assert "stale_heal" in second
    gen.close()


def test_silent_sync_jobs_never_pollute_foreground_latest(tmp_path: Path) -> None:
    test_db = Database(db_path=tmp_path / "jobs.db")
    test_db.init()
    repo = SyncJobRepository(test_db)

    repo.create(job_id="fg-1", job_type="sync", account_id=None)
    repo.create(job_id="bg-1", job_type="silent_sync", account_id=None)

    latest_fg = repo.get_latest(foreground_only=True)
    assert latest_fg is not None
    assert latest_fg["id"] == "fg-1"

    latest_any = repo.get_latest(foreground_only=False)
    assert latest_any is not None
    assert latest_any["id"] == "bg-1"


def test_briefing_staleness_detects_day_rollover_expired_and_handled(tmp_path: Path) -> None:
    test_db = Database(db_path=tmp_path / "briefing_stale.db")
    test_db.init()
    acc = AccountRepository(test_db).create(
        name="示例高校邮箱",
        email="s@sustech.edu.cn",
        imap_host="imap.exmail.qq.com",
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
                uid="ev-1",
                message_id="<ev-1>",
                sender_name="语言中心",
                sender_email="cle@sustech.edu.cn",
                subject="语言角活动",
                received_at=now - timedelta(hours=2),
                snippet="活动",
                body_text="活动",
                body_html="",
            )
        ],
    )
    eid = email_repo.list_emails(days=None, group_threads=False, limit=5)[0]["id"]
    future_end = (now + timedelta(days=2)).isoformat()
    email_repo.upsert_analysis(
        email_id=eid,
        category="event_opportunity",
        event_subtype="student_activity",
        summary="语言角活动",
        reason="学生活动",
        event_time="后天 17:30",
        event_end_at=future_end,
        event_location="广场",
        tags=["活动"],
        model_used="test",
        prompt_version="v0.4",
        token_usage={},
        relevance_score=4,
    )

    br_repo = BriefingRepository(test_db)
    fresh_br = br_repo.upsert(
        scope="week",
        account_scope="all",
        headline="本周 1 场活动",
        highlights=[],
        upcoming_events=[{"email_id": eid, "title": "语言角活动", "time": "后天", "account_name": "示例高校邮箱"}],
        upcoming_deadlines=[],
        source_email_count=1,
        model_used="test",
    )

    # 1. Fresh briefing -> not stale (0 wasted LLM calls)
    stale, reason = is_briefing_stale(fresh_br, database=test_db, now=now)
    assert (stale, reason) == (False, "fresh")

    # 2. Crossed local calendar day -> stale
    stale_day, reason_day = is_briefing_stale(
        fresh_br, database=test_db, now=now + timedelta(days=1)
    )
    assert stale_day is True
    assert reason_day == "crossed_day"

    # 3. Event expired -> stale
    stale_exp, reason_exp = is_briefing_stale(
        {**fresh_br, "generated_at": (now + timedelta(days=3)).isoformat()},
        database=test_db,
        now=now + timedelta(days=3),
    )
    assert stale_exp is True
    assert reason_exp == "item_expired"

    # 4. User marked email as handled -> stale
    email_repo.update_state(eid, is_handled=True)
    stale_handled, reason_handled = is_briefing_stale(fresh_br, database=test_db, now=now)
    assert stale_handled is True
    assert reason_handled == "item_handled"
