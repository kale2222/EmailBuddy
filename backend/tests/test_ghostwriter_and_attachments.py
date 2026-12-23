"""Tests for Ghostwriter style learning (quote stripping, StyleDNA, retrieval) and attachment extraction."""

from __future__ import annotations

import io
import threading
import time
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import pytest

from app.agent.style_learner import StyleDNA, detect_language, strip_quoted_reply
from app.db.crypto import SecretCipher
from app.db.database import Database
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.email_repo import EmailRepository
from app.db.repositories.style_repo import StyleRepository
from app.providers.base import AttachmentData, RawEmail, SentEmailItem
from app.services.attachment_service import extract_attachments_for_email


# --------------------------------------------------------------------- helpers


def _make_db(tmp_path: Path, name: str) -> Database:
    database = Database(db_path=tmp_path / name)
    database.init()
    return database


def _make_account(database: Database, tmp_path: Path, email: str = "student@example.edu") -> dict:
    cipher = SecretCipher(tmp_path / f"{email}.key")
    return AccountRepository(database).create(
        name="测试邮箱",
        email=email,
        imap_host="imap.example.edu",
        imap_port=993,
        use_ssl=True,
        encrypted_password=cipher.encrypt("pw"),
    )


def _make_docx(paragraphs: list[str]) -> bytes:
    body = "".join(
        f"<w:p><w:r><w:t>{para}</w:t></w:r></w:p>" for para in paragraphs
    )
    document_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{body}</w:body></w:document>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("[Content_Types].xml", "<Types/>")
        zf.writestr("word/document.xml", document_xml)
    return buf.getvalue()


def _make_xlsx(shared: list[str], rows: list[list[int | str]]) -> bytes:
    ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    shared_xml = (
        f'<?xml version="1.0" encoding="UTF-8"?><sst xmlns="{ns}" count="{len(shared)}">'
        + "".join(f"<si><t>{item}</t></si>" for item in shared)
        + "</sst>"
    )
    row_xml = ""
    for row in rows:
        cells = ""
        for value in row:
            if isinstance(value, int):
                cells += f'<c t="s"><v>{value}</v></c>'
            else:
                cells += f'<c t="inlineStr"><is><t>{value}</t></is></c>'
        row_xml += f"<row>{cells}</row>"
    sheet_xml = (
        f'<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="{ns}">'
        f"<sheetData>{row_xml}</sheetData></worksheet>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("[Content_Types].xml", "<Types/>")
        zf.writestr("xl/sharedStrings.xml", shared_xml)
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
    return buf.getvalue()


def _make_pdf(text: str) -> bytes:
    content = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode("ascii")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources "
        b"<< /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length " + str(len(content)).encode("ascii") + b" >>\nstream\n" + content + b"\nendstream",
    ]

    out = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = []
    for index, obj in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{index} 0 obj\n".encode("ascii") + obj + b"\nendobj\n"

    xref_pos = len(out)
    out += f"xref\n0 {len(objects) + 1}\n".encode("ascii")
    out += b"0000000000 65535 f \n"
    for offset in offsets:
        out += f"{offset:010d} 00000 n \n".encode("ascii")
    out += (
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
        f"startxref\n{xref_pos}\n%%EOF\n"
    ).encode("ascii")
    return bytes(out)


@pytest.fixture(autouse=True)
def _reset_attachment_single_flight_state():
    from app.services import attachment_service

    with attachment_service._locks_guard:
        attachment_service._email_locks.clear()
        attachment_service._empty_cooldown.clear()
    yield


# ------------------------------------------------------------- quote stripping


