"""Email listing, detail reading, local state markers, category correction, and async sync jobs."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field

from app.agent.schemas import EmailCategory
from app.db.database import db
from app.db.repositories.email_repo import EmailRepository
from app.db.repositories.feedback_repo import FeedbackRepository
from app.db.repositories.rule_repo import RuleRepository
from app.services.briefing_refresher import briefing_refresher
from app.services.calendar_ics import build_email_ics
from app.services.inline_image_service import resolve_inline_image
from app.services.job_manager import job_manager
from app.services.sync_service import analyze_pending_emails, run_sync_and_analyze

router = APIRouter(prefix="/api/emails", tags=["emails"])
email_repo = EmailRepository()
feedback_repo = FeedbackRepository()


class EmailStateUpdate(BaseModel):
    is_handled: bool | None = None
    is_starred: bool | None = None
    snoozed_until: str | None = None
    clear_snooze: bool = False


class BatchStateUpdate(BaseModel):
    email_ids: list[int]
    is_handled: bool


class CategoryCorrectionRequest(BaseModel):
    category: EmailCategory
    note: str = Field(default="", max_length=200)


class SyncRequest(BaseModel):
    account_id: int | None = None
    days: int | None = Field(default=None, ge=1, le=60)
    retry_failed: bool = False


class NotificationAckRequest(BaseModel):
    email_ids: list[int] = Field(default_factory=list)


@router.get("")
def list_emails(
    account_id: int | None = Query(default=None),
    days: int | None = Query(default=None, ge=1, le=365),
    q: str | None = Query(default=None),
    group_threads: bool = Query(default=True),
    hide_handled: bool = Query(default=False),
    only_starred: bool = Query(default=False),
    only_snoozed: bool = Query(default=False),
    limit: int = Query(default=250, ge=1, le=500),
) -> dict:
    return {
        "emails": email_repo.list_emails(
            account_id=account_id,
            days=days,
            q=q,
            group_threads=group_threads,
            hide_handled=hide_handled,
            only_starred=only_starred,
            only_snoozed=only_snoozed,
            limit=limit,
        )
    }


@router.get("/notifications/pending")
def get_pending_notifications() -> dict:
    return {"items": email_repo.list_unnotified_urgent(hours=24)}


@router.post("/notifications/ack")
def ack_notifications(payload: NotificationAckRequest) -> dict:
    marked = email_repo.mark_notified(payload.email_ids)
    return {"ok": True, "marked": marked}


@router.post("/batch-state")
def batch_update_email_state(payload: BatchStateUpdate) -> dict:
    updated = email_repo.batch_update_state(payload.email_ids, is_handled=payload.is_handled)
    if updated > 0:
        briefing_refresher.schedule_refresh(reason="batch_sweep", debounce_seconds=3.0)
    return {"ok": True, "updated": updated}


@router.get("/feedback/summary")
def get_feedback_summary() -> dict:
    return feedback_repo.summary()


@router.get("/stats/triage")
def get_triage_stats() -> dict:
    return email_repo.get_triage_stats()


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
def trigger_reanalyze_async(
    force_all: bool = Query(default=False),
    days: int | None = Query(default=None, ge=1, le=365),
) -> dict:
    job, created = job_manager.start_reanalyze_job(force_all=force_all, days=days)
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
def reanalyze_emails(
    force_all: bool = Query(default=False),
    days: int | None = Query(default=None, ge=1, le=365),
) -> dict:
    ok, failed, skipped = analyze_pending_emails(
        database=db,
        include_failed=True,
        force_all=force_all,
        days=days,
    )
    return {
        "analyzed_ok": ok,
        "analyzed_failed": failed,
        "ai_skipped_reason": skipped,
    }


@router.get("/{email_id}/cid")
def get_email_inline_image(
    email_id: int,
    id: str = Query(..., min_length=1, max_length=512),
) -> Response:
    resolved = resolve_inline_image(email_id, id, database=db)
    if resolved is None:
        raise HTTPException(status_code=404, detail="内嵌图片不存在")
    data, content_type = resolved
    return Response(
        content=data,
        media_type=content_type,
        headers={
            "Cache-Control": "private, max-age=604800",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/{email_id}/calendar.ics")
def export_email_calendar(email_id: int) -> Response:
    email = email_repo.get_detail(email_id)
    if not email:
        raise HTTPException(status_code=404, detail="邮件不存在")
    try:
        ics_text, filename = build_email_ics(email)
    except ValueError:
        raise HTTPException(status_code=400, detail="该邮件没有可解析的事件时间，无法导出日历")
    return Response(
        content=ics_text.encode("utf-8"),
        media_type="text/calendar; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/{email_id}")
def get_email_detail(email_id: int) -> dict:
    email = email_repo.get_detail(email_id)
    if not email:
        raise HTTPException(status_code=404, detail="邮件不存在")
    return {"email": email}


@router.patch("/{email_id}/state")
def update_email_state(email_id: int, payload: EmailStateUpdate) -> dict:
    kwargs: dict = {
        "is_handled": payload.is_handled,
        "is_starred": payload.is_starred,
        "clear_snooze": payload.clear_snooze,
    }
    # Distinguish "field absent" (keep snooze) from explicit null (clear snooze).
    if "snoozed_until" in payload.model_fields_set:
        kwargs["snoozed_until"] = payload.snoozed_until
    updated = email_repo.update_state(email_id, **kwargs)
    if not updated:
        raise HTTPException(status_code=404, detail="邮件不存在")
    if payload.is_handled is not None:
        briefing_refresher.schedule_refresh(reason="handled_toggle", debounce_seconds=3.0)
    return updated


@router.patch("/{email_id}/category")
def correct_email_category(email_id: int, payload: CategoryCorrectionRequest) -> dict:
    meta = email_repo.override_category(email_id, payload.category)
    if not meta:
        raise HTTPException(status_code=404, detail="邮件不存在")

    feedback_id = None
    if meta["original_category"] != payload.category:
        feedback_id = feedback_repo.log_correction(
            email_id=email_id,
            original_category=meta["original_category"],
            corrected_category=payload.category,
            model_used=meta["model_used"],
            prompt_version=meta["prompt_version"],
            note=payload.note,
        )
        briefing_refresher.schedule_refresh(reason="category_correction", debounce_seconds=3.0)

    suggestion = None
    detail = email_repo.get_detail(email_id)
    if detail:
        suggestion = feedback_repo.suggest_sender_rule(
            sender_email=detail.get("sender_email") or "",
            corrected_category=payload.category,
            existing_rules=RuleRepository().list_all(),
        )

    return {
        "ok": True,
        "category": payload.category,
        "original_category": meta["original_category"],
        "feedback_id": feedback_id,
        "rule_suggestion": suggestion,
    }
