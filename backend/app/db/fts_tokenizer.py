"""Chinese/English FTS5 tokenizer & segmented index helper powered by jieba.

Solves two real-world SQLite FTS5 pitfalls for Chinese mailboxes:
1. Default `unicode61` cannot segment Chinese sentences without spaces.
2. Built-in `trigram` cannot match 2-character Chinese words (e.g. 面试, 答辩, 讲座, 导师)
   and inflates index size with noisy substrings.

By pre-segmenting email fields with `jieba.cut_for_search()` into a dedicated FTS5 table
(`emails_fts_seg`), we get native SQLite BM25 relevance ranking for 2-char CJK words,
mixed Chinese/English queries (e.g. "DeepSeek 面试"), and multi-term queries.
"""

from __future__ import annotations

import logging
import re
import sqlite3

try:
    import jieba  # type: ignore

    jieba.setLogLevel(logging.WARNING)
    _HAS_JIEBA = True
except Exception:
    jieba = None
    _HAS_JIEBA = False

try:
    from py_rust_stemmers import SnowballStemmer  # type: ignore

    _EN_STEMMER = SnowballStemmer("english")
except Exception:
    _EN_STEMMER = None

_TOKEN_CLEAN_RE = re.compile(r"[^\w\u4e00-\u9fff]+", re.UNICODE)
_CJK_RE = re.compile(r"[\u4e00-\u9fff]+")
_ASCII_RE = re.compile(r"[A-Za-z0-9_@.+-]+")
_ALPHA_WORD_RE = re.compile(r"^[a-z]{4,}$")


def _maybe_stem_en(token: str) -> str | None:
    if _EN_STEMMER is None or not _ALPHA_WORD_RE.match(token):
        return None
    try:
        stemmed = _EN_STEMMER.stem_word(token)
        if stemmed and stemmed != token and len(stemmed) >= 3:
            return stemmed
    except Exception:
        return None
    return None


def tokenize_for_fts(text: str, *, for_query: bool = False) -> str:
    """Segment Chinese/English text into space-delimited FTS5 tokens."""
    raw = (text or "").strip()
    if not raw:
        return ""

    tokens: list[str] = []
    if _HAS_JIEBA and jieba is not None:
        # Use cut() for queries (precise semantic tokens) and cut_for_search() for indexing
        # so both long compounds ("人工智能") and sub-words ("人工", "智能") match.
        cutter = jieba.cut if for_query else jieba.cut_for_search
        for part in cutter(raw):
            cleaned = _TOKEN_CLEAN_RE.sub("", part).strip().lower()
            if cleaned:
                tokens.append(cleaned)
        # Also preserve raw ASCII tokens (emails/domains/acronyms like "ai", "inv-9982")
        # and add English stems so "apply" matches "applied"/"application".
        for m in _ASCII_RE.findall(raw):
            low = m.lower()
            if low and low not in tokens:
                tokens.append(low)
            stem = _maybe_stem_en(low)
            if stem and stem not in tokens:
                tokens.append(stem)
    else:
        for seg in _CJK_RE.findall(raw):
            if len(seg) <= 2:
                tokens.append(seg)
            else:
                for i in range(len(seg) - 1):
                    tokens.append(seg[i : i + 2])
        for m in _ASCII_RE.findall(raw):
            low = m.lower()
            tokens.append(low)
            stem = _maybe_stem_en(low)
            if stem and stem not in tokens:
                tokens.append(stem)

    return " ".join(tokens)


def build_fts_match_query(query: str) -> str:
    """Build a safe FTS5 MATCH expression from a user search string."""
    segmented = tokenize_for_fts(query, for_query=True)
    if not segmented:
        return ""
    # Deduplicate while preserving order; cap at 8 tokens to keep FTS queries fast
    seen: set[str] = set()
    terms: list[str] = []
    for tok in segmented.split():
        safe = tok.replace('"', "").strip()
        if not safe or safe in seen:
            continue
        seen.add(safe)
        terms.append(f'"{safe}"')
        if len(terms) >= 8:
            break
    return " AND ".join(terms)


def build_fts_multi_match_query(queries: list[str]) -> str:
    """Build a safe FTS5 OR expression combining multiple bilingual/synonym query variants."""
    clauses: list[str] = []
    seen_clauses: set[str] = set()
    for q in queries[:6]:
        expr = build_fts_match_query(q)
        if expr and expr not in seen_clauses:
            seen_clauses.add(expr)
            clauses.append(f"({expr})" if " AND " in expr else expr)
    return " OR ".join(clauses)


def ensure_fts_seg_table(conn: sqlite3.Connection) -> bool:
    """Ensure `emails_fts_seg` exists. Returns False only if SQLite lacks FTS5."""
    try:
        conn.executescript(
            """
            CREATE VIRTUAL TABLE IF NOT EXISTS emails_fts_seg USING fts5(
                email_id UNINDEXED,
                subject_seg,
                sender_seg,
                body_seg,
                summary_seg,
                tokenize='unicode61'
            );

            CREATE TRIGGER IF NOT EXISTS emails_fts_seg_ad AFTER DELETE ON emails BEGIN
                DELETE FROM emails_fts_seg WHERE rowid = old.id;
            END;
            """
        )
        return True
    except sqlite3.OperationalError:
        return False


def sync_email_fts_row(conn: sqlite3.Connection, email_id: int) -> None:
    """Upsert a single email's segmented FTS5 row (safe no-op if FTS5 table absent)."""
    try:
        row = conn.execute(
            """
            SELECT e.id, e.subject, e.sender_name, e.sender_email, e.snippet, e.body_text,
                   ea.summary, ea.event_location, ea.tags_json
            FROM emails e
            LEFT JOIN email_analyses ea ON ea.email_id = e.id
            WHERE e.id = ?
            """,
            (email_id,),
        ).fetchone()
        if row is None:
            conn.execute("DELETE FROM emails_fts_seg WHERE rowid = ?", (email_id,))
            return

        subject_seg = tokenize_for_fts(row["subject"] or "")
        sender_seg = tokenize_for_fts(f"{row['sender_name'] or ''} {row['sender_email'] or ''}")
        body_source = (row["body_text"] or row["snippet"] or "")[:8000]
        body_seg = tokenize_for_fts(body_source)
        summary_source = " ".join(
            part
            for part in [row["summary"] or "", row["event_location"] or "", row["tags_json"] or ""]
            if part
        )
        summary_seg = tokenize_for_fts(summary_source)

        conn.execute("DELETE FROM emails_fts_seg WHERE rowid = ?", (email_id,))
        conn.execute(
            """
            INSERT INTO emails_fts_seg(rowid, email_id, subject_seg, sender_seg, body_seg, summary_seg)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (email_id, email_id, subject_seg, sender_seg, body_seg, summary_seg),
        )
    except sqlite3.OperationalError:
        pass


def rebuild_all_fts_seg(conn: sqlite3.Connection) -> int:
    """Rebuild all rows in `emails_fts_seg` cleanly (used by migration _m009)."""
    if not ensure_fts_seg_table(conn):
        return 0
    conn.execute("DELETE FROM emails_fts_seg")
    rows = conn.execute("SELECT id FROM emails").fetchall()
    for r in rows:
        sync_email_fts_row(conn, int(r["id"]))
    return len(rows)
