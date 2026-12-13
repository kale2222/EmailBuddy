"""Structured Pydantic schemas for EmailBuddy AI analysis."""

from __future__ import annotations

from datetime import datetime
from typing import Literal
from pydantic import BaseModel, Field, field_validator

EmailCategory = Literal["action_required", "event_opportunity", "fyi", "noise"]
NoiseType = Literal["otp", "promo", "subscription", "system"]
EventSubtype = Literal["student_activity", "career_competition", "academic_lecture"]
ThreadStatusUpdate = Literal["rescheduled", "cancelled", "resolved"]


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
    relevance_score: int = Field(
        default=3,
        ge=1,
        le=5,
        description="与用户关注偏好的相关度打分（1=基本无关，3=一般相关，5=高度相关/必看）",
    )
    noise_type: NoiseType | None = Field(
        default=None,
        description="仅当 category 为 noise 时填写：otp(验证码) | promo(广告推广) | subscription(自动订阅) | system(系统通知)",
    )
    event_subtype: EventSubtype | None = Field(
        default=None,
        description="仅当 category 为 event_opportunity 时填写：student_activity(学生活动/社团/社会实践/心理团体/语言角/分享会) | career_competition(竞赛/黑客松/实习/求职宣讲) | academic_lecture(院系学术讲座/讲堂/Seminar/学术报告)",
    )
    confidence: float = Field(
        default=0.9,
        ge=0.0,
        le=1.0,
        description="模型对当前分类结果的置信度（0.0~1.0，拿不准的边界邮件请如实给低分 <0.75）",
    )
    thread_status_update: ThreadStatusUpdate | None = Field(
        default=None,
        description="仅当本邮件明确改变了前序同主题事项的状态时填写：rescheduled(改期/改地点) | cancelled(取消) | resolved(已收悉/事项完结)；否则为 null",
    )
    tags: list[str] = Field(
        default_factory=list,
        description="1~3个简短中文标签",
    )

    @field_validator("confidence", mode="before")
    @classmethod
    def clamp_confidence(cls, value: object) -> float:
        try:
            v = float(value)  # type: ignore[arg-type]
            return round(max(0.0, min(1.0, v)), 3)
        except (TypeError, ValueError):
            return 0.9

    @field_validator("thread_status_update", mode="before")
    @classmethod
    def normalize_thread_status_update(cls, value: object) -> str | None:
        if not value or not isinstance(value, str):
            return None
        v = value.strip().lower()
        return v if v in {"rescheduled", "cancelled", "resolved"} else None

    @field_validator("relevance_score", mode="before")
    @classmethod
    def clamp_relevance(cls, value: object) -> int:
        try:
            v = int(value)  # type: ignore[arg-type]
            return max(1, min(5, v))
        except (TypeError, ValueError):
            return 3

    @field_validator("noise_type", mode="before")
    @classmethod
    def normalize_noise_type(cls, value: object) -> str | None:
        if not value or not isinstance(value, str):
            return None
        v = value.strip().lower()
        return v if v in {"otp", "promo", "subscription", "system"} else None

    @field_validator("event_subtype", mode="before")
    @classmethod
    def normalize_event_subtype(cls, value: object) -> str | None:
        if not value or not isinstance(value, str):
            return None
        v = value.strip().lower()
        return v if v in {"student_activity", "career_competition", "academic_lecture"} else None

    @field_validator("event_end_at", mode="before")
    @classmethod
    def normalize_event_end_at(cls, value: object) -> str | None:
        if not value or not isinstance(value, str):
            return None
        s = value.strip()
        if not s or s.lower() in {"null", "none", "n/a"}:
            return None
        if len(s) == 10 and s[4] == "-" and s[7] == "-":
            s = f"{s}T23:59:59+08:00"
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
