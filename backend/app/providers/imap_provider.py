"""Read-only IMAP provider supporting QQ Mail, Chinese university & enterprise mailboxes."""

from __future__ import annotations

import re
import socket
from datetime import date, datetime, timedelta, timezone
from bs4 import BeautifulSoup
from imap_tools import AND, MailBox, MailBoxUnencrypted

from app.providers.base import MailProvider, RawEmail

IMAP_PRESETS = [
    {
        "id": "qq",
        "label": "QQ 邮箱",
        "imap_host": "imap.qq.com",
        "imap_port": 993,
        "use_ssl": True,
        "hint": "请在 QQ 邮箱网页版「设置 -> 账户 -> POP3/IMAP」开启 IMAP 并生成 16 位授权码",
    },
    {
        "id": "tencent_exmail",
        "label": "腾讯企业邮 / 高校邮（如南科大）",
        "imap_host": "imap.exmail.qq.com",
        "imap_port": 993,
        "use_ssl": True,
        "hint": "若开启微信绑定或安全登录，请使用客户端专用密码作为授权码",
    },
    {
        "id": "netease_163",
        "label": "网易 163 邮箱",
        "imap_host": "imap.163.com",
        "imap_port": 993,
        "use_ssl": True,
        "hint": "请在网易邮箱设置中开启 IMAP/SMTP 服务并获取客户端授权密码",
    },
    {
        "id": "netease_exmail",
        "label": "网易企业邮",
        "imap_host": "imaphz.qiye.163.com",
        "imap_port": 993,
        "use_ssl": True,
        "hint": "请使用企业邮账号及客户端专用密码登录",
    },
    {
        "id": "custom",
        "label": "自定义 IMAP（深理工 / Coremail / 其他高校）",
        "imap_host": "",
        "imap_port": 993,
        "use_ssl": True,
        "hint": "填写学校邮箱提供的 IMAP 服务器地址（常见端口 993 SSL）",
    },
]


def html_to_clean_text(html: str) -> str:
    """Strip scripts/styles and collapse excessive whitespace from HTML email bodies."""
    if not html:
        return ""
    soup = BeautifulSoup(html, "html.parser")
    for tag in soup(["script", "style", "head", "noscript"]):
        tag.decompose()
    text = soup.get_text(separator="\n")
    lines = [line.strip() for line in text.splitlines()]
    cleaned = "\n".join(line for line in lines if line)
    return re.sub(r"\n{3,}", "\n\n", cleaned).strip()


def make_snippet(text: str, max_len: int = 160) -> str:
    compact = re.sub(r"\s+", " ", text or "").strip()
    if len(compact) <= max_len:
        return compact
    return compact[: max_len - 1] + "…"


