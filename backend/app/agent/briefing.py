"""Grounded structured daily/weekly briefing generator ('Show the Receipts').

Every highlight, event, and deadline MUST reference a verified email_id from the input
candidate set so the UI can link directly back to the original email with zero hallucinated citations.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from openai import OpenAI
from pydantic import BaseModel, Field

from app.agent.analyzer import WEEKDAYS_ZH, extract_json_object

BriefingScope = Literal["today", "week"]

BRIEFING_SYSTEM_PROMPT = """你是 EmailBuddy 的简报编辑。请根据给定的已分析邮件列表，生成一份精炼、可直接 30 秒扫完的结构化简报 JSON。

【铁律 — 零幻觉溯源（Show the Receipts）】
1. 你输出的每一条 highlight / upcoming_events / upcoming_deadlines 都必须附带真实存在的 `email_id`（必须严格来自输入列表中的 email_id）。
2. 严禁编造任何邮件中不存在的时间、地点、截止日期或邮件编号；如果某一栏没有符合条件的邮件，返回空数组 `[]`。
3. 已经过期的事项不要放进 upcoming_events / upcoming_deadlines；如果「待办与截止」里有刚过期且用户未处理的紧急事项（如昨天的面试/DDL），可以在 highlights 中简要提醒核实。
4. 忽略纯噪音邮件和已处理事项；严格遵循用户的关注偏好（例如优先突出「待办与截止」、学生活动、竞赛/实习机会和强时效校园通知如封楼，不要把用户不感兴趣的常规院系学术讲座放进简报）。
5. 仅输出合法 JSON，不要包含 Markdown 代码块或多余文字。

