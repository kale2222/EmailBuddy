"""Repository for v2.0 Agent sessions, messages, FTS5 hybrid search, and schedule retrieval."""

from __future__ import annotations

import json
import re
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any

from app.db.database import Database, db, utc_now_iso
from app.db.fts_tokenizer import build_fts_match_query, build_fts_multi_match_query
from app.db.vector_store import (
    EmbedFn,
    fuse_rrf,
    resolve_embed_config_from_conn,
    sync_email_vectors,
    vector_search_ids,
)

CS_TECH_RE = re.compile(
    r"(计算机|人工智能|大模型|智能体|算法|机器学习|深度学习|自然语言|高性能计算|软件工程|数据科学|网络安全|算力|芯片|\bAI\b|\bLLM\b|\bAgent\b|\bComputing\b|\bComputer\b)",
    re.IGNORECASE,
)


def _escape_fts_trigram(query: str) -> str:
    cleaned = query.replace('"', " ").strip()
    if not cleaned:
        return ""
    tokens = [t for t in re.split(r"\s+", cleaned) if len(t) >= 3]
    if not tokens:
        return ""
    return " AND ".join(f'"{t}"' for t in tokens[:4])


class AgentRepository:
    def __init__(self, database: Database = db) -> None:
        self.db = database

    # ---------- Dual-track Sessions ----------

    def create_session(self, *, title: str = "新对话", email_id: int | None = None) -> dict[str, Any]:
        now = utc_now_iso()
        clean_title = (title or "新对话").strip()[:80] or "新对话"
        with self.db.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO agent_sessions (title, email_id, rolling_summary, created_at, updated_at)
                VALUES (?, ?, '', ?, ?)
                """,
                (clean_title, email_id, now, now),
            )
            row = conn.execute("SELECT * FROM agent_sessions WHERE id = ?", (cur.lastrowid,)).fetchone()
        return dict(row)

    def get_session(self, session_id: int) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM agent_sessions WHERE id = ?", (session_id,)).fetchone()
        return dict(row) if row else None

    def get_or_create_email_session(
        self, *, email_id: int, default_title: str = "邮件对话"
    ) -> dict[str, Any]:
        with self.db.connect() as conn:
            row = conn.execute(
                """
                SELECT * FROM agent_sessions
                WHERE email_id = ?
                ORDER BY updated_at DESC
                LIMIT 1
                """,
                (email_id,),
            ).fetchone()
        if row:
            return dict(row)
        return self.create_session(title=default_title, email_id=email_id)

    def list_sessions(self, *, include_email_bound: bool = True, limit: int = 30) -> list[dict[str, Any]]:
        where = "" if include_email_bound else "WHERE s.email_id IS NULL"
        with self.db.connect() as conn:
            rows = conn.execute(
                f"""
                SELECT s.*,
                       (SELECT COUNT(*) FROM agent_messages m WHERE m.session_id = s.id) AS message_count
                FROM agent_sessions s
                {where}
                ORDER BY s.updated_at DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        return [dict(r) for r in rows]

    def update_session_title(self, session_id: int, title: str) -> None:
        clean = (title or "").strip()[:80]
        if not clean:
            return
        with self.db.connect() as conn:
            conn.execute(
                "UPDATE agent_sessions SET title = ?, updated_at = ? WHERE id = ?",
                (clean, utc_now_iso(), session_id),
            )

    def update_rolling_summary(self, session_id: int, summary: str) -> None:
        with self.db.connect() as conn:
            conn.execute(
                "UPDATE agent_sessions SET rolling_summary = ?, updated_at = ? WHERE id = ?",
                (summary, utc_now_iso(), session_id),
            )

    def delete_session(self, session_id: int) -> bool:
        with self.db.connect() as conn:
            cur = conn.execute("DELETE FROM agent_sessions WHERE id = ?", (session_id,))
        return cur.rowcount > 0

    # ---------- Messages (with silent observability trace) ----------

    @staticmethod
    def _serialize_message(row: sqlite3.Row) -> dict[str, Any]:
        citations = []
        if row["citations_json"]:
            try:
                citations = json.loads(row["citations_json"])
            except json.JSONDecodeError:
                citations = []
        draft = None
        if row["draft_json"]:
            try:
                draft = json.loads(row["draft_json"])
            except json.JSONDecodeError:
                draft = None
        action_proposal = None
        if "action_proposal_json" in row.keys() and row["action_proposal_json"]:
            try:
                parsed = json.loads(row["action_proposal_json"])
                action_proposal = parsed if isinstance(parsed, dict) else None
            except json.JSONDecodeError:
                action_proposal = None
        return {
            "id": row["id"],
            "session_id": row["session_id"],
            "role": row["role"],
            "content": row["content"],
            "citations": citations,
            "draft": draft,
            "action_proposal": action_proposal,
            "latency_ms": row["latency_ms"],
            "created_at": row["created_at"],
        }

    def list_messages(self, session_id: int, limit: int = 80) -> list[dict[str, Any]]:
        with self.db.connect() as conn:
            rows = conn.execute(
                """
                SELECT * FROM agent_messages
                WHERE session_id = ?
                ORDER BY id ASC
                LIMIT ?
                """,
                (session_id, limit),
            ).fetchall()
        return [self._serialize_message(r) for r in rows]

    def append_message(
        self,
        *,
        session_id: int,
        role: str,
        content: str,
        citations: list[dict[str, Any]] | None = None,
        draft: dict[str, Any] | None = None,
        action_proposal: dict[str, Any] | None = None,
        tool_calls: list[dict[str, Any]] | None = None,
        token_usage: dict[str, Any] | None = None,
        latency_ms: int = 0,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        with self.db.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO agent_messages (
                    session_id, role, content, citations_json, draft_json, action_proposal_json,
                    tool_calls_json, token_usage_json, latency_ms, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    session_id,
                    role,
                    content,
                    json.dumps(citations or [], ensure_ascii=False),
                    json.dumps(draft, ensure_ascii=False) if draft else None,
                    json.dumps(action_proposal, ensure_ascii=False) if action_proposal else None,
                    json.dumps(tool_calls or [], ensure_ascii=False),
                    json.dumps(token_usage or {}, ensure_ascii=False),
                    int(latency_ms),
                    now,
                ),
            )
            conn.execute(
                "UPDATE agent_sessions SET updated_at = ? WHERE id = ?",
                (now, session_id),
            )
            row = conn.execute("SELECT * FROM agent_messages WHERE id = ?", (cur.lastrowid,)).fetchone()
        return self._serialize_message(row)

    def get_message(self, message_id: int) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM agent_messages WHERE id = ?", (message_id,)).fetchone()
        return self._serialize_message(row) if row else None

    def update_message_action_status(self, message_id: int, status: str) -> dict[str, Any] | None:
        """Persist a new HITL status (`applied` / `dismissed`) inside `action_proposal_json`."""
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT action_proposal_json FROM agent_messages WHERE id = ?",
                (message_id,),
            ).fetchone()
            if not row or not row["action_proposal_json"]:
                return None
            try:
                proposal = json.loads(row["action_proposal_json"])
            except json.JSONDecodeError:
                return None
            if not isinstance(proposal, dict):
                return None
            proposal["status"] = status
            conn.execute(
                "UPDATE agent_messages SET action_proposal_json = ? WHERE id = ?",
                (json.dumps(proposal, ensure_ascii=False), message_id),
            )
            updated = conn.execute("SELECT * FROM agent_messages WHERE id = ?", (message_id,)).fetchone()
        return self._serialize_message(updated) if updated else None

    # ---------- Progressive-Disclosure Read-Only Tools ----------

    def search_emails_compact(
        self,
        *,
        query: str = "",
        queries: list[str] | None = None,
        sender: str | None = None,
        days: int = 30,
        category: str | None = None,
        account_name: str | None = None,
        include_noise: bool = False,
        limit: int = 10,
        use_vector: bool = True,
        embed_fn: EmbedFn | None = None,
    ) -> list[dict[str, Any]]:
        """Shortwave-style hybrid search: metadata filters + FTS5 BM25 + sqlite-vec cosine + RRF."""
        eff_limit = max(1, min(int(limit or 10), 20))
        q = (query or "").strip()
        all_queries = [x.strip() for x in (queries or []) if x and x.strip()]
        if q and q not in all_queries:
            all_queries.insert(0, q)
        primary_query = q or (all_queries[0] if all_queries else "")

        clauses: list[str] = []
        params: list[Any] = []
        if days and days > 0:
            cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
            clauses.append("e.received_at >= ?")
            params.append(cutoff)
        if sender and sender.strip():
            s_like = f"%{sender.strip()}%"
            clauses.append("(e.sender_name LIKE ? OR e.sender_email LIKE ?)")
            params.extend([s_like, s_like])
        if category and category in {"action_required", "event_opportunity", "fyi", "noise"}:
            clauses.append("ea.category = ?")
            params.append(category)
        elif not include_noise:
            clauses.append("(ea.category IS NULL OR ea.category != 'noise')")
        if account_name and account_name.strip():
            clauses.append("a.name LIKE ?")
            params.append(f"%{account_name.strip()}%")

        def _serialize(r: sqlite3.Row, match_source: str = "lexical") -> dict[str, Any]:
            return {
                "email_id": r["id"],
                "account_name": r["account_name"],
                "subject": r["subject"],
                "sender_name": r["sender_name"],
                "sender_email": r["sender_email"],
                "received_at": r["received_at"],
                "is_handled": bool(r["is_handled"]),
                "category": r["category"] or "unknown",
                "event_subtype": r["event_subtype"],
                "summary": r["summary"] or r["snippet"],
                "event_time": r["event_time"],
                "event_end_at": r["event_end_at"],
                "event_location": r["event_location"],
                "relevance_score": r["relevance_score"] if r["relevance_score"] is not None else 3,
                "match_source": match_source,
            }

        with self.db.connect() as conn:
            # If no text query provided, return metadata-filtered recent emails directly
            if not all_queries:
                where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
                rows = conn.execute(
                    f"""
                    SELECT e.id, e.subject, e.sender_name, e.sender_email, e.received_at,
                           e.snippet, e.is_handled, a.name AS account_name,
                           ea.category, ea.event_subtype, ea.summary, ea.event_time,
                           ea.event_end_at, ea.event_location, ea.relevance_score
                    FROM emails e
                    JOIN accounts a ON a.id = e.account_id
                    LEFT JOIN email_analyses ea ON ea.email_id = e.id
                    {where_sql}
                    ORDER BY e.received_at DESC
                    LIMIT ?
                    """,
                    params + [eff_limit],
                ).fetchall()
                return [_serialize(r, "filter") for r in rows]

            cand_limit = max(eff_limit * 4, 24)
            lexical_rows: list[sqlite3.Row] = []

            # Stage 2A: Lexical Path (jieba + English-stemmed FTS5 BM25 across all bilingual queries)
            seg_expr = (
                build_fts_multi_match_query(all_queries)
                if len(all_queries) > 1
                else build_fts_match_query(primary_query)
            )
            if seg_expr:
                try:
                    seg_clauses = ["emails_fts_seg MATCH ?"] + clauses
                    lexical_rows = conn.execute(
                        f"""
                        SELECT e.id, e.subject, e.sender_name, e.sender_email, e.received_at,
                               e.snippet, e.is_handled, a.name AS account_name,
                               ea.category, ea.event_subtype, ea.summary, ea.event_time,
                               ea.event_end_at, ea.event_location, ea.relevance_score
                        FROM emails_fts_seg
                        JOIN emails e ON e.id = emails_fts_seg.rowid
                        JOIN accounts a ON a.id = e.account_id
                        LEFT JOIN email_analyses ea ON ea.email_id = e.id
                        WHERE {' AND '.join(seg_clauses)}
                        ORDER BY bm25(emails_fts_seg, 0.0, 4.0, 2.0, 1.0, 3.0) ASC, e.received_at DESC
                        LIMIT ?
                        """,
                        [seg_expr] + params + [cand_limit],
                    ).fetchall()
                except sqlite3.OperationalError:
                    lexical_rows = []

            # Secondary lexical path: trigram FTS5 for rare substrings (>= 3 chars)
            if not lexical_rows:
                fts_expr = _escape_fts_trigram(primary_query)
                if fts_expr:
                    try:
                        fts_clauses = ["emails_fts MATCH ?"] + clauses
                        lexical_rows = conn.execute(
                            f"""
                            SELECT e.id, e.subject, e.sender_name, e.sender_email, e.received_at,
                                   e.snippet, e.is_handled, a.name AS account_name,
                                   ea.category, ea.event_subtype, ea.summary, ea.event_time,
                                   ea.event_end_at, ea.event_location, ea.relevance_score
                            FROM emails_fts
                            JOIN emails e ON e.id = emails_fts.rowid
                            JOIN accounts a ON a.id = e.account_id
                            LEFT JOIN email_analyses ea ON ea.email_id = e.id
                            WHERE {' AND '.join(fts_clauses)}
                            ORDER BY bm25(emails_fts) ASC, e.received_at DESC
                            LIMIT ?
                            """,
                            [fts_expr] + params + [cand_limit],
                        ).fetchall()
                    except sqlite3.OperationalError:
                        lexical_rows = []

            # Tertiary lexical path: LIKE fallback for short terms / exact codes
            if not lexical_rows:
                like_clauses = list(clauses)
                like_params = list(params)
                tokens = [t for t in re.split(r"\s+", primary_query) if t][:4]
                for tok in tokens:
                    like = f"%{tok}%"
                    like_clauses.append(
                        "(e.subject LIKE ? OR e.sender_name LIKE ? OR e.sender_email LIKE ? "
                        "OR e.body_text LIKE ? OR COALESCE(ea.summary, '') LIKE ?)"
                    )
                    like_params.extend([like, like, like, like, like])
                where_sql = f"WHERE {' AND '.join(like_clauses)}" if like_clauses else ""
                lexical_rows = conn.execute(
                    f"""
                    SELECT e.id, e.subject, e.sender_name, e.sender_email, e.received_at,
                           e.snippet, e.is_handled, a.name AS account_name,
                           ea.category, ea.event_subtype, ea.summary, ea.event_time,
                           ea.event_end_at, ea.event_location, ea.relevance_score
                    FROM emails e
                    JOIN accounts a ON a.id = e.account_id
                    LEFT JOIN email_analyses ea ON ea.email_id = e.id
                    {where_sql}
                    ORDER BY e.received_at DESC
                    LIMIT ?
                    """,
                    like_params + [cand_limit],
                ).fetchall()

            row_by_id: dict[int, sqlite3.Row] = {int(r["id"]): r for r in lexical_rows}
            lexical_ids: list[int] = [int(r["id"]) for r in lexical_rows]

            # Stage 2B: Semantic Vector Path (sqlite-vec cosine similarity, multilingual)
            # Uses configured Cloud/Ollama Embedding API (0 MB local RAM) or opt-in local ONNX.
            semantic_ids: list[int] = []
            if use_vector:
                eff_embed_fn = embed_fn
                eff_model_name = "injected" if embed_fn is not None else ""
                if eff_embed_fn is None:
                    eff_embed_fn, eff_model_name = resolve_embed_config_from_conn(conn)
                if eff_model_name:
                    sync_email_vectors(
                        conn,
                        limit=120,
                        embed_fn=eff_embed_fn,
                        model_name=eff_model_name,
                    )
                    vec_query = " ".join(all_queries[:3])
                    vec_hits = vector_search_ids(
                        conn,
                        vec_query,
                        top_k=cand_limit,
                        embed_fn=eff_embed_fn,
                    )
                else:
                    vec_hits = []
                # Keep only genuinely relevant cosine hits (distance <= 0.55, i.e. similarity >= 0.45)
                # and apply Stage-1 metadata filters
                vec_cand_ids = [eid for eid, dist in vec_hits if dist <= 0.55]
                if vec_cand_ids:
                    placeholders = ",".join("?" for _ in vec_cand_ids)
                    v_clauses = [f"e.id IN ({placeholders})"] + clauses
                    v_rows = conn.execute(
                        f"""
                        SELECT e.id, e.subject, e.sender_name, e.sender_email, e.received_at,
                               e.snippet, e.is_handled, a.name AS account_name,
                               ea.category, ea.event_subtype, ea.summary, ea.event_time,
                               ea.event_end_at, ea.event_location, ea.relevance_score
                        FROM emails e
                        JOIN accounts a ON a.id = e.account_id
                        LEFT JOIN email_analyses ea ON ea.email_id = e.id
                        WHERE {' AND '.join(v_clauses)}
                        """,
                        vec_cand_ids + params,
                    ).fetchall()
                    allowed_v_map = {int(r["id"]): r for r in v_rows}
                    for eid in vec_cand_ids:
                        if eid in allowed_v_map:
                            semantic_ids.append(eid)
                            row_by_id.setdefault(eid, allowed_v_map[eid])

            # Stage 3: Reciprocal Rank Fusion (RRF) merging lexical + semantic rankings
            if lexical_ids and semantic_ids:
                fused = fuse_rrf(lexical_ids, semantic_ids, rrf_k=60)
                return [
                    _serialize(row_by_id[eid], src)
                    for eid, _score, src in fused[:eff_limit]
                    if eid in row_by_id
                ]
            if lexical_ids:
                return [_serialize(row_by_id[eid], "lexical") for eid in lexical_ids[:eff_limit]]
            if semantic_ids:
                return [_serialize(row_by_id[eid], "semantic") for eid in semantic_ids[:eff_limit]]
            return []

    def list_upcoming_schedule(
        self,
        *,
        days: int = 7,
        category: str | None = None,
        include_lectures: bool = False,
        include_handled: bool = False,
        limit: int = 20,
    ) -> list[dict[str, Any]]:
        """List active upcoming todos, campus activities, and optional CS-prioritized lectures."""
        now = datetime.now(timezone.utc)
        lookback_cutoff = (now - timedelta(days=max(days, 7))).isoformat()

        clauses = ["e.received_at >= ?"]
        params: list[Any] = [lookback_cutoff]

        if category and category in {"action_required", "event_opportunity", "fyi"}:
            clauses.append("ea.category = ?")
            params.append(category)
        else:
            clauses.append("ea.category IN ('action_required', 'event_opportunity', 'fyi')")

        if not include_handled:
            clauses.append("e.is_handled = 0")

        if not include_lectures:
            clauses.append("(ea.event_subtype IS NULL OR ea.event_subtype != 'academic_lecture')")

        with self.db.connect() as conn:
            rows = conn.execute(
                f"""
                SELECT e.id, e.subject, e.sender_name, e.sender_email, e.received_at,
                       e.snippet, e.is_handled, a.name AS account_name,
                       ea.category, ea.event_subtype, ea.summary, ea.event_time,
                       ea.event_end_at, ea.event_location, ea.relevance_score
                FROM emails e
                JOIN accounts a ON a.id = e.account_id
                JOIN email_analyses ea ON ea.email_id = e.id
                WHERE {' AND '.join(clauses)}
                ORDER BY e.received_at DESC
                LIMIT 80
                """,
                params,
            ).fetchall()

        results: list[dict[str, Any]] = []
        for r in rows:
            end_at = r["event_end_at"]
            is_expired = False
            end_ts: float | None = None
            if end_at:
                try:
                    dt = datetime.fromisoformat(end_at.replace("Z", "+00:00"))
                    end_ts = dt.timestamp()
                    is_expired = dt < now
                except ValueError:
                    is_expired = False

            # Drop expired events/fyi; keep unhandled recent action_required even if slightly past due
            if is_expired and r["category"] != "action_required":
                continue

            is_cs = bool(CS_TECH_RE.search(f"{r['subject']} {r['summary'] or ''}"))
            results.append(
                {
                    "email_id": r["id"],
                    "account_name": r["account_name"],
                    "subject": r["subject"],
                    "sender_name": r["sender_name"],
                    "sender_email": r["sender_email"],
                    "received_at": r["received_at"],
                    "is_handled": bool(r["is_handled"]),
                    "category": r["category"],
                    "event_subtype": r["event_subtype"],
                    "summary": r["summary"] or r["snippet"],
                    "event_time": r["event_time"],
                    "event_end_at": end_at,
                    "event_location": r["event_location"],
                    "relevance_score": r["relevance_score"] if r["relevance_score"] is not None else 3,
                    "_is_cs": is_cs,
                    "_end_ts": end_ts,
                }
            )

        # Sort: student_activity/career/action before lectures; inside lectures CS/AI first; higher relevance & sooner deadline first
        def _sort_key(item: dict[str, Any]) -> tuple[int, int, int, float]:
            is_lec = 1 if item.get("event_subtype") == "academic_lecture" else 0
            cs_rank = 0 if item["_is_cs"] else 1
            rel_rank = -(item["relevance_score"] or 3)
            end_ts = item["_end_ts"] if item["_end_ts"] is not None else float("inf")
            return (is_lec, cs_rank if is_lec else 0, rel_rank, end_ts)

        results.sort(key=_sort_key)
        for item in results:
            item.pop("_is_cs", None)
            item.pop("_end_ts", None)
        return results[:limit]
