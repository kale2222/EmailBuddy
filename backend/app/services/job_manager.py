"""Background SyncJob manager with durable SQLite status and SSE progress subscribers."""

from __future__ import annotations

import json
import queue
import threading
import uuid
from datetime import datetime, timezone
from typing import Any, Iterator

from app.db.database import Database, db, utc_now_iso
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.job_repo import SyncJobRepository
from app.db.repositories.settings_repo import SettingsRepository
from app.services.briefing_refresher import briefing_refresher
from app.services.event_bus import event_bus
from app.services.sync_service import analyze_pending_emails, run_sync_and_analyze


class SyncJobManager:
    """Runs email sync & AI analysis in background threads while streaming live progress."""

    def __init__(self, database: Database = db) -> None:
        self.db = database
        self.repo = SyncJobRepository(database)
        self._lock = threading.Lock()
        self._active_job_id: str | None = None
        self._subscribers: dict[str, list[queue.Queue[dict[str, Any] | None]]] = {}

    def _broadcast(self, job_id: str, snapshot: dict[str, Any] | None) -> None:
        with self._lock:
            queues = list(self._subscribers.get(job_id, []))
        for q in queues:
            try:
                q.put_nowait(snapshot)
            except queue.Full:
                pass

    def _update_and_broadcast(self, job_id: str, **fields: Any) -> dict[str, Any] | None:
        snap = self.repo.update(job_id, **fields)
        if snap is not None:
            self._broadcast(job_id, snap)
        return snap

    def _reconcile_zombie(self, job: dict[str, Any] | None) -> dict[str, Any] | None:
        if not job or job["status"] != "running":
            return job
        with self._lock:
            is_live = self._active_job_id == job["id"]
        if not is_live:
            return self.repo.update(
                job["id"],
                status="failed",
                phase="failed",
                error="后台任务已中断（服务曾重启）",
                finished_at=utc_now_iso(),
            )
        return job

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        return self._reconcile_zombie(self.repo.get(job_id))

    def get_latest(self, *, foreground_only: bool = True) -> dict[str, Any] | None:
        return self._reconcile_zombie(self.repo.get_latest(foreground_only=foreground_only))

    def start_sync_job(
        self,
        *,
        account_id: int | None = None,
        days: int | None = None,
        retry_failed: bool = False,
        silent: bool = False,
    ) -> tuple[dict[str, Any], bool]:
        """Start a background sync+analyze job, or return the currently running job."""
        with self._lock:
            if self._active_job_id:
                existing = self.repo.get(self._active_job_id)
                if existing and existing["status"] == "running":
                    return existing, False
            job_id = uuid.uuid4().hex[:12]
            self._active_job_id = job_id

        job_type = "silent_sync" if silent else "sync"
        job = self.repo.create(job_id=job_id, job_type=job_type, account_id=account_id)

        def _worker() -> None:
            try:
                result = run_sync_and_analyze(
                    database=self.db,
                    account_id=account_id,
                    days=days,
                    retry_failed=retry_failed,
                    on_progress=lambda data: self._update_and_broadcast(job_id, **data),
                )
                self._update_and_broadcast(
                    job_id,
                    status="completed",
                    phase="done",
                    total_inserted=result.total_inserted,
                    analyzed_ok=result.analyzed_ok,
                    analyzed_failed=result.analyzed_failed,
                    ai_skipped_reason=result.ai_skipped_reason,
                    result_json=json.dumps(result.to_dict(), ensure_ascii=False),
                    finished_at=utc_now_iso(),
                )
                if result.total_inserted > 0 or result.analyzed_ok > 0:
                    event_bus.publish(
                        "emails_updated",
                        {
                            "inserted": result.total_inserted,
                            "analyzed_ok": result.analyzed_ok,
                            "silent": silent,
                        },
                    )
                    briefing_refresher.schedule_refresh(
                        reason="new_emails", debounce_seconds=1.5
                    )
            except Exception as exc:
                self._update_and_broadcast(
                    job_id,
                    status="failed",
                    phase="failed",
                    error=str(exc)[:500],
                    finished_at=utc_now_iso(),
                )
            finally:
                with self._lock:
                    if self._active_job_id == job_id:
                        self._active_job_id = None
                self._broadcast(job_id, None)

        threading.Thread(target=_worker, name=f"sync-job-{job_id}", daemon=True).start()
        return job, True

    def start_reanalyze_job(
        self, *, force_all: bool = False, days: int | None = None
    ) -> tuple[dict[str, Any], bool]:
        with self._lock:
            if self._active_job_id:
                existing = self.repo.get(self._active_job_id)
                if existing and existing["status"] == "running":
                    return existing, False
            job_id = uuid.uuid4().hex[:12]
            self._active_job_id = job_id

        job = self.repo.create(job_id=job_id, job_type="reanalyze", account_id=None)

        def _worker() -> None:
            try:
                ok, failed, skipped = analyze_pending_emails(
                    database=self.db,
                    include_failed=True,
                    force_all=force_all,
                    days=days,
                    on_progress=lambda data: self._update_and_broadcast(job_id, **data),
                )
                self._update_and_broadcast(
                    job_id,
                    status="completed",
                    phase="done",
                    analyzed_ok=ok,
                    analyzed_failed=failed,
                    ai_skipped_reason=skipped,
                    result_json=json.dumps(
                        {
                            "analyzed_ok": ok,
                            "analyzed_failed": failed,
                            "ai_skipped_reason": skipped,
                        },
                        ensure_ascii=False,
                    ),
                    finished_at=utc_now_iso(),
                )
                if ok > 0:
                    event_bus.publish("emails_updated", {"analyzed_ok": ok, "reanalyze": True})
                    briefing_refresher.schedule_refresh(reason="reanalyze", debounce_seconds=1.5)
            except Exception as exc:
                self._update_and_broadcast(
                    job_id,
                    status="failed",
                    phase="failed",
                    error=str(exc)[:500],
                    finished_at=utc_now_iso(),
                )
            finally:
                with self._lock:
                    if self._active_job_id == job_id:
                        self._active_job_id = None
                self._broadcast(job_id, None)

        threading.Thread(target=_worker, name=f"reanalyze-job-{job_id}", daemon=True).start()
        return job, True

    def stream_events(self, job_id: str) -> Iterator[str]:
        """Yield Server-Sent Events (SSE) payloads for live job progress."""
        q: queue.Queue[dict[str, Any] | None] = queue.Queue(maxsize=64)
        with self._lock:
            self._subscribers.setdefault(job_id, []).append(q)

        try:
            current = self.repo.get(job_id)
            if current:
                yield f"data: {json.dumps(current, ensure_ascii=False)}\n\n"
                if current["status"] in {"completed", "failed"}:
                    return

            while True:
                try:
                    snap = q.get(timeout=15.0)
                except queue.Empty:
                    yield ": keep-alive\n\n"
                    latest = self.repo.get(job_id)
                    if not latest or latest["status"] in {"completed", "failed"}:
                        if latest:
                            yield f"data: {json.dumps(latest, ensure_ascii=False)}\n\n"
                        return
                    continue

                if snap is None:
                    return
                yield f"data: {json.dumps(snap, ensure_ascii=False)}\n\n"
                if snap.get("status") in {"completed", "failed"}:
                    return
        finally:
            with self._lock:
                subs = self._subscribers.get(job_id, [])
                if q in subs:
                    subs.remove(q)
                if not subs and job_id in self._subscribers:
                    del self._subscribers[job_id]


