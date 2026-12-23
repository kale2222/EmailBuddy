"""Repository for the Ghostwriter sent-email corpus and the persisted user StyleDNA."""

from __future__ import annotations

import json
import re
import sqlite3
from typing import Any

from app.db.database import Database, db, utc_now_iso
from app.db.repositories.settings_repo import SettingsRepository

STYLE_DNA_SETTING_KEY = "user_style_dna_json"
MAX_EXAMPLE_BODY_CHARS = 900
MAX_RECENT_BODY_CHARS = 600
MIN_SUBSTANTIVE_BODY_CHARS = 20

_TOPIC_TOKEN_RE = re.compile(r"[\u4e00-\u9fff]{2,}|[A-Za-z0-9_]{3,}")


def _topic_keywords(topic: str) -> list[str]:
    seen: list[str] = []
    for token in _TOPIC_TOKEN_RE.findall((topic or "").lower()):
        if token not in seen:
            seen.append(token)
        if len(seen) >= 5:
            break
    return seen


def _normalize_emails(value: Any) -> list[str]:
    if isinstance(value, str):
        raw_items = re.split(r"[,;]", value)
    else:
        raw_items = list(value or [])
    return [str(item).strip().lower() for item in raw_items if str(item).strip()]


class StyleRepository:
    """Read/write access to `sent_emails` and the `user_style_dna_json` setting."""

    def __init__(self, database: Database = db) -> None:
        self.db = database

    # ------------------------------------------------------------------ corpus

    def upsert_sent_batch(self, account_id: int, items: list[dict[str, Any]]) -> int:
        """Insert or refresh sent emails for one account; returns the number of rows written."""
        if not items:
            return 0

        now = utc_now_iso()
        written = 0
        with self.db.connect() as conn:
            for item in items:
                message_uid = str(item.get("message_uid") or "").strip()
                if not message_uid:
                    continue

                to_emails = _normalize_emails(item.get("to_emails"))
                to_domains = sorted(
                    {addr.split("@", 1)[1] for addr in to_emails if "@" in addr}
                )
                sent_at = item.get("sent_at")
                sent_at_iso = (
                    sent_at.isoformat() if hasattr(sent_at, "isoformat") else str(sent_at or now)
                )

                conn.execute(
                    """
                    INSERT INTO sent_emails (
                        account_id, message_uid, to_emails, to_domains, subject,
                        body_clean, language, sent_at, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(account_id, message_uid) DO UPDATE SET
                        to_emails = excluded.to_emails,
                        to_domains = excluded.to_domains,
                        subject = excluded.subject,
                        body_clean = excluded.body_clean,
                        language = excluded.language,
                        sent_at = excluded.sent_at
                    """,
                    (
                        account_id,
                        message_uid,
                        ", ".join(to_emails),
                        ", ".join(to_domains),
                        str(item.get("subject") or "").strip(),
                        str(item.get("body_clean") or "").strip(),
                        str(item.get("language") or "zh").strip() or "zh",
                        sent_at_iso,
                        now,
                    ),
                )
                written += 1
        return written

    def count_sent_emails(self) -> int:
        with self.db.connect() as conn:
            row = conn.execute("SELECT COUNT(*) AS total FROM sent_emails").fetchone()
        return int(row["total"] or 0)

    def list_recent_sent(self, limit: int = 50) -> list[dict[str, Any]]:
        cap = max(1, min(int(limit or 50), 200))
        with self.db.connect() as conn:
            rows = conn.execute(
                """
                SELECT id, account_id, message_uid, to_emails, to_domains, subject,
                       body_clean, language, sent_at
                FROM sent_emails
                ORDER BY sent_at DESC, id DESC
                LIMIT ?
                """,
                (cap,),
            ).fetchall()
        return [
            {
                "id": row["id"],
                "account_id": row["account_id"],
                "message_uid": row["message_uid"],
                "to_emails": row["to_emails"],
                "to_domains": row["to_domains"],
                "subject": row["subject"],
                "body_clean": (row["body_clean"] or "")[:MAX_RECENT_BODY_CHARS],
                "language": row["language"],
                "sent_at": row["sent_at"],
            }
            for row in rows
        ]

    # --------------------------------------------------------------- style DNA

    def get_style_dna(self) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT value FROM settings WHERE key = ?", (STYLE_DNA_SETTING_KEY,)
            ).fetchone()
        raw = (row["value"] if row else "") or ""
        if not raw.strip():
            return None
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            return None
        return parsed if isinstance(parsed, dict) else None

    def save_style_dna(self, dna: dict[str, Any]) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "zh_tone": str(dna.get("zh_tone") or ""),
            "en_tone": str(dna.get("en_tone") or ""),
            "greetings": [str(g) for g in (dna.get("greetings") or [])],
            "sign_offs": [str(s) for s in (dna.get("sign_offs") or [])],
            "habits": [str(h) for h in (dna.get("habits") or [])],
            "sample_count": int(dna.get("sample_count") or 0),
            "updated_at": utc_now_iso(),
        }
        SettingsRepository(self.db).set_value(
            STYLE_DNA_SETTING_KEY, json.dumps(payload, ensure_ascii=False)
        )
        return payload

    # -------------------------------------------------------------- retrieval

    @staticmethod
    def _example(row: sqlite3.Row, match_reason: str) -> dict[str, Any]:
        return {
            "to_emails": row["to_emails"],
            "subject": row["subject"],
            "body_clean": (row["body_clean"] or "")[:MAX_EXAMPLE_BODY_CHARS],
            "language": row["language"],
            "sent_at": row["sent_at"],
            "match_reason": match_reason,
        }

    def find_style_examples(
        self,
        *,
        to_email: str = "",
        language: str = "",
        topic: str = "",
        limit: int = 3,
    ) -> list[dict[str, Any]]:
        """Return the most relevant user-authored sent emails, best match first.

        Priority: exact same recipient > same recipient domain > same language & topic keywords
        (or simply the most recent substantive sent emails).
        """
        cap = max(1, min(int(limit or 3), 10))
        needle = (to_email or "").strip().lower()
        domain = needle.split("@", 1)[1] if "@" in needle else ""

        examples: list[dict[str, Any]] = []
        seen_ids: set[int] = set()

        def _collect(conn: sqlite3.Connection, sql: str, params: list[Any], reason: str) -> None:
            if len(examples) >= cap:
                return
            for row in conn.execute(sql, params).fetchall():
                if len(examples) >= cap:
                    break
                if row["id"] in seen_ids:
                    continue
                seen_ids.add(row["id"])
                examples.append(self._example(row, reason))

        with self.db.connect() as conn:
            base_select = (
                "SELECT id, to_emails, to_domains, subject, body_clean, language, sent_at "
                "FROM sent_emails"
            )

            if needle:
                _collect(
                    conn,
                    f"{base_select} WHERE lower(to_emails) LIKE ? ORDER BY sent_at DESC, id DESC LIMIT ?",
                    [f"%{needle}%", cap],
                    "same_recipient",
                )

            if domain and len(examples) < cap:
                _collect(
                    conn,
                    f"{base_select} WHERE lower(to_domains) LIKE ? ORDER BY sent_at DESC, id DESC LIMIT ?",
                    [f"%{domain}%", cap],
                    "same_domain",
                )

            if len(examples) < cap:
                clauses = ["length(body_clean) >= ?"]
                params: list[Any] = [MIN_SUBSTANTIVE_BODY_CHARS]
                if (language or "").strip():
                    clauses.append("language = ?")
                    params.append(language.strip())

                keywords = _topic_keywords(topic)
                if keywords:
                    ors = " OR ".join(
                        "(lower(subject) LIKE ? OR lower(body_clean) LIKE ?)" for _ in keywords
                    )
                    clauses.append(f"({ors})")
                    for kw in keywords:
                        params.extend([f"%{kw}%", f"%{kw}%"])

                if seen_ids:
                    placeholders = ",".join("?" for _ in seen_ids)
                    clauses.append(f"id NOT IN ({placeholders})")
                    params.extend(sorted(seen_ids))

                params.append(cap - len(examples))
                _collect(
                    conn,
                    f"{base_select} WHERE {' AND '.join(clauses)} ORDER BY sent_at DESC, id DESC LIMIT ?",
                    params,
                    "similar_style",
                )

        return examples
