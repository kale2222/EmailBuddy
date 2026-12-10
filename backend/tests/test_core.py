"""Tests for encryption, WAL mode, versioned migrations, repositories, schemas, and API."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from fastapi.testclient import TestClient

from app.agent.analyzer import extract_json_object
from app.agent.schemas import EmailAnalysisResult
from app.db.crypto import SecretCipher
from app.db.database import Database
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.email_repo import EmailRepository
from app.db.repositories.job_repo import SyncJobRepository
from app.main import app
from app.providers.base import RawEmail
from app.providers.imap_provider import html_to_clean_text, make_snippet


def test_secret_cipher_roundtrip(tmp_path: Path) -> None:
    key_file = tmp_path / "secret.key"
    cipher = SecretCipher(key_path=key_file)
    secret = "qq-imap-auth-code-123456"
    encrypted = cipher.encrypt(secret)
    assert encrypted != secret
    assert cipher.decrypt(encrypted) == secret
    assert key_file.exists()


def test_wal_mode_and_versioned_migrations_idempotent(tmp_path: Path) -> None:
    test_db = Database(db_path=tmp_path / "wal.db")
    applied_first = test_db.init()
    assert applied_first == [1, 2, 3]

    applied_second = test_db.init()
    assert applied_second == []

    with test_db.connect() as conn:
        journal = conn.execute("PRAGMA journal_mode;").fetchone()[0]
        assert str(journal).lower() == "wal"
        versions = [r["version"] for r in conn.execute("SELECT version FROM schema_migrations ORDER BY version").fetchall()]
        assert versions == [1, 2, 3]
        email_cols = {r["name"] for r in conn.execute("PRAGMA table_info(emails)").fetchall()}
        assert {"in_reply_to", "references_header", "list_unsubscribe", "has_attachments"} <= email_cols


def test_repositories_rfc_metadata_and_sync_jobs(tmp_path: Path) -> None:
    test_db = Database(db_path=tmp_path / "repo.db")
    test_db.init()

    acc_repo = AccountRepository(test_db)
    email_repo = EmailRepository(test_db)
    job_repo = SyncJobRepository(test_db)

    acc = acc_repo.create(
        name="南科大邮箱",
        email="s@sustech.edu.cn",
        imap_host="imap.exmail.qq.com",
        imap_port=993,
        use_ssl=True,
        encrypted_password="enc",
    )
    assert acc["email_count"] == 0

    inserted = email_repo.insert_batch(
        acc["id"],
        [
            RawEmail(
                uid="201",
                message_id="<m201@sustech.edu.cn>",
                subject="Re: AI 讲座通知",
                sender_name="计算机系",
                sender_email="cse@sustech.edu.cn",
                received_at=datetime(2026, 12, 10, 8, 0, tzinfo=timezone.utc),
                snippet="snippet",
                body_text="正文内容",
                body_html="",
                in_reply_to="<m200@sustech.edu.cn>",
                references_header="<m199@sustech.edu.cn> <m200@sustech.edu.cn>",
                list_unsubscribe="<mailto:unsub@sustech.edu.cn>",
                has_attachments=True,
            )
        ],
    )
    assert inserted == 1
    # Duplicate UID must be ignored cleanly
    assert email_repo.insert_batch(acc["id"], [
        RawEmail(
            uid="201",
            message_id="<m201@sustech.edu.cn>",
            subject="Re: AI 讲座通知",
            sender_name="计算机系",
            sender_email="cse@sustech.edu.cn",
            received_at=datetime(2026, 12, 10, 8, 0, tzinfo=timezone.utc),
            snippet="snippet",
            body_text="正文内容",
            body_html="",
        )
    ]) == 0

    accounts_with_counts = acc_repo.list_all_with_counts()
    assert accounts_with_counts[0]["email_count"] == 1

    emails = email_repo.list_emails(account_id=acc["id"])
    assert len(emails) == 1
    assert emails[0]["has_attachments"] is True

    email_id = emails[0]["id"]
    email_repo.upsert_analysis(
        email_id=email_id,
        category="event_opportunity",
        summary="周四下午图书馆举办 AI Agent 讲座。",
        reason="匹配校园活动偏好",
        event_time="周四 14:30",
        event_end_at="2026-12-12T14:30:00+08:00",
        event_location="琳恩图书馆",
        tags=["学术讲座", "AI"],
        model_used="deepseek-chat",
        prompt_version="v0.1.1-time-aware",
        token_usage={"total_tokens": 320},
    )
    detail = email_repo.get_detail(email_id)
    assert detail is not None
    assert detail["analysis_status"] == "done"
    assert detail["analysis"]["event_end_at"] == "2026-12-12T14:30:00+08:00"

    # Durable SyncJob repository lifecycle
    job = job_repo.create(job_id="job-test-1", job_type="sync", account_id=acc["id"])
    assert job["status"] == "running"
    updated = job_repo.update("job-test-1", phase="analyzing", analyzed_ok=1, total_to_analyze=1)
    assert updated is not None
    assert updated["phase"] == "analyzing"
    assert job_repo.get_latest()["id"] == "job-test-1"


def test_extract_json_and_pydantic_schema() -> None:
    fenced = """```json
    {
      "category": "action_required",
      "summary": "导师要求周四前提交修改后的开题报告。",
      "reason": "来自导师且有明确截止时间",
      "event_time": "周四 18:00",
      "event_end_at": "2026-12-12T18:00:00",
      "event_location": null,
      "tags": ["导师邮件", "论文开题", "DDL", "多余标签会被截断"]
    }
    ```"""
    raw = extract_json_object(fenced)
    parsed = EmailAnalysisResult.model_validate(raw)
    assert parsed.category == "action_required"
    assert parsed.event_end_at == "2026-12-12T18:00:00+08:00"
    assert len(parsed.tags) == 3

    date_only = EmailAnalysisResult.model_validate(
        {
            "category": "event_opportunity",
            "summary": "校园黑客松活动",
            "event_end_at": "2026-12-14",
        }
    )
    assert date_only.event_end_at == "2026-12-14T23:59:59+08:00"

    bad_date = EmailAnalysisResult.model_validate(
        {
            "category": "fyi",
            "summary": "常规通知",
            "event_end_at": "not-a-date",
        }
    )
    assert bad_date.event_end_at is None


def test_html_clean_and_snippet() -> None:
    html = "<html><head><style>body{color:red}</style></head><body><script>alert(1)</script><p>你好 <b>南科大</b></p><p>周四讲座</p></body></html>"
    cleaned = html_to_clean_text(html)
    assert "alert" not in cleaned
    assert "color:red" not in cleaned
    assert "南科大" in cleaned
    assert len(make_snippet("a " * 200, max_len=50)) == 50


def test_health_presets_and_latest_job_api() -> None:
    with TestClient(app) as client:
        r_health = client.get("/api/health")
        assert r_health.status_code == 200
        assert r_health.json()["version"] == "0.1.5"
        assert r_health.json()["readonly_imap"] is True

        r_presets = client.get("/api/accounts/presets")
        assert r_presets.status_code == 200
        assert len(r_presets.json()["presets"]) >= 4

        r_job = client.get("/api/emails/jobs/latest")
        assert r_job.status_code == 200
        assert "job" in r_job.json()
