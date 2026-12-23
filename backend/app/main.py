"""EmailBuddy FastAPI application entrypoint."""

from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from app.api.accounts import router as accounts_router
from app.api.agent import router as agent_router
from app.api.briefings import router as briefings_router
from app.api.emails import router as emails_router
from app.api.materials import router as materials_router
from app.api.prep_cards import router as prep_cards_router
from app.api.profile import router as profile_router
from app.api.radars import router as radars_router
from app.api.rules import router as rules_router
from app.api.settings import router as settings_router
from app.api.style import router as style_router
from app.db.database import db
from app.db.repositories.job_repo import SyncJobRepository
from app.services.event_bus import event_bus
from app.services.job_manager import periodic_scheduler


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db.init()
    SyncJobRepository(db).cleanup_stale_running()
    periodic_scheduler.start()
    try:
        yield
    finally:
        periodic_scheduler.stop()


app = FastAPI(
    title="EmailBuddy API",
    version="2.0.0",
    description="Local-first multi-mailbox read-only aggregator, hybrid triage, grounded briefing & PydanticAI Email Agent API",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(accounts_router)
app.include_router(settings_router)
app.include_router(emails_router)
app.include_router(briefings_router)
app.include_router(rules_router)
app.include_router(agent_router)
app.include_router(profile_router)
app.include_router(radars_router)
app.include_router(materials_router)
app.include_router(style_router)
app.include_router(prep_cards_router)


@app.get("/api/events")
def stream_global_events() -> StreamingResponse:
    """Global lightweight SSE channel pushing silent email & briefing updates to the frontend."""
    return StreamingResponse(
        event_bus.stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/health")
def health() -> dict:
    return {
        "status": "ok",
        "version": "2.1.0",
        "readonly_imap": True,
        "gmail_oauth": True,
        "agent_enabled": True,
    }


# Single-process static frontend hosting (used by EmailBuddy.app and production builds)
_FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if (_FRONTEND_DIST / "assets").is_dir():
    app.mount(
        "/assets",
        StaticFiles(directory=str(_FRONTEND_DIST / "assets")),
        name="frontend-assets",
    )


@app.get("/", include_in_schema=False)
@app.get("/{full_path:path}", include_in_schema=False)
def serve_frontend_spa(full_path: str = ""):
    """Serve built frontend SPA when frontend/dist exists; never shadow /api/*."""
    if full_path.startswith("api/") or full_path == "api":
        raise HTTPException(status_code=404, detail="Not Found")
    index_file = _FRONTEND_DIST / "index.html"
    if not index_file.is_file():
        raise HTTPException(
            status_code=404,
            detail="Frontend bundle not built yet. Run `cd frontend && npm run build`.",
        )
    if full_path:
        candidate = (_FRONTEND_DIST / full_path).resolve()
        if str(candidate).startswith(str(_FRONTEND_DIST.resolve())) and candidate.is_file():
            return FileResponse(candidate)
    return FileResponse(index_file)
