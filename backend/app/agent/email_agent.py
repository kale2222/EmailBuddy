"""EmailBuddy v2.0 Conversational Email Agent powered by PydanticAI.

Deep module encapsulating:
- PydanticAI Agent with 3 progressive-disclosure read-only tools + 1 structured draft tool
- Strict read-only mailbox boundary (never sends or modifies remote mailboxes)
- Context engineering (static prefix caching, sliding window compaction, zero-hallucination citations)
- True async SSE event streaming with calm human-friendly status updates
"""

from __future__ import annotations

import logging
import os
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal

os.environ.setdefault("PYDANTIC_AI_NO_BANNER", "1")

import httpx
from openai import AsyncOpenAI
from pydantic import BaseModel, Field
from pydantic_ai import Agent, AgentRunResultEvent, RunContext, UsageLimits
from pydantic_ai.capabilities import ProcessHistory
from pydantic_ai.exceptions import UsageLimitExceeded
from pydantic_ai.messages import (
    FunctionToolCallEvent,
    ModelMessage,
    ModelRequest,
    ModelResponse,
    PartDeltaEvent,
    PartStartEvent,
    TextPart,
    TextPartDelta,
    UserPromptPart,
)
from pydantic_ai.models import Model
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.providers.openai import OpenAIProvider

from app.agent.action_proposals import validate_action_proposal
from app.agent.analyzer import WEEKDAYS_ZH
from app.agent.context import (
    UserProfile,
    build_dynamic_context_block,
    build_static_system_prompt,
    clean_citation_markers,
    compact_history_deterministic,
    prune_old_tool_results,
    select_history_window,
    verify_citations,
    wrap_untrusted_email_content,
)
from app.db.crypto import get_cipher
from app.db.database import Database, db
from app.db.repositories.agent_repo import AgentRepository
from app.db.repositories.email_repo import EmailRepository
from app.db.repositories.material_repo import MaterialRepository
from app.db.repositories.profile_repo import ProfileCardRepository
from app.db.repositories.settings_repo import SettingsRepository

DraftTone = Literal["formal", "concise", "english"]

TOOL_STATUS_ZH: dict[str, str] = {
    "get_email_thread": "正在细读邮件原文与历史往返…",
    "search_emails": "正在跨邮箱检索相关邮件…",
    "list_schedule": "正在查阅近期活动与待办日程…",
    "get_personal_materials": "正在查阅个人文字素材库…",
    "compose_reply_draft": "正在整理回复草稿…",
    "propose_local_action": "正在准备待你确认的本地操作…",
    "read_email_attachments": "正在读取这封邮件的附件内容…",
    "get_style_examples": "正在参考你平时的写作风格…",
}


class ReplyDraft(BaseModel):
    to_email: str = Field(default="", max_length=200)
    to_name: str = Field(default="", max_length=120)
    subject: str = Field(min_length=1, max_length=200)
    body: str = Field(min_length=1, max_length=6000)
    tone: DraftTone = "formal"
    reply_to_email_id: int | None = None


@dataclass
class AgentDeps:
    database: Database
    agent_repo: AgentRepository
    email_repo: EmailRepository
    allowed_emails: dict[int, dict[str, Any]] = field(default_factory=dict)
    draft: dict[str, Any] | None = None
    action_proposal: dict[str, Any] | None = None
    tool_traces: list[dict[str, Any]] = field(default_factory=list)

    def register_email(self, item: dict[str, Any]) -> None:
        eid = int(item.get("email_id") or item.get("id") or 0)
        if eid <= 0:
            return
        self.allowed_emails[eid] = {
            "email_id": eid,
            "account_name": item.get("account_name", ""),
            "subject": item.get("subject", ""),
            "sender_name": item.get("sender_name", ""),
            "received_at": item.get("received_at", ""),
        }


logger = logging.getLogger(__name__)
_OTEL_CONFIGURED = False


def configure_optional_otel() -> bool:
    """Enable PydanticAI OTLP/Langfuse instrumentation only when explicitly configured via env vars."""
    global _OTEL_CONFIGURED
    if _OTEL_CONFIGURED:
        return True
    has_otel = bool(
        os.getenv("OTEL_EXPORTER_OTLP_ENDPOINT", "").strip()
        or os.getenv("LANGFUSE_PUBLIC_KEY", "").strip()
    )
    if not has_otel:
        return False
    try:
        Agent.instrument_all()
        _OTEL_CONFIGURED = True
        return True
    except Exception as exc:
        logger.warning("Optional OTel instrumentation skipped: %s", exc)
        return False


