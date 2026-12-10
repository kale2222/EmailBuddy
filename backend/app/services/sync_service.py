"""Orchestrates multi-account read-only email syncing and AI triage analysis."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from typing import Any

from app.agent.analyzer import PROMPT_VERSION, EmailAnalyzer
from app.config import DEFAULT_SYNC_DAYS
from app.db.crypto import get_cipher
from app.db.database import Database, db, utc_now_iso
from app.providers.imap_provider import IMAPProvider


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


def sync_accounts(
    database: Database = db,
    account_id: int | None = None,
    days: int = DEFAULT_SYNC_DAYS,
) -> list[AccountSyncReport]:
    cipher = get_cipher()
    with database.connect() as conn:
        if account_id is not None:
            rows = conn.execute(
                "SELECT * FROM accounts WHERE id = ? AND enabled = 1", (account_id,)
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM accounts WHERE enabled = 1 ORDER BY id ASC").fetchall()

    reports: list[AccountSyncReport] = []
    for row in rows:
        report = AccountSyncReport(account_id=row["id"], account_name=row["name"])
        try:
            password = cipher.decrypt(row["encrypted_password"])
            provider = IMAPProvider(
                email=row["email"],
                password=password,
                imap_host=row["imap_host"],
                imap_port=row["imap_port"],
                use_ssl=bool(row["use_ssl"]),
            )
            raw_emails = provider.fetch_recent(days=days, last_uid=row["last_uid"])
            report.fetched = len(raw_emails)

            max_uid = row["last_uid"] or 0
            now = utc_now_iso()
            with database.connect() as conn:
                for mail in raw_emails:
                    if mail.uid.isdigit():
                        max_uid = max(max_uid, int(mail.uid))
                    cur = conn.execute(
                        """
                        INSERT OR IGNORE INTO emails (
                            account_id, message_uid, message_id, subject, sender_name,
                            sender_email, received_at, snippet, body_text, body_html,
                            is_handled, is_starred, analysis_status, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'pending', ?)
                        """,
                        (
                            row["id"],
                            mail.uid,
                            mail.message_id,
                            mail.subject,
                            mail.sender_name,
                            mail.sender_email,
                            mail.received_at.isoformat(),
                            mail.snippet,
                            mail.body_text,
                            mail.body_html,
                            now,
                        ),
                    )
                    if cur.rowcount > 0:
                        report.inserted += 1

                conn.execute(
                    "UPDATE accounts SET last_sync_at = ?, last_uid = ? WHERE id = ?",
                    (now, max_uid or row["last_uid"], row["id"]),
                )
        except Exception as exc:
            report.error = str(exc)

        reports.append(report)

    return reports


def analyze_pending_emails(
    database: Database = db,
    include_failed: bool = False,
    force_all: bool = False,
    limit: int | None = None,
    max_workers: int | None = None,
) -> tuple[int, int, str | None]:
    settings = database.get_settings()
    base_url = settings.get("ai_base_url", "").strip()
    model = settings.get("ai_model", "").strip()
    encrypted_key = settings.get("ai_api_key_encrypted", "").strip()
    preference = settings.get("user_preference_prompt", "").strip()

    api_key = get_cipher().decrypt(encrypted_key) if encrypted_key else ""
    is_local_ollama = "localhost" in base_url or "127.0.0.1" in base_url
    if not base_url or not model or (not api_key and not is_local_ollama):
        return 0, 0, "尚未配置 AI API Key 或模型地址，已跳过 AI 分析（仍可查看原邮件）"

    # Adaptive concurrency: 16 workers for cloud APIs (DeepSeek/OpenAI/Qwen), 2 for local Ollama.
    effective_workers = max_workers if max_workers is not None else (2 if is_local_ollama else 16)

    with database.connect() as conn:
        if force_all:
            sql = """
                SELECT e.id, e.subject, e.sender_name, e.sender_email, e.received_at, e.body_text,
                       a.name AS account_name
                FROM emails e
                JOIN accounts a ON a.id = e.account_id
                ORDER BY e.received_at DESC
            """
            params: tuple[Any, ...] = ()
        else:
            statuses = ("pending", "failed") if include_failed else ("pending",)
            placeholders = ",".join("?" for _ in statuses)
            sql = f"""
                SELECT e.id, e.subject, e.sender_name, e.sender_email, e.received_at, e.body_text,
                       a.name AS account_name
                FROM emails e
                JOIN accounts a ON a.id = e.account_id
                WHERE e.analysis_status IN ({placeholders})
                ORDER BY e.received_at DESC
            """
            params = statuses

        if limit is not None and limit > 0:
            sql += " LIMIT ?"
            params = (*params, limit)

        rows = conn.execute(sql, params).fetchall()

    if not rows:
        return 0, 0, None

    items = [dict(r) for r in rows]
    analyzer = EmailAnalyzer(base_url=base_url, api_key=api_key, model=model)

    def _run_one(item: dict[str, Any]) -> tuple[int, Any, dict[str, Any] | None, str | None]:
        sender = (
            f"{item['sender_name']} <{item['sender_email']}>"
            if item["sender_name"] and item["sender_name"] != item["sender_email"]
            else (item["sender_email"] or item["sender_name"])
        )
        try:
            analysis, usage = analyzer.analyze(
                account_name=item["account_name"],
                sender=sender,
                subject=item["subject"],
                received_at=item["received_at"],
                body_text=item["body_text"],
                user_preference=preference,
            )
            return item["id"], analysis, usage, None
        except Exception as exc:
            return item["id"], None, None, str(exc)[:300]

    ok_count = 0
    fail_count = 0

    with ThreadPoolExecutor(max_workers=max(1, min(effective_workers, len(items)))) as pool:
        futures = [pool.submit(_run_one, item) for item in items]
        for fut in as_completed(futures):
            email_id, analysis, usage, err = fut.result()
            if analysis is not None and err is None:
                database.upsert_analysis(
                    email_id=email_id,
                    category=analysis.category,
                    summary=analysis.summary,
                    reason=analysis.reason,
                    event_time=analysis.event_time,
                    event_end_at=analysis.event_end_at,
                    event_location=analysis.event_location,
                    tags=analysis.tags,
                    model_used=model,
                    prompt_version=PROMPT_VERSION,
                    token_usage=usage or {},
                )
                ok_count += 1
            else:
                fail_count += 1
                with database.connect() as conn:
                    conn.execute(
                        "UPDATE emails SET analysis_status = 'failed', analysis_error = ? WHERE id = ?",
                        (err or "Unknown error", email_id),
                    )

    return ok_count, fail_count, None


def run_sync_and_analyze(
    database: Database = db,
    account_id: int | None = None,
    days: int = DEFAULT_SYNC_DAYS,
    retry_failed: bool = False,
) -> SyncAndAnalyzeResult:
    result = SyncAndAnalyzeResult()
    reports = sync_accounts(database=database, account_id=account_id, days=days)
    result.accounts = reports
    result.total_inserted = sum(r.inserted for r in reports)

    ok, failed, skipped = analyze_pending_emails(database=database, include_failed=retry_failed)
    result.analyzed_ok = ok
    result.analyzed_failed = failed
    result.ai_skipped_reason = skipped
    return result
