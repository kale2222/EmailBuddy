"""Pre-meeting / pre-event prep card endpoints (v3.0a, cache-first & zero side effects)."""

from __future__ import annotations

from fastapi import APIRouter, Query

from app.db.database import db
from app.db.repositories.prep_repo import PrepCardRepository
from app.services.prep_card_service import get_or_build_prep_cards

router = APIRouter(prefix="/api/prep-cards", tags=["prep-cards"])


@router.get("")
def list_prep_cards(
    window_hours: int = Query(default=48, ge=1, le=168),
    refresh: bool = Query(default=False),
) -> dict:
    cards = get_or_build_prep_cards(db, window_hours=window_hours, refresh=refresh)
    return {"cards": cards}


@router.post("/{email_id}/dismiss")
def dismiss_prep_card(email_id: int) -> dict:
    ok = PrepCardRepository(db).dismiss(email_id)
    return {"ok": ok}