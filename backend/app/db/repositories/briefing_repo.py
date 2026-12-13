"""Repository for cached structured AI briefings."""

from __future__ import annotations

import json
import sqlite3
from typing import Any

from app.db.database import Database, db, utc_now_iso


class BriefingRepository:
    def __init__(self, database: Database = db) -> None:
        self.db = database

    @staticmethod
    def _loads(raw: str) -> list[dict[str, Any]]:
        try:
            data = json.loads(raw or "[]")
            return data if isinstance(data, list) else []
        except json.JSONDecodeError:
            return []

    @classmethod
    def serialize(cls, row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "scope": row["scope"],
            "account_scope": row["account_scope"],
            "headline": row["headline"],
            "highlights": cls._loads(row["highlights_json"]),
            "upcoming_events": cls._loads(row["upcoming_events_json"]),
            "upcoming_deadlines": cls._loads(row["upcoming_deadlines_json"]),
            "source_email_count": row["source_email_count"],
            "model_used": row["model_used"],
            "generated_at": row["generated_at"],
        }

    def get(self, scope: str, account_scope: str = "all") -> dict[str, Any] | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM briefings WHERE scope = ? AND account_scope = ?",
                (scope, account_scope),
            ).fetchone()
        return self.serialize(row) if row else None

    def upsert(
        self,
        *,
        scope: str,
        account_scope: str,
        headline: str,
        highlights: list[dict[str, Any]],
        upcoming_events: list[dict[str, Any]],
        upcoming_deadlines: list[dict[str, Any]],
        source_email_count: int,
        model_used: str,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        with self.db.connect() as conn:
            conn.execute(
                """
                INSERT INTO briefings (
                    scope, account_scope, headline, highlights_json,
                    upcoming_events_json, upcoming_deadlines_json,
                    source_email_count, model_used, generated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(scope, account_scope) DO UPDATE SET
                    headline = excluded.headline,
                    highlights_json = excluded.highlights_json,
                    upcoming_events_json = excluded.upcoming_events_json,
                    upcoming_deadlines_json = excluded.upcoming_deadlines_json,
                    source_email_count = excluded.source_email_count,
                    model_used = excluded.model_used,
                    generated_at = excluded.generated_at
                """,
                (
                    scope,
                    account_scope,
                    headline,
                    json.dumps(highlights, ensure_ascii=False),
                    json.dumps(upcoming_events, ensure_ascii=False),
                    json.dumps(upcoming_deadlines, ensure_ascii=False),
                    source_email_count,
                    model_used,
                    now,
                ),
            )
            row = conn.execute(
                "SELECT * FROM briefings WHERE scope = ? AND account_scope = ?",
                (scope, account_scope),
            ).fetchone()
        return self.serialize(row)
