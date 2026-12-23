"""Repository for cached pre-meeting / pre-event prep cards (v3.0a, zero side effects on mail)."""

from __future__ import annotations

import json
import sqlite3
from typing import Any

from app.db.database import Database, db, utc_now_iso


class PrepCardRepository:
    def __init__(self, database: Database = db) -> None:
        self.db = database

    @staticmethod
    def serialize(row: sqlite3.Row) -> dict[str, Any]:
        try:
            checklist = json.loads(row["checklist_json"] or "[]")
            if not isinstance(checklist, list):
                checklist = []
        except json.JSONDecodeError:
            checklist = []
        return {
            "email_id": row["email_id"],
            "source_hash": row["source_hash"],
            "event_title": row["event_title"],
            "event_time": row["event_time"],
            "event_end_at": row["event_end_at"],
            "location": row["location"],
            "meeting_url": row["meeting_url"],
            "meeting_platform": row["meeting_platform"],
            "meeting_code": row["meeting_code"],
            "checklist": [str(x) for x in checklist],
            "context_summary": row["context_summary"],
            "related_count": int(row["related_count"] or 0),
            "dismissed_at": row["dismissed_at"],
            "generated_at": row["generated_at"],
        }

    def get_by_email_id(self, email_id: int) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM prep_cards WHERE email_id = ?", (email_id,)
            ).fetchone()
        return self.serialize(row) if row else None

    def upsert(
        self,
        *,
        email_id: int,
        source_hash: str,
        event_title: str,
        event_time: str | None,
        event_end_at: str | None,
        location: str | None,
        meeting_url: str | None,
        meeting_platform: str | None,
        meeting_code: str | None,
        checklist: list[str],
        context_summary: str,
        related_count: int,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        with self.db.connect() as conn:
            # dismissed_at is intentionally preserved: a dismissed card stays hidden
            # even if its source content changes later.
            conn.execute(
                """
                INSERT INTO prep_cards (
                    email_id, source_hash, event_title, event_time, event_end_at,
                    location, meeting_url, meeting_platform, meeting_code,
                    checklist_json, context_summary, related_count, generated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(email_id) DO UPDATE SET
                    source_hash = excluded.source_hash,
                    event_title = excluded.event_title,
                    event_time = excluded.event_time,
                    event_end_at = excluded.event_end_at,
                    location = excluded.location,
                    meeting_url = excluded.meeting_url,
                    meeting_platform = excluded.meeting_platform,
                    meeting_code = excluded.meeting_code,
                    checklist_json = excluded.checklist_json,
                    context_summary = excluded.context_summary,
                    related_count = excluded.related_count,
                    generated_at = excluded.generated_at
                """,
                (
                    email_id,
                    source_hash,
                    event_title,
                    event_time,
                    event_end_at,
                    location,
                    meeting_url,
                    meeting_platform,
                    meeting_code,
                    json.dumps(checklist, ensure_ascii=False),
                    context_summary,
                    int(related_count),
                    now,
                ),
            )
            row = conn.execute(
                "SELECT * FROM prep_cards WHERE email_id = ?", (email_id,)
            ).fetchone()
        return self.serialize(row)

    def dismiss(self, email_id: int) -> bool:
        now = utc_now_iso()
        with self.db.connect() as conn:
            cur = conn.execute(
                "UPDATE prep_cards SET dismissed_at = ? WHERE email_id = ?",
                (now, email_id),
            )
            if cur.rowcount == 0:
                # Record dismissal even before a card was ever built, so the
                # candidate scanner skips this email permanently.
                exists = conn.execute(
                    "SELECT 1 FROM emails WHERE id = ?", (email_id,)
                ).fetchone()
                if not exists:
                    return False
                conn.execute(
                    """
                    INSERT INTO prep_cards (email_id, dismissed_at, generated_at)
                    VALUES (?, ?, ?)
                    """,
                    (email_id, now, now),
                )
        return True

    def undismiss(self, email_id: int) -> bool:
        with self.db.connect() as conn:
            cur = conn.execute(
                "UPDATE prep_cards SET dismissed_at = NULL WHERE email_id = ?",
                (email_id,),
            )
        return cur.rowcount > 0