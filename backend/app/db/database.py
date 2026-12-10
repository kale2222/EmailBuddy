"""SQLite database schema and connection helpers."""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from app.config import (
    DB_PATH,
    DEFAULT_AI_BASE_URL,
    DEFAULT_AI_MODEL,
    DEFAULT_USER_PREFERENCE,
    ensure_data_dir,
)

SCHEMA_SQL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    provider_type TEXT NOT NULL DEFAULT 'imap',
    imap_host TEXT NOT NULL,
    imap_port INTEGER NOT NULL DEFAULT 993,
    use_ssl INTEGER NOT NULL DEFAULT 1,
    encrypted_password TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    last_sync_at TEXT,
    last_uid INTEGER,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS emails (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL,
    message_uid TEXT NOT NULL,
    message_id TEXT,
    subject TEXT NOT NULL DEFAULT '',
    sender_name TEXT NOT NULL DEFAULT '',
    sender_email TEXT NOT NULL DEFAULT '',
    received_at TEXT NOT NULL,
    snippet TEXT NOT NULL DEFAULT '',
    body_text TEXT NOT NULL DEFAULT '',
    body_html TEXT NOT NULL DEFAULT '',
    is_handled INTEGER NOT NULL DEFAULT 0,
    is_starred INTEGER NOT NULL DEFAULT 0,
    analysis_status TEXT NOT NULL DEFAULT 'pending',
    analysis_error TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE,
    UNIQUE(account_id, message_uid)
);

CREATE INDEX IF NOT EXISTS idx_emails_received_at ON emails(received_at DESC);
CREATE INDEX IF NOT EXISTS idx_emails_account_id ON emails(account_id);
CREATE INDEX IF NOT EXISTS idx_emails_analysis_status ON emails(analysis_status);

CREATE TABLE IF NOT EXISTS email_analyses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email_id INTEGER NOT NULL UNIQUE,
    category TEXT NOT NULL,
    summary TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    event_time TEXT,
    event_end_at TEXT,
    event_location TEXT,
    tags_json TEXT NOT NULL DEFAULT '[]',
    model_used TEXT NOT NULL DEFAULT '',
    prompt_version TEXT NOT NULL DEFAULT 'v0.1',
    token_usage_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    FOREIGN KEY (email_id) REFERENCES emails(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class Database:
    """Thin SQLite wrapper for local-first storage."""

    def __init__(self, db_path: Path = DB_PATH) -> None:
        self.db_path = db_path

    def init(self) -> None:
        ensure_data_dir()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as conn:
            conn.executescript(SCHEMA_SQL)
            # Idempotent migration for v0.1 -> v0.1.1 (event_end_at)
            cols = {
                row["name"]
                for row in conn.execute("PRAGMA table_info(email_analyses)").fetchall()
            }
            if "event_end_at" not in cols:
                conn.execute("ALTER TABLE email_analyses ADD COLUMN event_end_at TEXT")
            now = utc_now_iso()
            defaults = {
                "ai_base_url": DEFAULT_AI_BASE_URL,
                "ai_api_key_encrypted": "",
                "ai_model": DEFAULT_AI_MODEL,
                "user_preference_prompt": DEFAULT_USER_PREFERENCE,
            }
            for k, v in defaults.items():
                conn.execute(
                    "INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)",
                    (k, v, now),
                )

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path, timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def get_settings(self) -> dict[str, str]:
        with self.connect() as conn:
            rows = conn.execute("SELECT key, value FROM settings").fetchall()
            return {row["key"]: row["value"] for row in rows}

    def set_setting(self, key: str, value: str) -> None:
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO settings (key, value, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                """,
                (key, value, utc_now_iso()),
            )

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
        now = utc_now_iso()
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO email_analyses (
                    email_id, category, summary, reason, event_time, event_end_at, event_location,
                    tags_json, model_used, prompt_version, token_usage_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(email_id) DO UPDATE SET
                    category = excluded.category,
                    summary = excluded.summary,
                    reason = excluded.reason,
                    event_time = excluded.event_time,
                    event_end_at = excluded.event_end_at,
                    event_location = excluded.event_location,
                    tags_json = excluded.tags_json,
                    model_used = excluded.model_used,
                    prompt_version = excluded.prompt_version,
                    token_usage_json = excluded.token_usage_json,
                    created_at = excluded.created_at
                """,
                (
                    email_id,
                    category,
                    summary,
                    reason,
                    event_time,
                    event_end_at,
                    event_location,
                    json.dumps(tags, ensure_ascii=False),
                    model_used,
                    prompt_version,
                    json.dumps(token_usage, ensure_ascii=False),
                    now,
                ),
            )
            conn.execute(
                "UPDATE emails SET analysis_status = 'done', analysis_error = NULL WHERE id = ?",
                (email_id,),
            )


db = Database()
