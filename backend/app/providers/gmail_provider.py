"""Read-only Gmail REST API provider (OAuth2, gmail.readonly scope).

Uses httpx (automatically honors local HTTP_PROXY/HTTPS_PROXY) with zero heavy Google SDK bloat.
"""

from __future__ import annotations

import base64
import email.utils
import json
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from typing import Any, Callable
from urllib.parse import urlencode

import httpx

from app.providers.base import (
    AttachmentData,
    HistoryHeaderItem,
    InlineImage,
    MailProvider,
    RawEmail,
    SentEmailItem,
)
from app.providers.imap_provider import (
    MAX_ATTACHMENT_BYTES,
    MAX_ATTACHMENTS_PER_EMAIL,
    html_to_clean_text,
    make_snippet,
)
from app.providers.inline_images import (
    MAX_INLINE_IMAGE_BYTES,
    has_cid_references,
    infer_safe_image_mime,
    normalize_cid,
)

GMAIL_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GMAIL_TOKEN_URL = "https://oauth2.googleapis.com/token"
GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1/users/me"
GMAIL_READONLY_SCOPE = "https://www.googleapis.com/auth/gmail.readonly"


def build_google_auth_url(*, client_id: str, redirect_uri: str, state: str) -> str:
    params = {
        "client_id": client_id.strip(),
        "redirect_uri": redirect_uri.strip(),
        "response_type": "code",
        "scope": GMAIL_READONLY_SCOPE,
        "access_type": "offline",
        "prompt": "consent",
        "state": state,
    }
    return f"{GMAIL_AUTH_URL}?{urlencode(params)}"


def exchange_code_for_tokens(
    *, client_id: str, client_secret: str, code: str, redirect_uri: str
) -> dict[str, Any]:
    with httpx.Client(timeout=20.0) as client:
        resp = client.post(
            GMAIL_TOKEN_URL,
            data={
                "code": code,
                "client_id": client_id.strip(),
                "client_secret": client_secret.strip(),
                "redirect_uri": redirect_uri.strip(),
                "grant_type": "authorization_code",
            },
        )
        resp.raise_for_status()
        data = resp.json()

    expires_in = int(data.get("expires_in", 3500))
    return {
        "access_token": data.get("access_token", ""),
        "refresh_token": data.get("refresh_token", ""),
        "expires_at": int(time.time()) + expires_in - 60,
        "scope": data.get("scope", GMAIL_READONLY_SCOPE),
    }


def _decode_b64url_bytes(data: str) -> bytes:
    if not data:
        return b""
    padded = data + "=" * (-len(data) % 4)
    try:
        return base64.urlsafe_b64decode(padded.encode("ascii"))
    except Exception:
        return b""


def _decode_b64url(data: str) -> str:
    raw = _decode_b64url_bytes(data)
    return raw.decode("utf-8", errors="replace") if raw else ""


