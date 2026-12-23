"""Stage-1 deterministic local rule engine (0-token fast path for Hybrid Triage).

High-recall principle:
- VIP senders NEVER get short-circuited or blocked at Stage 1; they proceed to Stage-2 LLM
  so summary, deadlines (event_time/event_end_at), and location are still extracted, while
  VIP acts as a post-LLM floor guaranteeing action_required & relevance_score=5.
- Never auto-block university (.edu.cn / .edu) emails via generic newsletter/unsubscribe heuristics.
- Never auto-block emails containing high-stakes academic/career or life/workplace keywords
  (deadlines, interviews, bills, flights, contracts, meetings, appointments, ...).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

HIGH_STAKES_GUARD_RE = re.compile(
    r"(面试|笔试|offer|录用|答辩|开题|论文|作业|考试|成绩|奖学金|补助|截止|ddl|deadline|导师|教授|讲座|黑客松|竞赛"
    r"|账单|还款|信用卡|发票|机票|航班|火车|酒店|行程|签证|护照|合同|签约|审批|报销|工资|薪资|体检|会议|预约|税务|社保|公积金"
    r"|invoice|billing|flight|itinerary|visa|contract|payroll|meeting|appointment)",
    re.IGNORECASE,
)

OTP_RE = re.compile(
    r"(验证码|校验码|动态码|安全码|登录确认|verification\s*code|verify\s*your\s*(device|email|account)|one[-\s]?time\s*(code|password)|\botp\b|security\s*code)",
    re.IGNORECASE,
)

PROMO_RE = re.compile(
    r"(限时|秒杀|折扣|优惠券|满减|狂欢|特惠|立减|双十一|双十二|大促|推广|促销|免费领|sale|discount|promo|unsubscribe|newsletter|weekly\s+digest)",
    re.IGNORECASE,
)

RECALLED_SUBJECT_RE = re.compile(
    r"^\s*(?:发件人已撤回邮件\s*[:：]|已撤回邮件\s*[:：]|recall\s*[:：]|message\s+recalled\s*[:：])",
    re.IGNORECASE,
)
RECALLED_BODY_RE = re.compile(
    r"(?:该邮件已经被发件人撤回|此邮件已被发件人撤回|has\s+recalled\s+the\s+message)",
    re.IGNORECASE,
)

SYSTEM_RECEIPT_RULES: list[tuple[re.Pattern[str], str, str]] = [
    (
        re.compile(r"^\s*(?:企业微信邮箱登录提醒|微信企业邮箱登录提醒)\s*$", re.IGNORECASE),
        "登录提醒",
        "企业邮箱常规登录回执（0 Token 拦截）",
    ),
    (
        re.compile(r"(?:您与.{1,40}共享了一些\s*Google\s*账号数据|You\s+shared\s+some\s+Google\s+Account\s+data\s+with)", re.IGNORECASE),
        "授权回执",
        "第三方 OAuth 授权共享回执（0 Token 拦截）",
    ),
    (
        re.compile(r"(?:京东已收到您的订单|您的订单【\d+】已)", re.IGNORECASE),
        "订单回执",
        "电商平台自动订单回执（0 Token 拦截）",
    ),
]


@dataclass
class RuleMatchResult:
    category: str
    summary: str
    reason: str
    triage_source: str
    noise_type: str | None
    relevance_score: int
    tags: list[str]


def _matches_sender(sender_email: str, match_value: str) -> bool:
    sender = (sender_email or "").strip().lower()
    target = (match_value or "").strip().lower()
    if not sender or not target:
        return False
    if target.startswith("@"):
        return sender.endswith(target)
    return sender == target or sender.endswith(f"@{target}")


def match_vip_rule(sender_email: str, rules: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Return the first matching VIP rule for a sender, or None."""
    sender_lower = (sender_email or "").strip().lower()
    for r in rules:
        if r.get("rule_type") == "vip" and _matches_sender(sender_lower, r.get("match_value", "")):
            return r
    return None


def build_vip_fallback_result(
    *,
    sender_email: str,
    sender_name: str,
    subject: str,
    vip_rule: dict[str, Any],
    fallback_note: str = "AI 未配置或暂不可用，规则兜底直通",
) -> RuleMatchResult:
    """Fallback triage result for VIP senders when LLM is unconfigured or fails."""
    subj = (subject or "").strip()
    note = f"（{vip_rule['note']}）" if vip_rule.get("note") else ""
    return RuleMatchResult(
        category="action_required",
        summary=subj[:90] or f"来自 VIP 发件人 {sender_name or sender_email} 的邮件",
        reason=f"命中 VIP 名单{note}（{fallback_note}）",
        triage_source="rule_vip",
        noise_type=None,
        relevance_score=5,
        tags=["VIP发件人"],
    )


