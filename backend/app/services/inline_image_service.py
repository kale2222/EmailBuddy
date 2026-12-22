"""Single-flight read-only inline image (`cid:`) resolution & on-demand hydration."""

from __future__ import annotations

import logging
import threading
import time

from app.db.database import Database, db
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.email_repo import EmailRepository
from app.providers.factory import build_mail_provider
from app.providers.inline_images import normalize_cid

logger = logging.getLogger(__name__)

_FAILED_COOLDOWN_SECONDS = 60.0
_locks_guard = threading.Lock()
_email_locks: dict[int, threading.Lock] = {}
_hydration_cooldown: dict[int, float] = {}


def _get_email_lock(email_id: int) -> threading.Lock:
    with _locks_guard:
        lock = _email_locks.get(email_id)
        if lock is None:
            lock = threading.Lock()
            _email_locks[email_id] = lock
        return lock


def resolve_inline_image(
    email_id: int,
    content_id: str,
    *,
    database: Database = db,
) -> tuple[bytes, str] | None:
    """Resolve an inline image from SQLite cache, or lazily hydrate it once from the mail provider.

    Uses a per-email single-flight lock so multiple concurrent `<img>` requests for the same email
    only trigger a single read-only IMAP/Gmail fetch.
    """
    cid = normalize_cid(content_id)
    if not cid:
        return None

    email_repo = EmailRepository(database)

    # Fast path: already cached locally in SQLite
    cached = email_repo.get_inline_image(email_id, cid)
    if cached is not None:
        return cached["data"], cached["content_type"]

    # Slow path: single-flight on-demand read-only hydration for pre-existing emails
    lock = _get_email_lock(email_id)
    with lock:
        # Double-check after acquiring lock (another concurrent <img> may have just hydrated it)
        cached = email_repo.get_inline_image(email_id, cid)
        if cached is not None:
            return cached["data"], cached["content_type"]

        # If this email already has cached inline images and this cid is absent, don't refetch
        if email_repo.has_inline_images(email_id):
            return None

        # Respect short cooldown after a failed remote fetch
        last_attempt = _hydration_cooldown.get(email_id, 0.0)
        if time.monotonic() - last_attempt < _FAILED_COOLDOWN_SECONDS:
            return None

        ref = email_repo.get_email_sync_ref(email_id)
        if not ref:
            return None

        account = AccountRepository(database).get_raw(int(ref["account_id"]))
        if not account:
            return None

        try:
            provider = build_mail_provider(account, database=database)
            images = provider.fetch_inline_images_by_uid(str(ref["message_uid"]))
            if images:
                email_repo.save_inline_images(email_id, images)
            else:
                _hydration_cooldown[email_id] = time.monotonic()
        except Exception as exc:
            logger.warning("On-demand inline image hydration failed for email %s: %s", email_id, exc)
            _hydration_cooldown[email_id] = time.monotonic()
            return None

    hydrated = email_repo.get_inline_image(email_id, cid)
    if hydrated is None:
        return None
    return hydrated["data"], hydrated["content_type"]
