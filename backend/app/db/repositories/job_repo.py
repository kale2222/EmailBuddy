"""Repository for durable background SyncJob status and progress."""

from __future__ import annotations

import json
import sqlite3
from typing import Any

from app.db.database import Database, db, utc_now_iso


class SyncJobRepository:
    def __init__(self, database: Database = db) -> None:
        self.db = database

    @staticmethod
    def serialize(row: sqlite3.Row) -> dict[str, Any]:
        result = None
        if row["result_json"]:
            try:
                result = json.loads(row["result_json"])
            except json.JSONDecodeError:
                result = None
        return {
            "id": row["id"],
            "job_type": row["job_type"],
            "status": row["status"],
            "phase": row["phase"],
            "account_id": row["account_id"],
            "total_accounts": row["total_accounts"],
            "completed_accounts": row["completed_accounts"],
            "current_account_name": row["current_account_name"],
            "total_inserted": row["total_inserted"],
            "total_to_analyze": row["total_to_analyze"],
            "analyzed_ok": row["analyzed_ok"],
            "analyzed_failed": row["analyzed_failed"],
            "ai_skipped_reason": row["ai_skipped_reason"],
            "result": result,
            "error": row["error"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "finished_at": row["finished_at"],
        }

    def create(self, *, job_id: str, job_type: str, account_id: int | None = None) -> dict[str, Any]:
        now = utc_now_iso()
        with self.db.connect() as conn:
            conn.execute(
                """
                INSERT INTO sync_jobs (
                    id, job_type, status, phase, account_id, created_at, updated_at
                ) VALUES (?, ?, 'running', 'starting', ?, ?, ?)
                """,
                (job_id, job_type, account_id, now, now),
            )
            row = conn.execute("SELECT * FROM sync_jobs WHERE id = ?", (job_id,)).fetchone()
        return self.serialize(row)

    def update(self, job_id: str, **fields: Any) -> dict[str, Any] | None:
        allowed = {
            "status",
            "phase",
            "total_accounts",
            "completed_accounts",
            "current_account_name",
            "total_inserted",
            "total_to_analyze",
            "analyzed_ok",
            "analyzed_failed",
            "ai_skipped_reason",
            "result_json",
            "error",
            "finished_at",
        }
        updates = {k: v for k, v in fields.items() if k in allowed}
        if not updates:
            return self.get(job_id)

        updates["updated_at"] = utc_now_iso()
        set_sql = ", ".join(f"{k} = ?" for k in updates)
        values = [*updates.values(), job_id]
        with self.db.connect() as conn:
            conn.execute(f"UPDATE sync_jobs SET {set_sql} WHERE id = ?", values)
            row = conn.execute("SELECT * FROM sync_jobs WHERE id = ?", (job_id,)).fetchone()
        return self.serialize(row) if row else None

    def get(self, job_id: str) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM sync_jobs WHERE id = ?", (job_id,)).fetchone()
        return self.serialize(row) if row else None

    def get_latest(self, *, foreground_only: bool = True) -> dict[str, Any] | None:
        where = "WHERE job_type != 'silent_sync'" if foreground_only else ""
        with self.db.connect() as conn:
            row = conn.execute(
                f"SELECT * FROM sync_jobs {where} ORDER BY created_at DESC LIMIT 1"
            ).fetchone()
        return self.serialize(row) if row else None

    def cleanup_stale_running(self, reason: str = "服务重启，上次后台任务已中断") -> int:
        now = utc_now_iso()
        with self.db.connect() as conn:
            cur = conn.execute(
                """
                UPDATE sync_jobs
                SET status = 'failed', phase = 'failed', error = ?, updated_at = ?, finished_at = ?
                WHERE status = 'running'
                """,
                (reason, now, now),
            )
        return cur.rowcount
