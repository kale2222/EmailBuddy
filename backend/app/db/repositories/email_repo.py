"""Repository for emails and structured AI analyses."""

from __future__ import annotations

import json
import re
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any

from app.db.database import Database, db, utc_now_iso
from app.db.fts_tokenizer import sync_email_fts_row
from app.db.migrations import normalize_thread_subject
from app.providers.base import InlineImage, RawEmail
from app.providers.inline_images import normalize_cid, rewrite_cid_urls

CROSS_ACCOUNT_SECURITY_ALERT_RE = re.compile(
    r"^(?:[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\s*的\s*)?(重要安全提醒|安全提醒|critical\s+security\s+alert|security\s+alert)\s*$",
    re.IGNORECASE,
)


def _cross_account_alert_kind(subject: str) -> str | None:
    m = CROSS_ACCOUNT_SECURITY_ALERT_RE.match((subject or "").strip())
    if not m:
        return None
    kind = m.group(1).strip().lower()
    if "重要" in kind or "critical" in kind:
        return "critical_security_alert"
    return "security_alert"


def _parse_iso_ts(value: str) -> float | None:
    try:
        return datetime.fromisoformat((value or "").replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


# Sentinel distinguishing "snooze not touched" from an explicit null (clear).
_UNSET_SNOOZE = object()


def _normalize_snooze_ts(value: Any) -> str | None:
    """Normalize a snooze timestamp to UTC ISO so SQL string comparisons against
    utc_now_iso() stay correct; unparseable values are stored as-is."""
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return text
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=datetime.now().astimezone().tzinfo)
    return dt.astimezone(timezone.utc).isoformat()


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
            "snoozed_until": row["snoozed_until"] if "snoozed_until" in row.keys() else None,
            "has_attachments": bool(row["has_attachments"]) if "has_attachments" in row.keys() else False,
            "thread_key": row["thread_key"] if "thread_key" in row.keys() else "",
            "thread_count": int(row["thread_count"]) if "thread_count" in row.keys() and row["thread_count"] else 1,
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
                    "triage_source": row["triage_source"] if "triage_source" in row.keys() and row["triage_source"] else "llm",
                    "noise_type": row["noise_type"] if "noise_type" in row.keys() else None,
                    "event_subtype": row["event_subtype"] if "event_subtype" in row.keys() else None,
                    "relevance_score": row["relevance_score"] if "relevance_score" in row.keys() and row["relevance_score"] is not None else 3,
                    "confidence": float(row["confidence"]) if "confidence" in row.keys() and row["confidence"] is not None else 1.0,
                    "confidence_guard_triggered": bool(row["confidence_guard_triggered"]) if "confidence_guard_triggered" in row.keys() and row["confidence_guard_triggered"] else False,
                    "thread_status_update": row["thread_status_update"] if "thread_status_update" in row.keys() else None,
                    "matched_radar_ids": (
                        json.loads(row["matched_radar_ids_json"])
                        if "matched_radar_ids_json" in row.keys() and row["matched_radar_ids_json"]
                        else []
                    ),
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

    def list_uids_for_account(self, account_id: int) -> set[str]:
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT message_uid FROM emails WHERE account_id = ?", (account_id,)
            ).fetchall()
        return {str(r["message_uid"]) for r in rows}

    def insert_batch(self, account_id: int, raw_emails: list[RawEmail]) -> int:
        inserted = 0
        now = utc_now_iso()
        with self.db.connect() as conn:
            for mail in raw_emails:
                tkey = normalize_thread_subject(mail.subject)
                cur = conn.execute(
                    """
                    INSERT OR IGNORE INTO emails (
                        account_id, message_uid, message_id, subject, sender_name,
                        sender_email, received_at, snippet, body_text, body_html,
                        in_reply_to, references_header, list_unsubscribe, has_attachments,
                        thread_key, is_handled, is_starred, analysis_status, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'pending', ?)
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
                        tkey,
                        now,
                    ),
                )
                if cur.rowcount > 0:
                    inserted += 1
                    if cur.lastrowid:
                        new_email_id = int(cur.lastrowid)
                        sync_email_fts_row(conn, new_email_id)
                        if mail.inline_images:
                            self._insert_inline_images_conn(
                                conn, new_email_id, mail.inline_images, now
                            )
        return inserted

    @staticmethod
    def _insert_inline_images_conn(
        conn: sqlite3.Connection,
        email_id: int,
        images: list[InlineImage],
        now: str,
    ) -> int:
        saved = 0
        for img in images:
            cid = normalize_cid(img.content_id)
            if not cid or not img.data:
                continue
            cur = conn.execute(
                """
                INSERT OR REPLACE INTO email_inline_images (
                    email_id, content_id, content_type, filename, data, size_bytes, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    email_id,
                    cid,
                    img.content_type or "image/png",
                    (img.filename or "")[:255],
                    sqlite3.Binary(img.data),
                    len(img.data),
                    now,
                ),
            )
            if cur.rowcount > 0:
                saved += 1
        return saved

    def save_inline_images(self, email_id: int, images: list[InlineImage]) -> int:
        if not images:
            return 0
        now = utc_now_iso()
        with self.db.connect() as conn:
            return self._insert_inline_images_conn(conn, email_id, images, now)

    def get_inline_image(self, email_id: int, content_id: str) -> dict[str, Any] | None:
        cid = normalize_cid(content_id)
        if not cid:
            return None
        with self.db.connect() as conn:
            row = conn.execute(
                """
                SELECT content_id, content_type, filename, data, size_bytes
                FROM email_inline_images
                WHERE email_id = ? AND content_id = ?
                """,
                (email_id, cid),
            ).fetchone()
            if not row:
                row = conn.execute(
                    """
                    SELECT content_id, content_type, filename, data, size_bytes
                    FROM email_inline_images
                    WHERE email_id = ? AND lower(content_id) = lower(?)
                    """,
                    (email_id, cid),
                ).fetchone()
        if not row:
            return None
        return {
            "content_id": row["content_id"],
            "content_type": row["content_type"],
            "filename": row["filename"],
            "data": bytes(row["data"]),
            "size_bytes": int(row["size_bytes"] or 0),
        }

    def has_inline_images(self, email_id: int) -> bool:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT 1 FROM email_inline_images WHERE email_id = ? LIMIT 1",
                (email_id,),
            ).fetchone()
        return row is not None

    def get_email_sync_ref(self, email_id: int) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT id, account_id, message_uid FROM emails WHERE id = ?",
                (email_id,),
            ).fetchone()
        return dict(row) if row else None

    def list_emails(
        self,
        *,
        account_id: int | None = None,
        days: int | None = None,
        q: str | None = None,
        group_threads: bool = True,
        hide_handled: bool = False,
        only_starred: bool = False,
        exclude_noise: bool = False,
        only_snoozed: bool = False,
        include_snoozed: bool = False,
        limit: int = 250,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if account_id is not None:
            clauses.append("e.account_id = ?")
            params.append(account_id)
        if days is not None and days > 0:
            if days == 1:
                local_today = datetime.now().astimezone().replace(hour=0, minute=0, second=0, microsecond=0)
                cutoff = local_today.astimezone(timezone.utc).isoformat()
            else:
                cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
            clauses.append("e.received_at >= ?")
            params.append(cutoff)
        if q and q.strip():
            like = f"%{q.strip()}%"
            clauses.append(
                "(e.subject LIKE ? OR e.sender_name LIKE ? OR e.sender_email LIKE ? OR e.body_text LIKE ? OR COALESCE(ea.summary, '') LIKE ?)"
            )
            params.extend([like, like, like, like, like])
        if hide_handled:
            clauses.append("e.is_handled = 0")
        if only_starred:
            clauses.append("e.is_starred = 1")
        if exclude_noise:
            clauses.append("(ea.category IS NULL OR ea.category != 'noise')")
        if only_snoozed:
            clauses.append("(e.snoozed_until IS NOT NULL AND e.snoozed_until > ?)")
            params.append(utc_now_iso())
        elif not include_snoozed:
            # Actively snoozed emails stay hidden; once snoozed_until <= now they resurface.
            clauses.append("(e.snoozed_until IS NULL OR e.snoozed_until <= ?)")
            params.append(utc_now_iso())

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        fetch_limit = limit * 2 if group_threads else limit
        params.append(fetch_limit)

        with self.db.connect() as conn:
            rows = conn.execute(
                f"""
                SELECT e.*,
                       a.name AS account_name,
                       a.email AS account_email,
                       ea.category, ea.summary, ea.reason, ea.event_time, ea.event_end_at,
                       ea.event_location, ea.triage_source, ea.noise_type, ea.event_subtype,
                       ea.relevance_score, ea.confidence, ea.confidence_guard_triggered,
                       ea.thread_status_update, ea.matched_radar_ids_json, ea.tags_json, ea.model_used
                FROM emails e
                JOIN accounts a ON a.id = e.account_id
                LEFT JOIN email_analyses ea ON ea.email_id = e.id
                {where_sql}
                ORDER BY e.received_at DESC
                LIMIT ?
                """,
                params,
            ).fetchall()

        serialized = [self.serialize(r, include_body=False) for r in rows]
        if not group_threads or (q and q.strip()):
            return serialized[:limit]

        # Collapse multi-turn threads & same-event re-sends by (account_id, thread_key),
        # keeping the newest email as primary card.
        grouped: list[dict[str, Any]] = []
        seen_threads: dict[tuple[int, str], dict[str, Any]] = {}
        for item in serialized:
            tkey = (item.get("thread_key") or "").strip()
            if not tkey:
                grouped.append(item)
                continue
            key = (item["account_id"], tkey)
            if key not in seen_threads:
                item["thread_count"] = 1
                seen_threads[key] = item
                grouped.append(item)
            else:
                seen_threads[key]["thread_count"] += 1

        # P1: Collapse cross-mailbox duplicate Google security alerts arriving within ±10 minutes
        if account_id is None:
            deduped: list[dict[str, Any]] = []
            seen_alerts: list[tuple[str, float, dict[str, Any]]] = []
            for item in grouped:
                alert_kind = _cross_account_alert_kind(item.get("subject", ""))
                ts = _parse_iso_ts(item.get("received_at", "")) if alert_kind else None
                if alert_kind and ts is not None:
                    matched_primary: dict[str, Any] | None = None
                    for prev_kind, prev_ts, prev_item in seen_alerts:
                        if prev_kind == alert_kind and abs(prev_ts - ts) <= 600:
                            matched_primary = prev_item
                            break
                    if matched_primary is not None:
                        matched_primary["thread_count"] = int(matched_primary.get("thread_count") or 1) + 1
                        continue
                    seen_alerts.append((alert_kind, ts, item))
                deduped.append(item)
            grouped = deduped

        return grouped[:limit]

    def get_detail(self, email_id: int) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            row = conn.execute(
                """
                SELECT e.*,
                       a.name AS account_name,
                       a.email AS account_email,
                       ea.category, ea.summary, ea.reason, ea.event_time, ea.event_end_at,
                       ea.event_location, ea.triage_source, ea.noise_type, ea.event_subtype,
                       ea.relevance_score, ea.confidence, ea.confidence_guard_triggered,
                       ea.thread_status_update, ea.matched_radar_ids_json, ea.tags_json, ea.model_used
                FROM emails e
                JOIN accounts a ON a.id = e.account_id
                LEFT JOIN email_analyses ea ON ea.email_id = e.id
                WHERE e.id = ?
                """,
                (email_id,),
            ).fetchone()
            if not row:
                return None

            detail = self.serialize(row, include_body=True)
            if detail.get("body_html"):
                detail["body_html"] = rewrite_cid_urls(detail["body_html"], email_id)
            tkey = (row["thread_key"] or "").strip()
            history_rows = []
            if tkey:
                history_rows = conn.execute(
                    """
                    SELECT e.id, e.subject, e.sender_name, e.sender_email, e.received_at,
                           e.snippet, e.body_text, e.body_html
                    FROM emails e
                    WHERE e.account_id = ? AND e.thread_key = ? AND e.id != ?
                    ORDER BY e.received_at DESC
                    LIMIT 20
                    """,
                    (row["account_id"], tkey, email_id),
                ).fetchall()

        history_items: list[dict[str, Any]] = []
        for h in history_rows:
            item = dict(h)
            if item.get("body_html"):
                item["body_html"] = rewrite_cid_urls(item["body_html"], int(item["id"]))
            history_items.append(item)

        detail["thread_history"] = history_items
        detail["thread_count"] = 1 + len(history_items)
        return detail

    def list_unnotified_urgent(self, hours: int = 24) -> list[dict[str, Any]]:
        cutoff = (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat()
        with self.db.connect() as conn:
            rows = conn.execute(
                """
                SELECT e.id, e.subject, e.sender_name, e.received_at,
                       a.name AS account_name, ea.summary, ea.event_time
                FROM emails e
                JOIN accounts a ON a.id = e.account_id
                JOIN email_analyses ea ON ea.email_id = e.id
                WHERE ea.category = 'action_required'
                  AND e.is_handled = 0
                  AND e.notified_at IS NULL
                  AND e.received_at >= ?
                ORDER BY e.received_at DESC
                LIMIT 10
                """,
                (cutoff,),
            ).fetchall()
        return [dict(r) for r in rows]

    def mark_notified(self, email_ids: list[int]) -> int:
        if not email_ids:
            return 0
        now = utc_now_iso()
        placeholders = ",".join("?" for _ in email_ids)
        with self.db.connect() as conn:
            cur = conn.execute(
                f"UPDATE emails SET notified_at = ? WHERE id IN ({placeholders}) AND notified_at IS NULL",
                (now, *email_ids),
            )
        return cur.rowcount

    def update_state(
        self,
        email_id: int,
        *,
        is_handled: bool | None = None,
        is_starred: bool | None = None,
        snoozed_until: Any = _UNSET_SNOOZE,
        clear_snooze: bool = False,
    ) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            existing = conn.execute("SELECT * FROM emails WHERE id = ?", (email_id,)).fetchone()
            if not existing:
                return None
            next_handled = int(is_handled) if is_handled is not None else existing["is_handled"]
            next_starred = int(is_starred) if is_starred is not None else existing["is_starred"]
            if clear_snooze:
                next_snooze: str | None = None
            elif snoozed_until is not _UNSET_SNOOZE:
                next_snooze = _normalize_snooze_ts(snoozed_until)
            else:
                next_snooze = existing["snoozed_until"] if "snoozed_until" in existing.keys() else None
            conn.execute(
                "UPDATE emails SET is_handled = ?, is_starred = ?, snoozed_until = ? WHERE id = ?",
                (next_handled, next_starred, next_snooze, email_id),
            )
        return {
            "ok": True,
            "is_handled": bool(next_handled),
            "is_starred": bool(next_starred),
            "snoozed_until": next_snooze,
        }

    def batch_update_state(self, email_ids: list[int], *, is_handled: bool) -> int:
        """Batch sweep: mark many emails handled/unhandled at once. Returns rows updated."""
        if not email_ids:
            return 0
        placeholders = ",".join("?" for _ in email_ids)
        with self.db.connect() as conn:
            cur = conn.execute(
                f"UPDATE emails SET is_handled = ? WHERE id IN ({placeholders})",
                (int(is_handled), *email_ids),
            )
        return cur.rowcount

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
                   e.list_unsubscribe, e.thread_key, a.name AS account_name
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

    def get_prior_thread_summaries(
        self,
        *,
        email_id: int,
        thread_key: str,
        received_at: str,
        limit: int = 2,
    ) -> list[dict[str, Any]]:
        """Fetch up to `limit` earlier analyzed emails sharing the same thread_key."""
        tkey = (thread_key or "").strip()
        if not tkey:
            return []
        with self.db.connect() as conn:
            rows = conn.execute(
                """
                SELECT e.id, e.subject, e.received_at, ea.summary, ea.event_time, ea.category
                FROM emails e
                LEFT JOIN email_analyses ea ON ea.email_id = e.id
                WHERE e.thread_key = ?
                  AND e.id != ?
                  AND e.received_at < ?
                ORDER BY e.received_at DESC
                LIMIT ?
                """,
                (tkey, email_id, received_at, limit),
            ).fetchall()
        return [dict(r) for r in rows]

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
        triage_source: str = "llm",
        noise_type: str | None = None,
        event_subtype: str | None = None,
        relevance_score: int = 3,
        confidence: float = 1.0,
        confidence_guard_triggered: bool = False,
        thread_status_update: str | None = None,
        matched_radar_ids: list[int] | None = None,
    ) -> None:
        now = utc_now_iso()
        radar_ids_json = json.dumps([int(x) for x in (matched_radar_ids or [])], ensure_ascii=False)
        with self.db.connect() as conn:
            conn.execute(
                """
                INSERT INTO email_analyses (
                    email_id, category, summary, reason, event_time, event_end_at, event_location,
                    triage_source, noise_type, event_subtype, relevance_score,
                    confidence, confidence_guard_triggered, thread_status_update, matched_radar_ids_json,
                    tags_json, model_used, prompt_version, token_usage_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(email_id) DO UPDATE SET
                    category = excluded.category,
                    summary = excluded.summary,
                    reason = excluded.reason,
                    event_time = excluded.event_time,
                    event_end_at = excluded.event_end_at,
                    event_location = excluded.event_location,
                    triage_source = excluded.triage_source,
                    noise_type = excluded.noise_type,
                    event_subtype = excluded.event_subtype,
                    relevance_score = excluded.relevance_score,
                    confidence = excluded.confidence,
                    confidence_guard_triggered = excluded.confidence_guard_triggered,
                    thread_status_update = excluded.thread_status_update,
                    matched_radar_ids_json = excluded.matched_radar_ids_json,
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
                    triage_source,
                    noise_type,
                    event_subtype,
                    relevance_score,
                    float(confidence),
                    1 if confidence_guard_triggered else 0,
                    thread_status_update,
                    radar_ids_json,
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
            sync_email_fts_row(conn, email_id)

    def get_triage_stats(self) -> dict[str, Any]:
        """Compute hybrid triage savings, LLM token usage, and noise cluster breakdown."""
        with self.db.connect() as conn:
            rows = conn.execute(
                """
                SELECT category, triage_source, noise_type, token_usage_json
                FROM email_analyses
                """
            ).fetchall()

        total = len(rows)
        llm_count = 0
        rule_count = 0
        manual_count = 0
        rule_breakdown: dict[str, int] = {}
        noise_clusters: dict[str, int] = {"otp": 0, "promo": 0, "subscription": 0, "system": 0}
        total_tokens = 0
        llm_with_tokens = 0

        for r in rows:
            src = r["triage_source"] or "llm"
            if src.startswith("rule_"):
                rule_count += 1
                rule_breakdown[src] = rule_breakdown.get(src, 0) + 1
            elif src == "manual":
                manual_count += 1
            else:
                llm_count += 1

            if r["category"] == "noise":
                nt = r["noise_type"] or "system"
                noise_clusters[nt] = noise_clusters.get(nt, 0) + 1

            try:
                usage = json.loads(r["token_usage_json"] or "{}")
                t = int(usage.get("total_tokens") or 0)
                if t > 0:
                    total_tokens += t
                    llm_with_tokens += 1
            except (json.JSONDecodeError, ValueError, TypeError):
                pass

        avg_tokens = round(total_tokens / llm_with_tokens) if llm_with_tokens > 0 else 1200
        estimated_saved_tokens = rule_count * avg_tokens
        interception_rate = round((rule_count / total) * 100, 1) if total > 0 else 0.0
        # Reference cost estimate using DeepSeek-V3 blended rate (~¥0.002 / 1k tokens)
        est_cost_rmb = round((total_tokens / 1000) * 0.002, 4)
        est_saved_rmb = round((estimated_saved_tokens / 1000) * 0.002, 4)

        return {
            "total_analyzed": total,
            "llm_count": llm_count,
            "rule_intercepted_count": rule_count,
            "manual_count": manual_count,
            "interception_rate_pct": interception_rate,
            "rule_breakdown": rule_breakdown,
            "noise_clusters": noise_clusters,
            "total_llm_tokens": total_tokens,
            "avg_tokens_per_llm_email": avg_tokens,
            "estimated_saved_tokens": estimated_saved_tokens,
            "estimated_cost_rmb": est_cost_rmb,
            "estimated_saved_rmb": est_saved_rmb,
        }

    def apply_sender_rule_retroactively(
        self, *, match_value: str, rule_type: str, note: str = ""
    ) -> int:
        """Update existing emails from this sender/domain immediately when user adds a VIP/block rule.

        For VIP rules, preserve any existing LLM-extracted summary/event_time/event_end_at/location
        instead of overwriting them with raw subject text.
        """
        target = match_value.strip().lower()
        if not target:
            return 0
        with self.db.connect() as conn:
            base_select = """
                SELECT e.id, e.subject, e.sender_name, e.sender_email,
                       ea.email_id AS has_analysis,
                       ea.summary AS existing_summary,
                       ea.reason AS existing_reason,
                       ea.event_time AS existing_event_time,
                       ea.event_end_at AS existing_event_end_at,
                       ea.event_location AS existing_event_location,
                       ea.tags_json AS existing_tags_json,
                       ea.model_used AS existing_model_used,
                       ea.prompt_version AS existing_prompt_version,
                       ea.token_usage_json AS existing_token_usage_json,
                       ea.triage_source AS existing_triage_source
                FROM emails e
                LEFT JOIN email_analyses ea ON ea.email_id = e.id
            """
            if target.startswith("@"):
                rows = conn.execute(
                    f"{base_select} WHERE lower(e.sender_email) LIKE ?",
                    (f"%{target}",),
                ).fetchall()
            else:
                rows = conn.execute(
                    f"{base_select} WHERE lower(e.sender_email) = ? OR lower(e.sender_email) LIKE ?",
                    (target, f"%@{target}"),
                ).fetchall()

        updated = 0
        note_text = f"（{note}）" if note else ""
        for r in rows:
            if rule_type == "vip":
                if r["has_analysis"] is not None:
                    try:
                        prev_tags = json.loads(r["existing_tags_json"] or "[]")
                        if not isinstance(prev_tags, list):
                            prev_tags = []
                    except json.JSONDecodeError:
                        prev_tags = []
                    merged_tags = ["VIP发件人"] + [t for t in prev_tags if t != "VIP发件人"]
                    try:
                        prev_usage = json.loads(r["existing_token_usage_json"] or "{}")
                        if not isinstance(prev_usage, dict):
                            prev_usage = {}
                    except json.JSONDecodeError:
                        prev_usage = {}
                    prev_reason = (r["existing_reason"] or "").strip()
                    if prev_reason and not prev_reason.startswith("VIP"):
                        new_reason = f"VIP 保底{note_text} · {prev_reason}"
                    else:
                        new_reason = prev_reason or f"命中 VIP 名单{note_text}"
                    prev_src = r["existing_triage_source"] or "llm"
                    new_src = "rule_vip" if prev_src.startswith("rule_") else "llm_vip"
                    self.upsert_analysis(
                        email_id=r["id"],
                        category="action_required",
                        summary=r["existing_summary"]
                        or r["subject"][:90]
                        or f"VIP 发件人：{r['sender_name'] or r['sender_email']}",
                        reason=new_reason,
                        event_time=r["existing_event_time"],
                        event_end_at=r["existing_event_end_at"],
                        event_location=r["existing_event_location"],
                        tags=merged_tags[:4],
                        model_used=r["existing_model_used"] or "local-rule",
                        prompt_version=r["existing_prompt_version"] or "rule-v0.3",
                        token_usage=prev_usage,
                        triage_source=new_src,
                        noise_type=None,
                        relevance_score=5,
                    )
                else:
                    self.upsert_analysis(
                        email_id=r["id"],
                        category="action_required",
                        summary=r["subject"][:90] or f"VIP 发件人：{r['sender_name'] or r['sender_email']}",
                        reason=f"命中 VIP 名单{note_text}（等待 AI 补充摘要与时间）",
                        event_time=None,
                        event_end_at=None,
                        event_location=None,
                        tags=["VIP发件人"],
                        model_used="local-rule",
                        prompt_version="rule-v0.3",
                        token_usage={},
                        triage_source="rule_vip",
                        noise_type=None,
                        relevance_score=5,
                    )
            else:
                self.upsert_analysis(
                    email_id=r["id"],
                    category="noise",
                    summary=r["subject"][:90] or f"已屏蔽发件人：{r['sender_email']}",
                    reason=f"命中屏蔽名单{note_text}（0 Token 拦截）",
                    event_time=None,
                    event_end_at=None,
                    event_location=None,
                    tags=["已屏蔽"],
                    model_used="local-rule",
                    prompt_version="rule-v0.3",
                    token_usage={},
                    triage_source="rule_block",
                    noise_type="promo",
                    relevance_score=1,
                )
            updated += 1
        return updated

    def mark_analysis_failed(self, email_id: int, error: str) -> None:
        with self.db.connect() as conn:
            conn.execute(
                "UPDATE emails SET analysis_status = 'failed', analysis_error = ? WHERE id = ?",
                (error[:300], email_id),
            )
