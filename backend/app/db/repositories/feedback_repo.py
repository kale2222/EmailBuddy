"""Repository for user category correction feedback logs (AI PM Badcase dataset)."""

from __future__ import annotations

from typing import Any

from app.db.database import Database, db, utc_now_iso


class FeedbackRepository:
    def __init__(self, database: Database = db) -> None:
        self.db = database

    def log_correction(
        self,
        *,
        email_id: int,
        original_category: str | None,
        corrected_category: str,
        model_used: str = "",
        prompt_version: str = "",
        note: str = "",
    ) -> int:
        with self.db.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO feedback_logs (
                    email_id, original_category, corrected_category,
                    model_used, prompt_version, note, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    email_id,
                    original_category,
                    corrected_category,
                    model_used,
                    prompt_version,
                    note.strip(),
                    utc_now_iso(),
                ),
            )
            return int(cur.lastrowid)

    def summary(self) -> dict[str, Any]:
        with self.db.connect() as conn:
            total = conn.execute("SELECT COUNT(*) FROM feedback_logs").fetchone()[0]
            pairs = conn.execute(
                """
                SELECT COALESCE(original_category, 'none') AS from_cat,
                       corrected_category AS to_cat,
                       COUNT(*) AS cnt
                FROM feedback_logs
                GROUP BY from_cat, to_cat
                ORDER BY cnt DESC
                """
            ).fetchall()
            recent = conn.execute(
                """
                SELECT f.id, f.email_id, f.original_category, f.corrected_category,
                       f.prompt_version, f.created_at, e.subject, a.name AS account_name
                FROM feedback_logs f
                JOIN emails e ON e.id = f.email_id
                JOIN accounts a ON a.id = e.account_id
                ORDER BY f.created_at DESC
                LIMIT 20
                """
            ).fetchall()

        return {
            "total_corrections": total,
            "confusion_pairs": [dict(r) for r in pairs],
            "recent": [dict(r) for r in recent],
        }
