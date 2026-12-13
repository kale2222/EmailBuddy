"""Event-driven materialized briefing auto-refresher with staleness detection & debounce."""

from __future__ import annotations

import threading
from datetime import datetime, timezone
from typing import Any

from app.db.database import Database, db
from app.db.repositories.briefing_repo import BriefingRepository
from app.services.event_bus import EventBus, event_bus
from app.services.sync_service import generate_briefing


def is_briefing_stale(
    briefing: dict[str, Any] | None,
    *,
    database: Database = db,
    now: datetime | None = None,
) -> tuple[bool, str]:
    """Deterministically check whether a cached briefing needs silent background regeneration.

    Returns (stale, reason). Zero LLM calls are made when fresh.
    """
    now_utc = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    now_local = now_utc.astimezone()

    if not briefing:
        with database.connect() as conn:
            row = conn.execute(
                """
                SELECT COUNT(*) AS cnt
                FROM emails e
                JOIN email_analyses ea ON ea.email_id = e.id
                WHERE ea.category != 'noise' AND e.is_handled = 0
                """
            ).fetchone()
        if row and int(row["cnt"]) > 0:
            return True, "missing"
        return False, "empty"

    # 1. Crossed local calendar day (e.g., generated yesterday -> stale today)
    gen_raw = briefing.get("generated_at") or ""
    try:
        gen_dt = datetime.fromisoformat(gen_raw.replace("Z", "+00:00")).astimezone()
        if gen_dt.date() != now_local.date():
            return True, "crossed_day"
    except ValueError:
        return True, "invalid_timestamp"

    # 2. Check whether any cited item is now handled, moved to noise, deleted, or expired
    upcoming_ids: set[int] = set()
    all_ids: set[int] = set()
    for item in briefing.get("upcoming_events") or []:
        eid = item.get("email_id")
        if isinstance(eid, int):
            upcoming_ids.add(eid)
            all_ids.add(eid)
    for item in briefing.get("upcoming_deadlines") or []:
        eid = item.get("email_id")
        if isinstance(eid, int):
            upcoming_ids.add(eid)
            all_ids.add(eid)
    for item in briefing.get("highlights") or []:
        eid = item.get("email_id")
        if isinstance(eid, int):
            all_ids.add(eid)

    if not all_ids:
        return False, "fresh"

    placeholders = ",".join("?" for _ in all_ids)
    with database.connect() as conn:
        rows = conn.execute(
            f"""
            SELECT e.id, e.is_handled, ea.category, ea.event_end_at
            FROM emails e
            LEFT JOIN email_analyses ea ON ea.email_id = e.id
            WHERE e.id IN ({placeholders})
            """,
            tuple(all_ids),
        ).fetchall()

    by_id = {int(r["id"]): dict(r) for r in rows}
    for eid in all_ids:
        rec = by_id.get(eid)
        if not rec:
            return True, "email_deleted"
        if rec["is_handled"]:
            return True, "item_handled"
        if rec["category"] == "noise":
            return True, "item_moved_to_noise"
        if eid in upcoming_ids and rec["event_end_at"]:
            try:
                end_dt = datetime.fromisoformat(rec["event_end_at"].replace("Z", "+00:00"))
                if end_dt.tzinfo is None:
                    end_dt = end_dt.replace(tzinfo=now_local.tzinfo)
                if end_dt.astimezone(timezone.utc) < now_utc:
                    return True, "item_expired"
            except ValueError:
                pass

    return False, "fresh"


class BriefingAutoRefresher:
    """Debounced, single-flight background refresher for global daily & weekly briefings."""

    def __init__(self, database: Database = db, bus: EventBus = event_bus) -> None:
        self.db = database
        self.bus = bus
        self._lock = threading.Lock()
        self._running = False
        self._pending_reason: str | None = None
        self._timer: threading.Timer | None = None

    def schedule_refresh(self, *, reason: str, debounce_seconds: float = 2.0) -> None:
        """Schedule a debounced background refresh of global briefings."""
        with self._lock:
            self._pending_reason = reason
            if self._timer is not None:
                self._timer.cancel()
            if self._running:
                return
            t = threading.Timer(max(0.1, debounce_seconds), self._fire)
            t.daemon = True
            self._timer = t
            t.start()

    def _fire(self) -> None:
        with self._lock:
            self._timer = None
            if self._running:
                return
            reason = self._pending_reason or "auto"
            self._pending_reason = None
            self._running = True

        threading.Thread(
            target=self._run_loop,
            args=(reason,),
            name="briefing-auto-refresh",
            daemon=True,
        ).start()

    def _run_loop(self, initial_reason: str) -> None:
        reason = initial_reason
        while True:
            try:
                updated_scopes: list[str] = []
                for scope in ("week", "today"):
                    generate_briefing(scope=scope, account_id=None, database=self.db)  # type: ignore[arg-type]
                    updated_scopes.append(scope)
                self.bus.publish(
                    "briefing_updated",
                    {"reason": reason, "scopes": updated_scopes},
                )
            except Exception:
                # Never crash background refresher; next tick or manual refresh will recover
                pass

            with self._lock:
                if self._pending_reason:
                    reason = self._pending_reason
                    self._pending_reason = None
                    continue
                self._running = False
                return

    def check_and_refresh_if_stale(self) -> list[str]:
        """Synchronously inspect cached briefings and silently refresh only stale ones."""
        repo = BriefingRepository(self.db)
        refreshed: list[str] = []
        for scope in ("week", "today"):
            cached = repo.get(scope=scope, account_scope="all")
            stale, reason = is_briefing_stale(cached, database=self.db)
            if not stale:
                continue
            try:
                generate_briefing(scope=scope, account_id=None, database=self.db)  # type: ignore[arg-type]
                refreshed.append(f"{scope}:{reason}")
            except Exception:
                pass
        if refreshed:
            self.bus.publish("briefing_updated", {"reason": "stale_heal", "scopes": refreshed})
        return refreshed


briefing_refresher = BriefingAutoRefresher()
