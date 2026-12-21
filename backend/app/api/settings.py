"""AI model configuration, sync window settings, and user preference endpoints."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.agent.analyzer import EmailAnalyzer
from app.db.crypto import get_cipher
from app.db.database import utc_now_iso
from app.db.repositories.rule_repo import RuleRepository, RuleType
from app.db.repositories.settings_repo import SettingsRepository
from app.db.vector_store import (
    DEFAULT_CLOUD_EMBED_BASE_URL,
    DEFAULT_CLOUD_EMBED_MODEL,
    test_embedding_connection,
)

router = APIRouter(prefix="/api/settings", tags=["settings"])
settings_repo = SettingsRepository()
rule_repo = RuleRepository()


class BackupRuleItem(BaseModel):
    rule_type: RuleType
    match_value: str
    note: str = ""


class ConfigBackupPayload(BaseModel):
    ai_base_url: str | None = None
    ai_model: str | None = None
    user_preference_prompt: str | None = None
    sync_days: int | None = Field(default=None, ge=1, le=60)
    auto_sync_interval_minutes: int | None = Field(default=None, ge=0, le=1440)
    fold_lectures: bool | None = None
    user_profile_name: str | None = None
    user_profile_affiliation: str | None = None
    user_profile_signature: str | None = None
    rules: list[BackupRuleItem] = Field(default_factory=list)


class SettingsUpdate(BaseModel):
    ai_base_url: str | None = None
    ai_api_key: str | None = None
    ai_model: str | None = None
    user_preference_prompt: str | None = None
    sync_days: int | None = Field(default=None, ge=1, le=60)
    auto_sync_interval_minutes: int | None = Field(default=None, ge=0, le=1440)
    fold_lectures: bool | None = None
    user_profile_name: str | None = None
    user_profile_affiliation: str | None = None
    user_profile_signature: str | None = None
    embedding_base_url: str | None = None
    embedding_api_key: str | None = None
    embedding_model: str | None = None
    embedding_use_local: bool | None = None


class AITestRequest(BaseModel):
    ai_base_url: str
    ai_api_key: str | None = None
    ai_model: str


class EmbeddingTestRequest(BaseModel):
    embedding_base_url: str
    embedding_api_key: str | None = None
    embedding_model: str


@router.get("")
def get_settings() -> dict:
    s = settings_repo.get_all()
    has_key = bool(s.get("ai_api_key_encrypted", "").strip())
    has_embed_key = bool(s.get("embedding_api_key_encrypted", "").strip())
    return {
        "ai_base_url": s.get("ai_base_url", ""),
        "ai_model": s.get("ai_model", ""),
        "has_api_key": has_key,
        "embedding_base_url": s.get("embedding_base_url", DEFAULT_CLOUD_EMBED_BASE_URL),
        "embedding_model": s.get("embedding_model", DEFAULT_CLOUD_EMBED_MODEL),
        "has_embedding_api_key": has_embed_key,
        "embedding_use_local": s.get("embedding_use_local", "false").lower() == "true",
        "user_preference_prompt": s.get("user_preference_prompt", ""),
        "sync_days": int(s.get("sync_days", "7") or "7"),
        "auto_sync_interval_minutes": int(s.get("auto_sync_interval_minutes", "15") or "15"),
        "fold_lectures": s.get("fold_lectures", "true").lower() != "false",
        "user_profile_name": s.get("user_profile_name", ""),
        "user_profile_affiliation": s.get("user_profile_affiliation", ""),
        "user_profile_signature": s.get("user_profile_signature", ""),
    }


@router.put("")
def update_settings(payload: SettingsUpdate) -> dict:
    if payload.ai_base_url is not None:
        settings_repo.set_value("ai_base_url", payload.ai_base_url.strip())
    if payload.ai_model is not None:
        settings_repo.set_value("ai_model", payload.ai_model.strip())
    if payload.user_preference_prompt is not None:
        settings_repo.set_value("user_preference_prompt", payload.user_preference_prompt.strip())
    if payload.ai_api_key is not None and payload.ai_api_key.strip() != "":
        settings_repo.set_value("ai_api_key_encrypted", get_cipher().encrypt(payload.ai_api_key.strip()))
    if payload.embedding_base_url is not None:
        settings_repo.set_value("embedding_base_url", payload.embedding_base_url.strip())
    if payload.embedding_model is not None:
        settings_repo.set_value("embedding_model", payload.embedding_model.strip())
    if payload.embedding_api_key is not None and payload.embedding_api_key.strip() != "":
        settings_repo.set_value(
            "embedding_api_key_encrypted", get_cipher().encrypt(payload.embedding_api_key.strip())
        )
    if payload.embedding_use_local is not None:
        settings_repo.set_value(
            "embedding_use_local", "true" if payload.embedding_use_local else "false"
        )
    if payload.sync_days is not None:
        settings_repo.set_value("sync_days", str(payload.sync_days))
    if payload.auto_sync_interval_minutes is not None:
        settings_repo.set_value("auto_sync_interval_minutes", str(payload.auto_sync_interval_minutes))
    if payload.fold_lectures is not None:
        settings_repo.set_value("fold_lectures", "true" if payload.fold_lectures else "false")
    if payload.user_profile_name is not None:
        settings_repo.set_value("user_profile_name", payload.user_profile_name.strip())
    if payload.user_profile_affiliation is not None:
        settings_repo.set_value("user_profile_affiliation", payload.user_profile_affiliation.strip())
    if payload.user_profile_signature is not None:
        settings_repo.set_value("user_profile_signature", payload.user_profile_signature.strip())

    return get_settings()


@router.post("/test-embedding")
def test_embedding_endpoint(payload: EmbeddingTestRequest) -> dict:
    api_key = (payload.embedding_api_key or "").strip()
    if not api_key:
        saved_enc = settings_repo.get_all().get("embedding_api_key_encrypted", "").strip()
        if saved_enc:
            api_key = get_cipher().decrypt(saved_enc)
    ok, message = test_embedding_connection(
        base_url=payload.embedding_base_url,
        api_key=api_key,
        model=payload.embedding_model,
    )
    return {"ok": ok, "message": message}


@router.post("/test-ai")
def test_ai_connection(payload: AITestRequest) -> dict:
    api_key = (payload.ai_api_key or "").strip()
    if not api_key:
        saved_enc = settings_repo.get_all().get("ai_api_key_encrypted", "").strip()
        if saved_enc:
            api_key = get_cipher().decrypt(saved_enc)

    analyzer = EmailAnalyzer(
        base_url=payload.ai_base_url,
        api_key=api_key,
        model=payload.ai_model,
    )
    ok, message = analyzer.test_connection()
    return {"ok": ok, "message": message}


@router.get("/export")
def export_config_backup() -> dict:
    """Export non-sensitive user configuration (preferences, sync settings, VIP/block rules)."""
    s = settings_repo.get_all()
    rules = rule_repo.list_all()
    return {
        "schema_version": "emailbuddy-backup-v1",
        "exported_at": utc_now_iso(),
        "ai_base_url": s.get("ai_base_url", ""),
        "ai_model": s.get("ai_model", ""),
        "user_preference_prompt": s.get("user_preference_prompt", ""),
        "sync_days": int(s.get("sync_days", "7") or "7"),
        "auto_sync_interval_minutes": int(s.get("auto_sync_interval_minutes", "15") or "15"),
        "fold_lectures": s.get("fold_lectures", "true").lower() != "false",
        "user_profile_name": s.get("user_profile_name", ""),
        "user_profile_affiliation": s.get("user_profile_affiliation", ""),
        "user_profile_signature": s.get("user_profile_signature", ""),
        "rules": [
            {"rule_type": r["rule_type"], "match_value": r["match_value"], "note": r["note"]}
            for r in rules
        ],
    }


@router.post("/import")
def import_config_backup(payload: ConfigBackupPayload) -> dict:
    """Restore non-sensitive configuration and VIP/block rules from a backup JSON."""
    if payload.ai_base_url is not None:
        settings_repo.set_value("ai_base_url", payload.ai_base_url.strip())
    if payload.ai_model is not None:
        settings_repo.set_value("ai_model", payload.ai_model.strip())
    if payload.user_preference_prompt is not None:
        settings_repo.set_value("user_preference_prompt", payload.user_preference_prompt.strip())
    if payload.sync_days is not None:
        settings_repo.set_value("sync_days", str(payload.sync_days))
    if payload.auto_sync_interval_minutes is not None:
        settings_repo.set_value("auto_sync_interval_minutes", str(payload.auto_sync_interval_minutes))
    if payload.fold_lectures is not None:
        settings_repo.set_value("fold_lectures", "true" if payload.fold_lectures else "false")
    if payload.user_profile_name is not None:
        settings_repo.set_value("user_profile_name", payload.user_profile_name.strip())
    if payload.user_profile_affiliation is not None:
        settings_repo.set_value("user_profile_affiliation", payload.user_profile_affiliation.strip())
    if payload.user_profile_signature is not None:
        settings_repo.set_value("user_profile_signature", payload.user_profile_signature.strip())

    imported_rules = 0
    for r in payload.rules:
        if r.match_value.strip():
            rule_repo.upsert(rule_type=r.rule_type, match_value=r.match_value, note=r.note)
            imported_rules += 1

    return {"ok": True, "imported_rules": imported_rules, "settings": get_settings()}
