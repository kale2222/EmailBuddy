"""FastAPI routes for Ghostwriter style learning (sent corpus sync + editable StyleDNA)."""

from __future__ import annotations

import logging

from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.agent.style_learner import detect_language, strip_quoted_reply, synthesize_style_dna
from app.db.crypto import get_cipher
from app.db.database import db
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.settings_repo import SettingsRepository
from app.db.repositories.style_repo import StyleRepository
from app.providers.factory import build_mail_provider

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/style", tags=["style"])

MIN_BODY_CHARS = 8
SYNTHESIS_SAMPLE_LIMIT = 40


class StyleSyncRequest(BaseModel):
    limit: int = Field(default=80, ge=10, le=100)


class StyleDNAUpdate(BaseModel):
    zh_tone: str | None = None
    en_tone: str | None = None
    greetings: list[str] | None = None
    sign_offs: list[str] | None = None
    habits: list[str] | None = None


def _llm_config() -> tuple[str, str, str]:
    settings = SettingsRepository(db).get_all()
    base_url = (settings.get("ai_base_url") or "").strip()
    model = (settings.get("ai_model") or "").strip()
    encrypted = (settings.get("ai_api_key_encrypted") or "").strip()
    api_key = ""
    if encrypted:
        try:
            api_key = get_cipher().decrypt(encrypted)
        except Exception as exc:
            logger.warning("Failed to decrypt AI API key for style synthesis: %s", exc)
    return base_url, api_key, model


@router.get("")
def get_style() -> dict:
    repo = StyleRepository(db)
    return {
        "style_dna": repo.get_style_dna(),
        "sent_count": repo.count_sent_emails(),
        "recent_samples": repo.list_recent_sent(limit=20),
    }


@router.post("/sync")
def sync_style(payload: StyleSyncRequest | None = None) -> dict:
    """Read-only fetch of recent sent emails, quote-stripped, then (re)synthesize the StyleDNA."""
    limit = payload.limit if payload else 80
    repo = StyleRepository(db)
    synced_count = 0

    for account in AccountRepository(db).list_enabled():
        try:
            provider = build_mail_provider(account, database=db)
            sent_items = provider.fetch_sent_recent(limit=limit)
        except Exception as exc:
            logger.warning("Ghostwriter sent sync failed for account %s: %s", account.get("id"), exc)
            continue

        rows = []
        for item in sent_items:
            body_clean = strip_quoted_reply(item.body_text)
            if len(body_clean) < MIN_BODY_CHARS:
                continue
            sent_at = item.sent_at
            rows.append(
                {
                    "message_uid": item.uid,
                    "to_emails": item.to_emails,
                    "subject": item.subject,
                    "body_clean": body_clean,
                    "language": detect_language(body_clean),
                    "sent_at": sent_at.isoformat() if hasattr(sent_at, "isoformat") else str(sent_at),
                }
            )

        synced_count += repo.upsert_sent_batch(int(account["id"]), rows)

    base_url, api_key, model = _llm_config()
    dna = synthesize_style_dna(
        repo.list_recent_sent(limit=SYNTHESIS_SAMPLE_LIMIT),
        base_url,
        api_key,
        model,
    )
    saved = repo.save_style_dna(dna.model_dump())

    return {
        "synced_count": synced_count,
        "sent_count": repo.count_sent_emails(),
        "style_dna": saved,
    }


@router.put("")
def update_style(payload: StyleDNAUpdate) -> dict:
    """Let the user manually edit their StyleDNA fields."""
    repo = StyleRepository(db)
    merged = dict(repo.get_style_dna() or {})

    for field in ("zh_tone", "en_tone"):
        value = getattr(payload, field)
        if value is not None:
            merged[field] = value.strip()

    for field in ("greetings", "sign_offs", "habits"):
        value = getattr(payload, field)
        if value is not None:
            merged[field] = [str(item).strip() for item in value if str(item).strip()][:8]

    merged.setdefault("sample_count", 0)
    return {"style_dna": repo.save_style_dna(merged)}
