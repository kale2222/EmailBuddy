"""Email listing, detail reading, local state markers, and async sync/analyze jobs."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.config import DEFAULT_SYNC_DAYS
from app.db.database import db
from app.db.repositories.email_repo import EmailRepository
from app.services.job_manager import job_manager
from app.services.sync_service import analyze_pending_emails, run_sync_and_analyze

router = APIRouter(prefix="/api/emails", tags=["emails"])
email_repo = EmailRepository()


class EmailStateUpdate(BaseModel):
    is_handled: bool | None = None
    is_starred: bool | None = None


class SyncRequest(BaseModel):
    account_id: int | None = None
    days: int = DEFAULT_SYNC_DAYS
    retry_failed: bool = False


@router.get("")
def list_emails(
    account_id: int | None = Query(default=None),
    hide_handled: bool = Query(default=False),
    only_starred: bool = Query(default=False),
    limit: int = Query(default=200, ge=1, le=500),
) -> dict:
    return {
        "emails": email_repo.list_emails(
            account_id=account_id,
            hide_handled=hide_handled,
            only_starred=only_starred,
            limit=limit,
        )
    }


@router.get("/jobs/latest")
def get_latest_job() -> dict:
    return {"job": job_manager.get_latest()}


@router.get("/jobs/{job_id}")
def get_job(job_id: str) -> dict:
    job = job_manager.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="同步任务不存在")
    return {"job": job}


@router.get("/jobs/{job_id}/events")
def stream_job_events(job_id: str) -> StreamingResponse:
    if not job_manager.get_job(job_id):
        raise HTTPException(status_code=404, detail="同步任务不存在")
    return StreamingResponse(
        job_manager.stream_events(job_id),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/sync/async", status_code=202)
def trigger_sync_async(payload: SyncRequest | None = None) -> dict:
    req = payload or SyncRequest()
    job, created = job_manager.start_sync_job(
        account_id=req.account_id,
        days=req.days,
        retry_failed=req.retry_failed,
    )
    return {"job": job, "created": created}


@router.post("/reanalyze/async", status_code=202)
def trigger_reanalyze_async(force_all: bool = Query(default=False)) -> dict:
    job, created = job_manager.start_reanalyze_job(force_all=force_all)
    return {"job": job, "created": created}


@router.post("/sync")
def trigger_sync_blocking(payload: SyncRequest | None = None) -> dict:
    """Backwards-compatible synchronous sync endpoint."""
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


@router.get("/{email_id}")
def get_email_detail(email_id: int) -> dict:
    email = email_repo.get_detail(email_id)
    if not email:
        raise HTTPException(status_code=404, detail="邮件不存在")
    return {"email": email}


@router.patch("/{email_id}/state")
def update_email_state(email_id: int, payload: EmailStateUpdate) -> dict:
    updated = email_repo.update_state(
        email_id, is_handled=payload.is_handled, is_starred=payload.is_starred
    )
    if not updated:
        raise HTTPException(status_code=404, detail="邮件不存在")
    return updated
