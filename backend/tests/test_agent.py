"""TDD tests for v2.0 EmailBuddy Agent: Context Engineering, FTS5 Search, Sessions & PydanticAI tools."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

from app.agent.context import (
    UserProfile,
    build_static_system_prompt,
    estimate_tokens,
    select_history_window,
    verify_citations,
)
from app.db.database import Database
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.agent_repo import AgentRepository
from app.db.repositories.email_repo import EmailRepository
from app.providers.base import RawEmail


def _seed_sample_mailbox(db_path: Path) -> tuple[Database, list[int]]:
    test_db = Database(db_path=db_path)
    test_db.init()
    acc_repo = AccountRepository(test_db)
    email_repo = EmailRepository(test_db)

    acc_uni = acc_repo.create(
        name="南科大邮箱",
        email="student@sustech.edu.cn",
        imap_host="imap.exmail.qq.com",
        imap_port=993,
        use_ssl=True,
        encrypted_password="enc",
    )
    acc_qq = acc_repo.create(
        name="QQ 邮箱",
        email="student@qq.com",
        imap_host="imap.qq.com",
        imap_port=993,
        use_ssl=True,
        encrypted_password="enc",
    )

    now = datetime.now(timezone.utc)
    tomorrow_iso = (now + timedelta(hours=20)).isoformat()
    next_week_iso = (now + timedelta(days=4)).isoformat()
    yesterday_iso = (now - timedelta(days=1)).isoformat()

    email_repo.insert_batch(
        acc_uni["id"],
        [
            RawEmail(
                uid="u1",
                message_id="<u1>",
                sender_name="心理成长中心",
                sender_email="psy@sustech.edu.cn",
                subject="12月13日亲密关系心理卡牌团体招募",
                received_at=now - timedelta(hours=3),
                snippet="限额16人，明天17点报名截止",
                body_text="心理成长中心举办动物卡牌团体辅导，限额16人，12月11日17:00截止报名。",
                body_html="<p>心理成长中心举办动物卡牌团体辅导</p>",
            ),
            RawEmail(
                uid="u2",
                message_id="<u2>",
                sender_name="药学院",
                sender_email="pharm@sustech.edu.cn",
                subject="【讲座预告】药学院格致讲坛第55期：红斑狼疮研究",
                received_at=now - timedelta(hours=4),
                snippet="学术讲座",
                body_text="香港大学教授主讲B细胞与红斑狼疮研究。",
                body_html="",
            ),
            RawEmail(
                uid="u3",
                message_id="<u3>",
                sender_name="计算机系",
                sender_email="cs@sustech.edu.cn",
                subject="【讲座预告】计算机系AI大模型安全前沿讲座",
                received_at=now - timedelta(hours=5),
                snippet="AI安全讲座",
                body_text="古天龙教授主讲人工智能伦理与安全风险治理。",
                body_html="",
            ),
            RawEmail(
                uid="u4",
                message_id="<u4>",
                sender_name="教务处",
                sender_email="jwc@sustech.edu.cn",
                subject="关于四六级考试封楼的通知",
                received_at=now - timedelta(hours=6),
                snippet="请提前带走个人物品",
                body_text="明天22:30起一教和智华楼因四六级考试封楼。",
                body_html="",
            ),
        ],
    )
    email_repo.insert_batch(
        acc_qq["id"],
        [
            RawEmail(
                uid="q1",
                message_id="<q1>",
                sender_name="深信服招聘",
                sender_email="hr@sangfor.com",
                subject="深信服产品实习生线上面试通知",
                received_at=now - timedelta(days=2),
                snippet="面试安排在昨天",
                body_text="您好，邀请您参加深信服AI产品实习生线上面试。",
                body_html="",
            ),
            RawEmail(
                uid="q2",
                message_id="<q2>",
                sender_name="京东",
                sender_email="order@jd.com",
                subject="京东已收到您的订单",
                received_at=now - timedelta(hours=2),
                snippet="订单回执",
                body_text="京东已收到您的订单。",
                body_html="",
            ),
        ],
    )

    all_emails = email_repo.list_emails(days=None, group_threads=False, limit=20)
    by_uid = {e["subject"]: e["id"] for e in all_emails}

    id_card = by_uid["12月13日亲密关系心理卡牌团体招募"]
    id_pharm = by_uid["【讲座预告】药学院格致讲坛第55期：红斑狼疮研究"]
    id_cs = by_uid["【讲座预告】计算机系AI大模型安全前沿讲座"]
    id_fyi = by_uid["关于四六级考试封楼的通知"]
    id_hr = by_uid["深信服产品实习生线上面试通知"]
    id_jd = by_uid["京东已收到您的订单"]

    email_repo.upsert_analysis(
        email_id=id_card,
        category="event_opportunity",
        event_subtype="student_activity",
        summary="心理成长中心亲密关系动物卡牌团体，明天17点报名截止",
        reason="限额学生活动",
        event_time="明天 17:00 报名截止",
        event_end_at=tomorrow_iso,
        event_location="学生宿舍11栋204",
        tags=["学生活动"],
        model_used="test",
        prompt_version="v0.4",
        token_usage={},
        relevance_score=4,
    )
    email_repo.upsert_analysis(
        email_id=id_pharm,
        category="event_opportunity",
        event_subtype="academic_lecture",
        summary="药学院格致讲坛第55期学术讲座",
        reason="非计算机院系讲座",
        event_time="下周",
        event_end_at=next_week_iso,
        event_location="西丽B200",
        tags=["讲座"],
        model_used="test",
        prompt_version="v0.4",
        token_usage={},
        relevance_score=2,
    )
    email_repo.upsert_analysis(
        email_id=id_cs,
        category="event_opportunity",
        event_subtype="academic_lecture",
        summary="计算机系 AI 大模型安全治理前沿讲座",
        reason="AI方向讲座",
        event_time="下周",
        event_end_at=next_week_iso,
        event_location="一科大阶梯教室",
        tags=["AI讲座"],
        model_used="test",
        prompt_version="v0.4",
        token_usage={},
        relevance_score=4,
    )
    email_repo.upsert_analysis(
        email_id=id_fyi,
        category="fyi",
        summary="四六级考试封楼，明晚需提前带走个人物品",
        reason="强时效校园通知",
        event_time="明天 22:30",
        event_end_at=tomorrow_iso,
        event_location="一教、智华楼",
        tags=["封楼"],
        model_used="test",
        prompt_version="v0.4",
        token_usage={},
        relevance_score=4,
    )
    email_repo.upsert_analysis(
        email_id=id_hr,
        category="action_required",
        summary="深信服AI产品实习生线上面试通知",
        reason="求职面试",
        event_time="昨天",
        event_end_at=yesterday_iso,
        event_location="腾讯会议",
        tags=["面试"],
        model_used="test",
        prompt_version="v0.4",
        token_usage={},
        relevance_score=5,
    )
    email_repo.upsert_analysis(
        email_id=id_jd,
        category="noise",
        summary="京东订单回执",
        reason="系统回执",
        event_time=None,
        event_end_at=None,
        event_location=None,
        tags=["订单回执"],
        model_used="local-rule",
        prompt_version="rule-v0.4",
        token_usage={},
        triage_source="rule_system",
        noise_type="system",
        relevance_score=1,
    )
    return test_db, [id_card, id_pharm, id_cs, id_fyi, id_hr, id_jd]


def test_context_prompt_compaction_and_zero_hallucination_citations() -> None:
    profile = UserProfile(name="尹家欢", affiliation="南方科技大学 计算机方向", signature="此致\n敬礼！\n尹家欢")
    prompt = build_static_system_prompt(profile, "偏爱学生活动与AI产品实习")
    assert "尹家欢" in prompt
    assert "南方科技大学" in prompt
    assert "严格只读" in prompt

    # Sliding window compaction splits older messages cleanly when budget/turns exceeded
    long_msgs = [
        {"role": "user" if i % 2 == 0 else "assistant", "content": f"第 {i} 轮讨论内容 " * 40}
        for i in range(16)
    ]
    assert estimate_tokens(long_msgs[0]["content"]) > 30
    older, recent = select_history_window(long_msgs, max_recent_messages=6, token_budget=400)
    assert len(older) > 0
    assert len(recent) <= 6
    assert older + recent == long_msgs

    # Zero-hallucination citation verifier drops fabricated IDs and preserves real ones
    allowed = {
        11: {"email_id": 11, "account_name": "南科大邮箱", "subject": "心理卡牌招募", "sender_name": "心理中心", "received_at": "2026-12-10T10:00:00+08:00"},
        22: {"email_id": 22, "account_name": "QQ 邮箱", "subject": "深信服面试", "sender_name": "HR", "received_at": "2026-12-08T10:00:00+08:00"},
    }
    verified = verify_citations("推荐参加 [#11] 的活动，另外 [#999] 是编造的，注意 [#22] 和 [#11]。", allowed)
    assert [c["email_id"] for c in verified] == [11, 22]


def test_agent_repo_dual_track_sessions_fts5_search_and_schedule(tmp_path: Path) -> None:
    test_db, ids = _seed_sample_mailbox(tmp_path / "agent.db")
    id_card, id_pharm, id_cs, id_fyi, id_hr, id_jd = ids
    repo = AgentRepository(test_db)

    # 1. Dual-track sessions: email-bound session stays isolated & reusable
    s_email_1 = repo.get_or_create_email_session(email_id=id_hr, default_title="深信服面试")
    s_email_2 = repo.get_or_create_email_session(email_id=id_hr, default_title="深信服面试")
    assert s_email_1["id"] == s_email_2["id"]
    assert s_email_1["email_id"] == id_hr

    s_global = repo.create_session(title="这周有什么活动")
    assert s_global["email_id"] is None
    assert s_global["id"] != s_email_1["id"]

    m1 = repo.append_message(session_id=s_global["id"], role="user", content="这周学校有什么好玩的活动？")
    m2 = repo.append_message(
        session_id=s_global["id"],
        role="assistant",
        content="推荐参加亲密关系心理卡牌团体 [#%d]" % id_card,
        citations=[{"email_id": id_card, "account_name": "南科大邮箱", "subject": "心理卡牌"}],
        tool_calls=[{"tool": "list_schedule", "args": {"days": 7}}],
        token_usage={"prompt_tokens": 120, "completion_tokens": 45, "total_tokens": 165},
        latency_ms=420,
    )
    assert m1["id"] < m2["id"]
    msgs = repo.list_messages(s_global["id"])
    assert len(msgs) == 2
    assert msgs[1]["citations"][0]["email_id"] == id_card

    # 2. FTS5 trigram search matches 3+ char Chinese ("心理卡牌"), 2-char Chinese ("封楼"), and excludes noise by default
    res_card = repo.search_emails_compact(query="心理卡牌", days=30)
    assert [r["email_id"] for r in res_card] == [id_card]
    assert "body_html" not in res_card[0]

    res_short = repo.search_emails_compact(query="封楼", days=30)
    assert [r["email_id"] for r in res_short] == [id_fyi]

    res_noise_excluded = repo.search_emails_compact(query="京东", days=30, include_noise=False)
    assert res_noise_excluded == []
    res_noise_included = repo.search_emails_compact(query="京东", days=30, include_noise=True)
    assert [r["email_id"] for r in res_noise_included] == [id_jd]

    # 3. Schedule listing excludes academic_lecture by default, and includes CS lecture before pharmacy when enabled
    sched_fun = repo.list_upcoming_schedule(days=7, category="event_opportunity", include_lectures=False)
    assert [r["email_id"] for r in sched_fun] == [id_card]

    sched_with_lec = repo.list_upcoming_schedule(days=7, category="event_opportunity", include_lectures=True)
    lec_ids = [r["email_id"] for r in sched_with_lec]
    assert id_card in lec_ids
    assert lec_ids.index(id_cs) < lec_ids.index(id_pharm)


def test_pydantic_ai_stream_tool_calling_draft_and_persistence(tmp_path: Path) -> None:
    """Exercise full PydanticAI streaming loop offline via FunctionModel (tools + draft + citations + DB persistence)."""
    import asyncio
    import json
    from pydantic_ai.models.function import AgentInfo, DeltaToolCall, FunctionModel
    from app.agent.email_agent import stream_agent_chat

    test_db, ids = _seed_sample_mailbox(tmp_path / "stream.db")
    id_card, _id_pharm, _id_cs, _id_fyi, _id_hr, _id_jd = ids

    async def fake_stream(messages, info: AgentInfo):
        has_tool_return = any(
            getattr(part, "part_kind", "") == "tool-return"
            for msg in messages
            for part in getattr(msg, "parts", [])
        )
        if not has_tool_return:
            yield {
                0: DeltaToolCall(
                    name="list_schedule",
                    json_args=json.dumps({"days": 7, "category": "event_opportunity", "include_lectures": False}),
                ),
                1: DeltaToolCall(
                    name="compose_reply_draft",
                    json_args=json.dumps(
                        {
                            "to_email": "psy@sustech.edu.cn",
                            "to_name": "心理成长中心",
                            "subject": "Re: 12月13日亲密关系心理卡牌团体招募",
                            "body": "老师您好，我想报名参加本次心理卡牌团体活动。\n\n祝好！",
                            "tone": "formal",
                            "reply_to_email_id": id_card,
                        },
                        ensure_ascii=False,
                    ),
                ),
            }
            return
        yield "已为你整理好报名草稿，"
        yield f"记得明天 17:00 前提交 [#{id_card}]，忽略编造编号 [#99999]。"

    async def run_once():
        evts = []
        async for ev in stream_agent_chat(
            message="这周有什么好玩的活动？帮我拟一封报名邮件",
            database=test_db,
            model_override=FunctionModel(stream_function=fake_stream),
        ):
            evts.append(ev)
        return evts

    events = asyncio.run(run_once())
    event_names = [e["event"] for e in events]
    assert "session" in event_names
    assert "status" in event_names
    assert "delta" in event_names
    assert "draft" in event_names
    assert "citations" in event_names
    assert "done" in event_names

    done = [e["data"] for e in events if e["event"] == "done"][0]
    assert done["draft"]["to_email"] == "psy@sustech.edu.cn"
    assert done["draft"]["tone"] == "formal"
    assert [c["email_id"] for c in done["citations"]] == [id_card]
    assert "[#" not in done["content"]

    # Verify silent backend observability & persistence in SQLite
    repo = AgentRepository(test_db)
    saved = repo.list_messages(done["session_id"])
    assert len(saved) == 2
    assert saved[1]["draft"]["subject"] == "Re: 12月13日亲密关系心理卡牌团体招募"
    assert saved[1]["citations"][0]["email_id"] == id_card