class PeriodicSyncScheduler:
    """Lightweight daemon thread that periodically triggers incremental sync while the server runs."""

    def __init__(self, manager: SyncJobManager, database: Database = db) -> None:
        self.manager = manager
        self.db = database
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._loop, name="periodic-sync", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()

    def _loop(self) -> None:
        # Short grace period on boot: heal any stale briefing & run first silent sync immediately
        if not self._stop_event.wait(3.0):
            try:
                briefing_refresher.check_and_refresh_if_stale()
                self._tick_sync()
            except Exception:
                pass

        ticks = 0
        while not self._stop_event.wait(30.0):
            ticks += 1
            try:
                self._tick_sync()
                # Every ~5 minutes, silently heal briefings if day rolled over or an event expired
                if ticks % 10 == 0:
                    briefing_refresher.check_and_refresh_if_stale()
            except Exception:
                # Never crash background scheduler on transient DB/network errors
                pass

    def _tick_sync(self) -> None:
        settings = SettingsRepository(self.db).get_all()
        raw_interval = settings.get("auto_sync_interval_minutes", "3")
        try:
            interval_min = int(raw_interval)
        except ValueError:
            interval_min = 3
        if interval_min <= 0:
            return
        # Cap background silent polling cadence to at most 3 min when user kept legacy 15m default?
        # Respect explicit user setting, while new default is 3 min.
        accounts = AccountRepository(self.db).list_enabled()
        if not accounts:
            return

        now = datetime.now(timezone.utc)
        due = False
        for acc in accounts:
            last_sync = acc.get("last_sync_at")
            if not last_sync:
                due = True
                break
            try:
                dt = datetime.fromisoformat(last_sync.replace("Z", "+00:00"))
                if (now - dt).total_seconds() >= interval_min * 60:
                    due = True
                    break
            except ValueError:
                due = True
                break

        if due:
            self.manager.start_sync_job(silent=True)


job_manager = SyncJobManager()
periodic_scheduler = PeriodicSyncScheduler(job_manager)
