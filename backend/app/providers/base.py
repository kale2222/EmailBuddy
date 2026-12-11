"""Abstract mail provider interface for protocol-agnostic email ingestion.

MVP implements IMAPProvider; v2.0 can add GmailOAuthProvider / OutlookProvider
without touching sync orchestration or AI analysis.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime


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
