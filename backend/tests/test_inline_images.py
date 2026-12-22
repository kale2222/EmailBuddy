"""Tests for MIME cid: inline image extraction, URL rewriting, storage, and on-demand hydration."""

from __future__ import annotations

import threading
import time
from datetime import datetime, timezone
from email.mime.application import MIMEApplication
from email.mime.image import MIMEImage
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from pathlib import Path
from unittest.mock import patch

from app.db.crypto import SecretCipher
from app.db.database import Database
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.email_repo import EmailRepository
from app.providers.base import InlineImage, RawEmail
from app.providers.inline_images import (
    extract_cid_references,
    extract_inline_images_from_message,
    normalize_cid,
    rewrite_cid_urls,
)
from app.services.inline_image_service import resolve_inline_image

PNG_1X1 = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00\x01"
    b"\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
)
JPEG_MIN = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"


def _make_test_db(tmp_path: Path) -> Database:
    test_db = Database(db_path=tmp_path / "inline_images.db")
    test_db.init()
    return test_db


def test_extract_inline_images_handles_foxmail_octet_stream_and_rejects_svg() -> None:
    msg = MIMEMultipart("related")
    alt = MIMEMultipart("alternative")
    alt.attach(MIMEText("hello", "plain", "utf-8"))
    alt.attach(
        MIMEText(
            '<img src="cid:_Foxmail.1@abc-123"><img src="cid:poster.jpg"><img src="cid:evil.svg">',
            "html",
            "utf-8",
        )
    )
    msg.attach(alt)

    # Foxmail style: no Content-Disposition, angle-bracketed Content-ID
    img1 = MIMEImage(JPEG_MIN, _subtype="jpeg")
    img1.add_header("Content-ID", "<_Foxmail.1@abc-123>")
    msg.attach(img1)

    # QQ/Coremail quirk: application/octet-stream carrying PNG magic bytes
    img2 = MIMEApplication(PNG_1X1, _subtype="octet-stream")
    img2.add_header("Content-ID", "poster.jpg")
    msg.attach(img2)

    # Unsafe SVG must be rejected
    svg = MIMEText('<svg onload="alert(1)"></svg>', "plain", "utf-8")
    svg.replace_header("Content-Type", "image/svg+xml")
    svg.add_header("Content-ID", "<evil.svg>")
    msg.attach(svg)

    extracted = extract_inline_images_from_message(msg)
    by_cid = {item.content_id: item for item in extracted}

    assert set(by_cid.keys()) == {"_Foxmail.1@abc-123", "poster.jpg"}
    assert by_cid["_Foxmail.1@abc-123"].content_type == "image/jpeg"
    assert by_cid["_Foxmail.1@abc-123"].data == JPEG_MIN
    assert by_cid["poster.jpg"].content_type == "image/png"
    assert by_cid["poster.jpg"].data == PNG_1X1
    assert "evil.svg" not in by_cid


def test_rewrite_cid_urls_handles_quotes_case_and_css_url() -> None:
    html = (
        '<p><img src="cid:_Foxmail.1@abc-123">'
        "<img SRC='CID:5640DEC7@6AFC.jpg'>"
        '<div style="background: url(cid:bg@1.png)"></div>'
        '<img src="https://example.com/a.png">'
        '<img src="data:image/png;base64,AAAA"></p>'
    )
    refs = extract_cid_references(html)
    assert refs == {"_Foxmail.1@abc-123", "5640DEC7@6AFC.jpg", "bg@1.png"}

    rewritten = rewrite_cid_urls(html, 351)
    assert 'src="/api/emails/351/cid?id=_Foxmail.1%40abc-123"' in rewritten
    assert 'SRC="/api/emails/351/cid?id=5640DEC7%406AFC.jpg"' in rewritten
    assert 'url("/api/emails/351/cid?id=bg%401.png")' in rewritten
    assert 'src="https://example.com/a.png"' in rewritten
    assert 'src="data:image/png;base64,AAAA"' in rewritten
    assert "cid:" not in rewritten.lower()
    assert normalize_cid("<cid:FOO@bar>") == "FOO@bar"


