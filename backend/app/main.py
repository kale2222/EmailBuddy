"""EmailBuddy FastAPI application entrypoint."""

from __future__ import annotations

from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.accounts import router as accounts_router
from app.api.emails import router as emails_router
from app.api.settings import router as settings_router
from app.db.database import db


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db.init()
    yield


app = FastAPI(
    title="EmailBuddy API",
    version="0.1.0",
    description="Local-first multi-mailbox read-only aggregator & AI triage API",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(accounts_router)
app.include_router(settings_router)
app.include_router(emails_router)


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "version": "0.1.0", "readonly_imap": True}