class IMAPProvider(MailProvider):
    """Read-only IMAP implementation using EXAMINE (readonly=True) and mark_seen=False."""

    def __init__(
        self,
        email: str,
        password: str,
        imap_host: str,
        imap_port: int = 993,
        use_ssl: bool = True,
        timeout: int = 20,
    ) -> None:
        self.email = email
        self.password = password
        self.imap_host = imap_host
        self.imap_port = imap_port
        self.use_ssl = use_ssl
        self.timeout = timeout

    def _create_mailbox(self):
        if self.use_ssl:
            return MailBox(self.imap_host, port=self.imap_port, timeout=self.timeout)
        return MailBoxUnencrypted(self.imap_host, port=self.imap_port, timeout=self.timeout)

    def test_connection(self) -> tuple[bool, str]:
        try:
            with self._create_mailbox().login(self.email, self.password, initial_folder=None) as mb:
                mb.folder.set("INBOX", readonly=True)
                status = mb.folder.status("INBOX")
                total = status.get("MESSAGES", 0)
            return True, f"连接成功（只读模式，收件箱共 {total} 封邮件）"
        except socket.timeout:
            return False, "连接超时：请检查 IMAP 服务器地址、端口或校园网/VPN 状态"
        except Exception as exc:
            return False, f"连接失败：{exc}"

    def fetch_recent(self, days: int = 7, last_uid: int | None = None) -> list[RawEmail]:
        results: list[RawEmail] = []
        since_date = date.today() - timedelta(days=max(1, days))
        cutoff_dt = datetime.now(timezone.utc) - timedelta(days=max(1, days))

        with self._create_mailbox().login(self.email, self.password, initial_folder=None) as mb:
            # EXAMINE guarantees protocol-level read-only access
            mb.folder.set("INBOX", readonly=True)

            # Fast path (0.05s): if UIDNEXT hasn't advanced past last_uid + 1, there are 0 new emails.
            if last_uid and last_uid > 0:
                try:
                    status = mb.folder.status("INBOX")
                    uidnext = status.get("UIDNEXT")
                    if uidnext is not None and int(uidnext) <= last_uid + 1:
                        return []
                except Exception:
                    pass

            # Fetch only lightweight UID list first (QQ/Exmail IMAP servers often ignore UID/SINCE search filters).
            raw_uids = mb.uids(AND(date_gte=since_date))
            if not raw_uids:
                return []

            numeric_uids = sorted(
                (int(u) for u in raw_uids if str(u).isdigit()),
                reverse=True,
            )
            if last_uid and last_uid > 0:
                target_uids = [str(u) for u in numeric_uids if u > last_uid][:150]
            else:
                target_uids = [str(u) for u in numeric_uids][:150]

            if not target_uids:
                return []

            older_streak = 0
            for msg in mb.fetch(AND(uid=",".join(target_uids)), mark_seen=False, reverse=True):
                uid_str = str(msg.uid or "")
                if not uid_str:
                    continue
                if last_uid and uid_str.isdigit() and int(uid_str) <= last_uid:
                    continue

                received_at = msg.date
                if received_at is None or received_at.year <= 1901:
                    received_at = datetime.now(timezone.utc)
                elif received_at.tzinfo is None:
                    received_at = received_at.replace(tzinfo=timezone.utc)

                # Client-side cutoff guard: QQ/Exmail IMAP servers sometimes ignore SINCE.
                if received_at < cutoff_dt:
                    older_streak += 1
                    if older_streak >= 5:
                        break
                    continue
                older_streak = 0

                body_html = msg.html or ""
                body_text = (msg.text or "").strip()
                if not body_text and body_html:
                    body_text = html_to_clean_text(body_html)

                sender_email = ""
                sender_name = ""
                if msg.from_values:
                    sender_email = msg.from_values.email or ""
                    sender_name = msg.from_values.name or sender_email
                else:
                    sender_email = msg.from_ or ""
                    sender_name = sender_email

                def _header_first(name: str) -> str:
                    if not msg.headers or name not in msg.headers:
                        return ""
                    vals = msg.headers[name]
                    if isinstance(vals, (list, tuple)):
                        return str(vals[0]).strip() if vals else ""
                    return str(vals).strip()

                raw_message_id = _header_first("message-id")
                in_reply_to = _header_first("in-reply-to")
                references_header = _header_first("references")[:1000]
                list_unsubscribe = _header_first("list-unsubscribe")[:500]
                has_attachments = bool(getattr(msg, "attachments", None))

                results.append(
                    RawEmail(
                        uid=uid_str,
                        message_id=raw_message_id,
                        subject=(msg.subject or "(无主题)").strip(),
                        sender_name=sender_name.strip(),
                        sender_email=sender_email.strip(),
                        received_at=received_at,
                        snippet=make_snippet(body_text or msg.subject or ""),
                        body_text=body_text,
                        body_html=body_html,
                        in_reply_to=in_reply_to,
                        references_header=references_header,
                        list_unsubscribe=list_unsubscribe,
                        has_attachments=has_attachments,
                    )
                )

        return results
