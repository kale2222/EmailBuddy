"""Zero-dependency RFC 5545 (.ics) calendar export for email-derived events & deadlines."""

from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Any

PRODID = "-//EmailBuddy//Calendar//CN"

# Hints that event_end_at actually marks a start time (lectures / meetings / interviews)
# rather than a hard deadline, so the calendar block should span [t, t+1h] instead of [t-1h, t].
_START_HINT_RE = re.compile(
    r"(讲座|会议|组会|面试|笔试|宣讲|培训|课程|预约|门诊|典礼"
    r"|meeting|interview|lecture|seminar|webinar|workshop|appointment|session)",
    re.IGNORECASE,
)


def _parse_iso(value: Any) -> datetime | None:
    """Parse an ISO-8601 timestamp; naive values are treated as local time."""
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=datetime.now().astimezone().tzinfo)
    return dt


def _escape_text(value: str) -> str:
    """Escape TEXT values per RFC 5545 §3.3.11."""
    return (
        value.replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\r\n", "\n")
        .replace("\r", "\n")
        .replace("\n", "\\n")
    )


def _fold_line(line: str) -> str:
    """Fold content lines longer than 75 octets (RFC 5545 §3.1) with CRLF + single space."""
    if len(line.encode("utf-8")) <= 75:
        return line
    chunks: list[str] = []
    current = ""
    current_len = 0
    for ch in line:
        ch_len = len(ch.encode("utf-8"))
        if current_len + ch_len > 75:
            chunks.append(current)
            current = " " + ch
            current_len = 1 + ch_len
        else:
            current += ch
            current_len += ch_len
    chunks.append(current)
    return "\r\n".join(chunks)


def _fmt_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def _safe_filename(subject: str, email_id: int) -> str:
    """ASCII-safe attachment filename (HTTP headers must stay latin-1 encodable)."""
    base = re.sub(r"[^A-Za-z0-9._-]+", "-", (subject or "").strip()).strip("-._")
    base = base[:60].strip("-._")
    if not base:
        base = f"emailbuddy-event-{email_id}"
    return f"{base}.ics"


def build_email_ics(email_detail: dict[str, Any]) -> tuple[str, str]:
    """Build (ics_text, safe_filename) from a serialized email detail dict.

    Raises ValueError when neither analysis.event_end_at nor analysis.event_time
    is a parseable ISO-8601 timestamp.
    """
    analysis = email_detail.get("analysis") or {}
    end_dt = _parse_iso(analysis.get("event_end_at")) or _parse_iso(analysis.get("event_time"))
    if end_dt is None:
        raise ValueError("邮件没有可解析的事件时间（event_end_at / event_time）")

    email_id = email_detail.get("id", 0)
    subject = str(email_detail.get("subject") or "").strip()
    summary = str(analysis.get("summary") or "").strip()
    title = summary or subject or "EmailBuddy 事件"
    sender_name = str(email_detail.get("sender_name") or "").strip()
    sender_email = str(email_detail.get("sender_email") or "").strip()
    location = str(analysis.get("event_location") or "").strip()
    event_time = str(analysis.get("event_time") or "").strip()

    lines: list[str] = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        f"PRODID:{PRODID}",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "BEGIN:VEVENT",
        f"UID:emailbuddy-{email_id}@local",
        f"DTSTAMP:{_fmt_utc(datetime.now(timezone.utc))}",
    ]

    if end_dt.hour == 23 and end_dt.minute == 59 and end_dt.second == 59:
        # Date-only deadlines are padded to 23:59:59 by the analyzer -> all-day event.
        day = end_dt.date()
        lines.append(f"DTSTART;VALUE=DATE:{day.strftime('%Y%m%d')}")
        lines.append(f"DTEND;VALUE=DATE:{(day + timedelta(days=1)).strftime('%Y%m%d')}")
    else:
        hint_source = f"{subject}\n{summary}\n{analysis.get('event_subtype') or ''}"
        looks_like_start = analysis.get("category") == "event_opportunity" or bool(
            _START_HINT_RE.search(hint_source)
        )
        if looks_like_start:
            start_dt, stop_dt = end_dt, end_dt + timedelta(hours=1)
        else:
            start_dt, stop_dt = end_dt - timedelta(hours=1), end_dt
        lines.append(f"DTSTART:{_fmt_utc(start_dt)}")
        lines.append(f"DTEND:{_fmt_utc(stop_dt)}")

    lines.append(f"SUMMARY:{_escape_text(title)}")
    if location:
        lines.append(f"LOCATION:{_escape_text(location)}")

    desc_parts = [summary or subject]
    sender_label = sender_name or sender_email
    if sender_label:
        if sender_email and sender_label != sender_email:
            sender_label = f"{sender_label} <{sender_email}>"
        desc_parts.append(f"发件人：{sender_label}")
    if event_time:
        desc_parts.append(f"时间：{event_time}")
    lines.append(f"DESCRIPTION:{_escape_text(chr(10).join(desc_parts))}")

    lines.extend(
        [
            "BEGIN:VALARM",
            "ACTION:DISPLAY",
            "DESCRIPTION:Reminder",
            "TRIGGER:-PT15M",
            "END:VALARM",
            "END:VEVENT",
            "END:VCALENDAR",
        ]
    )

    ics_text = "\r\n".join(_fold_line(line) for line in lines) + "\r\n"
    return ics_text, _safe_filename(subject or title, int(email_id))