def test_strip_quoted_reply_removes_chinese_and_english_quotes() -> None:
    chinese = (
        "张老师您好：\n\n"
        "论文初稿已上传到附件，烦请查收。\n\n"
        "祝好\n"
        "---- 原始邮件 ----\n"
        "发件人: 张老师 <zhang@example.edu>\n"
        "主题: 论文初稿\n"
        "请在本周五前提交初稿。"
    )
    cleaned_zh = strip_quoted_reply(chinese)
    assert "论文初稿已上传到附件" in cleaned_zh
    assert "原始邮件" not in cleaned_zh
    assert "发件人" not in cleaned_zh
    assert "请在本周五前提交初稿" not in cleaned_zh

    english = (
        "Thanks, that works for me.\n\n"
        "On Mon, Jan 5, 2026 at 10:00 AM Zhang <zhang@example.edu> wrote:\n"
        "> Could we move the meeting to Thursday?\n"
        "> Best,\n"
        "> Zhang\n"
    )
    cleaned_en = strip_quoted_reply(english)
    assert cleaned_en == "Thanks, that works for me."

    original_message = (
        "已收到，我今天下午回复你。\n"
        "-----Original Message-----\n"
        "From: Li <li@example.com>\n"
        "Sent: Monday\n"
        "To: me\n"
        "Subject: 报价\n"
    )
    assert strip_quoted_reply(original_message) == "已收到，我今天下午回复你。"

    assert strip_quoted_reply("") == ""
    assert strip_quoted_reply("只有正文，没有引用。") == "只有正文，没有引用。"


def test_detect_language_classifies_zh_en_and_mixed() -> None:
    assert detect_language("你好，这是一封纯中文邮件。") == "zh"
    assert detect_language("Hello, could you please review the draft?") == "en"
    assert detect_language("请 review 一下这个 PR，谢谢。") == "mixed"
    assert detect_language("") == "zh"


# ---------------------------------------------------------- style repo ranking


def test_find_style_examples_prioritizes_recipient_then_domain_then_style(
    tmp_path: Path,
) -> None:
    database = _make_db(tmp_path, "style_repo.db")
    account = _make_account(database, tmp_path)
    repo = StyleRepository(database)

    base = datetime(2026, 1, 1, tzinfo=timezone.utc)
    written = repo.upsert_sent_batch(
        account["id"],
        [
            {
                "message_uid": "s1",
                "to_emails": ["alice@corp.com"],
                "subject": "周报",
                "body_clean": "本周完成了检索模块的联调，整体进展顺利，测试也已补齐。",
                "language": "zh",
                "sent_at": (base + timedelta(days=1)).isoformat(),
            },
            {
                "message_uid": "s2",
                "to_emails": ["bob@corp.com"],
                "subject": "接口文档",
                "body_clean": "接口文档已更新，麻烦确认一下字段命名是否有冲突。",
                "language": "zh",
                "sent_at": (base + timedelta(days=2)).isoformat(),
            },
            {
                "message_uid": "s3",
                "to_emails": ["carol@other.com"],
                "subject": "Schedule",
                "body_clean": "Could we schedule the review meeting for Thursday afternoon?",
                "language": "en",
                "sent_at": (base + timedelta(days=3)).isoformat(),
            },
            {
                "message_uid": "s4",
                "to_emails": ["dave@other.com"],
                "subject": "报销材料",
                "body_clean": "报销材料已提交财务，请留意审批进度，有问题随时联系。",
                "language": "zh",
                "sent_at": (base + timedelta(days=4)).isoformat(),
            },
        ],
    )
    assert written == 4
    assert repo.count_sent_emails() == 4

    # Priority 1 (exact recipient) > Priority 2 (same domain) > Priority 3 (language/topic)
    examples = repo.find_style_examples(to_email="Alice@Corp.com", language="zh", limit=3)
    assert len(examples) == 3
    assert examples[0]["match_reason"] == "same_recipient"
    assert "alice@corp.com" in examples[0]["to_emails"]
    assert examples[1]["match_reason"] == "same_domain"
    assert "bob@corp.com" in examples[1]["to_emails"]
    assert examples[2]["match_reason"] == "similar_style"
    assert all(set(item.keys()) == {
        "to_emails",
        "subject",
        "body_clean",
        "language",
        "sent_at",
        "match_reason",
    } for item in examples)

    # Unknown recipient falls back to domain match first
    domain_only = repo.find_style_examples(to_email="nobody@corp.com", limit=2)
    assert domain_only[0]["match_reason"] == "same_domain"

    # Language + topic keywords drive the last tier
    topic_hit = repo.find_style_examples(language="en", topic="schedule review meeting", limit=1)
    assert topic_hit[0]["match_reason"] == "similar_style"
    assert "carol@other.com" in topic_hit[0]["to_emails"]

    # body_clean is trimmed to 900 chars
    long_body = "长" * 1200
    repo.upsert_sent_batch(
        account["id"],
        [
            {
                "message_uid": "s5",
                "to_emails": ["alice@corp.com"],
                "subject": "长邮件",
                "body_clean": long_body,
                "language": "zh",
                "sent_at": (base + timedelta(days=5)).isoformat(),
            }
        ],
    )
    trimmed = repo.find_style_examples(to_email="alice@corp.com", limit=1)
    assert len(trimmed[0]["body_clean"]) == 900

    # Upsert refreshes instead of duplicating
    assert repo.count_sent_emails() == 5
    repo.upsert_sent_batch(
        account["id"],
        [
            {
                "message_uid": "s1",
                "to_emails": ["alice@corp.com"],
                "subject": "周报（修订）",
                "body_clean": "本周完成了检索模块的联调，并补充了测试。",
                "language": "zh",
                "sent_at": (base + timedelta(days=6)).isoformat(),
            }
        ],
    )
    assert repo.count_sent_emails() == 5
    assert repo.list_recent_sent(limit=1)[0]["subject"] == "周报（修订）"


