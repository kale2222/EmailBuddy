"""Unit tests for Slice B: v0.5-intent-guard confidence protection, thread context, and schema."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from app.agent.analyzer import (
    MAX_THREAD_CONTEXT_CHARS,
    apply_confidence_noise_guard,
    format_thread_context,
)
from app.agent.schemas import EmailAnalysisResult
from app.db.crypto import SecretCipher
from app.db.database import Database
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.email_repo import EmailRepository
from app.providers.base import RawEmail


def test_confidence_noise_guard_promotes_borderline_noise_to_fyi() -> None:
    borderline = EmailAnalysisResult(
        category="noise",
        summary="校园餐厅新品与活动通知",
        reason="略带推广口吻但来自校内",
        noise_type="promo",
        relevance_score=1,
        confidence=0.62,
    )
    guarded, triggered = apply_confidence_noise_guard(borderline)
    assert triggered is True
    assert guarded.category == "fyi"
    assert guarded.noise_type is None
    assert guarded.relevance_score >= 2
    assert "低置信噪音保护" in guarded.reason

    certain_noise = EmailAnalysisResult(
        category="noise",
        summary="双十二限时促销广告",
        reason="纯营销广告",
        noise_type="promo",
        relevance_score=1,
        confidence=0.95,
    )
    unchanged, triggered2 = apply_confidence_noise_guard(certain_noise)
    assert triggered2 is False
    assert unchanged.category == "noise"


def test_schema_clamps_confidence_and_normalizes_thread_status_update() -> None:
    res = EmailAnalysisResult(
        category="fyi",
        summary="原定户外徒步活动因暴雨取消",
        confidence=1.8,  # type: ignore[arg-type]
        thread_status_update="CANCELLED",  # type: ignore[arg-type]
    )
    assert res.confidence == 1.0
    assert res.thread_status_update == "cancelled"

    res_invalid = EmailAnalysisResult(
        category="fyi",
        summary="普通通知",
        confidence="not-a-number",  # type: ignore[arg-type]
        thread_status_update="unknown_state",  # type: ignore[arg-type]
    )
    assert res_invalid.confidence == 0.9
    assert res_invalid.thread_status_update is None


def test_format_thread_context_enforces_char_budget() -> None:
    priors = [
        {"received_at": "2026-12-10T10:00:00+08:00", "summary": "A" * 180, "event_time": "12月12日 14:00"},
        {"received_at": "2026-12-09T10:00:00+08:00", "summary": "B" * 180, "event_time": "12月11日 14:00"},
        {"received_at": "2026-12-08T10:00:00+08:00", "summary": "C" * 180, "event_time": "12月10日 14:00"},
    ]
    ctx = format_thread_context(priors)
    assert len(ctx) <= MAX_THREAD_CONTEXT_CHARS
    assert "2026-12-10" in ctx
    assert "2026-12-08" not in ctx


def test_m011_prior_thread_summaries_and_persistence(tmp_path: Path) -> None:
    database = Database(tmp_path / "m011.db")
    database.init()
    cipher = SecretCipher(tmp_path / "secret.key")
    acc = AccountRepository(database).create(
        name="高校邮箱A",
        email="student@example.edu.cn",
        imap_host="imap.example.edu.cn",
        imap_port=993,
        use_ssl=True,
        encrypted_password=cipher.encrypt("secret"),
    )
    acc_id = acc["id"]
    repo = EmailRepository(database)
    repo.insert_batch(
        acc_id,
        [
            RawEmail(
                uid="u1",
                message_id="<m1@example.edu.cn>",
                subject="AI产品经理一面通知",
                sender_name="HR",
                sender_email="hr@hr.example.com",
                received_at=datetime(2026, 12, 10, 10, 0, tzinfo=timezone.utc),
                snippet="原定12月11日面试",
                body_text="原定12月11日14:00面试",
                body_html="",
            ),
            RawEmail(
                uid="u2",
                message_id="<m2@example.edu.cn>",
                subject="Re: AI产品经理一面通知",
                sender_name="HR",
                sender_email="hr@hr.example.com",
                received_at=datetime(2026, 12, 10, 16, 0, tzinfo=timezone.utc),
                snippet="面试改期至12月14日",
                body_text="面试改期至12月14日15:00",
                body_html="",
            ),
        ],
    )
    items = repo.list_for_analysis(force_all=True)
    # Ordered DESC, so items[0] is u2, items[1] is u1
    first_id = items[1]["id"]
    second_id = items[0]["id"]
    assert items[0]["thread_key"] == items[1]["thread_key"]

    repo.upsert_analysis(
        email_id=first_id,
        category="action_required",
        summary="原定12月11日14:00一面",
        reason="面试邀约",
        event_time="12月11日 14:00",
        event_end_at="2026-12-11T14:00:00+08:00",
        event_location="线上会议",
        tags=["面试"],
        model_used="test",
        prompt_version="v0.5-intent-guard",
        token_usage={},
        confidence=0.95,
        confidence_guard_triggered=False,
        thread_status_update=None,
    )

    priors = repo.get_prior_thread_summaries(
        email_id=second_id,
        thread_key=items[0]["thread_key"],
        received_at=items[0]["received_at"],
    )
    assert len(priors) == 1
    assert priors[0]["summary"] == "原定12月11日14:00一面"

    repo.upsert_analysis(
        email_id=second_id,
        category="action_required",
        summary="一面改期至12月14日15:00",
        reason="面试改期",
        event_time="12月14日 15:00",
        event_end_at="2026-12-14T15:00:00+08:00",
        event_location="线上会议",
        tags=["面试", "改期"],
        model_used="test",
        prompt_version="v0.5-intent-guard",
        token_usage={},
        confidence=0.93,
        confidence_guard_triggered=False,
        thread_status_update="rescheduled",
    )
    listed = repo.list_emails(group_threads=False)
    by_id = {row["id"]: row for row in listed}
    assert by_id[second_id]["analysis"]["thread_status_update"] == "rescheduled"
    assert abs(by_id[second_id]["analysis"]["confidence"] - 0.93) < 1e-6