def _build_pydantic_agent(model: Model, static_instructions: str) -> Agent[AgentDeps, str]:
    configure_optional_otel()
    agent: Agent[AgentDeps, str] = Agent(
        model=model,
        deps_type=AgentDeps,
        instructions=static_instructions,
        retries=2,
        capabilities=[ProcessHistory(prune_old_tool_results)],
    )

    @agent.tool
    def get_email_thread(ctx: RunContext[AgentDeps], email_id: int) -> str:
        """读取指定 email_id 的完整邮件正文与同主题历史往返邮件（只读）。"""
        detail = ctx.deps.email_repo.get_detail(email_id)
        ctx.deps.tool_traces.append({"tool": "get_email_thread", "email_id": email_id, "found": bool(detail)})
        if not detail:
            return f"未找到 email_id={email_id} 的邮件。"
        ctx.deps.register_email(detail)
        a = detail.get("analysis") or {}
        body = (detail.get("body_text") or detail.get("snippet") or "(正文为空)").strip()[:3500]
        lines = [
            f"=== 邮件 [#{detail['id']}] ===",
            f"所属邮箱：{detail['account_name']} ({detail['account_email']})",
            f"主题：{detail['subject']}",
            f"发件人：{detail['sender_name']} <{detail['sender_email']}>",
            f"时间：{detail['received_at']}",
            f"AI摘要：{a.get('summary') or '无'}",
            f"关键时间：{a.get('event_time') or '无'} | 地点：{a.get('event_location') or '无'}",
            f"正文：\n{body}",
        ]
        history = detail.get("thread_history") or []
        if history:
            lines.append(f"\n--- 同主题更早往返（共 {len(history)} 封，展示最近 4 封） ---")
            for h in history[:4]:
                h_body = (h.get("body_text") or h.get("snippet") or "").strip()[:700]
                lines.append(
                    f"[更早邮件 #{h['id']}] {h.get('received_at', '')} | {h.get('sender_name', '')} <{h.get('sender_email', '')}>\n"
                    f"主题：{h.get('subject', '')}\n内容：{h_body}"
                )
        return wrap_untrusted_email_content(
            "\n".join(lines),
            email_id=int(detail["id"]),
            source="email_thread",
        )

    @agent.tool
    def search_emails(
        ctx: RunContext[AgentDeps],
        query: str = "",
        queries: list[str] | None = None,
        sender: str | None = None,
        days: int = 30,
        category: str | None = None,
        account_name: str | None = None,
        include_noise: bool = False,
        limit: int = 10,
    ) -> str:
        """跨所有邮箱执行中英双语混合检索（FTS5 精确关键词 + 多语言语义向量 RRF 融合），支持时间范围、发件人、分类与邮箱硬过滤。调用时建议同时在 queries 中传入中文与英文核心关键词以覆盖双语邮件。"""
        rows = ctx.deps.agent_repo.search_emails_compact(
            query=query,
            queries=queries,
            sender=sender,
            days=days,
            category=category,
            account_name=account_name,
            include_noise=include_noise,
            limit=limit,
        )
        ctx.deps.tool_traces.append(
            {
                "tool": "search_emails",
                "query": query,
                "queries": queries or [],
                "sender": sender,
                "days": days,
                "category": category,
                "hits": len(rows),
            }
        )
        if not rows:
            label = query or ", ".join(queries or [])
            return f"近 {days} 天内未检索到匹配「{label}」的邮件。"
        lines = [f"共检索到 {len(rows)} 封相关邮件（紧凑索引，如需精读细节请调 get_email_thread）："]
        for r in rows:
            ctx.deps.register_email(r)
            time_part = f" | 时间:{r['event_time']}" if r.get("event_time") else ""
            loc_part = f" | 地点:{r['event_location']}" if r.get("event_location") else ""
            handled_part = " [已处理]" if r.get("is_handled") else ""
            lines.append(
                f"- [#{r['email_id']}] ({r['account_name']}) {r['received_at'][:16]} | "
                f"{r['sender_name']} | {r['category']}{handled_part} | {r['subject']} "
                f"-> {r['summary']}{time_part}{loc_part}"
            )
        return wrap_untrusted_email_content("\n".join(lines), source="search_results")

    @agent.tool
    def list_schedule(
        ctx: RunContext[AgentDeps],
        days: int = 7,
        category: str | None = None,
        include_lectures: bool = False,
        include_handled: bool = False,
    ) -> str:
        """查阅近期未过期的待办、学生活动、竞赛/实习与可选学术讲座日程。默认不混入纯学术讲座。"""
        rows = ctx.deps.agent_repo.list_upcoming_schedule(
            days=days,
            category=category,
            include_lectures=include_lectures,
            include_handled=include_handled,
            limit=18,
        )
        ctx.deps.tool_traces.append(
            {
                "tool": "list_schedule",
                "days": days,
                "category": category,
                "include_lectures": include_lectures,
                "hits": len(rows),
            }
        )
        if not rows:
            return f"近 {days} 天内暂无符合条件的未过期日程或活动。"
        lines = [f"近期有效日程与活动（共 {len(rows)} 项，按相关度与截止紧迫度排序）："]
        for r in rows:
            ctx.deps.register_email(r)
            sub = f"/{r['event_subtype']}" if r.get("event_subtype") else ""
            time_part = f" | 时间:{r['event_time']}" if r.get("event_time") else ""
            loc_part = f" | 地点:{r['event_location']}" if r.get("event_location") else ""
            lines.append(
                f"- [#{r['email_id']}] ({r['account_name']}) [{r['category']}{sub} rel={r['relevance_score']}] "
                f"{r['subject']} -> {r['summary']}{time_part}{loc_part}"
            )
        return wrap_untrusted_email_content("\n".join(lines), source="schedule_items")

    @agent.tool
    def get_personal_materials(
        ctx: RunContext[AgentDeps],
        category: str | None = None,
    ) -> dict[str, Any]:
        """按需查阅用户维护的个人文字素材库（自我介绍 bio / 经历亮点 highlight / 简历要点 resume / 常用模板 template），用于拟回复或求职套磁时精准引用。"""
        items = MaterialRepository(ctx.deps.database).list_all(category=category)
        ctx.deps.tool_traces.append(
            {"tool": "get_personal_materials", "category": category, "count": len(items)}
        )
        return {
            "count": len(items),
            "materials": [
                {
                    "id": m["id"],
                    "category": m["category"],
                    "title": m["title"],
                    "content": m["content"][:1200],
                }
                for m in items[:10]
            ],
        }

    @agent.tool
    def compose_reply_draft(
        ctx: RunContext[AgentDeps],
        subject: str,
        body: str,
        to_email: str = "",
        to_name: str = "",
        tone: DraftTone = "formal",
        reply_to_email_id: int | None = None,
    ) -> str:
        """生成结构化邮件回复/撰写草稿卡片供用户审阅与复制（严格只读，绝不直接发送）。"""
        draft = ReplyDraft(
            to_email=to_email.strip(),
            to_name=to_name.strip(),
            subject=subject.strip(),
            body=body.strip(),
            tone=tone,
            reply_to_email_id=reply_to_email_id,
        )
        ctx.deps.draft = draft.model_dump()
        ctx.deps.tool_traces.append(
            {"tool": "compose_reply_draft", "tone": tone, "reply_to_email_id": reply_to_email_id}
        )
        return "已生成结构化邮件草稿卡片展示给用户。请用 1~2 句简明说明草稿要点或注意事项，不要在正文中重复粘贴草稿全文。"

    @agent.tool
    def propose_local_action(
        ctx: RunContext[AgentDeps],
        action_type: str,
        title: str,
        description: str,
        match_value: str = "",
        note: str = "",
        radar_name: str = "",
        keywords: list[str] | None = None,
        duration_days: int = 30,
        card_type: str = "priority_signals",
        triage_directive: str = "",
    ) -> str:
        """向用户发起一个需要点击确认的本地操作卡片（绝不直接改动任何数据）：屏蔽/重点关注某个发件人或域名、创建专项雷达、添加个人偏好卡片。本工具只负责生成待确认卡片，真正的本地写入会在用户点击确认后由系统执行。"""
        if action_type in ("add_vip_rule", "add_block_rule"):
            payload: dict[str, Any] = {"match_value": match_value, "note": note, "apply_existing": True}
        elif action_type == "create_focus_radar":
            payload = {
                "name": radar_name,
                "description": description,
                "keywords": list(keywords or []),
                "duration_days": duration_days,
            }
        elif action_type == "add_profile_card":
            payload = {
                "card_type": card_type,
                "title": title,
                "description": description,
                "triage_directive": triage_directive,
            }
        else:
            return f"不支持的本地操作类型：{action_type}。可选值：add_vip_rule / add_block_rule / create_focus_radar / add_profile_card。"

        try:
            proposal = validate_action_proposal(
                action_type=action_type,
                payload=payload,
                title=title,
                description=description,
            )
        except ValueError as exc:
            ctx.deps.tool_traces.append(
                {"tool": "propose_local_action", "action_type": action_type, "ok": False, "error": str(exc)}
            )
            return f"无法生成待确认操作卡片：{exc}。请补充缺失信息后重试，或直接告知用户需要哪些信息。"

        ctx.deps.action_proposal = proposal.model_dump()
        ctx.deps.tool_traces.append(
            {"tool": "propose_local_action", "action_type": action_type, "ok": True, "title": proposal.title}
        )
        return (
            "已向用户展示一张本地操作确认卡片（尚未执行任何改动）。"
            "请用 1~2 句自然语言说明你建议做什么，并明确告知用户需要点击卡片上的「确认」按钮后才会生效；"
            "不要声称已经生效，也不要重复卡片上的字段细节。"
        )

    @agent.tool
    def read_email_attachments(ctx: RunContext[AgentDeps], email_id: int) -> str:
        """读取指定 email_id 邮件的附件清单与已提取的文本内容（只读）。仅在用户明确询问某封邮件的附件时调用。"""
        try:
            from app.services.attachment_service import extract_attachments_for_email
        except ImportError:
            ctx.deps.tool_traces.append(
                {"tool": "read_email_attachments", "email_id": email_id, "ok": False, "error": "unavailable"}
            )
            return "当前版本暂不支持读取附件内容，请直接告知用户这一点。"

        try:
            attachments = extract_attachments_for_email(email_id, database=ctx.deps.database)
        except Exception as exc:  # noqa: BLE001 - attachment extraction must never break a chat turn
            logger.warning("read_email_attachments failed for email_id=%s: %s", email_id, exc)
            ctx.deps.tool_traces.append(
                {"tool": "read_email_attachments", "email_id": email_id, "ok": False, "error": str(exc)}
            )
            return f"读取 email_id={email_id} 的附件时出错：{exc}"

        detail = None
        try:
            detail = ctx.deps.email_repo.get_detail(email_id)
        except Exception:  # noqa: BLE001 - citation registration is best-effort
            detail = None
        if detail:
            ctx.deps.register_email(detail)

        ctx.deps.tool_traces.append(
            {
                "tool": "read_email_attachments",
                "email_id": email_id,
                "ok": True,
                "count": len(attachments or []),
            }
        )
        if not attachments:
            return f"email_id={email_id} 的邮件没有可读取的附件。"

        lines = [f"=== 邮件 [#{email_id}] 的附件（共 {len(attachments)} 个） ==="]
        budget = 4000
        for idx, att in enumerate(attachments, start=1):
            item = att if isinstance(att, dict) else getattr(att, "__dict__", {}) or {}
            filename = str(item.get("filename") or f"附件{idx}")
            size_bytes = int(item.get("size_bytes") or 0)
            content_type = str(item.get("content_type") or "")
            extracted = str(item.get("extracted_text") or "").strip()
            lines.append(f"\n[{idx}] 文件名：{filename}")
            lines.append(f"大小：{size_bytes} 字节" + (f" | 类型：{content_type}" if content_type else ""))
            if not extracted:
                lines.append("提取文本：（无可提取文本，可能是扫描件或纯二进制文件）")
                continue
            if budget <= 0:
                lines.append("提取文本：（已达本次读取上限，已省略）")
                continue
            chunk = extracted[:budget]
            budget -= len(chunk)
            suffix = "…（内容较长，已截断）" if len(chunk) < len(extracted) else ""
            lines.append(f"提取文本：\n{chunk}{suffix}")
        return wrap_untrusted_email_content("\n".join(lines), email_id=email_id, source="attachment")

    @agent.tool
    def get_style_examples(ctx: RunContext[AgentDeps], to_email: str = "", language: str = "zh", topic: str = "") -> str:
        """查阅用户本人真实的已发送邮件风格（写作 DNA）与若干封真实已发送样例，用于让回复草稿读起来像用户自己写的。"""
        try:
            from app.db.repositories.style_repo import StyleRepository
        except ImportError:
            ctx.deps.tool_traces.append({"tool": "get_style_examples", "ok": False, "error": "unavailable"})
            return "当前版本暂无可用的写作风格参考，请按通用得体的语气拟稿，并如实告知用户这一点。"

        try:
            repo = StyleRepository(ctx.deps.database)
            style_dna = repo.get_style_dna()
            examples = repo.find_style_examples(
                to_email=to_email,
                language=language,
                topic=topic,
                limit=3,
            )
        except Exception as exc:  # noqa: BLE001 - style lookup must never break a chat turn
            logger.warning("get_style_examples failed: %s", exc)
            ctx.deps.tool_traces.append({"tool": "get_style_examples", "ok": False, "error": str(exc)})
            return f"读取写作风格参考时出错：{exc}"

        ctx.deps.tool_traces.append(
            {
                "tool": "get_style_examples",
                "ok": True,
                "to_email": to_email,
                "language": language,
                "topic": topic,
                "examples": len(examples or []),
            }
        )

        lines: list[str] = []
        if style_dna:
            if isinstance(style_dna, str):
                lines.append(f"【用户写作风格 DNA】\n{style_dna.strip()}")
            else:
                dna_text = "\n".join(
                    f"- {k}: {v}" for k, v in style_dna.items() if v not in (None, "", [], {})
                )
                if dna_text:
                    lines.append(f"【用户写作风格 DNA】\n{dna_text}")
        if not examples:
            lines.append("（暂无足够的历史已发送样例，请按通用得体语气拟稿。）")
        else:
            lines.append(f"【用户真实已发送样例（共 {len(examples)} 封，仅供模仿语气与结构）】")
            for idx, ex in enumerate(examples, start=1):
                item = ex if isinstance(ex, dict) else getattr(ex, "__dict__", {}) or {}
                subject = str(item.get("subject") or "")
                recipient = str(item.get("to_emails") or item.get("to_email") or "")
                body = str(item.get("body_clean") or item.get("body_text") or "").strip()[:900]
                lines.append(f"\n[样例 {idx}] 收件人：{recipient} | 主题：{subject}\n{body}")
        return wrap_untrusted_email_content("\n".join(lines), source="sent_style_examples")

    return agent


