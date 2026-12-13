"""Repository for mailbox accounts."""

from __future__ import annotations

import sqlite3
from typing import Any

from app.db.database import Database, db, utc_now_iso


class AccountRepository:
    def __init__(self, database: Database = db) -> None:
        self.db = database

    @staticmethod
    def serialize(row: sqlite3.Row, email_count: int | None = None) -> dict[str, Any]:
        data = {
            "id": row["id"],
            "name": row["name"],
            "email": row["email"],
            "provider_type": row["provider_type"],
            "imap_host": row["imap_host"],
            "imap_port": row["imap_port"],
            "use_ssl": bool(row["use_ssl"]),
            "enabled": bool(row["enabled"]),
            "last_sync_at": row["last_sync_at"],
            "created_at": row["created_at"],
        }
        if email_count is not None:
            data["email_count"] = email_count
        elif "email_count" in row.keys():
            data["email_count"] = row["email_count"]
        return data

    def list_all_with_counts(self) -> list[dict[str, Any]]:
        with self.db.connect() as conn:
            rows = conn.execute(
                """
                SELECT a.*, COUNT(e.id) AS email_count
                FROM accounts a
                LEFT JOIN emails e ON e.account_id = a.id
                GROUP BY a.id
                ORDER BY a.id ASC
                """
            ).fetchall()
        return [self.serialize(r) for r in rows]

    def list_enabled(self, account_id: int | None = None) -> list[dict[str, Any]]:
        with self.db.connect() as conn:
            if account_id is not None:
                rows = conn.execute(
                    "SELECT * FROM accounts WHERE id = ? AND enabled = 1", (account_id,)
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM accounts WHERE enabled = 1 ORDER BY id ASC"
                ).fetchall()
        return [dict(r) for r in rows]

    def get_raw(self, account_id: int) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM accounts WHERE id = ?", (account_id,)).fetchone()
        return dict(row) if row else None

    def create(
        self,
        *,
        name: str,
        email: str,
        imap_host: str,
        imap_port: int,
        use_ssl: bool,
        encrypted_password: str,
        provider_type: str = "imap",
    ) -> dict[str, Any]:
        now = utc_now_iso()
        with self.db.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO accounts (
                    name, email, provider_type, imap_host, imap_port,
                    use_ssl, encrypted_password, enabled, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
                """,
                (
                    name.strip(),
                    email.strip().lower(),
                    provider_type,
                    imap_host.strip(),
                    imap_port,
                    1 if use_ssl else 0,
                    encrypted_password,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM accounts WHERE id = ?", (cur.lastrowid,)).fetchone()
        return self.serialize(row, email_count=0)

    def upsert_gmail_oauth(
        self, *, name: str, email: str, encrypted_token_json: str
    ) -> dict[str, Any]:
        normalized_email = email.strip().lower()
        now = utc_now_iso()
        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT id FROM accounts WHERE email = ?", (normalized_email,)
            ).fetchone()
            if existing:
                conn.execute(
                    """
                    UPDATE accounts
                    SET name = ?, provider_type = 'gmail_oauth', imap_host = 'gmail.googleapis.com',
                        imap_port = 443, use_ssl = 1, encrypted_password = ?, enabled = 1
                    WHERE id = ?
                    """,
                    (name.strip() or "Gmail", encrypted_token_json, existing["id"]),
                )
                acc_id = existing["id"]
            else:
                cur = conn.execute(
                    """
                    INSERT INTO accounts (
                        name, email, provider_type, imap_host, imap_port,
                        use_ssl, encrypted_password, enabled, created_at
                    ) VALUES (?, ?, 'gmail_oauth', 'gmail.googleapis.com', 443, 1, ?, 1, ?)
                    """,
                    (name.strip() or "Gmail", normalized_email, encrypted_token_json, now),
                )
                acc_id = cur.lastrowid

            row = conn.execute(
                """
                SELECT a.*, COUNT(e.id) AS email_count
                FROM accounts a
                LEFT JOIN emails e ON e.account_id = a.id
                WHERE a.id = ?
                GROUP BY a.id
                """,
                (acc_id,),
            ).fetchone()
        return self.serialize(row)

    def update(
        self,
        account_id: int,
        *,
        name: str | None = None,
        imap_host: str | None = None,
        imap_port: int | None = None,
        use_ssl: bool | None = None,
        enabled: bool | None = None,
        encrypted_password: str | None = None,
    ) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            existing = conn.execute("SELECT * FROM accounts WHERE id = ?", (account_id,)).fetchone()
            if not existing:
                return None

            conn.execute(
                """
                UPDATE accounts
                SET name = ?, imap_host = ?, imap_port = ?, use_ssl = ?, enabled = ?, encrypted_password = ?
                WHERE id = ?
                """,
                (
                    name.strip() if name is not None else existing["name"],
                    imap_host.strip() if imap_host is not None else existing["imap_host"],
                    imap_port if imap_port is not None else existing["imap_port"],
                    int(use_ssl) if use_ssl is not None else existing["use_ssl"],
                    int(enabled) if enabled is not None else existing["enabled"],
                    encrypted_password if encrypted_password is not None else existing["encrypted_password"],
                    account_id,
                ),
            )
            row = conn.execute(
                """
                SELECT a.*, COUNT(e.id) AS email_count
                FROM accounts a
                LEFT JOIN emails e ON e.account_id = a.id
                WHERE a.id = ?
                GROUP BY a.id
                """,
                (account_id,),
            ).fetchone()
        return self.serialize(row)

    def mark_synced(
        self, account_id: int, last_uid: int | None, synced_days: int | None = None
    ) -> None:
        with self.db.connect() as conn:
            if synced_days is not None:
                conn.execute(
                    """
                    UPDATE accounts
                    SET last_sync_at = ?,
                        last_uid = COALESCE(?, last_uid),
                        synced_days = MAX(COALESCE(synced_days, 7), ?)
                    WHERE id = ?
                    """,
                    (utc_now_iso(), last_uid, synced_days, account_id),
                )
            else:
                conn.execute(
                    "UPDATE accounts SET last_sync_at = ?, last_uid = COALESCE(?, last_uid) WHERE id = ?",
                    (utc_now_iso(), last_uid, account_id),
                )

    def delete(self, account_id: int) -> bool:
        with self.db.connect() as conn:
            cur = conn.execute("DELETE FROM accounts WHERE id = ?", (account_id,))
        return cur.rowcount > 0
