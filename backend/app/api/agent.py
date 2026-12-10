"""FastAPI routes for v2.0 EmailBuddy Conversational Agent (SSE streaming + sessions)."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.agent.email_agent import stream_agent_chat
from app.db.repositories.agent_repo import AgentRepository
from app.db.repositories.email_repo import EmailRepository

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
