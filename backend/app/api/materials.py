"""API routes for lightweight Personal Text Materials (bio, highlights, resume bullets, templates)."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from app.db.repositories.material_repo import MaterialRepository

router = APIRouter(prefix="/api/materials", tags=["materials"])


class MaterialCreatePayload(BaseModel):
    category: str = Field(default="bio")
    title: str = Field(min_length=1, max_length=80)
    content: str = Field(min_length=1, max_length=2000)


class MaterialUpdatePayload(BaseModel):
    category: str | None = None
    title: str | None = Field(default=None, max_length=80)
    content: str | None = Field(default=None, max_length=2000)


@router.get("")
def list_materials(category: str | None = Query(default=None)) -> dict:
    return {"materials": MaterialRepository().list_all(category=category)}


@router.post("")
def create_material(payload: MaterialCreatePayload) -> dict:
    try:
        item = MaterialRepository().create(
            category=payload.category,
            title=payload.title,
            content=payload.content,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"material": item}


@router.patch("/{material_id}")
def update_material(material_id: int, payload: MaterialUpdatePayload) -> dict:
    item = MaterialRepository().update(
        material_id,
        category=payload.category,
        title=payload.title,
        content=payload.content,
    )
    if not item:
        raise HTTPException(status_code=404, detail="素材条目不存在")
    return {"material": item}


@router.delete("/{material_id}")
def delete_material(material_id: int) -> dict:
    ok = MaterialRepository().delete(material_id)
    if not ok:
        raise HTTPException(status_code=404, detail="素材条目不存在")
    return {"ok": True}
