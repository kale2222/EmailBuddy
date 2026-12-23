"""On-demand, read-only attachment text extraction with SQLite caching.

Public contract (imported by the Email Agent):

    extract_attachments_for_email(email_id: int, *, database: Database = db) -> list[dict[str, Any]]

Each returned dict has exactly these keys:
    filename, content_type, size_bytes, extracted_text, extract_status

`extract_status` is one of:
    "ok"           text was extracted (see `extracted_text`)
    "empty"        supported type, but the file carries no readable text
    "unsupported"  binary type we intentionally do not parse (.zip/.png/.exe/...)
    "error"        supported type, but parsing failed (corrupt file)

Extraction is cached in `email_attachments_cache`, so repeated questions about the same email
cost zero additional IMAP/Gmail fetches.
"""

from __future__ import annotations

import io
import logging
import re
import threading
import time
import xml.etree.ElementTree as ET
import zipfile
from typing import Any

from app.db.database import Database, db, utc_now_iso
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.email_repo import EmailRepository
from app.providers.factory import build_mail_provider

logger = logging.getLogger(__name__)

MAX_EXTRACT_CHARS = 12_000
MAX_PDF_PAGES = 15
MAX_XLSX_SHEETS = 3

TEXT_EXTENSIONS = {".txt", ".md", ".csv", ".json", ".log"}

_DOCX_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_XLSX_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_XLSX_SHEET_RE = re.compile(r"^xl/worksheets/sheet(\d+)\.xml$")

_EMPTY_COOLDOWN_SECONDS = 60.0
_locks_guard = threading.Lock()
_email_locks: dict[int, threading.Lock] = {}
_empty_cooldown: dict[int, float] = {}


def _get_email_lock(email_id: int) -> threading.Lock:
    with _locks_guard:
        lock = _email_locks.get(email_id)
        if lock is None:
            lock = threading.Lock()
            _email_locks[email_id] = lock
        return lock


def _in_cooldown(email_id: int) -> bool:
    with _locks_guard:
        last = _empty_cooldown.get(email_id, 0.0)
    return time.monotonic() - last < _EMPTY_COOLDOWN_SECONDS


def _mark_cooldown(email_id: int) -> None:
    with _locks_guard:
        _empty_cooldown[email_id] = time.monotonic()


