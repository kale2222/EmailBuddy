"""FastAPI routes for Cora-inspired Email Profile Bootstrap & user profile memory cards."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.agent.profile_bootstrap import CardType, bootstrap_user_profile
from app.db.database import db
from app.db.repositories.profile_repo import ProfileCardRepository
from app.db.repositories.rule_repo import RuleRepository
from app.db.repositories.settings_repo import SettingsRepository

router = APIRouter(prefix="/api/profile", tags=["profile"])


class BootstrapRequest(BaseModel):
    max_emails: int = Field(default=200, ge=50, le=500)
    include_remote_history: bool = True


class CreateCardRequest(BaseModel):
    card_type: CardType = "identity_focus"
    title: str = Field(min_length=2, max_length=80)
    description: str = Field(min_length=2, max_length=500)
    triage_directive: str = Field(min_length=4, max_length=240)
    evidence_domains: list[str] = Field(default_factory=list, max_length=8)


class UpdateCardRequest(BaseModel):
    card_type: CardType | None = None
    title: str | None = Field(default=None, min_length=2, max_length=80)
    description: str | None = Field(default=None, min_length=2, max_length=500)
    triage_directive: str | None = Field(default=None, min_length=4, max_length=240)
    evidence_domains: list[str] | None = Field(default=None, max_length=8)
    status: Literal["pending", "confirmed", "rejected"] | None = None
    apply_block_rules: bool = False


@router.get("/cards")
def list_profile_cards() -> dict:
    repo = ProfileCardRepository(db)
    settings = SettingsRepository(db).get_all()
    all_cards = repo.list_cards()
    pending = [c for c in all_cards if c["status"] == "pending"]
    confirmed = [c for c in all_cards if c["status"] == "confirmed"]
    rejected = [c for c in all_cards if c["status"] == "rejected"]
    return {
        "pending": pending,
        "confirmed": confirmed,
        "rejected": rejected,
        "readiness": repo.get_bootstrap_readiness(),
        "compiled_preference": repo.compile_active_preference(
            settings.get("user_preference_prompt", "")
        ),
    }


@router.post("/bootstrap")
def run_profile_bootstrap(payload: BootstrapRequest | None = None) -> dict:
    max_emails = payload.max_emails if payload else 200
    include_remote_history = payload.include_remote_history if payload else True
    try:
        result = bootstrap_user_profile(
            db,
            max_emails=max_emails,
            include_remote_history=include_remote_history,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"画像分析失败：{exc}") from exc

    repo = ProfileCardRepository(db)
    return {
        **result,
        "readiness": repo.get_bootstrap_readiness(),
    }


@router.post("/cards")
def create_profile_card(payload: CreateCardRequest) -> dict:
    repo = ProfileCardRepository(db)
    card = repo.create_card(
        card_type=payload.card_type,
        title=payload.title,
        description=payload.description,
        triage_directive=payload.triage_directive,
        evidence_domains=payload.evidence_domains,
        status="confirmed",
        source="manual",
    )
    return {"card": card, "readiness": repo.get_bootstrap_readiness()}


@router.patch("/cards/{card_id}")
def update_profile_card(card_id: int, payload: UpdateCardRequest) -> dict:
    repo = ProfileCardRepository(db)
    updated = repo.update_card(
        card_id,
        card_type=payload.card_type,
        title=payload.title,
        description=payload.description,
        triage_directive=payload.triage_directive,
        evidence_domains=payload.evidence_domains,
        status=payload.status,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="画像卡片不存在")

    added_block_rules: list[dict] = []
    if (
        payload.apply_block_rules
        and updated["status"] == "confirmed"
        and updated["card_type"] == "noise_patterns"
        and updated["evidence_domains"]
    ):
        rule_repo = RuleRepository(db)
        for dom in updated["evidence_domains"]:
            clean_dom = dom.strip().lower().lstrip("@")
            if clean_dom and "." in clean_dom:
                added_block_rules.append(
                    rule_repo.upsert(
                        rule_type="block",
                        match_value=f"@{clean_dom}",
                        note=f"来自画像卡：{updated['title'][:24]}",
                    )
                )

    return {
        "card": updated,
        "added_block_rules": added_block_rules,
        "readiness": repo.get_bootstrap_readiness(),
    }


@router.delete("/cards/{card_id}")
def delete_profile_card(card_id: int) -> dict:
    repo = ProfileCardRepository(db)
    ok = repo.delete_card(card_id)
    if not ok:
        raise HTTPException(status_code=404, detail="画像卡片不存在")
    return {"deleted": True, "readiness": repo.get_bootstrap_readiness()}
