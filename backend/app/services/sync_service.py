"""Orchestrates multi-account read-only email syncing and AI triage analysis."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from typing import Any, Callable

from app.agent.analyzer import PROMPT_VERSION, EmailAnalyzer, format_thread_context
from app.agent.briefing import BriefingGenerator, BriefingScope, build_rule_fallback_briefing
from app.config import DEFAULT_SYNC_DAYS
from app.db.crypto import get_cipher
from app.db.database import Database, db
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.briefing_repo import BriefingRepository
from app.db.repositories.email_repo import EmailRepository
from app.db.repositories.profile_repo import ProfileCardRepository
from app.db.repositories.radar_repo import RadarRepository, match_radars_for_text
from app.db.repositories.rule_repo import RuleRepository
from app.db.repositories.settings_repo import SettingsRepository
from app.providers.factory import build_mail_provider
from app.providers.gmail_provider import GmailOAuthProvider
from app.services.rule_engine import (
    build_vip_fallback_result,
    evaluate_local_rules,
    match_vip_rule,
)

ProgressCallback = Callable[[dict[str, Any]], None]


@dataclass
class AccountSyncReport:
    account_id: int
    account_name: str
    fetched: int = 0
    inserted: int = 0
    error: str | None = None


@dataclass
class SyncAndAnalyzeResult:
    accounts: list[AccountSyncReport] = field(default_factory=list)
    total_inserted: int = 0
    analyzed_ok: int = 0
    analyzed_failed: int = 0
    ai_skipped_reason: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "accounts": [
                {
                    "account_id": a.account_id,
                    "account_name": a.account_name,
                    "fetched": a.fetched,
                    "inserted": a.inserted,
                    "error": a.error,
                }
                for a in self.accounts
            ],
            "total_inserted": self.total_inserted,
            "analyzed_ok": self.analyzed_ok,
            "analyzed_failed": self.analyzed_failed,
            "ai_skipped_reason": self.ai_skipped_reason,
        }


def _get_configured_sync_days(database: Database = db) -> int:
    raw = SettingsRepository(database).get_all().get("sync_days", str(DEFAULT_SYNC_DAYS))
    try:
        val = int(raw)
        return val if val in (7, 14, 30) else max(1, min(val, 60))
    except ValueError:
        return DEFAULT_SYNC_DAYS


def sync_accounts(
    database: Database = db,
    account_id: int | None = None,
    days: int | None = None,
    on_progress: ProgressCallback | None = None,
) -> list[AccountSyncReport]:
    cipher = get_cipher()
    acc_repo = AccountRepository(database)
    email_repo = EmailRepository(database)
    effective_days = days if days is not None else _get_configured_sync_days(database)
    rows = acc_repo.list_enabled(account_id=account_id)

    total_accounts = len(rows)
    if on_progress:
        on_progress(
            {
                "phase": "syncing",
                "total_accounts": total_accounts,
                "completed_accounts": 0,
                "current_account_name": rows[0]["name"] if rows else "",
            }
        )

    reports: list[AccountSyncReport] = []
    total_inserted = 0
    for idx, row in enumerate(rows):
        if on_progress:
            on_progress(
                {
                    "phase": "syncing",
                    "total_accounts": total_accounts,
                    "completed_accounts": idx,
                    "current_account_name": row["name"],
                    "total_inserted": total_inserted,
                }
            )
        report = AccountSyncReport(account_id=row["id"], account_name=row["name"])
        try:
            provider = build_mail_provider(row, database=database, cipher=cipher)
            # Fix last_uid backfill block: when user widens sync window (e.g. 7d -> 14d/30d),
            # temporarily ignore last_uid so older emails in the wider window are backfilled.
            prev_synced_days = int(row.get("synced_days") or 7)
            need_backfill = effective_days > prev_synced_days
            fetch_last_uid = None if need_backfill else row["last_uid"]

            if isinstance(provider, GmailOAuthProvider):
                known_uids = email_repo.list_uids_for_account(row["id"])
                raw_emails = provider.fetch_recent(days=effective_days, existing_uids=known_uids)
            else:
                raw_emails = provider.fetch_recent(days=effective_days, last_uid=fetch_last_uid)
            report.fetched = len(raw_emails)

            max_uid = row["last_uid"] or 0
            for mail in raw_emails:
                if mail.uid.isdigit():
                    max_uid = max(max_uid, int(mail.uid))

            report.inserted = email_repo.insert_batch(row["id"], raw_emails)
            total_inserted += report.inserted
            acc_repo.mark_synced(
                row["id"],
                max_uid or row["last_uid"],
                synced_days=effective_days,
            )
        except Exception as exc:
            report.error = str(exc)

        reports.append(report)
        if on_progress:
            on_progress(
                {
                    "phase": "syncing",
                    "total_accounts": total_accounts,
                    "completed_accounts": idx + 1,
                    "current_account_name": row["name"],
                    "total_inserted": total_inserted,
                }
            )

    return reports


def analyze_pending_emails(
    database: Database = db,
    include_failed: bool = False,
    force_all: bool = False,
    days: int | None = None,
    limit: int | None = None,
    max_workers: int | None = None,
    on_progress: ProgressCallback | None = None,
) -> tuple[int, int, str | None]:
    settings = SettingsRepository(database).get_all()
    email_repo = EmailRepository(database)
    rules = RuleRepository(database).list_all()

    items = email_repo.list_for_analysis(
        include_failed=include_failed, force_all=force_all, days=days, limit=limit
    )
    if not items:
        return 0, 0, None

    total_items = len(items)
    if on_progress:
        on_progress(
            {
                "phase": "analyzing",
                "total_to_analyze": total_items,
                "analyzed_ok": 0,
                "analyzed_failed": 0,
            }
        )

    # Stage 1: Deterministic 0-token local rule engine (Block / OTP / Non-edu Unsub promo).
    # VIP senders bypass Stage-1 blocking so Stage-2 LLM extracts summary & deadline times,
    # then VIP enforces a guaranteed floor (action_required, relevance_score=5).
    ok_count = 0
    fail_count = 0
    llm_items: list[dict[str, Any]] = []
    vip_matches: dict[int, dict[str, Any]] = {}
    active_radars = RadarRepository(database).list_active()

    for item in items:
        rule_hit = evaluate_local_rules(
            sender_email=item.get("sender_email", ""),
            sender_name=item.get("sender_name", ""),
            subject=item.get("subject", ""),
            body_text=item.get("body_text", ""),
            list_unsubscribe=item.get("list_unsubscribe", ""),
            rules=rules,
            active_radars=active_radars,
        )
        if rule_hit is not None:
            email_repo.upsert_analysis(
                email_id=item["id"],
                category=rule_hit.category,
                summary=rule_hit.summary,
                reason=rule_hit.reason,
                event_time=None,
                event_end_at=None,
                event_location=None,
                tags=rule_hit.tags,
                model_used="local-rule",
                prompt_version="rule-v0.4",
                token_usage={},
                triage_source=rule_hit.triage_source,
                noise_type=rule_hit.noise_type,
                relevance_score=rule_hit.relevance_score,
            )
            ok_count += 1
        else:
            vip_rule = match_vip_rule(item.get("sender_email", ""), rules)
            if vip_rule is not None:
                vip_matches[item["id"]] = vip_rule
            llm_items.append(item)

    if on_progress and ok_count > 0:
        on_progress(
            {
                "phase": "analyzing",
                "total_to_analyze": total_items,
                "analyzed_ok": ok_count,
                "analyzed_failed": fail_count,
            }
        )

    if not llm_items:
        return ok_count, fail_count, None

    # Stage 2: LLM structured triage for remaining non-trivial (and VIP) emails
    base_url = settings.get("ai_base_url", "").strip()
    model = settings.get("ai_model", "").strip()
    encrypted_key = settings.get("ai_api_key_encrypted", "").strip()
    preference = ProfileCardRepository(database).compile_active_preference(
        settings.get("user_preference_prompt", "")
    )

    api_key = get_cipher().decrypt(encrypted_key) if encrypted_key else ""
    is_local_ollama = "localhost" in base_url or "127.0.0.1" in base_url
    if not base_url or not model or (not api_key and not is_local_ollama):
        # Even without LLM configured, ensure VIP emails still land in action_required
        for item in llm_items:
            vip_rule = vip_matches.get(item["id"])
            if vip_rule is not None:
                fallback = build_vip_fallback_result(
                    sender_email=item.get("sender_email", ""),
                    sender_name=item.get("sender_name", ""),
                    subject=item.get("subject", ""),
                    vip_rule=vip_rule,
                )
                email_repo.upsert_analysis(
                    email_id=item["id"],
                    category=fallback.category,
                    summary=fallback.summary,
                    reason=fallback.reason,
                    event_time=None,
                    event_end_at=None,
                    event_location=None,
                    tags=fallback.tags,
                    model_used="local-rule",
                    prompt_version="rule-v0.3",
                    token_usage={},
                    triage_source=fallback.triage_source,
                    noise_type=None,
                    relevance_score=fallback.relevance_score,
                )
                ok_count += 1
        reason = "尚未配置 AI API Key 或模型地址，仅完成了本地规则分流"
        if on_progress:
            on_progress(
                {
                    "phase": "analyzing",
                    "total_to_analyze": total_items,
                    "analyzed_ok": ok_count,
                    "analyzed_failed": fail_count,
                    "ai_skipped_reason": reason,
                }
            )
        return ok_count, fail_count, reason

    # Adaptive concurrency: 6 workers for cloud APIs (stable behind local proxies), 2 for local Ollama.
    effective_workers = max_workers if max_workers is not None else (2 if is_local_ollama else 6)
    analyzer = EmailAnalyzer(base_url=base_url, api_key=api_key, model=model)
    item_by_id = {item["id"]: item for item in llm_items}

    def _run_one(item: dict[str, Any]) -> tuple[int, Any, dict[str, Any] | None, str | None]:
        sender = (
            f"{item['sender_name']} <{item['sender_email']}>"
            if item["sender_name"] and item["sender_name"] != item["sender_email"]
            else (item["sender_email"] or item["sender_name"])
        )
        prior_summaries = email_repo.get_prior_thread_summaries(
            email_id=item["id"],
            thread_key=item.get("thread_key") or "",
            received_at=item["received_at"],
            limit=2,
        )
        thread_context = format_thread_context(prior_summaries)
        try:
            analysis, usage = analyzer.analyze(
                account_name=item["account_name"],
                sender=sender,
                subject=item["subject"],
                received_at=item["received_at"],
                body_text=item["body_text"],
                user_preference=preference,
                thread_context=thread_context or None,
            )
            return item["id"], analysis, usage, None
        except Exception as exc:
            return item["id"], None, None, str(exc)[:300]

    with ThreadPoolExecutor(max_workers=max(1, min(effective_workers, len(llm_items)))) as pool:
        futures = [pool.submit(_run_one, item) for item in llm_items]
        for fut in as_completed(futures):
            email_id, analysis, usage, err = fut.result()
            vip_rule = vip_matches.get(email_id)
            if analysis is not None and err is None:
                item_meta = item_by_id[email_id]
                matched_radars = match_radars_for_text(
                    subject=item_meta.get("subject", ""),
                    sender_name=item_meta.get("sender_name", ""),
                    sender_email=item_meta.get("sender_email", ""),
                    body_text=item_meta.get("body_text", ""),
                    summary=analysis.summary,
                    radars=active_radars,
                )
                if vip_rule is not None:
                    note = f"（{vip_rule['note']}）" if vip_rule.get("note") else ""
                    merged_tags = ["VIP发件人"] + [
                        t for t in (analysis.tags or []) if t != "VIP发件人"
                    ]
                    vip_reason = (
                        f"VIP 保底{note} · {analysis.reason}"
                        if analysis.reason
                        else f"命中 VIP 名单{note}"
                    )
                    email_repo.upsert_analysis(
                        email_id=email_id,
                        category="action_required",
                        summary=analysis.summary,
                        reason=vip_reason,
                        event_time=analysis.event_time,
                        event_end_at=analysis.event_end_at,
                        event_location=analysis.event_location,
                        tags=merged_tags[:4],
                        model_used=model,
                        prompt_version=PROMPT_VERSION,
                        token_usage=usage or {},
                        triage_source="llm_vip",
                        noise_type=None,
                        relevance_score=5,
                        confidence=analysis.confidence,
                        confidence_guard_triggered=bool(
                            (usage or {}).get("confidence_guard_triggered", False)
                        ),
                        thread_status_update=analysis.thread_status_update,
                        matched_radar_ids=matched_radars,
                    )
                else:
                    final_cat = analysis.category
                    final_reason = analysis.reason
                    final_noise = analysis.noise_type if final_cat == "noise" else None
                    final_rel = analysis.relevance_score
                    # Focus Radar protection: matched emails must NEVER land in noise
                    if matched_radars and final_cat == "noise":
                        final_cat = "fyi"
                        final_noise = None
                        final_rel = max(3, final_rel)
                        final_reason = f"命中专项雷达保护 · {final_reason}"[:80]
                    email_repo.upsert_analysis(
                        email_id=email_id,
                        category=final_cat,
                        summary=analysis.summary,
                        reason=final_reason,
                        event_time=analysis.event_time,
                        event_end_at=analysis.event_end_at,
                        event_location=analysis.event_location,
                        tags=analysis.tags,
                        model_used=model,
                        prompt_version=PROMPT_VERSION,
                        token_usage=usage or {},
                        triage_source="llm",
                        noise_type=final_noise,
                        event_subtype=(
                            analysis.event_subtype
                            if final_cat == "event_opportunity"
                            else None
                        ),
                        relevance_score=final_rel,
                        confidence=analysis.confidence,
                        confidence_guard_triggered=bool(
                            (usage or {}).get("confidence_guard_triggered", False)
                        ),
                        thread_status_update=analysis.thread_status_update,
                        matched_radar_ids=matched_radars,
                    )
                ok_count += 1
            elif vip_rule is not None:
                # LLM transient error must never hide a VIP email from action_required
                item = item_by_id[email_id]
                fallback = build_vip_fallback_result(
                    sender_email=item.get("sender_email", ""),
                    sender_name=item.get("sender_name", ""),
                    subject=item.get("subject", ""),
                    vip_rule=vip_rule,
                    fallback_note="AI 暂时异常，VIP 规则兜底直通",
                )
                email_repo.upsert_analysis(
                    email_id=email_id,
                    category=fallback.category,
                    summary=fallback.summary,
                    reason=fallback.reason,
                    event_time=None,
                    event_end_at=None,
                    event_location=None,
                    tags=fallback.tags,
                    model_used="local-rule",
                    prompt_version="rule-v0.3",
                    token_usage={},
                    triage_source=fallback.triage_source,
                    noise_type=None,
                    relevance_score=fallback.relevance_score,
                )
                ok_count += 1
            else:
                fail_count += 1
                email_repo.mark_analysis_failed(email_id, err or "Unknown error")

            if on_progress:
                on_progress(
                    {
                        "phase": "analyzing",
                        "total_to_analyze": total_items,
                        "analyzed_ok": ok_count,
                        "analyzed_failed": fail_count,
                    }
                )

    # Best-effort vector indexing using configured Cloud/Ollama Embedding API (or opt-in local ONNX)
    if ok_count > 0:
        try:
            from app.db.vector_store import resolve_embed_config_from_conn, sync_email_vectors

            with database.connect() as conn:
                embed_fn, model_name = resolve_embed_config_from_conn(conn)
                if model_name:
                    sync_email_vectors(conn, limit=100, embed_fn=embed_fn, model_name=model_name)
        except Exception:
            pass

    return ok_count, fail_count, None


def run_sync_and_analyze(
    database: Database = db,
    account_id: int | None = None,
    days: int | None = None,
    retry_failed: bool = True,
    on_progress: ProgressCallback | None = None,
) -> SyncAndAnalyzeResult:
    result = SyncAndAnalyzeResult()
    reports = sync_accounts(
        database=database, account_id=account_id, days=days, on_progress=on_progress
    )
    result.accounts = reports
    result.total_inserted = sum(r.inserted for r in reports)

    ok, failed, skipped = analyze_pending_emails(
        database=database, include_failed=retry_failed, on_progress=on_progress
    )
    result.analyzed_ok = ok
    result.analyzed_failed = failed
    result.ai_skipped_reason = skipped
    return result


def generate_briefing(
    *,
    scope: BriefingScope = "week",
    account_id: int | None = None,
    database: Database = db,
) -> dict[str, Any]:
    """Generate and persist a grounded daily/weekly briefing with verified email_id citations."""
    days = 1 if scope == "today" else 7
    account_scope = str(account_id) if account_id is not None else "all"

    email_repo = EmailRepository(database)
    briefing_repo = BriefingRepository(database)
    settings = SettingsRepository(database).get_all()

    raw_candidates = email_repo.list_emails(
        account_id=account_id,
        days=days,
        hide_handled=True,
        exclude_noise=True,
        limit=60,
    )
    fold_lectures = settings.get("fold_lectures", "true").lower() != "false"
    candidates = [
        item
        for item in raw_candidates
        if not (
            fold_lectures
            and (item.get("analysis") or {}).get("event_subtype") == "academic_lecture"
        )
    ]

    base_url = settings.get("ai_base_url", "").strip()
    model = settings.get("ai_model", "").strip()
    encrypted_key = settings.get("ai_api_key_encrypted", "").strip()
    preference = ProfileCardRepository(database).compile_active_preference(
        settings.get("user_preference_prompt", "")
    )

    api_key = get_cipher().decrypt(encrypted_key) if encrypted_key else ""
    is_local_ollama = "localhost" in base_url or "127.0.0.1" in base_url

    used_model = model or "rule-fallback"
    if candidates and base_url and model and (api_key or is_local_ollama):
        try:
            gen = BriefingGenerator(base_url=base_url, api_key=api_key, model=model)
            data = gen.generate(
                scope=scope, candidates=candidates, user_preference=preference
            )
        except Exception:
            used_model = "rule-fallback"
            data = build_rule_fallback_briefing(scope, candidates)
    else:
        used_model = "rule-fallback"
        data = build_rule_fallback_briefing(scope, candidates)

    return briefing_repo.upsert(
        scope=scope,
        account_scope=account_scope,
        headline=data["headline"],
        highlights=data["highlights"],
        upcoming_events=data["upcoming_events"],
        upcoming_deadlines=data["upcoming_deadlines"],
        source_email_count=len(candidates),
        model_used=used_model,
    )
