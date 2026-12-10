"""Structured Pydantic schemas for EmailBuddy AI analysis."""

from __future__ import annotations

from datetime import datetime
from typing import Literal
from pydantic import BaseModel, Field, field_validator

EmailCategory = Literal["action_required", "event_opportunity", "fyi", "noise"]


class EmailAnalysisResult(BaseModel):
    """Structured triage output validated strictly via Pydantic."""

    category: EmailCategory = Field(
        description="行动意图四分法: action_required | event_opportunity | fyi | noise"
    )
    summary: str = Field(
        min_length=1,
        max_length=120,
        description="20~50字中文一句话核心摘要，清晰说明发生了什么",
    )
    reason: str = Field(
        default="",
        max_length=80,
        description="10~25字极简分流理由，解释为什么归入该分类",
    )
    event_time: str | None = Field(
        default=None,
        max_length=80,
        description="给人看的可读活动时间或截止日期（无则为 null）",
    )
    event_end_at: str | None = Field(
        default=None,
        max_length=64,
        description="精确的 ISO-8601 时间戳（如 2026-12-09T14:00:00+08:00），用于动态判断是否过期；无明确日期则为 null",
    )
    event_location: str | None = Field(
        default=None,
        max_length=100,
        description="提取出的活动地点或线上系统/链接提示（无则为 null）",
    )
    tags: list[str] = Field(
        default_factory=list,
        description="1~3个简短中文标签",
    )

    @field_validator("event_end_at", mode="before")
    @classmethod
    def normalize_event_end_at(cls, value: object) -> str | None:
        if not value or not isinstance(value, str):
            return None
        s = value.strip()
        if not s or s.lower() in {"null", "none", "n/a"}:
            return None
        # Date-only string YYYY-MM-DD -> end of that day in +08:00
        if len(s) == 10 and s[4] == "-" and s[7] == "-":
            s = f"{s}T23:59:59+08:00"
        # Missing timezone -> assume +08:00 (China Standard Time)
        if "T" in s and "+" not in s[10:] and "Z" not in s and "-" not in s[10:]:
            s = f"{s}+08:00"
        try:
            dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
            return dt.isoformat()
        except ValueError:
            return None

    @field_validator("tags", mode="before")
    @classmethod
    def normalize_tags(cls, value: object) -> list[str]:
        if not value:
            return []
        if isinstance(value, str):
            value = [value]
        if isinstance(value, list):
            cleaned = [str(v).strip()[:16] for v in value if str(v).strip()]
            return cleaned[:3]
        return []