def test_insert_batch_and_get_detail_rewrites_main_and_thread_history(tmp_path: Path) -> None:
    test_db = _make_test_db(tmp_path)
    cipher = SecretCipher(tmp_path / "secret.key")
    acc_repo = AccountRepository(test_db)
    email_repo = EmailRepository(test_db)

    acc = acc_repo.create(
        name="高校邮箱",
        email="student@example.edu",
        imap_host="imap.example.edu",
        imap_port=993,
        use_ssl=True,
        encrypted_password=cipher.encrypt("pw"),
    )

    now = datetime.now(timezone.utc)
    raw1 = RawEmail(
        uid="1001",
        message_id="<m1@example.edu>",
        subject="活动招募通知",
        sender_name="志愿联",
        sender_email="suva@example.edu",
        received_at=now,
        snippet="欢迎报名",
        body_text="欢迎报名",
        body_html='<img src="cid:old_img@1">',
        inline_images=[InlineImage(content_id="old_img@1", content_type="image/png", data=PNG_1X1)],
    )
    raw2 = RawEmail(
        uid="1002",
        message_id="<m2@example.edu>",
        subject="Re: 活动招募通知",
        sender_name="志愿联",
        sender_email="suva@example.edu",
        received_at=datetime.fromtimestamp(now.timestamp() + 60, tz=timezone.utc),
        snippet="补充海报",
        body_text="补充海报",
        body_html='<img src="cid:new_img@2">',
        inline_images=[InlineImage(content_id="new_img@2", content_type="image/jpeg", data=JPEG_MIN)],
    )

    inserted = email_repo.insert_batch(acc["id"], [raw1, raw2])
    assert inserted == 2

    emails = email_repo.list_emails(group_threads=False)
    by_uid = {}
    with test_db.connect() as conn:
        for row in conn.execute("SELECT id, message_uid FROM emails").fetchall():
            by_uid[row["message_uid"]] = row["id"]
    assert len(emails) == 2

    older_id = by_uid["1001"]
    newer_id = by_uid["1002"]

    detail = email_repo.get_detail(newer_id)
    assert detail is not None
    assert f"/api/emails/{newer_id}/cid?id=new_img%402" in detail["body_html"]
    assert len(detail["thread_history"]) == 1
    assert f"/api/emails/{older_id}/cid?id=old_img%401" in detail["thread_history"][0]["body_html"]

    # Case-insensitive CID lookup works
    img = email_repo.get_inline_image(newer_id, "NEW_IMG@2")
    assert img is not None
    assert img["content_type"] == "image/jpeg"
    assert img["data"] == JPEG_MIN


def test_single_flight_on_demand_hydration_fetches_remote_once(tmp_path: Path) -> None:
    test_db = _make_test_db(tmp_path)
    cipher = SecretCipher(tmp_path / "secret.key")
    acc_repo = AccountRepository(test_db)
    email_repo = EmailRepository(test_db)

    acc = acc_repo.create(
        name="高校邮箱",
        email="student@example.edu",
        imap_host="imap.example.edu",
        imap_port=993,
        use_ssl=True,
        encrypted_password=cipher.encrypt("pw"),
    )

    # Simulate an existing email synced before inline-image capture existed
    raw = RawEmail(
        uid="2001",
        message_id="<m2001@example.edu>",
        subject="海报通知",
        sender_name="组织部",
        sender_email="org@example.edu",
        received_at=datetime.now(timezone.utc),
        snippet="请看海报",
        body_text="请看海报",
        body_html='<img src="cid:img1@x"><img src="cid:img2@x">',
        inline_images=[],
    )
    email_repo.insert_batch(acc["id"], [raw])
    with test_db.connect() as conn:
        email_id = conn.execute("SELECT id FROM emails WHERE message_uid = '2001'").fetchone()["id"]

    fetch_calls = 0

    class FakeProvider:
        def fetch_inline_images_by_uid(self, uid: str) -> list[InlineImage]:
            nonlocal fetch_calls
            fetch_calls += 1
            time.sleep(0.05)  # Encourage concurrent requests to collide on the single-flight lock
            assert uid == "2001"
            return [
                InlineImage(content_id="img1@x", content_type="image/jpeg", data=JPEG_MIN),
                InlineImage(content_id="img2@x", content_type="image/png", data=PNG_1X1),
            ]

    results: list[tuple[bytes, str] | None] = []
    errors: list[Exception] = []

    def _worker(cid: str) -> None:
        try:
            results.append(resolve_inline_image(email_id, cid, database=test_db))
        except Exception as exc:
            errors.append(exc)

    with patch("app.services.inline_image_service.build_mail_provider", return_value=FakeProvider()):
        threads = [
            threading.Thread(target=_worker, args=("img1@x",)),
            threading.Thread(target=_worker, args=("img2@x",)),
            threading.Thread(target=_worker, args=("img1@x",)),
            threading.Thread(target=_worker, args=("img2@x",)),
        ]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        # Missing CID after hydration must NOT trigger a second remote fetch
        missing = resolve_inline_image(email_id, "does_not_exist@x", database=test_db)

    assert not errors
    assert fetch_calls == 1
    assert missing is None
    assert len(results) == 4
    assert all(r is not None for r in results)
    assert (JPEG_MIN, "image/jpeg") in results
    assert (PNG_1X1, "image/png") in results
