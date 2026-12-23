"""Ordered, idempotent SQLite schema migrations for EmailBuddy."""

from __future__ import annotations

import re
import sqlite3
from datetime import datetime, timezone
from typing import Callable

from app.config import (
    DEFAULT_AI_BASE_URL,
    DEFAULT_AI_MODEL,
    DEFAULT_USER_PREFERENCE,
)
from app.db.fts_tokenizer import rebuild_all_fts_seg
from app.db.vector_store import ensure_vector_tables

THREAD_PREFIX_RE = re.compile(
    r"^\s*(?:(?:re|fw|fwd|回复|转发|答复)\s*[:：]\s*)+",
    re.IGNORECASE,
)

CAMPUS_EVENT_PREFIX_RE = re.compile(
    r"^\s*[【\[](?:讲座预告|讲座通知|讲座地点变更|讲座时间变更|地点变更|时间变更|活动预告|活动通知|活动变更|提醒|更新|补充通知)[】\]]\s*",
    re.IGNORECASE,
)


def normalize_thread_subject(subject: str) -> str:
    """Strip Re:/Fwd:/回复: and campus notice update tags to group threads & event re-sends."""
    raw = (subject or "").strip()
    cleaned = THREAD_PREFIX_RE.sub("", raw)
    had_campus_prefix = bool(CAMPUS_EVENT_PREFIX_RE.match(cleaned))
    if had_campus_prefix:
        cleaned = CAMPUS_EVENT_PREFIX_RE.sub("", cleaned)
        # For campus lectures/events with update prefixes (e.g. 【讲座预告】 vs 【讲座地点变更】),
        # keep the stable event title before trailing parenthetical speaker/time metadata if long enough.
        core = re.split(r"[（(]", cleaned, maxsplit=1)[0].strip()
        if len(core) >= 10:
            cleaned = core
    cleaned = re.sub(r"\s+", " ", cleaned).strip().lower()
    return cleaned[:160]


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _column_exists(conn: sqlite3.Connection, table: str, column: str) -> bool:
    cols = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    return column in cols


def _m001_initial_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS accounts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            provider_type TEXT NOT NULL DEFAULT 'imap',
            imap_host TEXT NOT NULL,
            imap_port INTEGER NOT NULL DEFAULT 993,
            use_ssl INTEGER NOT NULL DEFAULT 1,
            encrypted_password TEXT NOT NULL,
            enabled INTEGER NOT NULL DEFAULT 1,
            last_sync_at TEXT,
            last_uid INTEGER,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS emails (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            account_id INTEGER NOT NULL,
            message_uid TEXT NOT NULL,
            message_id TEXT,
            subject TEXT NOT NULL DEFAULT '',
            sender_name TEXT NOT NULL DEFAULT '',
            sender_email TEXT NOT NULL DEFAULT '',
            received_at TEXT NOT NULL,
            snippet TEXT NOT NULL DEFAULT '',
            body_text TEXT NOT NULL DEFAULT '',
            body_html TEXT NOT NULL DEFAULT '',
            is_handled INTEGER NOT NULL DEFAULT 0,
            is_starred INTEGER NOT NULL DEFAULT 0,
            analysis_status TEXT NOT NULL DEFAULT 'pending',
            analysis_error TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE,
            UNIQUE(account_id, message_uid)
        );

        CREATE INDEX IF NOT EXISTS idx_emails_received_at ON emails(received_at DESC);
        CREATE INDEX IF NOT EXISTS idx_emails_account_id ON emails(account_id);
        CREATE INDEX IF NOT EXISTS idx_emails_analysis_status ON emails(analysis_status);

        CREATE TABLE IF NOT EXISTS email_analyses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email_id INTEGER NOT NULL UNIQUE,
            category TEXT NOT NULL,
            summary TEXT NOT NULL,
            reason TEXT NOT NULL DEFAULT '',
            event_time TEXT,
            event_end_at TEXT,
            event_location TEXT,
            tags_json TEXT NOT NULL DEFAULT '[]',
            model_used TEXT NOT NULL DEFAULT '',
            prompt_version TEXT NOT NULL DEFAULT 'v0.1',
            token_usage_json TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL,
            FOREIGN KEY (email_id) REFERENCES emails(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        """
    )
    now = _utc_now_iso()
    defaults = {
        "ai_base_url": DEFAULT_AI_BASE_URL,
        "ai_api_key_encrypted": "",
        "ai_model": DEFAULT_AI_MODEL,
        "user_preference_prompt": DEFAULT_USER_PREFERENCE,
    }
    for k, v in defaults.items():
        conn.execute(
            "INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)",
            (k, v, now),
        )


def _m002_add_event_end_at(conn: sqlite3.Connection) -> None:
    if not _column_exists(conn, "email_analyses", "event_end_at"):
        conn.execute("ALTER TABLE email_analyses ADD COLUMN event_end_at TEXT")


def _m003_add_rfc_metadata_and_sync_jobs(conn: sqlite3.Connection) -> None:
    new_email_cols = [
        ("in_reply_to", "TEXT NOT NULL DEFAULT ''"),
        ("references_header", "TEXT NOT NULL DEFAULT ''"),
        ("list_unsubscribe", "TEXT NOT NULL DEFAULT ''"),
        ("has_attachments", "INTEGER NOT NULL DEFAULT 0"),
    ]
    for col_name, col_def in new_email_cols:
        if not _column_exists(conn, "emails", col_name):
            conn.execute(f"ALTER TABLE emails ADD COLUMN {col_name} {col_def}")

    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS sync_jobs (
            id TEXT PRIMARY KEY,
            job_type TEXT NOT NULL DEFAULT 'sync',
            status TEXT NOT NULL DEFAULT 'queued',
            phase TEXT NOT NULL DEFAULT 'queued',
            account_id INTEGER,
            total_accounts INTEGER NOT NULL DEFAULT 0,
            completed_accounts INTEGER NOT NULL DEFAULT 0,
            current_account_name TEXT NOT NULL DEFAULT '',
            total_inserted INTEGER NOT NULL DEFAULT 0,
            total_to_analyze INTEGER NOT NULL DEFAULT 0,
            analyzed_ok INTEGER NOT NULL DEFAULT 0,
            analyzed_failed INTEGER NOT NULL DEFAULT 0,
            ai_skipped_reason TEXT,
            result_json TEXT,
            error TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            finished_at TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_sync_jobs_created_at ON sync_jobs(created_at DESC);
        """
    )


