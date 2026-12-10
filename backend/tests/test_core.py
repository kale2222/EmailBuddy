"""Tests for local secret encryption, SQLite schema, and email analysis parsing."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.agent.analyzer import extract_json_object
from app.agent.schemas import EmailAnalysisResult
from app.db.crypto import SecretCipher
from app.db.database import Database
from app.main import app
from app.providers.imap_provider import html_to_clean_text, make_snippet


def test_secret_cipher_roundtrip(tmp_path: Path) -> None:
    key_file = tmp_path / "secret.key"
    cipher = SecretCipher(key_path=key_file)
    secret = "qq-imap-auth-code-123456"
    encrypted = cipher.encrypt(secret)
    assert encrypted != secret
    assert cipher.decrypt(encrypted) == secret
    assert key_file.exists()


def test_database_init_and_upsert_analysis(tmp_path: Path) -> None:
    test_db = Database(db_path=tmp_path / "test.db")
    test_db.init()
    settings = test_db.get_settings()
    assert "ai_base_url" in settings
    assert "user_preference_prompt" in settings

    with test_db.connect() as conn:
        cur = conn.execute(
            """
            INSERT INTO accounts (
                name, email, provider_type, imap_host, imap_port,
                use_ssl, encrypted_password, enabled, created_at
            ) VALUES ('南科大邮箱', 's@sustech.edu.cn', 'imap', 'imap.exmail.qq.com', 993, 1, 'enc', 1, '2026-12-10T00:00:00Z')
            """
        )
        acc_id = cur.lastrowid
        ecur = conn.execute(
            """
            INSERT INTO emails (
                account_id, message_uid, subject, sender_name, sender_email,
                received_at, snippet, body_text, body_html, created_at
            ) VALUES (?, '101', 'AI 讲座通知', '计算机系', 'cse@sustech.edu.cn',
                      '2026-12-10T08:00:00Z', 'snippet', '正文', '', '2026-12-10T08:01:00Z')
            """,
            (acc_id,),
        )
        email_id = ecur.lastrowid

    test_db.upsert_analysis(
        email_id=email_id,
        category="event_opportunity",
        summary="周四下午图书馆举办 AI Agent 讲座。",
        reason="匹配校园活动偏好",
        event_time="周四 14:30",
        event_location="琳恩图书馆",
        tags=["学术讲座", "AI"],
        model_used="deepseek-chat",
        prompt_version="v0.1-4tier",
        token_usage={"total_tokens": 320},
    )

    with test_db.connect() as conn:
        row = conn.execute("SELECT analysis_status FROM emails WHERE id = ?", (email_id,)).fetchone()
        assert row["analysis_status"] == "done"
        arow = conn.execute("SELECT category, event_time FROM email_analyses WHERE email_id = ?", (email_id,)).fetchone()
        assert arow["category"] == "event_opportunity"
        assert arow["event_time"] == "周四 14:30"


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


def test_health_and_presets_api() -> None:
    with TestClient(app) as client:
        r_health = client.get("/api/health")
        assert r_health.status_code == 200
        assert r_health.json()["readonly_imap"] is True

        r_presets = client.get("/api/accounts/presets")
        assert r_presets.status_code == 200
        assert len(r_presets.json()["presets"]) >= 4