def _resolve_model(
    settings: dict[str, str], override_model: Model | None = None
) -> tuple[Model, httpx.AsyncClient | None]:
    if override_model is not None:
        return override_model, None
    base_url = settings.get("ai_base_url", "").strip()
    model_name = settings.get("ai_model", "").strip()
    encrypted_key = settings.get("ai_api_key_encrypted", "").strip()
    api_key = get_cipher().decrypt(encrypted_key) if encrypted_key else ""
    is_local_ollama = "localhost" in base_url or "127.0.0.1" in base_url
    if not base_url or not model_name or (not api_key and not is_local_ollama):
        raise RuntimeError("尚未配置 AI 模型地址或 API Key，请先在右上角「设置 → AI 与偏好」中完成配置。")
    # Override PydanticAI's default 5s connect timeout to tolerate cloud API / proxy TLS jitter
    http_client = httpx.AsyncClient(
        timeout=httpx.Timeout(connect=20.0, read=90.0, write=30.0, pool=15.0)
    )
    openai_client = AsyncOpenAI(
        base_url=base_url,
        api_key=api_key or "ollama",
        max_retries=2,
        http_client=http_client,
    )
    provider = OpenAIProvider(openai_client=openai_client)
    return OpenAIChatModel(model_name, provider=provider), http_client


