"""Inline MIME image (cid:) extraction, safe MIME detection, and HTML URL rewriting."""

from __future__ import annotations

import email.message
import re
from urllib.parse import quote, unquote

from app.providers.base import InlineImage

MAX_INLINE_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MB safety cap per inline image

SAFE_IMAGE_MIMES: dict[str, str] = {
    "image/png": "image/png",
    "image/jpeg": "image/jpeg",
    "image/jpg": "image/jpeg",
    "image/pjpeg": "image/jpeg",
    "image/gif": "image/gif",
    "image/webp": "image/webp",
    "image/bmp": "image/bmp",
    "image/x-ms-bmp": "image/bmp",
    "image/avif": "image/avif",
    "image/x-icon": "image/x-icon",
    "image/vnd.microsoft.icon": "image/x-icon",
}

EXT_TO_MIME: dict[str, str] = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".avif": "image/avif",
    ".ico": "image/x-icon",
}

# Match src="cid:...", src='cid:...', src=cid:... (case-insensitive)
_CID_ATTR_RE = re.compile(
    r"""(?P<prefix>\b(?:src|background)\s*=\s*)(?P<quote>["']?)\s*cid:(?P<cid>[^"'\s>]+)(?P=quote)""",
    re.IGNORECASE,
)

# Match CSS url("cid:..."), url('cid:...'), url(cid:...)
_CID_CSS_URL_RE = re.compile(
    r"""url\(\s*(?P<quote>["']?)\s*cid:(?P<cid>[^"'\s)]+)\s*(?P=quote)\s*\)""",
    re.IGNORECASE,
)


def normalize_cid(raw: str) -> str:
    """Normalize a MIME Content-ID or HTML cid: reference to a canonical lookup key."""
    val = (raw or "").strip()
    if val.startswith("<") and val.endswith(">"):
        val = val[1:-1].strip()
    if val.lower().startswith("cid:"):
        val = val[4:].strip()
    if val.startswith("<") and val.endswith(">"):
        val = val[1:-1].strip()
    if "%" in val:
        val = unquote(val).strip()
    return val


def _sniff_image_mime(data: bytes) -> str | None:
    """Sniff safe raster image MIME types from magic bytes."""
    if not data or len(data) < 4:
        return None
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data.startswith(b"BM"):
        return "image/bmp"
    if len(data) >= 12 and data[4:8] == b"ftyp" and b"avif" in data[8:16]:
        return "image/avif"
    return None


def infer_safe_image_mime(
    content_type: str,
    *,
    filename: str = "",
    cid: str = "",
    data: bytes = b"",
) -> str | None:
    """Resolve a safe raster image MIME type, handling Foxmail/QQ octet-stream quirks.

    Intentionally rejects SVG (`image/svg+xml`) and non-image payloads to eliminate inline XSS risk.
    """
    ct = (content_type or "").split(";", 1)[0].strip().lower()
    if ct in SAFE_IMAGE_MIMES:
        return SAFE_IMAGE_MIMES[ct]
    if ct == "image/svg+xml":
        return None

    # Sniff binary magic bytes first (reliable when clients send application/octet-stream)
    sniffed = _sniff_image_mime(data)
    if sniffed:
        return sniffed

    # Fallback to file / Content-ID extension when MIME is generic
    if ct in ("", "application/octet-stream", "binary/octet-stream"):
        for candidate in (filename, cid):
            lower = (candidate or "").strip().lower()
            for ext, mime in EXT_TO_MIME.items():
                if lower.endswith(ext):
                    return mime
    return None


def has_cid_references(html: str) -> bool:
    """Fast check whether an HTML body references any `cid:` inline resources."""
    return bool(html and "cid:" in html.lower())


def extract_cid_references(html: str) -> set[str]:
    """Return all normalized Content-IDs referenced via `cid:` in an HTML body."""
    if not has_cid_references(html):
        return set()
    refs: set[str] = set()
    for match in _CID_ATTR_RE.finditer(html):
        cid = normalize_cid(match.group("cid"))
        if cid:
            refs.add(cid)
    for match in _CID_CSS_URL_RE.finditer(html):
        cid = normalize_cid(match.group("cid"))
        if cid:
            refs.add(cid)
    return refs


def rewrite_cid_urls(html: str, email_id: int) -> str:
    """Rewrite `cid:...` references in HTML to EmailBuddy's local inline-image endpoint."""
    if not has_cid_references(html):
        return html

    def _replace_attr(match: re.Match[str]) -> str:
        prefix = match.group("prefix")
        cid = normalize_cid(match.group("cid"))
        if not cid:
            return match.group(0)
        url = f"/api/emails/{email_id}/cid?id={quote(cid, safe='')}"
        return f'{prefix}"{url}"'

    def _replace_css_url(match: re.Match[str]) -> str:
        cid = normalize_cid(match.group("cid"))
        if not cid:
            return match.group(0)
        url = f"/api/emails/{email_id}/cid?id={quote(cid, safe='')}"
        return f'url("{url}")'

    rewritten = _CID_ATTR_RE.sub(_replace_attr, html)
    rewritten = _CID_CSS_URL_RE.sub(_replace_css_url, rewritten)
    return rewritten


def extract_inline_images_from_message(
    msg: email.message.Message | None,
    *,
    max_bytes_per_image: int = MAX_INLINE_IMAGE_BYTES,
) -> list[InlineImage]:
    """Extract all safe inline `Content-ID` (and `Content-Location`) images from an RFC 822 message."""
    if msg is None:
        return []

    images: list[InlineImage] = []
    seen_cids: set[str] = set()

    for part in msg.walk():
        if part.is_multipart():
            continue

        raw_cid = part.get("Content-ID") or ""
        cid = normalize_cid(raw_cid)
        filename = (part.get_filename() or "").strip()

        # Some older clients reference inline images by Content-Location when Content-ID is absent
        if not cid:
            raw_loc = (part.get("Content-Location") or "").strip()
            if raw_loc and not raw_loc.lower().startswith(("http://", "https://")):
                cid = normalize_cid(raw_loc)

        if not cid or cid in seen_cids:
            continue

        payload = part.get_payload(decode=True)
        if not payload or len(payload) > max_bytes_per_image:
            continue

        mime = infer_safe_image_mime(
            part.get_content_type() or "",
            filename=filename,
            cid=cid,
            data=payload,
        )
        if not mime:
            continue

        seen_cids.add(cid)
        images.append(
            InlineImage(
                content_id=cid,
                content_type=mime,
                data=payload,
                filename=filename[:255],
            )
        )

    return images
