"""Read-only IMAP provider supporting QQ Mail, Chinese university & enterprise mailboxes."""

from __future__ import annotations

import email as std_email
import email.header
import email.utils
import re
import socket
from datetime import date, datetime, timedelta, timezone
from bs4 import BeautifulSoup
from imap_tools import AND, MailBox, MailBoxUnencrypted

from app.providers.base import HistoryHeaderItem, InlineImage, MailProvider, RawEmail
from app.providers.inline_images import (
    extract_inline_images_from_message,
    has_cid_references,
)

IMAP_PRESETS = [
    {
        "id": "qq",
        "label": "QQ 邮箱",
        "imap_host": "imap.qq.com",
        "imap_port": 993,
        "use_ssl": True,
        "portal_url": "https://mail.qq.com",
        "hint": "请在 QQ 邮箱网页版开启 IMAP 并生成 16 位授权码（不要填 QQ 登录密码）",
        "steps": [
            "登录 QQ 邮箱网页版 → 点击顶部「设置」→「账号与安全 / 账户」",
            "找到「POP3/IMAP/SMTP/Exchange」→ 开启「IMAP/SMTP服务」",
            "按提示发送短信验证后，复制生成的 16 位授权码填到下方密码栏",
        ],
        "troubleshoot": "若提示认证失败，请确认填写的是 16 位字母授权码且未开启「仅收取最近30天」以外的限制。",
    },
    {
        "id": "tencent_exmail",
        "label": "腾讯企业邮 / 企微邮箱 / 高校邮箱",
        "imap_host": "imap.exmail.qq.com",
        "imap_port": 993,
        "use_ssl": True,
        "portal_url": "https://exmail.qq.com",
        "hint": "采用腾讯企业邮或企业微信邮箱的账号，请使用「客户端专用密码」",
        "steps": [
            "登录学校网页版邮箱（或微信/企业微信进入邮箱）→ 点击「设置」→「邮箱绑定 / 安全登录」",
            "开启「客户端专用密码」或「安全登录」，点击「生成新密码」",
            "将生成的一次性客户端专用密码填到下方授权码栏（不是统一身份认证密码）",
        ],
        "troubleshoot": "若连接被拒，请确认学校管理员未禁用 IMAP，或尝试在校园网环境下测试。",
    },
    {
        "id": "netease_163",
        "label": "网易 163 邮箱",
        "imap_host": "imap.163.com",
        "imap_port": 993,
        "use_ssl": True,
        "portal_url": "https://mail.163.com",
        "hint": "请在 163 邮箱网页版开启 IMAP/SMTP 服务并新增客户端授权密码",
        "steps": [
            "登录 163 邮箱网页版 → 顶部「设置」→「POP3/SMTP/IMAP」",
            "开启「IMAP/SMTP服务」，点击「新增授权密码」并完成手机验证",
            "复制生成的授权密码填到下方密码栏",
        ],
        "troubleshoot": "163 邮箱如提示 Unsafe Login，请确认已使用新生成的授权密码而非网页密码。",
    },
    {
        "id": "netease_exmail",
        "label": "网易企业邮",
        "imap_host": "imaphz.qiye.163.com",
        "imap_port": 993,
        "use_ssl": True,
        "portal_url": "https://qiye.163.com",
        "hint": "请使用企业邮账号及客户端专用密码登录",
        "steps": [
            "登录网易企业邮网页版 →「设置」→「客户端设置」",
            "开启 IMAP 服务并生成客户端专用密码",
            "填入下方授权码栏并点击「测试连接」",
        ],
        "troubleshoot": "如华东/华北节点不同，请以网页版「客户端设置」页面显示的 IMAP 服务器地址为准。",
    },
    {
        "id": "gmail_app_password",
        "label": "Gmail（应用专用密码 · 1分钟免配置）",
        "imap_host": "imap.gmail.com",
        "imap_port": 993,
        "use_ssl": True,
        "portal_url": "https://myaccount.google.com/apppasswords",
        "hint": "无需配置 Google Cloud，开启 Google 两步验证后生成 16 位应用专用密码即可接入",
        "steps": [
            "确认你的 Google 账号已开启「两步验证（2-Step Verification）」",
            "点击右侧链接进入「应用专用密码」，名称填 EmailBuddy 并点击生成",
            "将生成的 16 位密码（去掉空格或保留均可）填到下方授权码栏，点击「测试连接」",
        ],
        "troubleshoot": "如连接超时，请确认本机网络可访问 imap.gmail.com:993（或改用下方「Gmail OAuth2 官方授权」，可走 HTTP 代理）。",
    },
    {
        "id": "custom",
        "label": "自定义 IMAP（Coremail / 高校 / 企业邮箱）",
        "imap_host": "",
        "imap_port": 993,
        "use_ssl": True,
        "portal_url": "",
        "hint": "填写学校邮箱提供的 IMAP 服务器地址（常见端口 993 SSL）",
        "steps": [
            "登录学校邮箱网页版 → 进入「设置」→「客户端设置 / 常规设置」查看 IMAP 地址",
            "若学校使用 Coremail，通常为 mail.学校域名（端口 993，启用 SSL）",
            "开启「客户端授权码 / 独立密码」后填入下方并测试连接",
        ],
        "troubleshoot": "若连接超时，请确认是否需要先连校园 VPN，或检查 IMAP 端口是否为 993。",
    },
]


