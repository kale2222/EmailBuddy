"""IMAP account management endpoints (strictly read-only, local encrypted credentials)."""

from __future__ import annotations

import sqlite3
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.db.crypto import get_cipher
from app.db.repositories.account_repo import AccountRepository
from app.providers.imap_provider import IMAP_PRESETS, IMAPProvider

router = APIRouter(prefix="/api/accounts", tags=["accounts"])
account_repo = AccountRepository()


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


@router.get("/presets")
def get_presets() -> dict:
    return {"presets": IMAP_PRESETS}


@router.get("")
def list_accounts() -> dict:
    return {"accounts": account_repo.list_all_with_counts()}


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
    row = account_repo.get_raw(account_id)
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
    try:
        account = account_repo.create(
            name=payload.name,
            email=payload.email,
            imap_host=payload.imap_host,
            imap_port=payload.imap_port,
            use_ssl=payload.use_ssl,
            encrypted_password=encrypted,
        )
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail="该邮箱地址已存在")

    return {"account": account}


@router.patch("/{account_id}")
def update_account(account_id: int, payload: AccountUpdate) -> dict:
    encrypted_password = get_cipher().encrypt(payload.password) if payload.password else None
    account = account_repo.update(
        account_id,
        name=payload.name,
        imap_host=payload.imap_host,
        imap_port=payload.imap_port,
        use_ssl=payload.use_ssl,
        enabled=payload.enabled,
        encrypted_password=encrypted_password,
    )
    if not account:
        raise HTTPException(status_code=404, detail="邮箱账户不存在")
    return {"account": account}


@router.delete("/{account_id}")
def delete_account(account_id: int) -> dict:
    if not account_repo.delete(account_id):
        raise HTTPException(status_code=404, detail="邮箱账户不存在")
    return {"ok": True}