def test_style_dna_roundtrip_through_settings(tmp_path: Path) -> None:
    database = _make_db(tmp_path, "style_dna.db")
    repo = StyleRepository(database)

    assert repo.get_style_dna() is None

    saved = repo.save_style_dna(
        {
            "zh_tone": "简洁直接",
            "en_tone": "concise",
            "greetings": ["你好，"],
            "sign_offs": ["祝好"],
            "habits": ["先说结论"],
            "sample_count": 12,
        }
    )
    assert saved["zh_tone"] == "简洁直接"
    assert saved["updated_at"]

    loaded = repo.get_style_dna()
    assert loaded is not None
    assert loaded["greetings"] == ["你好，"]
    assert loaded["sample_count"] == 12


# ------------------------------------------------------- attachment extraction


def _seed_email(database: Database, account: dict, uid: str = "3001") -> int:
    EmailRepository(database).insert_batch(
        account["id"],
        [
            RawEmail(
                uid=uid,
                message_id=f"<{uid}@example.edu>",
                subject="带附件的邮件",
                sender_name="教务",
                sender_email="jw@example.edu",
                received_at=datetime.now(timezone.utc),
                snippet="请查收附件",
                body_text="请查收附件",
                body_html="",
                has_attachments=True,
            )
        ],
    )
    with database.connect() as conn:
        row = conn.execute("SELECT id FROM emails WHERE message_uid = ?", (uid,)).fetchone()
    return int(row["id"])


def test_attachment_extraction_supports_txt_docx_xlsx_pdf_and_unsupported(
    tmp_path: Path,
) -> None:
    database = _make_db(tmp_path, "attachments.db")
    account = _make_account(database, tmp_path)
    email_id = _seed_email(database, account)

    attachments = [
        AttachmentData(
            filename="说明.txt",
            content_type="text/plain",
            data="第一行\n第二行".encode("utf-8"),
        ),
        AttachmentData(
            filename="通知.docx",
            content_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            data=_make_docx(["关于期末考试的通知", "请按时参加考试"]),
        ),
        AttachmentData(
            filename="名单.xlsx",
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            data=_make_xlsx(["姓名", "学号"], [[0, 1], [2, "20260001"]]),
        ),
        AttachmentData(
            filename="通知.pdf",
            content_type="application/pdf",
            data=_make_pdf("Hello PDF Attachment"),
        ),
        AttachmentData(
            filename="素材.zip",
            content_type="application/zip",
            data=b"PK\x03\x04binary",
        ),
    ]

    class FakeProvider:
        def fetch_attachments_by_uid(self, uid: str) -> list[AttachmentData]:
            assert uid == "3001"
            return attachments

    with patch(
        "app.services.attachment_service.build_mail_provider",
        return_value=FakeProvider(),
    ):
        results = extract_attachments_for_email(email_id, database=database)

    by_name = {item["filename"]: item for item in results}
    assert set(by_name) == {"说明.txt", "通知.docx", "名单.xlsx", "通知.pdf", "素材.zip"}
    assert all(
        set(item.keys())
        == {"filename", "content_type", "size_bytes", "extracted_text", "extract_status"}
        for item in results
    )

    assert by_name["说明.txt"]["extract_status"] == "ok"
    assert "第二行" in by_name["说明.txt"]["extracted_text"]
    assert by_name["说明.txt"]["size_bytes"] == len("第一行\n第二行".encode("utf-8"))

    assert by_name["通知.docx"]["extract_status"] == "ok"
    assert "关于期末考试的通知" in by_name["通知.docx"]["extracted_text"]
    assert "请按时参加考试" in by_name["通知.docx"]["extracted_text"]

    assert by_name["名单.xlsx"]["extract_status"] == "ok"
    xlsx_text = by_name["名单.xlsx"]["extracted_text"]
    assert "姓名" in xlsx_text and "学号" in xlsx_text
    assert "20260001" in xlsx_text

    assert by_name["通知.pdf"]["extract_status"] == "ok"
    assert "Hello PDF Attachment" in by_name["通知.pdf"]["extracted_text"]

    assert by_name["素材.zip"]["extract_status"] == "unsupported"
    assert by_name["素材.zip"]["extracted_text"] == ""