输出 JSON 格式：
{
  "headline": "一句 15~35 字总览（如：本周共 3 项待办与 5 场校园活动，周四下午有 AI 讲座）",
  "highlights": [
    {"email_id": 12, "text": "25字以内核心要点"}
  ],
  "upcoming_events": [
    {"email_id": 15, "title": "活动名称", "time": "时间文本", "location": "地点或null"}
  ],
  "upcoming_deadlines": [
    {"email_id": 18, "title": "待办/截止事项", "deadline": "截止时间文本"}
  ]
}"""


class BriefingHighlight(BaseModel):
    email_id: int
    text: str = Field(min_length=1, max_length=120)


class BriefingEvent(BaseModel):
    email_id: int
    title: str = Field(min_length=1, max_length=100)
    time: str = Field(default="", max_length=80)
    location: str | None = Field(default=None, max_length=100)


class BriefingDeadline(BaseModel):
    email_id: int
    title: str = Field(min_length=1, max_length=100)
    deadline: str = Field(default="", max_length=80)


class BriefingOutput(BaseModel):
    headline: str = Field(default="", max_length=160)
    highlights: list[BriefingHighlight] = Field(default_factory=list)
    upcoming_events: list[BriefingEvent] = Field(default_factory=list)
    upcoming_deadlines: list[BriefingDeadline] = Field(default_factory=list)


def enrich_and_verify_briefing(
    raw: BriefingOutput, email_lookup: dict[int, dict[str, Any]]
) -> dict[str, Any]:
    """Drop any hallucinated email_id and attach verified account_name + subject for UI citation badges."""
    highlights = []
    for h in raw.highlights[:6]:
        src = email_lookup.get(h.email_id)
        if not src:
            continue
        highlights.append(
            {
                "email_id": h.email_id,
                "text": h.text,
                "account_name": src["account_name"],
                "subject": src["subject"],
            }
        )

    events = []
    for ev in raw.upcoming_events[:6]:
        src = email_lookup.get(ev.email_id)
        if not src:
            continue
        events.append(
            {
                "email_id": ev.email_id,
                "title": ev.title,
                "time": ev.time or (src.get("analysis") or {}).get("event_time") or "",
                "location": ev.location or (src.get("analysis") or {}).get("event_location"),
                "account_name": src["account_name"],
                "subject": src["subject"],
            }
        )

    deadlines = []
    for dl in raw.upcoming_deadlines[:6]:
        src = email_lookup.get(dl.email_id)
        if not src:
            continue
        deadlines.append(
            {
                "email_id": dl.email_id,
                "title": dl.title,
                "deadline": dl.deadline or (src.get("analysis") or {}).get("event_time") or "",
                "account_name": src["account_name"],
                "subject": src["subject"],
            }
        )

    return {
        "headline": raw.headline.strip(),
        "highlights": highlights,
        "upcoming_events": events,
        "upcoming_deadlines": deadlines,
    }


def build_rule_fallback_briefing(
    scope: BriefingScope, candidates: list[dict[str, Any]]
) -> dict[str, Any]:
    """Deterministic zero-token fallback briefing when AI is unconfigured or fails."""
    now = datetime.now().astimezone()
    scope_zh = "今日" if scope == "today" else "近 7 天"
    if not candidates:
        return {
            "headline": f"{scope_zh}暂无需要关注的非噪音邮件，可以安心专注手头的事。",
            "highlights": [],
            "upcoming_events": [],
            "upcoming_deadlines": [],
        }

    highlights: list[dict[str, Any]] = []
    events: list[dict[str, Any]] = []
    deadlines: list[dict[str, Any]] = []

    for item in candidates:
        a = item.get("analysis") or {}
        cat = a.get("category")
        end_at = a.get("event_end_at")
        is_expired = False
        if end_at:
            try:
                is_expired = datetime.fromisoformat(end_at.replace("Z", "+00:00")) < now
            except ValueError:
                is_expired = False

        if cat == "action_required" and not item.get("is_handled"):
            if not is_expired:
                deadlines.append(
                    {
                        "email_id": item["id"],
                        "title": a.get("summary") or item["subject"],
                        "deadline": a.get("event_time") or "需尽快处理",
                        "account_name": item["account_name"],
                        "subject": item["subject"],
                    }
                )
            highlights.append(
                {
                    "email_id": item["id"],
                    "text": a.get("summary") or item["subject"],
                    "account_name": item["account_name"],
                    "subject": item["subject"],
                }
            )
        elif cat == "event_opportunity" and not is_expired:
            events.append(
                {
                    "email_id": item["id"],
                    "title": a.get("summary") or item["subject"],
                    "time": a.get("event_time") or "详见原文",
                    "location": a.get("event_location"),
                    "account_name": item["account_name"],
                    "subject": item["subject"],
                }
            )

    headline = f"{scope_zh}共筛出 {len(candidates)} 封有效邮件，含 {len(deadlines)} 项待办与 {len(events)} 场近期活动。"
    return {
        "headline": headline,
        "highlights": highlights[:5],
        "upcoming_events": events[:5],
        "upcoming_deadlines": deadlines[:5],
    }


class BriefingGenerator:
    def __init__(self, base_url: str, api_key: str, model: str, timeout: float = 40.0) -> None:
        self.model = model.strip()
        self.client = OpenAI(
            base_url=base_url.strip(),
            api_key=api_key.strip() or "ollama",
            timeout=timeout,
        )

    def generate(
        self,
        *,
        scope: BriefingScope,
        candidates: list[dict[str, Any]],
        user_preference: str,
    ) -> dict[str, Any]:
        if not candidates:
            return build_rule_fallback_briefing(scope, [])

        email_lookup = {item["id"]: item for item in candidates}
        now_local = datetime.now().astimezone()
        now_str = f"{now_local.strftime('%Y-%m-%d %H:%M')} ({WEEKDAYS_ZH[now_local.weekday()]})"
        scope_zh = "今日（过去24小时）" if scope == "today" else "本周（近7天）"

        lines = []
        for item in candidates[:40]:
            a = item.get("analysis") or {}
            lines.append(
                f"- email_id={item['id']} | 邮箱={item['account_name']} | 分类={a.get('category', 'unknown')} "
                f"| 已处理={item.get('is_handled')} | 时间={a.get('event_time') or '无'} "
                f"(ISO={a.get('event_end_at') or '无'}) | 地点={a.get('event_location') or '无'} "
                f"| 摘要={a.get('summary') or item['subject']}"
            )

        user_prompt = (
            f"【当前时间】{now_str}\n"
            f"【简报范围】{scope_zh}\n"
            f"【用户关注偏好】{user_preference.strip()}\n\n"
            f"【候选有效邮件列表（共 {len(lines)} 封）】\n" + "\n".join(lines)
        )

        kwargs: dict[str, Any] = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": BRIEFING_SYSTEM_PROMPT},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.15,
        }
        try:
            resp = self.client.chat.completions.create(
                **kwargs, response_format={"type": "json_object"}
            )
        except Exception:
            resp = self.client.chat.completions.create(**kwargs)

        raw_content = resp.choices[0].message.content or ""
        parsed = BriefingOutput.model_validate(extract_json_object(raw_content))
        return enrich_and_verify_briefing(parsed, email_lookup)
