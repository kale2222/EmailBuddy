"""Protocol-agnostic MailProvider factory (IMAP + Gmail OAuth2)."""

from __future__ import annotations

import json
from typing import Any

from app.db.crypto import SecretCipher, get_cipher
from app.db.database import Database, db
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.settings_repo import SettingsRepository
from app.providers.base import MailProvider
from app.providers.gmail_provider import GmailOAuthProvider, serialize_token_json
from app.providers.imap_provider import IMAPProvider


def build_mail_provider(
    account: dict[str, Any],
    *,
    database: Database = db,
    cipher: SecretCipher | None = None,
) -> MailProvider:
    """Instantiate the right read-only MailProvider based on account.provider_type."""
    sec = cipher or get_cipher()
    ptype = (account.get("provider_type") or "imap").lower()
    raw_secret = sec.decrypt(account["encrypted_password"])

    if ptype == "gmail_oauth":
        settings = SettingsRepository(database).get_all()
        client_id = settings.get("gmail_oauth_client_id", "").strip()
        enc_secret = settings.get("gmail_oauth_client_secret_encrypted", "").strip()
        client_secret = sec.decrypt(enc_secret) if enc_secret else ""
        if not client_id or not client_secret:
            raise RuntimeError("缺少 Gmail OAuth Client ID/Secret，请在设置中补全后重试")

        token_data = json.loads(raw_secret) if raw_secret else {}
        acc_repo = AccountRepository(database)

        def _persist_refreshed(updated_tokens: dict[str, Any]) -> None:
            acc_repo.update(
                account["id"],
                encrypted_password=sec.encrypt(serialize_token_json(updated_tokens)),
            )

        return GmailOAuthProvider(
            client_id=client_id,
            client_secret=client_secret,
            token_data=token_data,
            on_token_refresh=_persist_refreshed,
        )

    return IMAPProvider(
        email=account["email"],
        password=raw_secret,
        imap_host=account["imap_host"],
        imap_port=account["imap_port"],
        use_ssl=bool(account["use_ssl"]),
    )
