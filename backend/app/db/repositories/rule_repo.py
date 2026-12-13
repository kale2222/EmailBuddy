"""Repository for VIP and blocked sender/domain rules."""

from __future__ import annotations

import sqlite3
from typing import Any, Literal

from app.db.database import Database, db, utc_now_iso

RuleType = Literal["vip", "block"]


class RuleRepository:
    def __init__(self, database: Database = db) -> None:
        self.db = database

    @staticmethod
    def serialize(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "rule_type": row["rule_type"],
            "match_value": row["match_value"],
            "note": row["note"],
            "created_at": row["created_at"],
        }

    def list_all(self) -> list[dict[str, Any]]:
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM rules ORDER BY rule_type DESC, created_at DESC"
            ).fetchall()
        return [self.serialize(r) for r in rows]

    def upsert(self, *, rule_type: RuleType, match_value: str, note: str = "") -> dict[str, Any]:
        normalized = match_value.strip().lower()
        now = utc_now_iso()
        with self.db.connect() as conn:
            # Remove opposite rule for same sender/domain so VIP and block never conflict
            opposite = "block" if rule_type == "vip" else "vip"
            conn.execute(
                "DELETE FROM rules WHERE rule_type = ? AND match_value = ?",
                (opposite, normalized),
            )
            conn.execute(
                """
                INSERT INTO rules (rule_type, match_value, note, created_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(rule_type, match_value) DO UPDATE SET
                    note = CASE WHEN excluded.note != '' THEN excluded.note ELSE rules.note END
                """,
                (rule_type, normalized, note.strip(), now),
            )
            row = conn.execute(
                "SELECT * FROM rules WHERE rule_type = ? AND match_value = ?",
                (rule_type, normalized),
            ).fetchone()
        return self.serialize(row)

    def delete(self, rule_id: int) -> bool:
        with self.db.connect() as conn:
            cur = conn.execute("DELETE FROM rules WHERE id = ?", (rule_id,))
        return cur.rowcount > 0
