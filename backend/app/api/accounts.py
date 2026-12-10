"""IMAP account management endpoints (strictly read-only, local encrypted credentials)."""

from __future__ import annotations

import sqlite3
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.db.crypto import get_cipher
from app.db.database import db, utc_now_iso
from app.providers.imap_provider import IMAP_PRESETS, IMAPProvider

router = APIRouter(prefix="/api/accounts", tags=["accounts"])


class AccountCreate(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    email: str = Field(min_length=3, max_length=160)
    imap_host: str = Field(min_length=3, max_length=160)
    imap_port: int = Field(default=993, ge=1, le=65535)
    use_ssl: bool = True
    password: str = Field(min_length=1)


class AccountUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    imap_host: str | None = Field(default=None, min_length=3, max_length=160)
    imap_port: int | None = Field(default=None, ge=1, le=65535)
    use_ssl: bool | None = None
    password: str | None = None
    enabled: bool | None = None


class AccountTestRequest(BaseModel):
    email: str
    imap_host: str
    imap_port: int = 993
    use_ssl: bool = True
    password: str


def _serialize_account(row: sqlite3.Row) -> dict:
    return {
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


@router.get("/presets")
def get_presets() -> dict:
    return {"presets": IMAP_PRESETS}


@router.get("")
def list_accounts() -> dict:
    with db.connect() as conn:
        rows = conn.execute("SELECT * FROM accounts ORDER BY id ASC").fetchall()
    return {"accounts": [_serialize_account(r) for r in rows]}


@router.post("/test")
def test_account_connection(payload: AccountTestRequest) -> dict:
    provider = IMAPProvider(
        email=payload.email.strip(),
        password=payload.password,
        imap_host=payload.imap_host.strip(),
        imap_port=payload.imap_port,
        use_ssl=payload.use_ssl,
    )
    ok, message = provider.test_connection()
    return {"ok": ok, "message": message}


@router.post("/{account_id}/test")
def test_saved_account(account_id: int) -> dict:
    with db.connect() as conn:
        row = conn.execute("SELECT * FROM accounts WHERE id = ?", (account_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="邮箱账户不存在")

    password = get_cipher().decrypt(row["encrypted_password"])
    provider = IMAPProvider(
        email=row["email"],
        password=password,
        imap_host=row["imap_host"],
        imap_port=row["imap_port"],
        use_ssl=bool(row["use_ssl"]),
    )
    ok, message = provider.test_connection()
    return {"ok": ok, "message": message}


@router.post("", status_code=201)
def create_account(payload: AccountCreate) -> dict:
    encrypted = get_cipher().encrypt(payload.password)
    now = utc_now_iso()
    try:
        with db.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO accounts (
                    name, email, provider_type, imap_host, imap_port,
                    use_ssl, encrypted_password, enabled, created_at
                ) VALUES (?, ?, 'imap', ?, ?, ?, ?, 1, ?)
                """,
                (
                    payload.name.strip(),
                    payload.email.strip().lower(),
                    payload.imap_host.strip(),
                    payload.imap_port,
                    1 if payload.use_ssl else 0,
                    encrypted,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM accounts WHERE id = ?", (cur.lastrowid,)).fetchone()
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail="该邮箱地址已存在")

    return {"account": _serialize_account(row)}


@router.patch("/{account_id}")
def update_account(account_id: int, payload: AccountUpdate) -> dict:
    with db.connect() as conn:
        existing = conn.execute("SELECT * FROM accounts WHERE id = ?", (account_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="邮箱账户不存在")

        name = payload.name.strip() if payload.name is not None else existing["name"]
        imap_host = payload.imap_host.strip() if payload.imap_host is not None else existing["imap_host"]
        imap_port = payload.imap_port if payload.imap_port is not None else existing["imap_port"]
        use_ssl = int(payload.use_ssl) if payload.use_ssl is not None else existing["use_ssl"]
        enabled = int(payload.enabled) if payload.enabled is not None else existing["enabled"]
        encrypted_password = (
            get_cipher().encrypt(payload.password)
            if payload.password
            else existing["encrypted_password"]
        )

        conn.execute(
            """
            UPDATE accounts
            SET name = ?, imap_host = ?, imap_port = ?, use_ssl = ?, enabled = ?, encrypted_password = ?
            WHERE id = ?
            """,
            (name, imap_host, imap_port, use_ssl, enabled, encrypted_password, account_id),
        )
        row = conn.execute("SELECT * FROM accounts WHERE id = ?", (account_id,)).fetchone()

    return {"account": _serialize_account(row)}


@router.delete("/{account_id}")
def delete_account(account_id: int) -> dict:
    with db.connect() as conn:
        cur = conn.execute("DELETE FROM accounts WHERE id = ?", (account_id,))
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="邮箱账户不存在")
    return {"ok": True}