def _decode_mime_header(value: str | None) -> str:
    """Decode RFC 2047 MIME-encoded email headers (UTF-8, GB18030, GBK, etc.) safely."""
    if not value:
        return ""
    parts: list[str] = []
    for chunk, charset in email.header.decode_header(value):
        if isinstance(chunk, bytes):
            enc = (charset or "utf-8").strip().lower()
            if enc in {"unknown-8bit", "default", "x-unknown"}:
                enc = "utf-8"
            elif enc in {"gb2312", "gbk"}:
                enc = "gb18030"
            try:
                parts.append(chunk.decode(enc, errors="replace"))
            except LookupError:
                parts.append(chunk.decode("utf-8", errors="replace"))
        else:
            parts.append(str(chunk))
    return re.sub(r"\s+", " ", "".join(parts)).strip()


def parse_raw_header_bytes(raw_bytes: bytes) -> HistoryHeaderItem:
    """Parse raw `HEADER.FIELDS (FROM SUBJECT DATE)` bytes into a HistoryHeaderItem."""
    msg = std_email.message_from_bytes(raw_bytes)
    raw_from = msg.get("From", "")
    raw_name, raw_addr = email.utils.parseaddr(raw_from)
    sender_email = raw_addr.strip()
    sender_name = _decode_mime_header(raw_name) or sender_email or _decode_mime_header(raw_from)

    subject = _decode_mime_header(msg.get("Subject", "")) or "(无主题)"

    received_at = datetime.now(timezone.utc)
    raw_date = msg.get("Date", "")
    if raw_date:
        try:
            dt = email.utils.parsedate_to_datetime(raw_date)
            if dt is not None and dt.year > 1901:
                received_at = (
                    dt.replace(tzinfo=timezone.utc)
                    if dt.tzinfo is None
                    else dt.astimezone(timezone.utc)
                )
        except Exception:
            pass

    return HistoryHeaderItem(
        sender_name=sender_name,
        sender_email=sender_email,
        subject=subject,
        received_at=received_at,
        snippet="",
    )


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
                inline_images = (
                    extract_inline_images_from_message(getattr(msg, "obj", None))
                    if has_cid_references(body_html)
                    else []
                )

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
                        inline_images=inline_images,
                    )
                )

        return results

    def fetch_history_headers(self, limit: int = 200) -> list[HistoryHeaderItem]:
        """Fast read-only bulk HEADER.FIELDS scan across INBOX history (no bodies/attachments).

        Uses raw `UID FETCH <uids> (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])` in batches of 100
        so 125+ headers complete in 1~2 RTTs (~2-5s) instead of N sequential per-message RTTs.
        """
        cap = max(20, min(int(limit), 500))
        items: list[HistoryHeaderItem] = []

        with self._create_mailbox().login(self.email, self.password, initial_folder=None) as mb:
            mb.folder.set("INBOX", readonly=True)
            raw_uids = mb.uids()
            if not raw_uids:
                return []

            numeric_uids = sorted(
                (int(u) for u in raw_uids if str(u).isdigit()),
                reverse=True,
            )[:cap]
            if not numeric_uids:
                return []

            # Bulk fetch only FROM/SUBJECT/DATE in chunks of 100 UIDs (~150 bytes per email)
            chunk_size = 100
            for idx in range(0, len(numeric_uids), chunk_size):
                chunk = [str(u) for u in numeric_uids[idx : idx + chunk_size]]
                uid_arg = ",".join(chunk)
                typ, data = mb.client.uid(
                    "FETCH",
                    uid_arg,
                    "(BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])",
                )
                if typ == "OK" and data:
                    for entry in data:
                        if isinstance(entry, tuple) and len(entry) >= 2 and isinstance(entry[1], (bytes, bytearray)):
                            items.append(parse_raw_header_bytes(bytes(entry[1])))
                else:
                    # Fallback for non-standard IMAP servers: still use bulk=True + uid_list
                    for msg in mb.fetch(
                        uid_list=chunk,
                        mark_seen=False,
                        headers_only=True,
                        bulk=True,
                        reverse=True,
                    ):
                        received_at = msg.date
                        if received_at is None or received_at.year <= 1901:
                            received_at = datetime.now(timezone.utc)
                        elif received_at.tzinfo is None:
                            received_at = received_at.replace(tzinfo=timezone.utc)
                        if msg.from_values:
                            sender_email = (msg.from_values.email or "").strip()
                            sender_name = (msg.from_values.name or sender_email).strip()
                        else:
                            sender_email = (msg.from_ or "").strip()
                            sender_name = sender_email
                        items.append(
                            HistoryHeaderItem(
                                sender_name=sender_name,
                                sender_email=sender_email,
                                subject=(msg.subject or "(无主题)").strip(),
                                received_at=received_at,
                                snippet="",
                            )
                        )

        items.sort(key=lambda x: x.received_at, reverse=True)
        return items

    def fetch_inline_images_by_uid(self, uid: str) -> list[InlineImage]:
        """Strict read-only single-message fetch (EXAMINE + BODY.PEEK[]) to extract cid: inline images."""
        uid_clean = (uid or "").strip()
        if not uid_clean or not uid_clean.isdigit():
            return []

        with self._create_mailbox().login(self.email, self.password, initial_folder=None) as mb:
            mb.folder.set("INBOX", readonly=True)
            typ, data = mb.client.uid("FETCH", uid_clean, "(BODY.PEEK[])")
            if typ != "OK" or not data:
                return []
            raw_bytes: bytes | None = None
            for entry in data:
                if (
                    isinstance(entry, tuple)
                    and len(entry) >= 2
                    and isinstance(entry[1], (bytes, bytearray))
                ):
                    raw_bytes = bytes(entry[1])
                    break
            if not raw_bytes:
                return []
            msg = std_email.message_from_bytes(raw_bytes)
            return extract_inline_images_from_message(msg)