def _decode_text(data: bytes) -> str:
    for encoding in ("utf-8", "gb18030"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def _extract_pdf(data: bytes) -> str:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    chunks: list[str] = []
    for page in reader.pages[:MAX_PDF_PAGES]:
        try:
            chunks.append(page.extract_text() or "")
        except Exception:
            continue
    return "\n".join(chunk for chunk in chunks if chunk.strip())


def _extract_docx(data: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        root = ET.fromstring(zf.read("word/document.xml"))

    paragraphs: list[str] = []
    for para in root.iter(f"{_DOCX_NS}p"):
        line = "".join(node.text or "" for node in para.iter(f"{_DOCX_NS}t")).strip()
        if line:
            paragraphs.append(line)
    return "\n".join(paragraphs)


def _extract_xlsx(data: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        names = zf.namelist()

        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in names:
            sroot = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in sroot.iter(f"{_XLSX_NS}si"):
                shared_strings.append("".join(t.text or "" for t in si.iter(f"{_XLSX_NS}t")))

        sheet_names = sorted(
            (n for n in names if _XLSX_SHEET_RE.match(n)),
            key=lambda n: int(_XLSX_SHEET_RE.match(n).group(1)),  # type: ignore[union-attr]
        )[:MAX_XLSX_SHEETS]

        lines: list[str] = []
        for sheet_name in sheet_names:
            root = ET.fromstring(zf.read(sheet_name))
            lines.append(f"# {sheet_name}")
            for row in root.iter(f"{_XLSX_NS}row"):
                cells: list[str] = []
                for cell in row.iter(f"{_XLSX_NS}c"):
                    cell_type = cell.get("t")
                    if cell_type == "s":
                        value_node = cell.find(f"{_XLSX_NS}v")
                        raw_index = (value_node.text or "") if value_node is not None else ""
                        index = int(raw_index) if raw_index.isdigit() else -1
                        cells.append(shared_strings[index] if 0 <= index < len(shared_strings) else "")
                    elif cell_type == "inlineStr":
                        cells.append("".join(t.text or "" for t in cell.iter(f"{_XLSX_NS}t")))
                    else:
                        value_node = cell.find(f"{_XLSX_NS}v")
                        cells.append((value_node.text or "") if value_node is not None else "")
                row_line = "\t".join(cells).rstrip()
                if row_line.strip():
                    lines.append(row_line)

    return "\n".join(lines)


def extract_text_from_attachment(filename: str, content_type: str, data: bytes) -> tuple[str, str]:
    """Return `(extracted_text, extract_status)` for one attachment payload."""
    del content_type  # extension-driven dispatch keeps behavior deterministic across mail clients
    lower_name = (filename or "").strip().lower()
    ext = f".{lower_name.rsplit('.', 1)[-1]}" if "." in lower_name else ""

    try:
        if ext == ".pdf":
            text = _extract_pdf(data)
        elif ext == ".docx":
            text = _extract_docx(data)
        elif ext == ".xlsx":
            text = _extract_xlsx(data)
        elif ext in TEXT_EXTENSIONS:
            text = _decode_text(data)
        else:
            return "", "unsupported"
    except Exception as exc:
        logger.warning("Attachment text extraction failed for %s: %s", filename, exc)
        return "", "error"

    cleaned = (text or "").strip()
    if not cleaned:
        return "", "empty"
    return cleaned[:MAX_EXTRACT_CHARS], "ok"


def _read_cache(database: Database, email_id: int) -> list[dict[str, Any]]:
    with database.connect() as conn:
        rows = conn.execute(
            """
            SELECT filename, content_type, size_bytes, extracted_text, extract_status
            FROM email_attachments_cache
            WHERE email_id = ?
            ORDER BY id ASC
            """,
            (email_id,),
        ).fetchall()
    return [
        {
            "filename": row["filename"],
            "content_type": row["content_type"],
            "size_bytes": int(row["size_bytes"] or 0),
            "extracted_text": row["extracted_text"],
            "extract_status": row["extract_status"],
        }
        for row in rows
    ]


def _save_cache(database: Database, email_id: int, records: list[dict[str, Any]]) -> None:
    now = utc_now_iso()
    with database.connect() as conn:
        for rec in records:
            conn.execute(
                """
                INSERT INTO email_attachments_cache (
                    email_id, filename, content_type, size_bytes, extracted_text, extract_status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(email_id, filename) DO UPDATE SET
                    content_type = excluded.content_type,
                    size_bytes = excluded.size_bytes,
                    extracted_text = excluded.extracted_text,
                    extract_status = excluded.extract_status,
                    created_at = excluded.created_at
                """,
                (
                    email_id,
                    rec["filename"],
                    rec["content_type"],
                    rec["size_bytes"],
                    rec["extracted_text"],
                    rec["extract_status"],
                    now,
                ),
            )


def extract_attachments_for_email(
    email_id: int,
    *,
    database: Database = db,
) -> list[dict[str, Any]]:
    """Return extracted attachment text for one email, hydrating from the mail provider on demand.

    Fast path reads `email_attachments_cache`; the slow path performs a single read-only provider
    fetch guarded by a per-email single-flight lock.
    """
    cached = _read_cache(database, email_id)
    if cached:
        return cached

    lock = _get_email_lock(email_id)
    with lock:
        cached = _read_cache(database, email_id)
        if cached:
            return cached

        if _in_cooldown(email_id):
            return []

        ref = EmailRepository(database).get_email_sync_ref(email_id)
        if not ref:
            return []

        account = AccountRepository(database).get_raw(int(ref["account_id"]))
        if not account:
            return []

        try:
            provider = build_mail_provider(account, database=database)
            attachments = provider.fetch_attachments_by_uid(str(ref["message_uid"]))
        except Exception as exc:
            logger.warning("On-demand attachment fetch failed for email %s: %s", email_id, exc)
            _mark_cooldown(email_id)
            return []

        if not attachments:
            _mark_cooldown(email_id)
            return []

        records: list[dict[str, Any]] = []
        for att in attachments:
            text, status = extract_text_from_attachment(att.filename, att.content_type, att.data)
            records.append(
                {
                    "filename": att.filename,
                    "content_type": att.content_type,
                    "size_bytes": len(att.data or b""),
                    "extracted_text": text,
                    "extract_status": status,
                }
            )

        _save_cache(database, email_id, records)
        return records
