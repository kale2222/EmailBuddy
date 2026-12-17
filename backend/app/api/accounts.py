"""Mailbox account management endpoints (IMAP + Gmail OAuth2, strictly read-only)."""

from __future__ import annotations

import os
import secrets
import sqlite3
from urllib.parse import urlencode

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field

from app.db.crypto import get_cipher
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.settings_repo import SettingsRepository
from app.providers.factory import build_mail_provider
from app.providers.gmail_provider import (
    GmailOAuthProvider,
    build_google_auth_url,
    exchange_code_for_tokens,
    serialize_token_json,
)
from app.providers.imap_provider import IMAP_PRESETS, IMAPProvider
from app.services.job_manager import job_manager

router = APIRouter(prefix="/api/accounts", tags=["accounts"])
account_repo = AccountRepository()
settings_repo = SettingsRepository()

GMAIL_CALLBACK_URI = "http://127.0.0.1:8000/api/accounts/gmail/oauth/callback"
FRONTEND_ORIGIN = os.getenv("EMAILBUDDY_FRONTEND_ORIGIN", "http://127.0.0.1:5173")

# Ephemeral CSRF state store for local OAuth2 handshake
_oauth_states: dict[str, str] = {}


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


class GmailOAuthConfigUpdate(BaseModel):
    client_id: str = Field(min_length=5, max_length=300)
    client_secret: str | None = Field(default=None, max_length=300)


@router.get("/presets")
def get_presets() -> dict:
    return {"presets": IMAP_PRESETS}


@router.get("")
def list_accounts() -> dict:
    return {"accounts": account_repo.list_all_with_counts()}


@router.get("/gmail/config")
def get_gmail_oauth_config() -> dict:
    s = settings_repo.get_all()
    client_id = s.get("gmail_oauth_client_id", "").strip()
    has_secret = bool(s.get("gmail_oauth_client_secret_encrypted", "").strip())
    return {
        "client_id": client_id,
        "has_client_secret": has_secret,
        "configured": bool(client_id and has_secret),
        "redirect_uri": GMAIL_CALLBACK_URI,
    }


@router.put("/gmail/config")
def save_gmail_oauth_config(payload: GmailOAuthConfigUpdate) -> dict:
    settings_repo.set_value("gmail_oauth_client_id", payload.client_id.strip())
    if payload.client_secret and payload.client_secret.strip():
        settings_repo.set_value(
            "gmail_oauth_client_secret_encrypted",
            get_cipher().encrypt(payload.client_secret.strip()),
        )
    return get_gmail_oauth_config()


@router.post("/gmail/oauth/start")
def start_gmail_oauth(account_name: str = Query(default="Gmail")) -> dict:
    s = settings_repo.get_all()
    client_id = s.get("gmail_oauth_client_id", "").strip()
    has_secret = bool(s.get("gmail_oauth_client_secret_encrypted", "").strip())
    if not client_id or not has_secret:
        raise HTTPException(status_code=400, detail="请先填写并保存 Google OAuth Client ID 和 Client Secret")

    state = secrets.token_urlsafe(24)
    _oauth_states[state] = account_name.strip() or "Gmail"
    auth_url = build_google_auth_url(
        client_id=client_id,
        redirect_uri=GMAIL_CALLBACK_URI,
        state=state,
    )
    return {"auth_url": auth_url}


@router.get("/gmail/oauth/callback")
def gmail_oauth_callback(
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
) -> RedirectResponse:
    if error:
        qs = urlencode({"gmail_error": f"Google 授权已取消或失败：{error}"})
        return RedirectResponse(url=f"{FRONTEND_ORIGIN}/?{qs}")
    if not code or not state or state not in _oauth_states:
        qs = urlencode({"gmail_error": "无效的 OAuth state 或缺少授权码，请重试"})
        return RedirectResponse(url=f"{FRONTEND_ORIGIN}/?{qs}")

    account_name = _oauth_states.pop(state, "Gmail")
    s = settings_repo.get_all()
    client_id = s.get("gmail_oauth_client_id", "").strip()
    enc_secret = s.get("gmail_oauth_client_secret_encrypted", "").strip()
    client_secret = get_cipher().decrypt(enc_secret) if enc_secret else ""

    try:
        tokens = exchange_code_for_tokens(
            client_id=client_id,
            client_secret=client_secret,
            code=code,
            redirect_uri=GMAIL_CALLBACK_URI,
        )
        provider = GmailOAuthProvider(
            client_id=client_id,
            client_secret=client_secret,
            token_data=tokens,
        )
        profile = provider.get_profile()
        gmail_addr = (profile.get("emailAddress") or "").strip().lower()
        if not gmail_addr:
            raise RuntimeError("无法获取 Gmail 邮箱地址")

        account = account_repo.upsert_gmail_oauth(
            name=account_name,
            email=gmail_addr,
            encrypted_token_json=get_cipher().encrypt(serialize_token_json(tokens)),
        )
        job_manager.start_sync_job(account_id=account["id"])
        qs = urlencode({"gmail_connected": gmail_addr})
        return RedirectResponse(url=f"{FRONTEND_ORIGIN}/?{qs}")
    except Exception as exc:
        qs = urlencode({"gmail_error": f"Gmail 授权处理失败：{str(exc)[:180]}"})
        return RedirectResponse(url=f"{FRONTEND_ORIGIN}/?{qs}")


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

    try:
        provider = build_mail_provider(row)
        ok, message = provider.test_connection()
    except Exception as exc:
        ok, message = False, f"连接失败：{exc}"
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
