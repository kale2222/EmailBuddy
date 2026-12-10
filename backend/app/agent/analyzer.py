"""OpenAI-compatible structured email triage pipeline (v0.1).

Designed cleanly inside app/agent/ so v2.0 can evolve into a LangGraph / Tool-Calling Agent
without changing API or database contracts.
"""

from __future__ import annotations

import json
import re
import time
from datetime import datetime
from typing import Any

from openai import OpenAI

from app.agent.schemas import EmailAnalysisResult

PROMPT_VERSION = "v0.3-hybrid-scored"
MAX_BODY_CHARS = 3600
WEEKDAYS_ZH = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]

SYSTEM_PROMPT = """你是 EmailBuddy，用户的个人 AI 邮件分流伙伴。
你的任务是根据用户的关注偏好，将每封邮件准确归入以下 4 个行动意图分类之一，并输出严格的 JSON：

1. "action_required"（待办与截止）：需要用户回复、提交材料、确认信息、参加面试/笔试、缴费、完成作业，或包含明确个人截止日期（DDL）的邮件。
2. "event_opportunity"（活动与机会）：校园活动、学术讲座、宣讲会、竞赛/黑客松、实习/科研招募、社团活动等值得参加的机会。
3. "fyi"（值得了解）：课程资料更新、导师/学院常规群发通知、账单提醒、重要系统变更等无需立即行动但值得知晓的信息。
4. "noise"（已过滤噪音）：一次性验证码、商业营销广告、促销推广、无实质内容的平台自动提醒或订阅推送。

【核心原则 — 高召回 + 精确时间 + 偏好相关度】
- 漏判重要邮件的代价远高于误报噪音。若邮件可能与导师、面试、教务、考试、补助、截止日期或校园重要活动相关，宁可归入 action_required 或 event_opportunity，绝不要误判为 noise。
- 即使面试/截止时间或活动时间已经过去，也请保持其真实语义分类（如 action_required / event_opportunity），不要仅仅因为已过期就归入 noise；系统会根据你提取的 event_end_at 自动做过期提醒与降权。
- 结合邮件的「发送时间」和「当前时间」推算相对日期（如“明天下午2点”“本周五前”），给出精确的 ISO-8601 时间戳 event_end_at：
  - 若为具体时间段（如 14:00-16:00），取结束时间；
  - 若为跨天日期区间（如“12月21日至25日”），取结束日期的 23:59:59+08:00（即 2026-12-25T23:59:59+08:00），以便窗口期结束后自动过期；
  - 若仅有单一日期（如“12月12日前”），取当天 23:59:59+08:00；
  - 绝不编造原文中不存在的时间，没有明确日期则填 null。
- relevance_score（1~5 整数）：衡量该邮件与用户关注偏好的匹配程度（5=高度匹配必看，如 AI/计算机/求职/导师/直接相关 DDL；3=一般校园群发活动或普通通知；1=噪音或明显无关院系活动）。
- noise_type：仅当 category 为 "noise" 时填写 "otp"（验证码）| "promo"（广告推广）| "subscription"（自动订阅）| "system"（系统通知）；非 noise 填 null。
- 仅输出合法 JSON 对象，不要包含任何 Markdown 代码块或额外解释。

JSON 字段要求：
{
  "category": "action_required | event_opportunity | fyi | noise",
  "summary": "20~50字中文一句话摘要",
  "reason": "10~25字极简分流理由",
  "event_time": "给人看的简明活动时间或截止日期（如 12月9日 14:00），无则为 null",
  "event_end_at": "ISO-8601 精确时间戳（如 2026-12-09T14:00:00+08:00），无明确日期则为 null",
  "event_location": "提取出的地点或系统名称，无则为 null",
  "relevance_score": 4,
  "noise_type": null,
  "tags": ["1到3个简短中文标签"]
}"""


def extract_json_object(raw_text: str) -> dict[str, Any]:
    """Extract a JSON object even if a model wraps it in markdown fences or extra prose."""
    text = (raw_text or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)

    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    match = re.search(r"\{[\s\S]*\}", text)
    if match:
        parsed = json.loads(match.group(0))
        if isinstance(parsed, dict):
            return parsed

    raise ValueError("Model output did not contain a valid JSON object")


class EmailAnalyzer:
    """Stateless OpenAI-compatible email triage analyzer with retry & strict schema validation."""

    def __init__(self, base_url: str, api_key: str, model: str, timeout: float = 35.0) -> None:
        self.base_url = base_url.strip()
        self.api_key = api_key.strip() or "ollama"
        self.model = model.strip()
        self.client = OpenAI(
            base_url=self.base_url,
            api_key=self.api_key,
            timeout=timeout,
        )

    def test_connection(self) -> tuple[bool, str]:
        start = time.perf_counter()
        try:
            resp = self.client.chat.completions.create(
                model=self.model,
                messages=[{"role": "user", "content": "请回复 OK"}],
                max_tokens=16,
                temperature=0,
            )
            elapsed_ms = int((time.perf_counter() - start) * 1000)
            content = (resp.choices[0].message.content or "").strip()
            return True, f"模型连通成功（{self.model}，耗时 {elapsed_ms}ms，返回：{content[:20]}）"
        except Exception as exc:
            return False, f"模型连接失败：{exc}"

    def analyze(
        self,
        *,
        account_name: str,
        sender: str,
        subject: str,
        received_at: str,
        body_text: str,
        user_preference: str,
        max_retries: int = 2,
    ) -> tuple[EmailAnalysisResult, dict[str, Any]]:
        now_local = datetime.now().astimezone()
        now_str = f"{now_local.strftime('%Y-%m-%d %H:%M')} ({WEEKDAYS_ZH[now_local.weekday()]}, {now_local.strftime('%z')})"
        truncated_body = (body_text or "").strip()[:MAX_BODY_CHARS]
        user_prompt = (
            f"【当前系统时间】\n{now_str}\n\n"
            f"【用户关注偏好】\n{user_preference.strip()}\n\n"
            f"【待分析邮件】\n"
            f"来源邮箱：{account_name}\n"
            f"发件人：{sender}\n"
            f"邮件发送时间：{received_at}\n"
            f"主题：{subject}\n"
            f"正文：\n{truncated_body or '(正文为空)'}"
        )

        last_error: Exception | None = None
        for attempt in range(max_retries + 1):
            try:
                kwargs: dict[str, Any] = {
                    "model": self.model,
                    "messages": [
                        {"role": "system", "content": SYSTEM_PROMPT},
                        {"role": "user", "content": user_prompt},
                    ],
                    "temperature": 0.1,
                }
                # Request JSON mode when supported; fall back gracefully if a provider rejects it.
                try:
                    resp = self.client.chat.completions.create(
                        **kwargs,
                        response_format={"type": "json_object"},
                    )
                except Exception:
                    resp = self.client.chat.completions.create(**kwargs)

                raw_content = resp.choices[0].message.content or ""
                data = extract_json_object(raw_content)
                result = EmailAnalysisResult.model_validate(data)
                usage = {}
                if resp.usage:
                    usage = {
                        "prompt_tokens": resp.usage.prompt_tokens,
                        "completion_tokens": resp.usage.completion_tokens,
                        "total_tokens": resp.usage.total_tokens,
                    }
                return result, usage
            except Exception as exc:
                last_error = exc
                if attempt < max_retries:
                    time.sleep(0.8 * (2**attempt))

        raise RuntimeError(f"AI 分析失败（已重试 {max_retries} 次）：{last_error}")
