"""Human-in-the-loop (HITL) proposals for user-confirmable LOCAL-ONLY actions.

Strict boundary: every action defined here mutates **EmailBuddy's local SQLite state only**
(VIP/block rules, Focus Radars, profile preference cards). No action in this module ever
writes to, sends, deletes or modifies anything in the user's remote mailbox.

The Agent may only *propose* an action through `propose_local_action`; execution happens
exclusively in `execute_local_action` after the user explicitly clicks "confirm" in the UI.
"""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel

from app.db.database import Database, db
from app.db.repositories.email_repo import EmailRepository
from app.db.repositories.profile_repo import VALID_CARD_TYPES, ProfileCardRepository
from app.db.repositories.radar_repo import RadarRepository
from app.db.repositories.rule_repo import RuleRepository

ActionType = Literal["add_vip_rule", "add_block_rule", "create_focus_radar", "add_profile_card"]
ActionProposalStatus = Literal["pending", "applied", "dismissed"]

VALID_ACTION_TYPES: tuple[str, ...] = ("add_vip_rule", "add_block_rule", "create_focus_radar", "add_profile_card")

_MATCH_VALUE_RE = re.compile(r"^(@[^\s@]+|[^\s@]+@[^\s@]+)$")


class LocalActionProposal(BaseModel):
    """A pending, user-confirmable local action rendered as a confirmation card in the chat UI."""

    action_type: ActionType
    title: str
    description: str
    payload: dict[str, Any]
    status: ActionProposalStatus = "pending"


def _clean_text(value: Any, limit: int) -> str:
    return str(value or "").strip()[:limit]


def validate_action_proposal(
    action_type: str,
    payload: dict[str, Any] | None,
    title: str,
    description: str,
) -> LocalActionProposal:
    """Strictly validate an agent-proposed local action before it is ever shown to the user.

    Raises `ValueError` with a user-presentable Chinese message when the proposal is invalid.
    """
    if action_type not in VALID_ACTION_TYPES:
        raise ValueError(f"不支持的本地操作类型：{action_type}")

    raw = payload if isinstance(payload, dict) else {}
    clean_title = _clean_text(title, 120)
    clean_description = _clean_text(description, 300)
    if not clean_title:
        raise ValueError("操作标题不能为空")
    if not clean_description:
        raise ValueError("操作说明不能为空")

    if action_type in ("add_vip_rule", "add_block_rule"):
        match_value = _clean_text(raw.get("match_value"), 160).lower()
        if not match_value:
            raise ValueError("match_value 不能为空，请提供完整邮箱地址或 @域名")
        if not _MATCH_VALUE_RE.match(match_value):
            raise ValueError("match_value 必须是完整邮箱地址（如 a@b.com）或域名（如 @b.com）")
        note = _clean_text(raw.get("note"), 80)
        apply_existing = raw.get("apply_existing", True)
        if not isinstance(apply_existing, bool):
            apply_existing = bool(apply_existing)
        normalized: dict[str, Any] = {
            "match_value": match_value,
            "note": note,
            "apply_existing": apply_existing,
        }
    elif action_type == "create_focus_radar":
        name = _clean_text(raw.get("name"), 40)
        if not name:
            raise ValueError("专项雷达名称不能为空")
        raw_keywords = raw.get("keywords")
        if not isinstance(raw_keywords, list):
            raise ValueError("keywords 必须是非空字符串数组")
        keywords = [_clean_text(k, 24) for k in raw_keywords]
        keywords = [k for k in keywords if k][:12]
        if not keywords:
            raise ValueError("keywords 至少需要一个非空关键词")
        try:
            duration_days = int(raw.get("duration_days", 30))
        except (TypeError, ValueError) as exc:
            raise ValueError("duration_days 必须是 1~90 之间的整数") from exc
        duration_days = max(1, min(90, duration_days))
        normalized = {
            "name": name,
            "description": _clean_text(raw.get("description"), 200),
            "keywords": keywords,
            "duration_days": duration_days,
        }
    else:  # add_profile_card
        card_type = _clean_text(raw.get("card_type"), 40)
        if card_type not in VALID_CARD_TYPES:
            raise ValueError(f"card_type 必须是以下之一：{', '.join(VALID_CARD_TYPES)}")
        card_title = _clean_text(raw.get("title"), 80)
        card_description = _clean_text(raw.get("description"), 500)
        triage_directive = _clean_text(raw.get("triage_directive"), 240)
        if not card_title:
            raise ValueError("偏好卡片标题不能为空")
        if not card_description:
            raise ValueError("偏好卡片说明不能为空")
        if not triage_directive:
            raise ValueError("偏好卡片分流指令不能为空")
        normalized = {
            "card_type": card_type,
            "title": card_title,
            "description": card_description,
            "triage_directive": triage_directive,
        }

    return LocalActionProposal(
        action_type=action_type,  # type: ignore[arg-type]
        title=clean_title,
        description=clean_description,
        payload=normalized,
        status="pending",
    )


def execute_local_action(
    proposal: LocalActionProposal,
    *,
    database: Database = db,
) -> dict[str, Any]:
    """Execute a user-confirmed local action. Never touches the remote mailbox."""
    payload = proposal.payload

    if proposal.action_type in ("add_vip_rule", "add_block_rule"):
        rule_type = "vip" if proposal.action_type == "add_vip_rule" else "block"
        rule = RuleRepository(database).upsert(
            rule_type=rule_type,
            match_value=payload["match_value"],
            note=payload.get("note", ""),
        )
        updated_emails = 0
        if payload.get("apply_existing", True):
            updated_emails = EmailRepository(database).apply_sender_rule_retroactively(
                match_value=rule["match_value"],
                rule_type=rule["rule_type"],
                note=rule.get("note", ""),
            )
        label = "重点关注" if rule_type == "vip" else "屏蔽"
        return {
            "ok": True,
            "summary": f"已{label} {rule['match_value']}，并同步更新了 {updated_emails} 封已有邮件。",
            "result": {"rule": rule, "updated_emails": updated_emails},
        }

    if proposal.action_type == "create_focus_radar":
        radar = RadarRepository(database).create(
            name=payload["name"],
            description=payload.get("description", ""),
            keywords=payload.get("keywords") or [],
            duration_days=int(payload.get("duration_days", 30)),
        )
        return {
            "ok": True,
            "summary": f"已创建专项雷达「{radar['name']}」，有效期 {radar['days_remaining']} 天。",
            "result": {"radar": radar},
        }

    if proposal.action_type == "add_profile_card":
        card = ProfileCardRepository(database).create_card(
            card_type=payload["card_type"],
            title=payload["title"],
            description=payload["description"],
            triage_directive=payload["triage_directive"],
            status="confirmed",
            source="manual",
        )
        return {
            "ok": True,
            "summary": f"已添加偏好卡片「{card['title']}」，后续分拣会参考这条标准。",
            "result": {"card": card},
        }

    raise ValueError(f"不支持的本地操作类型：{proposal.action_type}")
