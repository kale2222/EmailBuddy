"""Structured grounded daily/weekly briefing endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Query
from pydantic import BaseModel

from app.agent.briefing import BriefingScope
from app.db.repositories.briefing_repo import BriefingRepository
from app.services.sync_service import generate_briefing

router = APIRouter(prefix="/api/briefings", tags=["briefings"])
briefing_repo = BriefingRepository()


class BriefingGenerateRequest(BaseModel):
    scope: BriefingScope = "week"
    account_id: int | None = None


@router.get("")
def get_briefing(
    scope: BriefingScope = Query(default="week"),
    account_id: int | None = Query(default=None),
) -> dict:
    account_scope = str(account_id) if account_id is not None else "all"
    cached = briefing_repo.get(scope=scope, account_scope=account_scope)
    return {"briefing": cached}


@router.post("/generate")
def create_briefing(payload: BriefingGenerateRequest | None = None) -> dict:
    req = payload or BriefingGenerateRequest()
    briefing = generate_briefing(scope=req.scope, account_id=req.account_id)
    return {"briefing": briefing}