def _extract_gmail_inline_parts(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Collect candidate inline image parts with Content-ID / Content-Location from a Gmail payload."""
    found: list[dict[str, Any]] = []
    seen_cids: set[str] = set()

    def _walk(part: dict[str, Any]) -> None:
        hdrs = {
            (h.get("name") or "").lower(): (h.get("value") or "").strip()
            for h in (part.get("headers") or [])
        }
        cid = normalize_cid(hdrs.get("content-id", ""))
        if not cid:
            loc = hdrs.get("content-location", "")
            if loc and not loc.lower().startswith(("http://", "https://")):
                cid = normalize_cid(loc)

        body = part.get("body") or {}
        if cid and cid not in seen_cids and (body.get("data") or body.get("attachmentId")):
            seen_cids.add(cid)
            found.append(
                {
                    "cid": cid,
                    "mime_type": (part.get("mimeType") or "").lower(),
                    "filename": (part.get("filename") or "").strip(),
                    "data": body.get("data") or "",
                    "attachment_id": body.get("attachmentId") or "",
                }
            )

        for child in part.get("parts") or []:
            if isinstance(child, dict):
                _walk(child)

    _walk(payload)
    return found


def _extract_mime_parts(payload: dict[str, Any]) -> tuple[str, str, bool]:
    """Recursively extract (plain_text, html_text, has_attachments) from a Gmail message payload."""
    plain_parts: list[str] = []
    html_parts: list[str] = []
    has_attachments = False

    def _walk(part: dict[str, Any]) -> None:
        nonlocal has_attachments
        mime = (part.get("mimeType") or "").lower()
        filename = (part.get("filename") or "").strip()
        body = part.get("body") or {}

        if filename and (body.get("attachmentId") or body.get("size", 0) > 0):
            has_attachments = True

        data = body.get("data") or ""
        if mime == "text/plain" and data and not filename:
            plain_parts.append(_decode_b64url(data))
        elif mime == "text/html" and data and not filename:
            html_parts.append(_decode_b64url(data))

        for child in part.get("parts") or []:
            if isinstance(child, dict):
                _walk(child)

    _walk(payload)
    body_html = "\n".join(p for p in html_parts if p.strip()).strip()
    body_text = "\n".join(p for p in plain_parts if p.strip()).strip()
    if not body_text and body_html:
        body_text = html_to_clean_text(body_html)
    return body_text, body_html, has_attachments


def _extract_gmail_attachment_parts(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Collect non-inline file attachment parts (filename + attachmentId/data) from a Gmail payload."""
    found: list[dict[str, Any]] = []

    def _walk(part: dict[str, Any]) -> None:
        filename = (part.get("filename") or "").strip()
        body = part.get("body") or {}
        mime = (part.get("mimeType") or "").lower()

        if filename and (body.get("attachmentId") or body.get("data")):
            hdrs = {
                (h.get("name") or "").lower(): (h.get("value") or "").strip()
                for h in (part.get("headers") or [])
            }
            is_inline_image = (
                mime.startswith("image/")
                and bool(hdrs.get("content-id"))
                and "inline" in hdrs.get("content-disposition", "").lower()
            )
            if not is_inline_image:
                found.append(
                    {
                        "filename": filename,
                        "mime_type": mime or "application/octet-stream",
                        "data": body.get("data") or "",
                        "attachment_id": body.get("attachmentId") or "",
                    }
                )

        for child in part.get("parts") or []:
            if isinstance(child, dict):
                _walk(child)

    _walk(payload)
    return found


def _parse_gmail_sent_message(msg: dict[str, Any]) -> SentEmailItem | None:
    """Convert a Gmail `format=full` sent message JSON into a read-only SentEmailItem."""
    mid = str(msg.get("id") or "")
    if not mid:
        return None

    payload = msg.get("payload") or {}
    headers: dict[str, str] = {}
    for h in payload.get("headers") or []:
        k = (h.get("name") or "").lower()
        if k and k not in headers:
            headers[k] = (h.get("value") or "").strip()

    to_emails = [
        addr.strip()
        for _name, addr in email.utils.getaddresses([headers.get("to", "")])
        if addr.strip()
    ]
    body_text, _body_html, _has_attachments = _extract_mime_parts(payload)

    internal_ms = msg.get("internalDate")
    if internal_ms and str(internal_ms).isdigit():
        sent_at = datetime.fromtimestamp(int(internal_ms) / 1000.0, tz=timezone.utc)
    else:
        sent_at = datetime.now(timezone.utc)
        raw_date = headers.get("date", "")
        if raw_date:
            try:
                dt = email.utils.parsedate_to_datetime(raw_date)
                if dt is not None:
                    sent_at = dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)
            except Exception:
                pass

    return SentEmailItem(
        uid=mid,
        to_emails=to_emails,
        subject=(headers.get("subject") or "").strip(),
        body_text=body_text,
        sent_at=sent_at,
    )