def _m004_add_briefings_feedback_and_sync_prefs(conn: sqlite3.Connection) -> None:
    if not _column_exists(conn, "accounts", "synced_days"):
        conn.execute("ALTER TABLE accounts ADD COLUMN synced_days INTEGER NOT NULL DEFAULT 7")

    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS briefings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            scope TEXT NOT NULL,
            account_scope TEXT NOT NULL DEFAULT 'all',
            headline TEXT NOT NULL DEFAULT '',
            highlights_json TEXT NOT NULL DEFAULT '[]',
            upcoming_events_json TEXT NOT NULL DEFAULT '[]',
            upcoming_deadlines_json TEXT NOT NULL DEFAULT '[]',
            source_email_count INTEGER NOT NULL DEFAULT 0,
            model_used TEXT NOT NULL DEFAULT '',
            generated_at TEXT NOT NULL,
            UNIQUE(scope, account_scope)
        );

        CREATE TABLE IF NOT EXISTS feedback_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email_id INTEGER NOT NULL,
            original_category TEXT,
            corrected_category TEXT NOT NULL,
            model_used TEXT NOT NULL DEFAULT '',
            prompt_version TEXT NOT NULL DEFAULT '',
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            FOREIGN KEY (email_id) REFERENCES emails(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_feedback_logs_created_at ON feedback_logs(created_at DESC);
        """
    )

    now = _utc_now_iso()
    for k, v in [("sync_days", "7"), ("auto_sync_interval_minutes", "15")]:
        conn.execute(
            "INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)",
            (k, v, now),
        )


def _m005_add_rules_and_hybrid_triage_cols(conn: sqlite3.Connection) -> None:
    new_analysis_cols = [
        ("triage_source", "TEXT NOT NULL DEFAULT 'llm'"),
        ("noise_type", "TEXT"),
        ("relevance_score", "INTEGER NOT NULL DEFAULT 3"),
    ]
    for col_name, col_def in new_analysis_cols:
        if not _column_exists(conn, "email_analyses", col_name):
            conn.execute(f"ALTER TABLE email_analyses ADD COLUMN {col_name} {col_def}")

    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS rules (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            rule_type TEXT NOT NULL,
            match_value TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            UNIQUE(rule_type, match_value)
        );

        CREATE INDEX IF NOT EXISTS idx_rules_type ON rules(rule_type);
        """
    )


