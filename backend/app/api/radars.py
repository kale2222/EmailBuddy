"""API routes for Focus Radars (time-bounded semantic focus topics, max 2 active)."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from app.db.repositories.radar_repo import RadarRepository

router = APIRouter(prefix="/api/radars", tags=["radars"])


class RadarCreatePayload(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    description: str = Field(default="", max_length=200)
    keywords: list[str] = Field(default_factory=list)
    duration_days: int = Field(default=30, ge=1, le=90)


class RadarUpdatePayload(BaseModel):
    name: str | None = Field(default=None, max_length=40)
    description: str | None = Field(default=None, max_length=200)
    keywords: list[str] | None = None
    status: str | None = None


class RadarRenewPayload(BaseModel):
    extra_days: int = Field(default=30, ge=1, le=90)


@router.get("")
def list_radars(include_archived: bool = Query(default=True)) -> dict:
    repo = RadarRepository()
    return {"radars": repo.list_all(include_archived=include_archived)}


@router.post("")
def create_radar(payload: RadarCreatePayload) -> dict:
    repo = RadarRepository()
    try:
        radar = repo.create(
            name=payload.name,
            description=payload.description,
            keywords=payload.keywords,
            duration_days=payload.duration_days,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"radar": radar}


@router.patch("/{radar_id}")
def update_radar(radar_id: int, payload: RadarUpdatePayload) -> dict:
    repo = RadarRepository()
    try:
        radar = repo.update(
            radar_id,
            name=payload.name,
            description=payload.description,
            keywords=payload.keywords,
            status=payload.status,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not radar:
        raise HTTPException(status_code=404, detail="专项雷达不存在")
    return {"radar": radar}


@router.post("/{radar_id}/renew")
def renew_radar(radar_id: int, payload: RadarRenewPayload) -> dict:
    repo = RadarRepository()
    try:
        radar = repo.renew(radar_id, extra_days=payload.extra_days)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not radar:
        raise HTTPException(status_code=404, detail="专项雷达不存在")
    return {"radar": radar}


@router.post("/{radar_id}/archive")
def archive_radar(radar_id: int) -> dict:
    repo = RadarRepository()
    radar = repo.archive(radar_id)
    if not radar:
        raise HTTPException(status_code=404, detail="专项雷达不存在")
    return {"radar": radar}


@router.delete("/{radar_id}")
def delete_radar(radar_id: int) -> dict:
    ok = RadarRepository().delete(radar_id)
    if not ok:
        raise HTTPException(status_code=404, detail="专项雷达不存在")
    return {"ok": True}


@router.get("/{radar_id}/timeline")
def get_radar_timeline(
    radar_id: int,
    days: int | None = Query(default=None, ge=1, le=365),
) -> dict:
    repo = RadarRepository()
    radar = repo.get(radar_id)
    if not radar:
        raise HTTPException(status_code=404, detail="专项雷达不存在")
    emails = repo.list_timeline_emails(radar_id, days=days)
    return {"radar": radar, "emails": emails, "total": len(emails)}
