"""Email listing, detail reading, local state markers, and sync/analyze triggers."""

from __future__ import annotations

import json
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from app.config import DEFAULT_SYNC_DAYS
from app.db.database import db
from app.services.sync_service import analyze_pending_emails, run_sync_and_analyze

router = APIRouter(prefix="/api/emails", tags=["emails"])


class EmailStateUpdate(BaseModel):
    is_handled: bool | None = None
    is_starred: bool | None = None


class SyncRequest(BaseModel):
    account_id: int | None = None
    days: int = DEFAULT_SYNC_DAYS
    retry_failed: bool = False


def _serialize_email(row, include_body: bool = False) -> dict:
    tags: list[str] = []
    if row["tags_json"]:
        try:
            tags = json.loads(row["tags_json"])
        except json.JSONDecodeError:
            tags = []

    item = {
        "id": row["id"],
        "account_id": row["account_id"],
        "account_name": row["account_name"],
        "account_email": row["account_email"],
        "subject": row["subject"],
        "sender_name": row["sender_name"],
        "sender_email": row["sender_email"],
        "received_at": row["received_at"],
        "snippet": row["snippet"],
        "is_handled": bool(row["is_handled"]),
        "is_starred": bool(row["is_starred"]),
        "analysis_status": row["analysis_status"],
        "analysis_error": row["analysis_error"],
        "analysis": (
            {
                "category": row["category"],
                "summary": row["summary"],
                "reason": row["reason"],
                "event_time": row["event_time"],
                "event_end_at": row["event_end_at"],
                "event_location": row["event_location"],
                "tags": tags,
                "model_used": row["model_used"],
            }
            if row["category"]
            else None
        ),
    }
    if include_body:
        item["body_text"] = row["body_text"]
        item["body_html"] = row["body_html"]
    return item


@router.get("")
def list_emails(
    account_id: int | None = Query(default=None),
    hide_handled: bool = Query(default=False),
    only_starred: bool = Query(default=False),
    limit: int = Query(default=150, ge=1, le=500),
) -> dict:
    clauses: list[str] = []
    params: list = []
    if account_id is not None:
        clauses.append("e.account_id = ?")
        params.append(account_id)
    if hide_handled:
        clauses.append("e.is_handled = 0")
    if only_starred:
        clauses.append("e.is_starred = 1")

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    params.append(limit)

    with db.connect() as conn:
        rows = conn.execute(
            f"""
            SELECT e.*,
                   a.name AS account_name,
                   a.email AS account_email,
                   ea.category, ea.summary, ea.reason, ea.event_time, ea.event_end_at,
                   ea.event_location, ea.tags_json, ea.model_used
            FROM emails e
            JOIN accounts a ON a.id = e.account_id
            LEFT JOIN email_analyses ea ON ea.email_id = e.id
            {where_sql}
            ORDER BY e.received_at DESC
            LIMIT ?
            """,
            params,
        ).fetchall()

    return {"emails": [_serialize_email(r, include_body=False) for r in rows]}


@router.get("/{email_id}")
def get_email_detail(email_id: int) -> dict:
    with db.connect() as conn:
        row = conn.execute(
            """
            SELECT e.*,
                   a.name AS account_name,
                   a.email AS account_email,
                   ea.category, ea.summary, ea.reason, ea.event_time, ea.event_end_at,
                   ea.event_location, ea.tags_json, ea.model_used
            FROM emails e
            JOIN accounts a ON a.id = e.account_id
            LEFT JOIN email_analyses ea ON ea.email_id = e.id
            WHERE e.id = ?
            """,
            (email_id,),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="邮件不存在")
    return {"email": _serialize_email(row, include_body=True)}


@router.patch("/{email_id}/state")
def update_email_state(email_id: int, payload: EmailStateUpdate) -> dict:
    with db.connect() as conn:
        existing = conn.execute("SELECT * FROM emails WHERE id = ?", (email_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="邮件不存在")

        is_handled = int(payload.is_handled) if payload.is_handled is not None else existing["is_handled"]
        is_starred = int(payload.is_starred) if payload.is_starred is not None else existing["is_starred"]
        conn.execute(
            "UPDATE emails SET is_handled = ?, is_starred = ? WHERE id = ?",
            (is_handled, is_starred, email_id),
        )
    return {"ok": True, "is_handled": bool(is_handled), "is_starred": bool(is_starred)}


@router.post("/sync")
def trigger_sync(payload: SyncRequest | None = None) -> dict:
    req = payload or SyncRequest()
    result = run_sync_and_analyze(
        database=db,
        account_id=req.account_id,
        days=req.days,
        retry_failed=req.retry_failed,
    )
    return result.to_dict()


@router.post("/reanalyze")
def reanalyze_emails(force_all: bool = Query(default=False)) -> dict:
    ok, failed, skipped = analyze_pending_emails(
        database=db,
        include_failed=True,
        force_all=force_all,
    )
    return {
        "analyzed_ok": ok,
        "analyzed_failed": failed,
        "ai_skipped_reason": skipped,
    }