def _m006_add_threading_and_notifications(conn: sqlite3.Connection) -> None:
    if not _column_exists(conn, "emails", "thread_key"):
        conn.execute("ALTER TABLE emails ADD COLUMN thread_key TEXT NOT NULL DEFAULT ''")
    if not _column_exists(conn, "emails", "notified_at"):
        conn.execute("ALTER TABLE emails ADD COLUMN notified_at TEXT")

    conn.execute("CREATE INDEX IF NOT EXISTS idx_emails_thread_key ON emails(account_id, thread_key)")

    # Backfill thread_key for all existing emails cleanly
    rows = conn.execute("SELECT id, subject FROM emails WHERE thread_key = ''").fetchall()
    for r in rows:
        tkey = normalize_thread_subject(r["subject"])
        conn.execute("UPDATE emails SET thread_key = ? WHERE id = ?", (tkey, r["id"]))


def _m007_add_event_subtype_and_recompute_threads(conn: sqlite3.Connection) -> None:
    if not _column_exists(conn, "email_analyses", "event_subtype"):
        conn.execute("ALTER TABLE email_analyses ADD COLUMN event_subtype TEXT")

    now = _utc_now_iso()
    conn.execute(
        "INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)",
        ("fold_lectures", "true", now),
    )

    # Recompute thread_key so campus event re-sends / location-change updates merge cleanly
    rows = conn.execute("SELECT id, subject FROM emails").fetchall()
    for r in rows:
        tkey = normalize_thread_subject(r["subject"])
        conn.execute("UPDATE emails SET thread_key = ? WHERE id = ?", (tkey, r["id"]))