def test_attachment_extraction_caches_so_provider_is_called_once(tmp_path: Path) -> None:
    database = _make_db(tmp_path, "attachments_cache.db")
    account = _make_account(database, tmp_path)
    email_id = _seed_email(database, account, uid="3002")

    fetch_calls = 0

    class FakeProvider:
        def fetch_attachments_by_uid(self, uid: str) -> list[AttachmentData]:
            nonlocal fetch_calls
            fetch_calls += 1
            time.sleep(0.05)  # Encourage concurrent callers to collide on the single-flight lock
            assert uid == "3002"
            return [
                AttachmentData(
                    filename="notes.md",
                    content_type="text/markdown",
                    data="# 标题\n正文内容".encode("utf-8"),
                )
            ]

    results: list[list[dict]] = []
    errors: list[Exception] = []

    def _worker() -> None:
        try:
            results.append(extract_attachments_for_email(email_id, database=database))
        except Exception as exc:  # pragma: no cover - surfaced via assertion below
            errors.append(exc)

    with patch(
        "app.services.attachment_service.build_mail_provider",
        return_value=FakeProvider(),
    ):
        threads = [threading.Thread(target=_worker) for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        # A later question about the same email must hit SQLite only
        cached_again = extract_attachments_for_email(email_id, database=database)

    assert not errors
    assert fetch_calls == 1
    assert len(results) == 4
    assert all(r and r[0]["extract_status"] == "ok" for r in results)
    assert cached_again[0]["extracted_text"] == "# 标题\n正文内容"

    with database.connect() as conn:
        rows = conn.execute(
            "SELECT filename, extract_status FROM email_attachments_cache WHERE email_id = ?",
            (email_id,),
        ).fetchall()
    assert len(rows) == 1
    assert rows[0]["filename"] == "notes.md"


def test_attachment_extraction_handles_provider_failure_gracefully(tmp_path: Path) -> None:
    database = _make_db(tmp_path, "attachments_fail.db")
    account = _make_account(database, tmp_path)
    email_id = _seed_email(database, account, uid="3003")

    class BrokenProvider:
        def fetch_attachments_by_uid(self, uid: str) -> list[AttachmentData]:
            raise RuntimeError("IMAP 连接失败")

    with patch(
        "app.services.attachment_service.build_mail_provider",
        return_value=BrokenProvider(),
    ):
        assert extract_attachments_for_email(email_id, database=database) == []


# ------------------------------------------------------------------- style API


def test_style_api_get_put_and_sync(tmp_path: Path, monkeypatch) -> None:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    import app.api.style as style_api

    database = _make_db(tmp_path, "style_api.db")
    account = _make_account(database, tmp_path)
    monkeypatch.setattr(style_api, "db", database)

    sent_items = [
        SentEmailItem(
            uid="9001",
            to_emails=["alice@corp.com"],
            subject="周报",
            body_text=(
                "王老师您好：\n\n本周完成了检索模块联调，烦请查收。\n\n祝好\n"
                "---- 原始邮件 ----\n发件人: 王老师\n主题: 周报\n请提交本周周报。"
            ),
            sent_at=datetime(2026, 2, 1, tzinfo=timezone.utc),
        ),
        SentEmailItem(
            uid="9002",
            to_emails=["bob@corp.com"],
            subject="Thanks",
            body_text=(
                "Hi Bob,\n\nThanks for the update, that works for me.\n\nBest,\n"
                "On Mon, Feb 2, 2026 at 9:00 AM Bob <bob@corp.com> wrote:\n"
                "> Could we ship on Friday?"
            ),
            sent_at=datetime(2026, 2, 2, tzinfo=timezone.utc),
        ),
    ]

    class FakeProvider:
        def fetch_sent_recent(self, limit: int = 80) -> list[SentEmailItem]:
            assert limit == 80
            return sent_items

    monkeypatch.setattr(style_api, "build_mail_provider", lambda account, **kwargs: FakeProvider())

    captured: dict[str, list[dict]] = {}

    def fake_synthesize(samples, base_url, api_key, model):
        captured["samples"] = samples
        return StyleDNA(
            zh_tone="简洁直接",
            en_tone="concise",
            greetings=["王老师您好："],
            sign_offs=["祝好"],
            habits=["先说结论"],
            sample_count=len(samples),
            updated_at="2026-02-03T00:00:00+00:00",
        )

    monkeypatch.setattr(style_api, "synthesize_style_dna", fake_synthesize)

    app = FastAPI()
    app.include_router(style_api.router)
    client = TestClient(app)

    # GET before any sync
    empty = client.get("/api/style")
    assert empty.status_code == 200
    assert empty.json() == {"style_dna": None, "sent_count": 0, "recent_samples": []}

    # POST sync stores quote-stripped sent emails and synthesizes StyleDNA
    synced = client.post("/api/style/sync")
    assert synced.status_code == 200
    body = synced.json()
    assert body["synced_count"] == 2
    assert body["sent_count"] == 2
    assert body["style_dna"]["zh_tone"] == "简洁直接"
    assert body["style_dna"]["sample_count"] == 2

    assert len(captured["samples"]) == 2
    assert all("原始邮件" not in s["body_clean"] for s in captured["samples"])
    assert all("wrote:" not in s["body_clean"] for s in captured["samples"])

    # GET reflects the synced corpus
    after = client.get("/api/style").json()
    assert after["sent_count"] == 2
    assert after["style_dna"]["greetings"] == ["王老师您好："]
    assert len(after["recent_samples"]) == 2

    # PUT lets the user edit fields while preserving the rest
    updated = client.put(
        "/api/style",
        json={"zh_tone": "更口语化", "greetings": ["你好呀，", "  ", "王老师："]},
    )
    assert updated.status_code == 200
    dna = updated.json()["style_dna"]
    assert dna["zh_tone"] == "更口语化"
    assert dna["greetings"] == ["你好呀，", "王老师："]
    assert dna["en_tone"] == "concise"
    assert dna["sample_count"] == 2

    reread = client.get("/api/style").json()["style_dna"]
    assert reread["zh_tone"] == "更口语化"
    assert reread["habits"] == ["先说结论"]


def test_style_api_sync_skips_failing_account(tmp_path: Path, monkeypatch) -> None:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    import app.api.style as style_api

    database = _make_db(tmp_path, "style_api_fail.db")
    _make_account(database, tmp_path)
    monkeypatch.setattr(style_api, "db", database)

    def _boom(account, **kwargs):
        raise RuntimeError("IMAP 连接失败")

    monkeypatch.setattr(style_api, "build_mail_provider", _boom)
    monkeypatch.setattr(
        style_api,
        "synthesize_style_dna",
        lambda samples, base_url, api_key, model: StyleDNA(sample_count=0),
    )

    app = FastAPI()
    app.include_router(style_api.router)
    client = TestClient(app)

    resp = client.post("/api/style/sync")
    assert resp.status_code == 200
    assert resp.json()["synced_count"] == 0
    assert resp.json()["sent_count"] == 0


def test_rule_based_style_dna_used_when_llm_unconfigured() -> None:
    from app.agent.style_learner import synthesize_style_dna

    samples = [
        {
            "to_emails": "alice@corp.com",
            "subject": "周报",
            "body_clean": "王老师您好：\n- 完成了联调\n- 补充了测试\n谢谢！\n祝好",
            "language": "zh",
            "sent_at": "2026-02-01T00:00:00+00:00",
        },
        {
            "to_emails": "bob@corp.com",
            "subject": "Update",
            "body_clean": "Hi Bob,\n\nThanks for the review.\n\nBest,",
            "language": "en",
            "sent_at": "2026-02-02T00:00:00+00:00",
        },
    ]

    dna = synthesize_style_dna(samples, base_url="", api_key="", model="")
    assert dna.sample_count == 2
    assert dna.zh_tone
    assert dna.greetings
    assert dna.sign_offs
    assert dna.habits
    assert dna.updated_at


# ----------------------------------------------------- read-only provider helpers


def test_imap_attachment_extraction_skips_inline_images_and_caps_size() -> None:
    from email.mime.application import MIMEApplication
    from email.mime.image import MIMEImage
    from email.mime.multipart import MIMEMultipart
    from email.mime.text import MIMEText

    from app.providers.imap_provider import MAX_ATTACHMENT_BYTES, extract_attachments_from_message

    msg = MIMEMultipart()
    msg.attach(MIMEText("正文内容", "plain", "utf-8"))

    doc = MIMEApplication(b"docx-bytes", _subtype="octet-stream")
    doc.add_header("Content-Disposition", "attachment", filename="通知.docx")
    msg.attach(doc)

    inline = MIMEImage(b"\xff\xd8\xff\xe0jpeg", _subtype="jpeg")
    inline.add_header("Content-ID", "<img1@x>")
    msg.attach(inline)

    inline_but_attached = MIMEImage(b"\x89PNG\r\n\x1a\npng", _subtype="png")
    inline_but_attached.add_header("Content-ID", "<img2@x>")
    inline_but_attached.add_header("Content-Disposition", "attachment", filename="poster.png")
    msg.attach(inline_but_attached)

    oversized = MIMEApplication(b"0" * (MAX_ATTACHMENT_BYTES + 1), _subtype="octet-stream")
    oversized.add_header("Content-Disposition", "attachment", filename="huge.bin")
    msg.attach(oversized)

    attachments = extract_attachments_from_message(msg)
    assert [a.filename for a in attachments] == ["通知.docx"]
    assert attachments[0].data == b"docx-bytes"

    # Max 8 attachments per email
    many = MIMEMultipart()
    for index in range(12):
        part = MIMEApplication(f"file-{index}".encode("utf-8"), _subtype="octet-stream")
        part.add_header("Content-Disposition", "attachment", filename=f"f{index}.txt")
        many.attach(part)
    assert len(extract_attachments_from_message(many)) == 8


def test_gmail_attachment_parts_and_sent_message_parsing() -> None:
    import base64

    from app.providers.gmail_provider import (
        _extract_gmail_attachment_parts,
        _parse_gmail_sent_message,
    )

    def b64(text: str) -> str:
        return base64.urlsafe_b64encode(text.encode("utf-8")).decode("ascii")

    payload = {
        "mimeType": "multipart/mixed",
        "headers": [
            {"name": "To", "value": "Alice <alice@corp.com>, bob@corp.com"},
            {"name": "Subject", "value": "周报"},
        ],
        "parts": [
            {"mimeType": "text/plain", "filename": "", "body": {"data": b64("本周进展顺利。")}},
            {
                "mimeType": "application/pdf",
                "filename": "report.pdf",
                "headers": [{"name": "Content-Disposition", "value": "attachment"}],
                "body": {"attachmentId": "att-1", "size": 120},
            },
            {
                "mimeType": "image/png",
                "filename": "logo.png",
                "headers": [
                    {"name": "Content-ID", "value": "<logo@x>"},
                    {"name": "Content-Disposition", "value": "inline"},
                ],
                "body": {"attachmentId": "att-2", "size": 42},
            },
        ],
    }

    parts = _extract_gmail_attachment_parts(payload)
    assert [p["filename"] for p in parts] == ["report.pdf"]
    assert parts[0]["attachment_id"] == "att-1"

    sent = _parse_gmail_sent_message(
        {"id": "m-1", "internalDate": "1767225600000", "payload": payload}
    )
    assert sent is not None
    assert sent.uid == "m-1"
    assert sent.to_emails == ["alice@corp.com", "bob@corp.com"]
    assert sent.subject == "周报"
    assert sent.body_text == "本周进展顺利。"
    assert sent.sent_at.year == 2026