def parse_gmail_message(msg: dict[str, Any]) -> RawEmail:
    """Convert a Gmail REST API `format=full` message JSON into EmailBuddy's canonical RawEmail."""
    payload = msg.get("payload") or {}
    headers_list = payload.get("headers") or []
    headers: dict[str, str] = {}
    for h in headers_list:
        k = (h.get("name") or "").lower()
        if k and k not in headers:
            headers[k] = (h.get("value") or "").strip()

    subject = headers.get("subject") or "(无主题)"
    from_raw = headers.get("from") or ""
    sender_name, sender_email = email.utils.parseaddr(from_raw)
    if not sender_name:
        sender_name = sender_email or from_raw

    internal_ms = msg.get("internalDate")
    if internal_ms and str(internal_ms).isdigit():
        received_at = datetime.fromtimestamp(int(internal_ms) / 1000.0, tz=timezone.utc)
    else:
        date_hdr = headers.get("date")
        try:
            dt = email.utils.parsedate_to_datetime(date_hdr) if date_hdr else None
            received_at = dt.astimezone(timezone.utc) if dt else datetime.now(timezone.utc)
        except Exception:
            received_at = datetime.now(timezone.utc)

    body_text, body_html, has_attachments = _extract_mime_parts(payload)
    snippet = (msg.get("snippet") or "").strip() or make_snippet(body_text or subject)

    return RawEmail(
        uid=str(msg.get("id") or ""),
        message_id=headers.get("message-id", ""),
        subject=subject.strip(),
        sender_name=sender_name.strip(),
        sender_email=sender_email.strip().lower(),
        received_at=received_at,
        snippet=make_snippet(snippet),
        body_text=body_text,
        body_html=body_html,
        in_reply_to=headers.get("in-reply-to", ""),
        references_header=headers.get("references", "")[:1000],
        list_unsubscribe=headers.get("list-unsubscribe", "")[:500],
        has_attachments=has_attachments,
    )


