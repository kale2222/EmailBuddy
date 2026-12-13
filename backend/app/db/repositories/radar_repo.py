"""Repository for Focus Radars (time-bounded semantic focus topics, max 2 active)."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any

from app.db.database import Database, db, utc_now_iso
from app.db.repositories.email_repo import EmailRepository

MAX_ACTIVE_RADARS = 2


def match_radars_for_text(
    *,
    subject: str,
    sender_name: str,
    sender_email: str,
    body_text: str,
    summary: str = "",
    radars: list[dict[str, Any]],
) -> list[int]:
    """Deterministically match an email against active Focus Radars by keywords."""
    if not radars:
        return []
    haystack = f"{subject}\n{sender_name}\n{sender_email}\n{summary}\n{body_text[:1500]}".lower()
    matched: list[int] = []
    for radar in radars:
        kws = radar.get("keywords") or []
        if not kws:
            continue
        if any(str(kw).strip().lower() in haystack for kw in kws if str(kw).strip()):
            matched.append(int(radar["id"]))
    return matched


class RadarRepository:
    def __init__(self, database: Database = db) -> None:
        self.db = database

    @staticmethod
    def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
        try:
            keywords = json.loads(row["keywords_json"] or "[]")
            if not isinstance(keywords, list):
                keywords = []
        except json.JSONDecodeError:
            keywords = []

        now = datetime.now(timezone.utc)
        expires_at_str = row["expires_at"]
        days_remaining = 0
        is_expired = False
        try:
            exp_dt = datetime.fromisoformat(expires_at_str.replace("Z", "+00:00"))
            delta_sec = (exp_dt - now).total_seconds()
            is_expired = delta_sec <= 0
            days_remaining = max(0, int((delta_sec + 86399) // 86400)) if not is_expired else 0
        except ValueError:
            pass

        return {
            "id": int(row["id"]),
            "name": row["name"],
            "description": row["description"],
            "keywords": [str(k).strip() for k in keywords if str(k).strip()],
            "status": row["status"],
            "expires_at": expires_at_str,
            "days_remaining": days_remaining,
            "is_expired": is_expired,
            "is_expiring_soon": (row["status"] == "active") and (is_expired or days_remaining <= 3),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def list_all(self, include_archived: bool = True) -> list[dict[str, Any]]:
        clause = "" if include_archived else "WHERE status = 'active'"
        with self.db.connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM focus_radars {clause} ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, created_at DESC"
            ).fetchall()
        radars = [self._row_to_dict(r) for r in rows]
        for radar in radars:
            radar["matched_count"] = len(self.list_timeline_emails(radar["id"], limit=200))
        return radars

    def list_active(self) -> list[dict[str, Any]]:
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM focus_radars WHERE status = 'active' ORDER BY created_at ASC"
            ).fetchall()
        return [self._row_to_dict(r) for r in rows]

    def get(self, radar_id: int) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM focus_radars WHERE id = ?", (radar_id,)).fetchone()
        if not row:
            return None
        d = self._row_to_dict(row)
        d["matched_count"] = len(self.list_timeline_emails(radar_id, limit=200))
        return d

    def create(
        self,
        *,
        name: str,
        description: str = "",
        keywords: list[str] | None = None,
        duration_days: int = 30,
    ) -> dict[str, Any]:
        clean_name = name.strip()[:40]
        if not clean_name:
            raise ValueError("专项雷达名称不能为空")
        clean_kws = [k.strip()[:24] for k in (keywords or []) if k and k.strip()][:12]
        if not clean_kws:
            clean_kws = [clean_name]

        with self.db.connect() as conn:
            active_cnt = conn.execute(
                "SELECT COUNT(*) AS c FROM focus_radars WHERE status = 'active'"
            ).fetchone()["c"]
            if active_cnt >= MAX_ACTIVE_RADARS:
                raise ValueError(
                    f"同时最多开启 {MAX_ACTIVE_RADARS} 个专项雷达，请先归档或删除已有雷达以保持聚焦。"
                )
            now = utc_now_iso()
            days = max(1, min(90, int(duration_days)))
            expires_at = (datetime.now(timezone.utc) + timedelta(days=days)).isoformat()
            cur = conn.execute(
                """
                INSERT INTO focus_radars (name, description, keywords_json, status, expires_at, created_at, updated_at)
                VALUES (?, ?, ?, 'active', ?, ?, ?)
                """,
                (
                    clean_name,
                    (description or "").strip()[:200],
                    json.dumps(clean_kws, ensure_ascii=False),
                    expires_at,
                    now,
                    now,
                ),
            )
            new_id = int(cur.lastrowid)
        return self.get(new_id)  # type: ignore[return-value]

    def update(
        self,
        radar_id: int,
        *,
        name: str | None = None,
        description: str | None = None,
        keywords: list[str] | None = None,
        status: str | None = None,
    ) -> dict[str, Any] | None:
        existing = self.get(radar_id)
        if not existing:
            return None
        next_name = (name.strip()[:40] if name is not None else existing["name"]) or existing["name"]
        next_desc = description.strip()[:200] if description is not None else existing["description"]
        next_kws = (
            [k.strip()[:24] for k in keywords if k and k.strip()][:12]
            if keywords is not None
            else existing["keywords"]
        )
        next_status = status if status in ("active", "archived") else existing["status"]

        with self.db.connect() as conn:
            if next_status == "active" and existing["status"] != "active":
                active_cnt = conn.execute(
                    "SELECT COUNT(*) AS c FROM focus_radars WHERE status = 'active' AND id != ?",
                    (radar_id,),
                ).fetchone()["c"]
                if active_cnt >= MAX_ACTIVE_RADARS:
                    raise ValueError(f"同时最多开启 {MAX_ACTIVE_RADARS} 个专项雷达")
            conn.execute(
                """
                UPDATE focus_radars
                SET name = ?, description = ?, keywords_json = ?, status = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    next_name,
                    next_desc,
                    json.dumps(next_kws, ensure_ascii=False),
                    next_status,
                    utc_now_iso(),
                    radar_id,
                ),
            )
        return self.get(radar_id)

    def renew(self, radar_id: int, extra_days: int = 30) -> dict[str, Any] | None:
        existing = self.get(radar_id)
        if not existing:
            return None
        days = max(1, min(90, int(extra_days)))
        new_exp = (datetime.now(timezone.utc) + timedelta(days=days)).isoformat()
        with self.db.connect() as conn:
            if existing["status"] != "active":
                active_cnt = conn.execute(
                    "SELECT COUNT(*) AS c FROM focus_radars WHERE status = 'active' AND id != ?",
                    (radar_id,),
                ).fetchone()["c"]
                if active_cnt >= MAX_ACTIVE_RADARS:
                    raise ValueError(f"同时最多开启 {MAX_ACTIVE_RADARS} 个专项雷达")
            conn.execute(
                "UPDATE focus_radars SET status = 'active', expires_at = ?, updated_at = ? WHERE id = ?",
                (new_exp, utc_now_iso(), radar_id),
            )
        return self.get(radar_id)

    def archive(self, radar_id: int) -> dict[str, Any] | None:
        return self.update(radar_id, status="archived")

    def delete(self, radar_id: int) -> bool:
        with self.db.connect() as conn:
            cur = conn.execute("DELETE FROM focus_radars WHERE id = ?", (radar_id,))
        return cur.rowcount > 0

    def list_timeline_emails(
        self,
        radar_id: int,
        *,
        days: int | None = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        """Aggregate all emails matching this Focus Radar across accounts & categories chronologically."""
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM focus_radars WHERE id = ?", (radar_id,)).fetchone()
        if not row:
            return []
        radar = self._row_to_dict(row)

        email_repo = EmailRepository(self.db)
        candidates = email_repo.list_emails(
            days=days,
            group_threads=False,
            exclude_noise=False,
            limit=max(limit * 3, 300),
        )
        matched: list[dict[str, Any]] = []
        for item in candidates:
            # Check persisted radar match OR deterministic keyword match on subject/sender/summary/snippet
            analysis = item.get("analysis") or {}
            persisted_ids = analysis.get("matched_radar_ids") or []
            if radar_id in persisted_ids:
                matched.append(item)
                continue
            hit_ids = match_radars_for_text(
                subject=item.get("subject", ""),
                sender_name=item.get("sender_name", ""),
                sender_email=item.get("sender_email", ""),
                body_text=item.get("snippet", ""),
                summary=analysis.get("summary", ""),
                radars=[radar],
            )
            if radar_id in hit_ids:
                matched.append(item)
            if len(matched) >= limit:
                break
        return matched