def _to_pydantic_history(messages: list[dict[str, Any]]) -> list[ModelMessage]:
    history: list[ModelMessage] = []
    for m in messages:
        role = m.get("role")
        content = (m.get("content") or "").strip()
        if role == "user":
            if content:
                history.append(ModelRequest(parts=[UserPromptPart(content=content)]))
        elif role == "assistant":
            text = content
            draft = m.get("draft")
            if isinstance(draft, dict) and draft.get("body"):
                text = (
                    f"{text}\n\n[上一轮已生成草稿 | 主题: {draft.get('subject', '')} | 语气: {draft.get('tone', 'formal')}]\n"
                    f"{str(draft.get('body', ''))[:1200]}"
                ).strip()
            if text:
                history.append(ModelResponse(parts=[TextPart(content=text)]))
    return history


async def stream_agent_chat(
    *,
    message: str,
    session_id: int | None = None,
    email_id: int | None = None,
    database: Database = db,
    model_override: Model | None = None,
) -> AsyncIterator[dict[str, Any]]:
    """Run one Agent turn with dual-track session persistence, compaction, and SSE event streaming."""
    started = time.perf_counter()
    agent_repo = AgentRepository(database)
    email_repo = EmailRepository(database)
    settings = SettingsRepository(database).get_all()

    user_text = (message or "").strip()
    if not user_text:
        yield {"event": "error", "data": {"message": "请输入你想问的内容。"}}
        return

    # 1. Resolve or create session (dual-track: email-bound vs global)
    session: dict[str, Any] | None = None
    if session_id is not None:
        session = agent_repo.get_session(session_id)

    bound_email_id = session["email_id"] if session else email_id
    current_email = email_repo.get_detail(bound_email_id) if bound_email_id else None

    if session is None:
        if bound_email_id and current_email:
            session = agent_repo.get_or_create_email_session(
                email_id=bound_email_id,
                default_title=current_email.get("subject", "邮件对话")[:40],
            )
        else:
            session = agent_repo.create_session(title=user_text[:28], email_id=None)
    elif session["title"] in {"新对话", ""} and session["email_id"] is None:
        agent_repo.update_session_title(session["id"], user_text[:28])
        session["title"] = user_text[:28]

    yield {
        "event": "session",
        "data": {
            "session_id": session["id"],
            "title": session["title"],
            "email_id": session["email_id"],
        },
    }

    # 2. Load history & apply sliding-window compaction
    existing_messages = agent_repo.list_messages(session["id"])
    older, recent = select_history_window(existing_messages, max_recent_messages=8, token_budget=4500)
    rolling_summary = session.get("rolling_summary", "")
    if older:
        rolling_summary = compact_history_deterministic(rolling_summary, older)
        agent_repo.update_rolling_summary(session["id"], rolling_summary)

    # 3. Build static prefix (cacheable) + dynamic turn prompt
    profile = UserProfile(
        name=settings.get("user_profile_name", ""),
        affiliation=settings.get("user_profile_affiliation", ""),
        signature=settings.get("user_profile_signature", ""),
    )
    compiled_pref = ProfileCardRepository(database).compile_active_preference(
        settings.get("user_preference_prompt", "")
    )
    static_prompt = build_static_system_prompt(profile, compiled_pref)

    now_local = datetime.now().astimezone()
    now_str = f"{now_local.strftime('%Y-%m-%d %H:%M')} ({WEEKDAYS_ZH[now_local.weekday()]})"
    dynamic_block = build_dynamic_context_block(
        now_str=now_str,
        current_email=current_email,
        rolling_summary=rolling_summary,
    )
    turn_prompt = f"{dynamic_block}\n\n【用户提问】\n{user_text}"

    deps = AgentDeps(database=database, agent_repo=agent_repo, email_repo=email_repo)
    if current_email:
        deps.register_email(current_email)

    http_client: httpx.AsyncClient | None = None
    try:
        model, http_client = _resolve_model(settings, override_model=model_override)
    except Exception as exc:
        yield {"event": "error", "data": {"message": str(exc)}}
        return

    agent = _build_pydantic_agent(model, static_prompt)
    history = _to_pydantic_history(recent)

    yield {"event": "status", "data": {"text": "正在思考…"}}

    raw_output_parts: list[str] = []
    usage_dict: dict[str, Any] = {}
    final_output_text = ""
    hit_usage_limit = False

    try:
        async with agent.run_stream_events(
            turn_prompt,
            message_history=history,
            deps=deps,
            usage_limits=UsageLimits(request_limit=6, total_tokens_limit=32000),
        ) as stream:
            async for event in stream:
                if isinstance(event, FunctionToolCallEvent):
                    tname = event.part.tool_name
                    yield {
                        "event": "status",
                        "data": {"text": TOOL_STATUS_ZH.get(tname, "正在查阅邮件…")},
                    }
                elif isinstance(event, PartStartEvent) and isinstance(event.part, TextPart):
                    if event.part.content:
                        raw_output_parts.append(event.part.content)
                        yield {"event": "delta", "data": {"text": event.part.content}}
                elif isinstance(event, PartDeltaEvent) and isinstance(event.delta, TextPartDelta):
                    if event.delta.content_delta:
                        raw_output_parts.append(event.delta.content_delta)
                        yield {"event": "delta", "data": {"text": event.delta.content_delta}}
                elif isinstance(event, AgentRunResultEvent):
                    if isinstance(event.result.output, str):
                        final_output_text = event.result.output
                    run_usage = event.result.usage
                    if run_usage:
                        usage_dict = {
                            "input_tokens": getattr(run_usage, "input_tokens", 0) or 0,
                            "output_tokens": getattr(run_usage, "output_tokens", 0) or 0,
                            "total_tokens": getattr(run_usage, "total_tokens", 0) or 0,
                            "requests": getattr(run_usage, "requests", 0) or 0,
                        }
    except UsageLimitExceeded:
        hit_usage_limit = True
        usage_dict["limit_exceeded"] = True
        if raw_output_parts or deps.draft:
            wrap_note = "\n\n（注：本轮检索已达到单次安全步数上限，以上为目前已整理出的结果。）"
            raw_output_parts.append(wrap_note)
            yield {"event": "delta", "data": {"text": wrap_note}}
        else:
            fallback_msg = (
                "本轮跨邮箱检索已达到单次安全上限，暂未能整理出完整结论。"
                "建议缩小时间范围，或补充更具体的关键词（如发件人、主题词）后再试。"
            )
            raw_output_parts.append(fallback_msg)
            yield {"event": "delta", "data": {"text": fallback_msg}}
    except Exception as exc:
        err_str = str(exc)
        if "timed out" in err_str.lower() or "timeout" in err_str.lower():
            yield {"event": "error", "data": {"message": "模型响应超时（网络或接口波动），请点击重试。"}}
        else:
            yield {"event": "error", "data": {"message": f"对话生成失败：{err_str}"}}
        return
    finally:
        if http_client is not None:
            await http_client.aclose()

    raw_text = final_output_text if (final_output_text and not hit_usage_limit) else "".join(raw_output_parts)
    citations = verify_citations(raw_text, deps.allowed_emails)
    # If the agent drafted a reply to an email or read the current email without explicit [#id], still verify draft link
    if deps.draft and deps.draft.get("reply_to_email_id"):
        rid = int(deps.draft["reply_to_email_id"])
        if rid in deps.allowed_emails and not any(c["email_id"] == rid for c in citations):
            citations.append(deps.allowed_emails[rid])
    clean_text = clean_citation_markers(raw_text)

    elapsed_ms = int((time.perf_counter() - started) * 1000)

    if deps.draft:
        yield {"event": "draft", "data": deps.draft}
    if deps.action_proposal:
        yield {"event": "action_proposal", "data": deps.action_proposal}
    if citations:
        yield {"event": "citations", "data": {"items": citations}}

    # Persist user + assistant messages together only after a successful turn (prevents orphaned user msgs on timeout)
    agent_repo.append_message(session_id=session["id"], role="user", content=user_text)
    saved_msg = agent_repo.append_message(
        session_id=session["id"],
        role="assistant",
        content=clean_text,
        citations=citations,
        draft=deps.draft,
        action_proposal=deps.action_proposal,
        tool_calls=deps.tool_traces,
        token_usage=usage_dict,
        latency_ms=elapsed_ms,
    )

    yield {
        "event": "done",
        "data": {
            "message_id": saved_msg["id"],
            "session_id": session["id"],
            "content": clean_text,
            "citations": citations,
            "draft": deps.draft,
            "action_proposal": deps.action_proposal,
            "latency_ms": elapsed_ms,
        },
    }
