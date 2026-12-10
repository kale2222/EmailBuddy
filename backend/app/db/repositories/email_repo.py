"""Repository for emails and structured AI analyses."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any

from app.db.database import Database, db, utc_now_iso
from app.providers.base import RawEmail


class EmailRepository:
    def __init__(self, database: Database = db) -> None:
        self.db = database

    @staticmethod
    def serialize(row: sqlite3.Row, include_body: bool = False) -> dict[str, Any]:
        tags: list[str] = []
        if row["tags_json"]:
            try:
                tags = json.loads(row["tags_json"])
            except json.JSONDecodeError:
                tags = []

        item: dict[str, Any] = {
            "id": row["id"],
            "account_id": row["account_id"],
            "account_name": row["account_name"],
            "account_email": row["account_email"],
            "subject": row["subject"],
            "sender_name": row["sender_name"],
            "sender_email": row["sender_email"],
            "received_at": row["received_at"],
            "snippet": row["snippet"],
            "is_handled": bool(row["is_handled"]),
            "is_starred": bool(row["is_starred"]),
            "has_attachments": bool(row["has_attachments"]) if "has_attachments" in row.keys() else False,
            "analysis_status": row["analysis_status"],
            "analysis_error": row["analysis_error"],
            "analysis": (
                {
                    "category": row["category"],
                    "summary": row["summary"],
                    "reason": row["reason"],
                    "event_time": row["event_time"],
                    "event_end_at": row["event_end_at"],
                    "event_location": row["event_location"],
                    "tags": tags,
                    "model_used": row["model_used"],
                }
                if row["category"]
                else None
            ),
        }
        if include_body:
            item["body_text"] = row["body_text"]
            item["body_html"] = row["body_html"]
        return item

    def insert_batch(self, account_id: int, raw_emails: list[RawEmail]) -> int:
        inserted = 0
        now = utc_now_iso()
        with self.db.connect() as conn:
            for mail in raw_emails:
                cur = conn.execute(
                    """
                    INSERT OR IGNORE INTO emails (
                        account_id, message_uid, message_id, subject, sender_name,
                        sender_email, received_at, snippet, body_text, body_html,
                        in_reply_to, references_header, list_unsubscribe, has_attachments,
                        is_handled, is_starred, analysis_status, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'pending', ?)
                    """,
                    (
                        account_id,
                        mail.uid,
                        mail.message_id,
                        mail.subject,
                        mail.sender_name,
                        mail.sender_email,
                        mail.received_at.isoformat(),
                        mail.snippet,
                        mail.body_text,
                        mail.body_html,
                        mail.in_reply_to,
                        mail.references_header,
                        mail.list_unsubscribe,
                        1 if mail.has_attachments else 0,
                        now,
                    ),
                )
                if cur.rowcount > 0:
                    inserted += 1
        return inserted

    def list_emails(
        self,
        *,
        account_id: int | None = None,
        days: int | None = None,
        hide_handled: bool = False,
        only_starred: bool = False,
        exclude_noise: bool = False,
        limit: int = 250,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if account_id is not None:
            clauses.append("e.account_id = ?")
            params.append(account_id)
        if days is not None and days > 0:
            if days == 1:
                # Local start of today so "今天" matches the user's calendar day
                local_today = datetime.now().astimezone().replace(hour=0, minute=0, second=0, microsecond=0)
                cutoff = local_today.astimezone(timezone.utc).isoformat()
            else:
                cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
            clauses.append("e.received_at >= ?")
            params.append(cutoff)
        if hide_handled:
            clauses.append("e.is_handled = 0")
        if only_starred:
            clauses.append("e.is_starred = 1")
        if exclude_noise:
            clauses.append("(ea.category IS NULL OR ea.category != 'noise')")

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        params.append(limit)

        with self.db.connect() as conn:
            rows = conn.execute(
                f"""
                SELECT e.*,
                       a.name AS account_name,
                       a.email AS account_email,
                       ea.category, ea.summary, ea.reason, ea.event_time, ea.event_end_at,
                       ea.event_location, ea.tags_json, ea.model_used
                FROM emails e
                JOIN accounts a ON a.id = e.account_id
                LEFT JOIN email_analyses ea ON ea.email_id = e.id
                {where_sql}
                ORDER BY e.received_at DESC
                LIMIT ?
                """,
                params,
            ).fetchall()
        return [self.serialize(r, include_body=False) for r in rows]

    def get_detail(self, email_id: int) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            row = conn.execute(
                """
                SELECT e.*,
                       a.name AS account_name,
                       a.email AS account_email,
                       ea.category, ea.summary, ea.reason, ea.event_time, ea.event_end_at,
                       ea.event_location, ea.tags_json, ea.model_used
                FROM emails e
                JOIN accounts a ON a.id = e.account_id
                LEFT JOIN email_analyses ea ON ea.email_id = e.id
                WHERE e.id = ?
                """,
                (email_id,),
            ).fetchone()
        return self.serialize(row, include_body=True) if row else None

    def update_state(
        self, email_id: int, *, is_handled: bool | None = None, is_starred: bool | None = None
    ) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            existing = conn.execute("SELECT * FROM emails WHERE id = ?", (email_id,)).fetchone()
            if not existing:
                return None
            next_handled = int(is_handled) if is_handled is not None else existing["is_handled"]
            next_starred = int(is_starred) if is_starred is not None else existing["is_starred"]
            conn.execute(
                "UPDATE emails SET is_handled = ?, is_starred = ? WHERE id = ?",
                (next_handled, next_starred, email_id),
            )
        return {"ok": True, "is_handled": bool(next_handled), "is_starred": bool(next_starred)}

    def list_for_analysis(
        self,
        *,
        include_failed: bool = False,
        force_all: bool = False,
        days: int | None = None,
        limit: int | None = None,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []

        if not force_all:
            statuses = ("pending", "failed") if include_failed else ("pending",)
            placeholders = ",".join("?" for _ in statuses)
            clauses.append(f"e.analysis_status IN ({placeholders})")
            params.extend(statuses)

        if days is not None and days > 0:
            cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
            clauses.append("e.received_at >= ?")
            params.append(cutoff)

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        sql = f"""
            SELECT e.id, e.subject, e.sender_name, e.sender_email, e.received_at, e.body_text,
                   a.name AS account_name
            FROM emails e
            JOIN accounts a ON a.id = e.account_id
            {where_sql}
            ORDER BY e.received_at DESC
        """
        if limit is not None and limit > 0:
            sql += " LIMIT ?"
            params.append(limit)

        with self.db.connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        return [dict(r) for r in rows]

    def override_category(
        self, email_id: int, corrected_category: str
    ) -> dict[str, Any] | None:
        """Manually override an email's category and return prior analysis metadata for feedback logging."""
        now = utc_now_iso()
        with self.db.connect() as conn:
            email_row = conn.execute(
                "SELECT id, subject FROM emails WHERE id = ?", (email_id,)
            ).fetchone()
            if not email_row:
                return None

            existing = conn.execute(
                "SELECT category, model_used, prompt_version FROM email_analyses WHERE email_id = ?",
                (email_id,),
            ).fetchone()

            if existing:
                original_category = existing["category"]
                model_used = existing["model_used"] or ""
                prompt_version = existing["prompt_version"] or ""
                conn.execute(
                    """
                    UPDATE email_analyses
                    SET category = ?, reason = '用户手动纠偏'
                    WHERE email_id = ?
                    """,
                    (corrected_category, email_id),
                )
            else:
                original_category = None
                model_used = ""
                prompt_version = ""
                conn.execute(
                    """
                    INSERT INTO email_analyses (
                        email_id, category, summary, reason, tags_json,
                        model_used, prompt_version, token_usage_json, created_at
                    ) VALUES (?, ?, ?, '用户手动分类', '[]', 'manual', 'manual', '{}', ?)
                    """,
                    (email_id, corrected_category, email_row["subject"][:100], now),
                )
                conn.execute(
                    "UPDATE emails SET analysis_status = 'done', analysis_error = NULL WHERE id = ?",
                    (email_id,),
                )

        return {
            "original_category": original_category,
            "corrected_category": corrected_category,
            "model_used": model_used,
            "prompt_version": prompt_version,
        }

    def upsert_analysis(
        self,
        *,
        email_id: int,
        category: str,
        summary: str,
        reason: str,
        event_time: str | None,
        event_end_at: str | None,
        event_location: str | None,
        tags: list[str],
        model_used: str,
        prompt_version: str,
        token_usage: dict[str, Any],
    ) -> None:
        now = utc_now_iso()
        with self.db.connect() as conn:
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

    def mark_analysis_failed(self, email_id: int, error: str) -> None:
        with self.db.connect() as conn:
            conn.execute(
                "UPDATE emails SET analysis_status = 'failed', analysis_error = ? WHERE id = ?",
                (error[:300], email_id),
            )
