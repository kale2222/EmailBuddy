"""VIP and blocked sender/domain rule endpoints."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.db.repositories.email_repo import EmailRepository
from app.db.repositories.rule_repo import RuleRepository, RuleType

router = APIRouter(prefix="/api/rules", tags=["rules"])
rule_repo = RuleRepository()
email_repo = EmailRepository()


class RuleCreate(BaseModel):
    rule_type: RuleType
    match_value: str = Field(min_length=2, max_length=160)
    note: str = Field(default="", max_length=80)
    apply_existing: bool = True


@router.get("")
def list_rules() -> dict:
    return {"rules": rule_repo.list_all()}


@router.post("", status_code=201)
def create_rule(payload: RuleCreate) -> dict:
    rule = rule_repo.upsert(
        rule_type=payload.rule_type,
        match_value=payload.match_value,
        note=payload.note,
    )
    updated_count = 0
    if payload.apply_existing:
        updated_count = email_repo.apply_sender_rule_retroactively(
            match_value=rule["match_value"],
            rule_type=rule["rule_type"],
            note=rule["note"],
        )
    return {"rule": rule, "updated_emails": updated_count}


@router.delete("/{rule_id}")
def delete_rule(rule_id: int) -> dict:
    if not rule_repo.delete(rule_id):
        raise HTTPException(status_code=404, detail="规则不存在")
    return {"ok": True}