class GmailOAuthProvider(MailProvider):
    """Strict read-only Gmail REST API provider with automatic OAuth2 token refresh."""

    def __init__(
        self,
        *,
        client_id: str,
        client_secret: str,
        token_data: dict[str, Any],
        on_token_refresh: Callable[[dict[str, Any]], None] | None = None,
        timeout: float = 20.0,
    ) -> None:
        self.client_id = client_id.strip()
        self.client_secret = client_secret.strip()
        self.token_data = dict(token_data)
        self.on_token_refresh = on_token_refresh
        self.timeout = timeout

    def _ensure_access_token(self, client: httpx.Client) -> str:
        access = self.token_data.get("access_token") or ""
        expires_at = int(self.token_data.get("expires_at") or 0)
        if access and time.time() < expires_at:
            return access

        refresh_token = self.token_data.get("refresh_token") or ""
        if not refresh_token:
            if access:
                return access
            raise RuntimeError("Gmail 授权已过期且缺少 refresh_token，请在设置中重新授权")

        resp = client.post(
            GMAIL_TOKEN_URL,
            data={
                "client_id": self.client_id,
                "client_secret": self.client_secret,
                "refresh_token": refresh_token,
                "grant_type": "refresh_token",
            },
        )
        if resp.status_code != 200:
            raise RuntimeError(f"Gmail Token 刷新失败 ({resp.status_code})，请重新授权")

        refreshed = resp.json()
        self.token_data["access_token"] = refreshed.get("access_token", "")
        self.token_data["expires_at"] = int(time.time()) + int(refreshed.get("expires_in", 3500)) - 60
        if self.on_token_refresh:
            self.on_token_refresh(self.token_data)
        return self.token_data["access_token"]

    def _headers(self, client: httpx.Client) -> dict[str, str]:
        token = self._ensure_access_token(client)
        return {"Authorization": f"Bearer {token}"}

    def get_profile(self) -> dict[str, Any]:
        with httpx.Client(timeout=self.timeout) as client:
            resp = client.get(f"{GMAIL_API_BASE}/profile", headers=self._headers(client))
            resp.raise_for_status()
            return resp.json()

    def test_connection(self) -> tuple[bool, str]:
        try:
            profile = self.get_profile()
            total = profile.get("messagesTotal", 0)
            addr = profile.get("emailAddress", "")
            return True, f"Gmail OAuth2 连接正常（只读模式，{addr}，共 {total} 封邮件）"
        except Exception as exc:
            return False, f"Gmail 连接失败：{exc}"

    def fetch_recent(
        self,
        days: int = 7,
        last_uid: int | None = None,
        existing_uids: set[str] | None = None,
    ) -> list[RawEmail]:
        del last_uid  # Gmail uses alphanumeric message IDs, deduplicated via existing_uids + SQLite UNIQUE
        known = existing_uids or set()
        query = f"in:inbox newer_than:{max(1, days)}d"
        results: list[RawEmail] = []

        with httpx.Client(timeout=self.timeout) as client:
            headers = self._headers(client)
            list_resp = client.get(
                f"{GMAIL_API_BASE}/messages",
                headers=headers,
                params={"q": query, "maxResults": 100},
            )
            list_resp.raise_for_status()
            msg_stubs = list_resp.json().get("messages") or []

            for stub in msg_stubs:
                mid = str(stub.get("id") or "")
                if not mid or mid in known:
                    continue
                detail_resp = client.get(
                    f"{GMAIL_API_BASE}/messages/{mid}",
                    headers=headers,
                    params={"format": "full"},
                )
                if detail_resp.status_code != 200:
                    continue
                detail_json = detail_resp.json()
                parsed = parse_gmail_message(detail_json)
                if has_cid_references(parsed.body_html):
                    parsed.inline_images = self._resolve_inline_images_from_payload(
                        client, headers, mid, detail_json.get("payload") or {}
                    )
                results.append(parsed)

        return results

    def _resolve_inline_images_from_payload(
        self,
        client: httpx.Client,
        headers: dict[str, str],
        mid: str,
        payload: dict[str, Any],
    ) -> list[InlineImage]:
        candidates = _extract_gmail_inline_parts(payload)
        images: list[InlineImage] = []
        for item in candidates:
            raw_bytes = b""
            if item["data"]:
                raw_bytes = _decode_b64url_bytes(item["data"])
            elif item["attachment_id"]:
                att_resp = client.get(
                    f"{GMAIL_API_BASE}/messages/{mid}/attachments/{item['attachment_id']}",
                    headers=headers,
                )
                if att_resp.status_code == 200:
                    raw_bytes = _decode_b64url_bytes(att_resp.json().get("data") or "")
            if not raw_bytes or len(raw_bytes) > MAX_INLINE_IMAGE_BYTES:
                continue
            mime = infer_safe_image_mime(
                item["mime_type"],
                filename=item["filename"],
                cid=item["cid"],
                data=raw_bytes,
            )
            if not mime:
                continue
            images.append(
                InlineImage(
                    content_id=item["cid"],
                    content_type=mime,
                    data=raw_bytes,
                    filename=item["filename"][:255],
                )
            )
        return images

    def fetch_inline_images_by_uid(self, uid: str) -> list[InlineImage]:
        """Strict read-only Gmail REST fetch of MIME `cid:` inline images for a single message ID."""
        mid = (uid or "").strip()
        if not mid:
            return []
        with httpx.Client(timeout=self.timeout) as client:
            headers = self._headers(client)
            resp = client.get(
                f"{GMAIL_API_BASE}/messages/{mid}",
                headers=headers,
                params={"format": "full"},
            )
            if resp.status_code != 200:
                return []
            payload = (resp.json() or {}).get("payload") or {}
            return self._resolve_inline_images_from_payload(client, headers, mid, payload)

    def fetch_attachments_by_uid(self, uid: str) -> list[AttachmentData]:
        """Strict read-only Gmail REST fetch of non-inline file attachments for a single message ID."""
        mid = (uid or "").strip()
        if not mid:
            return []

        attachments: list[AttachmentData] = []
        with httpx.Client(timeout=self.timeout) as client:
            headers = self._headers(client)
            resp = client.get(
                f"{GMAIL_API_BASE}/messages/{mid}",
                headers=headers,
                params={"format": "full"},
            )
            if resp.status_code != 200:
                return []
            payload = (resp.json() or {}).get("payload") or {}

            for item in _extract_gmail_attachment_parts(payload):
                raw_bytes = b""
                if item["attachment_id"]:
                    att_resp = client.get(
                        f"{GMAIL_API_BASE}/messages/{mid}/attachments/{item['attachment_id']}",
                        headers=headers,
                    )
                    if att_resp.status_code == 200:
                        raw_bytes = _decode_b64url_bytes((att_resp.json() or {}).get("data") or "")
                elif item["data"]:
                    raw_bytes = _decode_b64url_bytes(item["data"])

                if not raw_bytes or len(raw_bytes) > MAX_ATTACHMENT_BYTES:
                    continue

                attachments.append(
                    AttachmentData(
                        filename=item["filename"][:255],
                        content_type=item["mime_type"],
                        data=raw_bytes,
                    )
                )
                if len(attachments) >= MAX_ATTACHMENTS_PER_EMAIL:
                    break

        return attachments

    def fetch_sent_recent(self, limit: int = 80) -> list[SentEmailItem]:
        """Strict read-only Gmail REST scan of `in:sent` messages for Ghostwriter style learning."""
        cap = max(1, min(int(limit or 80), 80))
        items: list[SentEmailItem] = []

        with httpx.Client(timeout=self.timeout) as client:
            headers = self._headers(client)
            list_resp = client.get(
                f"{GMAIL_API_BASE}/messages",
                headers=headers,
                params={"q": "in:sent", "maxResults": cap},
            )
            if list_resp.status_code != 200:
                return []
            mids = [
                str(stub.get("id") or "")
                for stub in ((list_resp.json() or {}).get("messages") or [])
                if stub.get("id")
            ][:cap]
            if not mids:
                return []

            def _fetch_one(mid: str) -> SentEmailItem | None:
                r = client.get(
                    f"{GMAIL_API_BASE}/messages/{mid}",
                    headers=headers,
                    params={"format": "full"},
                )
                if r.status_code != 200:
                    return None
                return _parse_gmail_sent_message(r.json() or {})

            with ThreadPoolExecutor(max_workers=6) as pool:
                futures = [pool.submit(_fetch_one, mid) for mid in mids]
                for fut in as_completed(futures):
                    try:
                        item = fut.result()
                    except Exception:
                        continue
                    if item is not None:
                        items.append(item)

        items.sort(key=lambda x: x.sent_at, reverse=True)
        return items[:cap]

    def fetch_history_headers(self, limit: int = 200) -> list[HistoryHeaderItem]:
        """Fast read-only Gmail metadata scan across INBOX history (headers + snippet only)."""
        cap = max(20, min(int(limit), 500))
        msg_ids: list[str] = []

        with httpx.Client(timeout=self.timeout) as client:
            headers = self._headers(client)
            page_token: str | None = None
            while len(msg_ids) < cap:
                params: dict[str, Any] = {
                    "q": "in:inbox",
                    "maxResults": min(100, cap - len(msg_ids)),
                }
                if page_token:
                    params["pageToken"] = page_token
                resp = client.get(f"{GMAIL_API_BASE}/messages", headers=headers, params=params)
                resp.raise_for_status()
                body = resp.json()
                stubs = body.get("messages") or []
                for s in stubs:
                    mid = str(s.get("id") or "")
                    if mid:
                        msg_ids.append(mid)
                page_token = body.get("nextPageToken")
                if not page_token or not stubs:
                    break

            if not msg_ids:
                return []

            def _fetch_meta(mid: str) -> HistoryHeaderItem | None:
                r = client.get(
                    f"{GMAIL_API_BASE}/messages/{mid}",
                    headers=headers,
                    params=[
                        ("format", "metadata"),
                        ("metadataHeaders", "From"),
                        ("metadataHeaders", "Subject"),
                        ("metadataHeaders", "Date"),
                    ],
                )
                if r.status_code != 200:
                    return None
                data = r.json()
                hdrs = {
                    (h.get("name") or "").lower(): (h.get("value") or "").strip()
                    for h in ((data.get("payload") or {}).get("headers") or [])
                }
                sender_name, sender_email = email.utils.parseaddr(hdrs.get("from", ""))
                sender_name = sender_name.strip() or sender_email
                subject = hdrs.get("subject") or "(无主题)"
                raw_date = hdrs.get("date", "")
                received_at = datetime.now(timezone.utc)
                if raw_date:
                    try:
                        parsed_dt = email.utils.parsedate_to_datetime(raw_date)
                        received_at = (
                            parsed_dt.replace(tzinfo=timezone.utc)
                            if parsed_dt.tzinfo is None
                            else parsed_dt.astimezone(timezone.utc)
                        )
                    except Exception:
                        pass
                return HistoryHeaderItem(
                    sender_name=sender_name,
                    sender_email=sender_email.strip(),
                    subject=subject.strip(),
                    received_at=received_at,
                    snippet=(data.get("snippet") or "").strip()[:120],
                )

            items: list[HistoryHeaderItem] = []
            with ThreadPoolExecutor(max_workers=8) as pool:
                futs = [pool.submit(_fetch_meta, mid) for mid in msg_ids[:cap]]
                for fut in as_completed(futs):
                    item = fut.result()
                    if item is not None:
                        items.append(item)

        items.sort(key=lambda x: x.received_at, reverse=True)
        return items


def serialize_token_json(token_data: dict[str, Any]) -> str:
    return json.dumps(token_data, ensure_ascii=False)