def _m008_add_agent_sessions_fts_and_profile(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS agent_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL DEFAULT '新对话',
            email_id INTEGER,
            rolling_summary TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (email_id) REFERENCES emails(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_agent_sessions_updated ON agent_sessions(updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_agent_sessions_email ON agent_sessions(email_id, updated_at DESC);

        CREATE TABLE IF NOT EXISTS agent_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id INTEGER NOT NULL,
            role TEXT NOT NULL,
            content TEXT NOT NULL DEFAULT '',
            citations_json TEXT NOT NULL DEFAULT '[]',
            draft_json TEXT,
            tool_calls_json TEXT NOT NULL DEFAULT '[]',
            token_usage_json TEXT NOT NULL DEFAULT '{}',
            latency_ms INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            FOREIGN KEY (session_id) REFERENCES agent_sessions(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_agent_messages_session ON agent_messages(session_id, id ASC);
        """
    )

    # External-content SQLite FTS5 trigram index (supports Chinese & English substrings with zero body duplication)
    try:
        conn.executescript(
            """
            CREATE VIRTUAL TABLE IF NOT EXISTS emails_fts USING fts5(
                subject,
                sender_name,
                sender_email,
                snippet,
                body_text,
                content='emails',
                content_rowid='id',
                tokenize='trigram'
            );

            CREATE TRIGGER IF NOT EXISTS emails_fts_ai AFTER INSERT ON emails BEGIN
                INSERT INTO emails_fts(rowid, subject, sender_name, sender_email, snippet, body_text)
                VALUES (new.id, new.subject, new.sender_name, new.sender_email, new.snippet, new.body_text);
            END;

            CREATE TRIGGER IF NOT EXISTS emails_fts_ad AFTER DELETE ON emails BEGIN
                INSERT INTO emails_fts(emails_fts, rowid, subject, sender_name, sender_email, snippet, body_text)
                VALUES ('delete', old.id, old.subject, old.sender_name, old.sender_email, old.snippet, old.body_text);
            END;

            CREATE TRIGGER IF NOT EXISTS emails_fts_au AFTER UPDATE OF subject, sender_name, sender_email, snippet, body_text ON emails BEGIN
                INSERT INTO emails_fts(emails_fts, rowid, subject, sender_name, sender_email, snippet, body_text)
                VALUES ('delete', old.id, old.subject, old.sender_name, old.sender_email, old.snippet, old.body_text);
                INSERT INTO emails_fts(rowid, subject, sender_name, sender_email, snippet, body_text)
                VALUES (new.id, new.subject, new.sender_name, new.sender_email, new.snippet, new.body_text);
            END;

            INSERT INTO emails_fts(emails_fts) VALUES('rebuild');
            """
        )
    except sqlite3.OperationalError:
        # Graceful fallback if an exotic SQLite build lacks FTS5/trigram
        pass

    now = _utc_now_iso()
    for k, v in [
        ("user_profile_name", ""),
        ("user_profile_affiliation", ""),
        ("user_profile_signature", ""),
    ]:
        conn.execute(
            "INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)",
            (k, v, now),
        )


def _m009_add_jieba_fts_index(conn: sqlite3.Connection) -> None:
    """Add jieba-segmented FTS5 index (`emails_fts_seg`) for accurate 2-char CJK + BM25 search."""
    rebuild_all_fts_seg(conn)


def _m010_add_user_profile_cards(conn: sqlite3.Connection) -> None:
    """Add user_profile_cards table for Cora-inspired email profile bootstrap & preference memory."""
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS user_profile_cards (
            id                INTEGER PRIMARY KEY AUTOINCREMENT,
            card_type         TEXT NOT NULL,
            title             TEXT NOT NULL,
            description       TEXT NOT NULL,
            evidence_json     TEXT NOT NULL DEFAULT '[]',
            triage_directive  TEXT NOT NULL,
            status            TEXT NOT NULL DEFAULT 'pending',
            source            TEXT NOT NULL DEFAULT 'inferred',
            created_at        TEXT NOT NULL,
            updated_at        TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_profile_cards_status
            ON user_profile_cards(status, updated_at DESC);
        """
    )


def _m011_add_intent_confidence_and_status_update(conn: sqlite3.Connection) -> None:
    """Add confidence, confidence_guard_triggered, and thread_status_update to email_analyses."""
    if not _column_exists(conn, "email_analyses", "confidence"):
        conn.execute("ALTER TABLE email_analyses ADD COLUMN confidence REAL DEFAULT 1.0")
    if not _column_exists(conn, "email_analyses", "confidence_guard_triggered"):
        conn.execute(
            "ALTER TABLE email_analyses ADD COLUMN confidence_guard_triggered INTEGER DEFAULT 0"
        )
    if not _column_exists(conn, "email_analyses", "thread_status_update"):
        conn.execute(
            "ALTER TABLE email_analyses ADD COLUMN thread_status_update TEXT DEFAULT NULL"
        )


def _m012_add_focus_radars_and_personal_materials(conn: sqlite3.Connection) -> None:
    """Add focus_radars, personal_materials tables and matched_radar_ids_json on email_analyses."""
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS focus_radars (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            name          TEXT NOT NULL,
            description   TEXT NOT NULL DEFAULT '',
            keywords_json TEXT NOT NULL DEFAULT '[]',
            status        TEXT NOT NULL DEFAULT 'active',
            expires_at    TEXT NOT NULL,
            created_at    TEXT NOT NULL,
            updated_at    TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_focus_radars_status
            ON focus_radars(status, expires_at);

        CREATE TABLE IF NOT EXISTS personal_materials (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            category   TEXT NOT NULL DEFAULT 'bio',
            title      TEXT NOT NULL,
            content    TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_personal_materials_cat
            ON personal_materials(category, updated_at DESC);
        """
    )
    if not _column_exists(conn, "email_analyses", "matched_radar_ids_json"):
        conn.execute(
            "ALTER TABLE email_analyses ADD COLUMN matched_radar_ids_json TEXT NOT NULL DEFAULT '[]'"
        )


def _m013_add_email_vectors(conn: sqlite3.Connection) -> None:
    """Add sqlite-vec virtual table emails_vec and metadata table for hybrid bilingual RAG."""
    ensure_vector_tables(conn)


def _m014_add_email_inline_images(conn: sqlite3.Connection) -> None:
    """Add email_inline_images table for MIME cid: inline image caching without bloating emails table."""
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS email_inline_images (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            email_id     INTEGER NOT NULL,
            content_id   TEXT NOT NULL,
            content_type TEXT NOT NULL DEFAULT 'image/png',
            filename     TEXT NOT NULL DEFAULT '',
            data         BLOB NOT NULL,
            size_bytes   INTEGER NOT NULL DEFAULT 0,
            created_at   TEXT NOT NULL,
            FOREIGN KEY (email_id) REFERENCES emails(id) ON DELETE CASCADE,
            UNIQUE(email_id, content_id)
        );

        CREATE INDEX IF NOT EXISTS idx_email_inline_images_email
            ON email_inline_images(email_id);
        """
    )


def _m015_add_v22_snooze_sent_prep_hitl_attachments(conn: sqlite3.Connection) -> None:
    """Add v2.2 + v3.0a schema: snooze, HITL action proposals, sent style corpus, attachment cache, prep cards."""
    if not _column_exists(conn, "emails", "snoozed_until"):
        conn.execute("ALTER TABLE emails ADD COLUMN snoozed_until TEXT")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_emails_snoozed_until ON emails(snoozed_until)")

    if not _column_exists(conn, "agent_messages", "action_proposal_json"):
        conn.execute("ALTER TABLE agent_messages ADD COLUMN action_proposal_json TEXT")

    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS sent_emails (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            account_id  INTEGER NOT NULL,
            message_uid TEXT NOT NULL,
            to_emails   TEXT NOT NULL DEFAULT '',
            to_domains  TEXT NOT NULL DEFAULT '',
            subject     TEXT NOT NULL DEFAULT '',
            body_clean  TEXT NOT NULL DEFAULT '',
            language    TEXT NOT NULL DEFAULT 'zh',
            sent_at     TEXT NOT NULL,
            created_at  TEXT NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE,
            UNIQUE(account_id, message_uid)
        );

        CREATE INDEX IF NOT EXISTS idx_sent_emails_sent_at ON sent_emails(sent_at DESC);
        CREATE INDEX IF NOT EXISTS idx_sent_emails_to ON sent_emails(to_emails);

        CREATE TABLE IF NOT EXISTS email_attachments_cache (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            email_id       INTEGER NOT NULL,
            filename       TEXT NOT NULL,
            content_type   TEXT NOT NULL DEFAULT '',
            size_bytes     INTEGER NOT NULL DEFAULT 0,
            extracted_text TEXT NOT NULL DEFAULT '',
            extract_status TEXT NOT NULL DEFAULT 'ok',
            created_at     TEXT NOT NULL,
            FOREIGN KEY (email_id) REFERENCES emails(id) ON DELETE CASCADE,
            UNIQUE(email_id, filename)
        );

        CREATE INDEX IF NOT EXISTS idx_attachments_cache_email
            ON email_attachments_cache(email_id);

        CREATE TABLE IF NOT EXISTS prep_cards (
            email_id         INTEGER PRIMARY KEY,
            source_hash      TEXT NOT NULL DEFAULT '',
            event_title      TEXT NOT NULL DEFAULT '',
            event_time       TEXT,
            event_end_at     TEXT,
            location         TEXT,
            meeting_url      TEXT,
            meeting_platform TEXT,
            meeting_code     TEXT,
            checklist_json   TEXT NOT NULL DEFAULT '[]',
            context_summary  TEXT NOT NULL DEFAULT '',
            related_count    INTEGER NOT NULL DEFAULT 0,
            dismissed_at     TEXT,
            generated_at     TEXT NOT NULL,
            FOREIGN KEY (email_id) REFERENCES emails(id) ON DELETE CASCADE
        );
        """
    )

    now = _utc_now_iso()
    conn.execute(
        "INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)",
        ("user_style_dna_json", "", now),
    )


MIGRATIONS: list[tuple[int, str, Callable[[sqlite3.Connection], None]]] = [
    (1, "initial_schema", _m001_initial_schema),
    (2, "add_event_end_at", _m002_add_event_end_at),
    (3, "add_rfc_metadata_and_sync_jobs", _m003_add_rfc_metadata_and_sync_jobs),
    (4, "add_briefings_feedback_and_sync_prefs", _m004_add_briefings_feedback_and_sync_prefs),
    (5, "add_rules_and_hybrid_triage_cols", _m005_add_rules_and_hybrid_triage_cols),
    (6, "add_threading_and_notifications", _m006_add_threading_and_notifications),
    (7, "add_event_subtype_and_recompute_threads", _m007_add_event_subtype_and_recompute_threads),
    (8, "add_agent_sessions_fts_and_profile", _m008_add_agent_sessions_fts_and_profile),
    (9, "add_jieba_fts_index", _m009_add_jieba_fts_index),
    (10, "add_user_profile_cards", _m010_add_user_profile_cards),
    (11, "add_intent_confidence_and_status_update", _m011_add_intent_confidence_and_status_update),
    (12, "add_focus_radars_and_personal_materials", _m012_add_focus_radars_and_personal_materials),
    (13, "add_email_vectors", _m013_add_email_vectors),
    (14, "add_email_inline_images", _m014_add_email_inline_images),
    (15, "add_v22_snooze_sent_prep_hitl_attachments", _m015_add_v22_snooze_sent_prep_hitl_attachments),
]


def run_migrations(conn: sqlite3.Connection) -> list[int]:
    """Apply pending schema migrations in version order and return applied versions."""
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            applied_at TEXT NOT NULL
        )
        """
    )
    existing = {
        row["version"]
        for row in conn.execute("SELECT version FROM schema_migrations").fetchall()
    }
    applied: list[int] = []
    for version, name, fn in MIGRATIONS:
        if version in existing:
            continue
        fn(conn)
        conn.execute(
            "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
            (version, name, _utc_now_iso()),
        )
        applied.append(version)
    return applied
