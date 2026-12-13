"""Unit tests for Slice C: Focus Radars (max 2 active, noise guard, timeline) & Personal Text Materials."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

import pytest

from app.db.crypto import SecretCipher
from app.db.database import Database
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.email_repo import EmailRepository
from app.db.repositories.material_repo import MaterialRepository
from app.db.repositories.radar_repo import RadarRepository
from app.providers.base import RawEmail
from app.services.rule_engine import evaluate_local_rules


def test_focus_radar_max_two_active_and_timeline_aggregation(tmp_path: Path) -> None:
    database = Database(tmp_path / "radar.db")
    database.init()
    cipher = SecretCipher(tmp_path / "secret.key")
    acc = AccountRepository(database).create(
        name="个人邮箱",
        email="user@mail-demo.example",
        imap_host="imap.mail-demo.example",
        imap_port=993,
        use_ssl=True,
        encrypted_password=cipher.encrypt("pw"),
    )
    email_repo = EmailRepository(database)
    email_repo.insert_batch(
        acc["id"],
        [
            RawEmail(
                uid="r1",
                message_id="<r1@mail-demo.example>",
                subject="AI产品经理实习一面邀约",
                sender_name="校招HR",
                sender_email="hr@hr.example.com",
                received_at=datetime(2026, 12, 11, 10, 0, tzinfo=timezone.utc),
                snippet="诚邀您参加AI产品经理实习一面",
                body_text="诚邀您参加AI产品经理实习一面",
                body_html="",
            ),
            RawEmail(
                uid="r2",
                message_id="<r2@mail-demo.example>",
                subject="简历投递已收到：字节跳动AI产品",
                sender_name="招聘系统",
                sender_email="noreply@hr.example.com",
                received_at=datetime(2026, 12, 10, 10, 0, tzinfo=timezone.utc),
                snippet="您的AI产品实习简历已进入筛选",
                body_text="您的AI产品实习简历已进入筛选",
                body_html="",
            ),
            RawEmail(
                uid="r3",
                message_id="<r3@mail-demo.example>",
                subject="食堂冬季新品通知",
                sender_name="膳食中心",
                sender_email="canteen@example.edu.cn",
                received_at=datetime(2026, 12, 12, 10, 0, tzinfo=timezone.utc),
                snippet="冬季煲仔饭上新",
                body_text="冬季煲仔饭上新",
                body_html="",
            ),
        ],
    )

    radar_repo = RadarRepository(database)
    r1 = radar_repo.create(
        name="2026 秋招/实习求职季",
        description="聚焦 AI 产品经理实习与校招面试、笔试、Offer",
        keywords=["AI产品", "面试", "简历", "Offer"],
        duration_days=30,
    )
    assert r1["status"] == "active"
    assert r1["days_remaining"] >= 29
    assert r1["matched_count"] == 2

    r2 = radar_repo.create(
        name="毕业论文返修",
        keywords=["论文", "开题", "导师"],
        duration_days=14,
    )
    assert r2["status"] == "active"

    # Third active radar must be rejected
    with pytest.raises(ValueError, match="最多开启 2 个"):
        radar_repo.create(name="第三个雷达", keywords=["测试"])

    # Timeline should aggregate the 2 matching emails chronologically
    timeline = radar_repo.list_timeline_emails(r1["id"])
    assert len(timeline) == 2
    assert timeline[0]["subject"] == "AI产品经理实习一面邀约"

    # Archiving one allows creating a new active radar
    archived = radar_repo.archive(r2["id"])
    assert archived is not None and archived["status"] == "archived"
    r3 = radar_repo.create(name="升学套磁", keywords=["套磁", "教授"])
    assert r3["status"] == "active"


def test_focus_radar_protects_email_from_stage1_noise_interception() -> None:
    """An email matching an active Focus Radar keyword must NEVER be auto-blocked by Stage-1 promo/unsub rules."""
    active_radars = [
        {"id": 1, "name": "求职季", "keywords": ["AI产品", "内推", "秋招"]},
    ]
    # Without radar: non-edu email with List-Unsubscribe + promo keyword gets blocked
    hit_without_radar = evaluate_local_rules(
        sender_email="newsletter@notify.example.com",
        sender_name="求职周刊",
        subject="2026秋招AI产品内推汇总（限时免费领）",
        body_text="精选大厂AI产品实习内推通道，点击退订。",
        list_unsubscribe="<https://notify.example.com/unsub>",
        rules=[],
        active_radars=[],
    )
    assert hit_without_radar is not None
    assert hit_without_radar.category == "noise"

    # With active radar: Stage-1 MUST let it through to Stage-2 LLM
    hit_with_radar = evaluate_local_rules(
        sender_email="newsletter@notify.example.com",
        sender_name="求职周刊",
        subject="2026秋招AI产品内推汇总（限时免费领）",
        body_text="精选大厂AI产品实习内推通道，点击退订。",
        list_unsubscribe="<https://notify.example.com/unsub>",
        rules=[],
        active_radars=active_radars,
    )
    assert hit_with_radar is None


def test_personal_materials_repository_crud(tmp_path: Path) -> None:
    database = Database(tmp_path / "materials.db")
    database.init()
    repo = MaterialRepository(database)

    m1 = repo.create(
        category="bio",
        title="AI 产品经理求职版自我介绍",
        content="示例大学在读，主导开源多邮箱 AI Agent 项目 EmailBuddy，具备从竞品分析、PRD 到 Golden Dataset 评测闭环的完整经验。",
    )
    m2 = repo.create(
        category="resume",
        title="核心项目量化成果",
        content="通过两段式混合分流拦截 33% 噪音，构建 90 封脱敏 Golden Dataset 将四分类 Macro-F1 从 90.7% 提升至 96.6%。",
    )
    assert len(repo.list_all()) == 2
    assert len(repo.list_all(category="bio")) == 1

    updated = repo.update(m1["id"], title="AI PM 自我介绍（精简版）")
    assert updated is not None and updated["title"] == "AI PM 自我介绍（精简版）"

    assert repo.delete(m2["id"]) is True
    assert len(repo.list_all()) == 1