def evaluate_local_rules(
    *,
    sender_email: str,
    sender_name: str,
    subject: str,
    body_text: str,
    list_unsubscribe: str,
    rules: list[dict[str, Any]],
    active_radars: list[dict[str, Any]] | None = None,
) -> RuleMatchResult | None:
    """Return a deterministic 0-token interception decision, or None to fall through to LLM.

    VIP senders always return None here so Stage-2 LLM extracts summary & deadline times;
    the VIP floor is enforced after LLM analysis (with rule_vip fallback if LLM is unavailable).
    """
    sender_lower = (sender_email or "").strip().lower()
    subj = (subject or "").strip()
    body = (body_text or "").strip()
    combined = f"{subj}\n{body[:1200]}"

    # 0. Recalled empty emails (MUST run before high-stakes guard because recalled subject keeps original keywords)
    if RECALLED_SUBJECT_RE.search(subj) or (len(body) <= 200 and RECALLED_BODY_RE.search(body)):
        return RuleMatchResult(
            category="noise",
            summary=f"发件人已撤回：{subj.replace('发件人已撤回邮件：', '').strip()[:70] or '原邮件内容不可见'}",
            reason="已撤回空邮件（0 Token 拦截）",
            triage_source="rule_recalled",
            noise_type="system",
            relevance_score=1,
            tags=["已撤回"],
        )

    # 1. Explicit VIP sender/domain rules always bypass Stage-1 blocking and go to LLM
    if match_vip_rule(sender_lower, rules) is not None:
        return None

    # 2. Explicit Blocked sender/domain rules
    for r in rules:
        if r["rule_type"] == "block" and _matches_sender(sender_lower, r["match_value"]):
            note = f"（{r['note']}）" if r.get("note") else ""
            return RuleMatchResult(
                category="noise",
                summary=subj[:90] or f"已屏蔽发件人 {sender_name or sender_email}",
                reason=f"命中屏蔽名单{note}（0 Token 拦截）",
                triage_source="rule_block",
                noise_type="promo",
                relevance_score=1,
                tags=["已屏蔽"],
            )

    # High-recall safety guard: if high-stakes keywords or active Focus Radar keywords appear,
    # NEVER auto-block at Stage 1 — let Stage-2 LLM judge carefully.
    has_high_stakes = bool(HIGH_STAKES_GUARD_RE.search(combined))
    if not has_high_stakes and active_radars:
        lower_haystack = f"{sender_lower}\n{sender_name.lower()}\n{combined.lower()}"
        for radar in active_radars:
            kws = radar.get("keywords") or []
            if any(str(kw).strip().lower() in lower_haystack for kw in kws if str(kw).strip()):
                has_high_stakes = True
                break

    # 2b. Deterministic routine machine receipts (login / OAuth share / e-commerce order confirmations)
    if not has_high_stakes:
        for pattern, tag_label, reason_text in SYSTEM_RECEIPT_RULES:
            if pattern.search(subj):
                return RuleMatchResult(
                    category="noise",
                    summary=subj[:85],
                    reason=reason_text,
                    triage_source="rule_system",
                    noise_type="system",
                    relevance_score=1,
                    tags=[tag_label],
                )

    # 3. Obvious one-time verification code / OTP emails
    if not has_high_stakes and len(body) <= 1500 and OTP_RE.search(combined):
        return RuleMatchResult(
            category="noise",
            summary=f"一次性验证码/登录验证通知：{subj[:50]}",
            reason="本地规则识别为验证码（0 Token 拦截）",
            triage_source="rule_otp",
            noise_type="otp",
            relevance_score=1,
            tags=["验证码"],
        )

    # 4. Non-university bulk marketing/newsletter with List-Unsubscribe header + promo signal
    is_edu_sender = sender_lower.endswith(".edu.cn") or sender_lower.endswith(".edu")
    if (
        not is_edu_sender
        and not has_high_stakes
        and bool((list_unsubscribe or "").strip())
        and PROMO_RE.search(combined)
    ):
        is_promo = bool(re.search(r"(秒杀|折扣|优惠|满减|促销|大促|推广|sale|promo|discount)", combined, re.IGNORECASE))
        noise_type = "promo" if is_promo else "subscription"
        label = "广告推广" if is_promo else "自动订阅"
        return RuleMatchResult(
            category="noise",
            summary=subj[:85] or f"{label}邮件",
            reason=f"含退订头且命中{label}特征（0 Token 拦截）",
            triage_source="rule_unsub",
            noise_type=noise_type,
            relevance_score=1,
            tags=[label],
        )

    return None
