"""Abstract mail provider interface for protocol-agnostic email ingestion.

MVP implements IMAPProvider; v2.0 can add GmailOAuthProvider / OutlookProvider
without touching sync orchestration or AI analysis.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime


@dataclass
class InlineImage:
    """Binary payload for a MIME inline image referenced via `cid:` in email HTML."""

    content_id: str
    content_type: str
    data: bytes
    filename: str = ""


@dataclass
class AttachmentData:
    """Binary payload for a non-inline email file attachment fetched strictly on demand."""

    filename: str
    content_type: str
    data: bytes


@dataclass
class SentEmailItem:
    """Read-only snapshot of a user-authored sent email used for Ghostwriter style learning."""

    uid: str
    to_emails: list[str]
    subject: str
    body_text: str
    sent_at: datetime


@dataclass
class RawEmail:
    uid: str
    message_id: str
    subject: str
    sender_name: str
    sender_email: str
    received_at: datetime
    snippet: str
    body_text: str
    body_html: str
    in_reply_to: str = ""
    references_header: str = ""
    list_unsubscribe: str = ""
    has_attachments: bool = False
    inline_images: list[InlineImage] = field(default_factory=list)


@dataclass
class HistoryHeaderItem:
    """Lightweight read-only email header snapshot for historical profile bootstrap (no body/attachments)."""

    sender_name: str
    sender_email: str
    subject: str
    received_at: datetime
    snippet: str = ""


class MailProvider(ABC):
    """Strict read-only email provider abstraction for v0.1."""

    @abstractmethod
    def test_connection(self) -> tuple[bool, str]:
        """Verify credentials and server reachability without mutating mailbox state."""

    @abstractmethod
    def fetch_recent(self, days: int = 7, last_uid: int | None = None) -> list[RawEmail]:
        """Fetch recent or incremental emails in strict read-only mode."""

    def fetch_history_headers(self, limit: int = 200) -> list[HistoryHeaderItem]:
        """Fast read-only scan of historical headers (From/Subject/Date) without downloading bodies."""
        del limit
        return []

    def fetch_inline_images_by_uid(self, uid: str) -> list[InlineImage]:
        """Read-only on-demand fetch of MIME `cid:` inline images for a single message UID."""
        del uid
        return []

    def fetch_attachments_by_uid(self, uid: str) -> list[AttachmentData]:
        """Read-only on-demand fetch of non-inline file attachments for a single message UID."""
        del uid
        return []

    def fetch_sent_recent(self, limit: int = 80) -> list[SentEmailItem]:
        """Read-only fetch of recent emails from the mailbox Sent folder for style learning."""
        del limit
        return []
