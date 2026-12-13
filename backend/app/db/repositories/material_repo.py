"""Repository for lightweight Personal Text Materials (bio, highlights, resume bullets, templates)."""

from __future__ import annotations

import sqlite3
from typing import Any

from app.db.database import Database, db, utc_now_iso

VALID_MATERIAL_CATEGORIES = ("bio", "highlight", "resume", "template")


class MaterialRepository:
    def __init__(self, database: Database = db) -> None:
        self.db = database

    @staticmethod
    def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": int(row["id"]),
            "category": row["category"],
            "title": row["title"],
            "content": row["content"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def list_all(self, category: str | None = None) -> list[dict[str, Any]]:
        with self.db.connect() as conn:
            if category and category in VALID_MATERIAL_CATEGORIES:
                rows = conn.execute(
                    "SELECT * FROM personal_materials WHERE category = ? ORDER BY updated_at DESC",
                    (category,),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM personal_materials ORDER BY updated_at DESC"
                ).fetchall()
        return [self._row_to_dict(r) for r in rows]

    def get(self, material_id: int) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM personal_materials WHERE id = ?", (material_id,)
            ).fetchone()
        return self._row_to_dict(row) if row else None

    def create(self, *, category: str, title: str, content: str) -> dict[str, Any]:
        cat = category if category in VALID_MATERIAL_CATEGORIES else "bio"
        clean_title = title.strip()[:80]
        clean_content = content.strip()[:2000]
        if not clean_title or not clean_content:
            raise ValueError("素材标题与内容均不能为空")
        now = utc_now_iso()
        with self.db.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO personal_materials (category, title, content, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (cat, clean_title, clean_content, now, now),
            )
            new_id = int(cur.lastrowid)
        return self.get(new_id)  # type: ignore[return-value]

    def update(
        self,
        material_id: int,
        *,
        category: str | None = None,
        title: str | None = None,
        content: str | None = None,
    ) -> dict[str, Any] | None:
        existing = self.get(material_id)
        if not existing:
            return None
        next_cat = category if category in VALID_MATERIAL_CATEGORIES else existing["category"]
        next_title = (title.strip()[:80] if title is not None else existing["title"]) or existing["title"]
        next_content = (content.strip()[:2000] if content is not None else existing["content"]) or existing["content"]
        with self.db.connect() as conn:
            conn.execute(
                """
                UPDATE personal_materials
                SET category = ?, title = ?, content = ?, updated_at = ?
                WHERE id = ?
                """,
                (next_cat, next_title, next_content, utc_now_iso(), material_id),
            )
        return self.get(material_id)

    def delete(self, material_id: int) -> bool:
        with self.db.connect() as conn:
            cur = conn.execute("DELETE FROM personal_materials WHERE id = ?", (material_id,))
        return cur.rowcount > 0
