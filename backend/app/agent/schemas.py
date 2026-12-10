"""Structured Pydantic schemas for EmailBuddy AI analysis."""

from __future__ import annotations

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
        description="提取出的活动时间或截止日期（无则为 null）",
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
