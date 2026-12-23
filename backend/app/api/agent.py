"""FastAPI routes for v2.0 EmailBuddy Conversational Agent (SSE streaming + sessions)."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.agent.action_proposals import execute_local_action, validate_action_proposal
from app.agent.email_agent import stream_agent_chat
from app.db.repositories.agent_repo import AgentRepository
from app.db.repositories.email_repo import EmailRepository
from app.services.briefing_refresher import briefing_refresher

router = APIRouter(prefix="/api/agent", tags=["agent"])
agent_repo = AgentRepository()
email_repo = EmailRepository()


class AgentChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    session_id: int | None = None
    email_id: int | None = None


class CreateSessionRequest(BaseModel):
    title: str = Field(default="新对话", max_length=80)
    email_id: int | None = None


@router.get("/sessions")
def list_sessions(
    include_email_bound: bool = Query(default=True),
    limit: int = Query(default=25, ge=1, le=100),
) -> dict:
    return {"sessions": agent_repo.list_sessions(include_email_bound=include_email_bound, limit=limit)}


@router.post("/sessions")
def create_session(payload: CreateSessionRequest | None = None) -> dict:
    req = payload or CreateSessionRequest()
    if req.email_id is not None:
        detail = email_repo.get_detail(req.email_id)
        if not detail:
            raise HTTPException(status_code=404, detail="关联邮件不存在")
        session = agent_repo.get_or_create_email_session(
            email_id=req.email_id,
            default_title=detail.get("subject", "邮件对话")[:40],
        )
    else:
        session = agent_repo.create_session(title=req.title, email_id=None)
    messages = agent_repo.list_messages(session["id"])
    return {"session": session, "messages": messages}


@router.get("/sessions/by-email/{email_id}")
def get_email_session(email_id: int) -> dict:
    detail = email_repo.get_detail(email_id)
    if not detail:
        raise HTTPException(status_code=404, detail="邮件不存在")
    session = agent_repo.get_or_create_email_session(
        email_id=email_id,
        default_title=detail.get("subject", "邮件对话")[:40],
    )
    return {"session": session, "messages": agent_repo.list_messages(session["id"])}


@router.get("/sessions/{session_id}")
def get_session_detail(session_id: int) -> dict:
    session = agent_repo.get_session(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="会话不存在")
    return {"session": session, "messages": agent_repo.list_messages(session_id)}


@router.delete("/sessions/{session_id}")
def delete_session(session_id: int) -> dict:
    ok = agent_repo.delete_session(session_id)
    if not ok:
        raise HTTPException(status_code=404, detail="会话不存在")
    return {"ok": True}


@router.post("/chat/stream")
async def chat_stream(payload: AgentChatRequest) -> StreamingResponse:
    async def event_gen() -> AsyncIterator[str]:
        async for evt in stream_agent_chat(
            message=payload.message,
            session_id=payload.session_id,
            email_id=payload.email_id,
        ):
            name = evt["event"]
            data = json.dumps(evt["data"], ensure_ascii=False)
            yield f"event: {name}\ndata: {data}\n\n"

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


def _load_pending_proposal(message_id: int) -> dict:
    message = agent_repo.get_message(message_id)
    if not message:
        raise HTTPException(status_code=404, detail="消息不存在")
    proposal = message.get("action_proposal")
    if not isinstance(proposal, dict) or not proposal:
        raise HTTPException(status_code=404, detail="该消息没有待确认的本地操作")
    if proposal.get("status") in ("applied", "dismissed"):
        raise HTTPException(status_code=400, detail="该操作已处理，请重新发起")
    return proposal


@router.post("/actions/{message_id}/confirm")
def confirm_agent_action(message_id: int) -> dict:
    """Execute a user-confirmed local-only action proposed by the Agent (never writes to remote mailbox)."""
    proposal = _load_pending_proposal(message_id)
    try:
        validated = validate_action_proposal(
            action_type=proposal.get("action_type", ""),
            payload=proposal.get("payload") or {},
            title=proposal.get("title", ""),
            description=proposal.get("description", ""),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        outcome = execute_local_action(validated, database=agent_repo.db)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    updated = agent_repo.update_message_action_status(message_id, "applied")
    briefing_refresher.schedule_refresh(reason="agent_action", debounce_seconds=3.0)
    return {
        "ok": True,
        "status": "applied",
        "summary": outcome.get("summary", ""),
        "result": outcome.get("result"),
        "action_proposal": (updated or {}).get("action_proposal") or {**proposal, "status": "applied"},
    }


@router.post("/actions/{message_id}/dismiss")
def dismiss_agent_action(message_id: int) -> dict:
    """Dismiss a proposed local action without mutating any local or remote state."""
    proposal = _load_pending_proposal(message_id)
    updated = agent_repo.update_message_action_status(message_id, "dismissed")
    return {
        "ok": True,
        "status": "dismissed",
        "action_proposal": (updated or {}).get("action_proposal") or {**proposal, "status": "dismissed"},
    }
