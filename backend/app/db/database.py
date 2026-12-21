"""SQLite database connection manager with WAL concurrency and versioned migrations."""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from app.config import DB_PATH, ensure_data_dir
from app.db.migrations import run_migrations
from app.db.vector_store import load_sqlite_vec


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class Database:
    """Thin SQLite manager configured for safe concurrent reads/writes (WAL mode)."""

    def __init__(self, db_path: Path = DB_PATH) -> None:
        self.db_path = db_path

    def init(self) -> list[int]:
        ensure_data_dir()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as conn:
            conn.execute("PRAGMA journal_mode = WAL;")
            conn.execute("PRAGMA synchronous = NORMAL;")
            return run_migrations(conn)

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path, timeout=30.0)
        conn.row_factory = sqlite3.Row
        load_sqlite_vec(conn)
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA busy_timeout = 5000;")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    # Backwards-compatible convenience wrappers delegating to repositories
    def get_settings(self) -> dict[str, str]:
        from app.db.repositories.settings_repo import SettingsRepository

        return SettingsRepository(self).get_all()

    def set_setting(self, key: str, value: str) -> None:
        from app.db.repositories.settings_repo import SettingsRepository

        SettingsRepository(self).set_value(key, value)

    def upsert_analysis(
        self,
        email_id: int,
        category: str,
        summary: str,
        reason: str,
        event_time: str | None,
        event_location: str | None,
        tags: list[str],
        model_used: str,
        prompt_version: str,
        token_usage: dict[str, Any],
        event_end_at: str | None = None,
    ) -> None:
        from app.db.repositories.email_repo import EmailRepository

        EmailRepository(self).upsert_analysis(
            email_id=email_id,
            category=category,
            summary=summary,
            reason=reason,
            event_time=event_time,
            event_end_at=event_end_at,
            event_location=event_location,
            tags=tags,
            model_used=model_used,
            prompt_version=prompt_version,
            token_usage=token_usage,
        )


db = Database()
