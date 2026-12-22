"""Local-first multilingual vector store powered by sqlite-vec + fastembed (ONNX).

Deep module encapsulating:
- Single-file SQLite vector index (`emails_vec` via `sqlite-vec`, cosine metric, 384-dim default)
- Lazy-loaded local multilingual ONNX embedder (`paraphrase-multilingual-MiniLM-L12-v2`, 50+ languages,
  zero PyTorch, zero cloud API cost)
- Clean Reciprocal Rank Fusion (RRF) helper for merging Lexical (FTS5 BM25) + Semantic (Vector) rankings
- Graceful degradation: if sqlite-vec or model weights are unavailable, returns empty vector results
  without ever crashing lexical search.
"""

from __future__ import annotations

import hashlib
import logging
import os
import sqlite3
import struct
import threading
from typing import Any, Callable

logger = logging.getLogger(__name__)

DEFAULT_LOCAL_EMBED_MODEL = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
DEFAULT_CLOUD_EMBED_BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1"
DEFAULT_CLOUD_EMBED_MODEL = "text-embedding-v4"
DEFAULT_EMBED_DIM = 384

try:
    import sqlite_vec  # type: ignore

    _HAS_SQLITE_VEC = True
except Exception:
    sqlite_vec = None
    _HAS_SQLITE_VEC = False

_EMBEDDER_LOCK = threading.Lock()
_LOCAL_EMBEDDER: Any = None
_LOCAL_EMBEDDER_FAILED = False

EmbedFn = Callable[[list[str]], list[list[float]]]


def load_sqlite_vec(conn: sqlite3.Connection) -> bool:
    """Load sqlite-vec extension onto a SQLite connection. Safe no-op if unavailable."""
    if not _HAS_SQLITE_VEC or sqlite_vec is None:
        return False
    try:
        conn.enable_load_extension(True)
        sqlite_vec.load(conn)
        conn.enable_load_extension(False)
        return True
    except Exception as exc:
        logger.debug("sqlite-vec load failed: %s", exc)
        return False


def serialize_f32(vector: list[float]) -> bytes:
    """Pack a float32 vector into raw bytes for sqlite-vec."""
    return struct.pack(f"<{len(vector)}f", *vector)


def ensure_vector_tables(conn: sqlite3.Connection, dim: int = DEFAULT_EMBED_DIM) -> bool:
    """Create emails_vec virtual table and email_vec_meta tracking table if sqlite-vec is active."""
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS email_vec_meta (
            email_id     INTEGER PRIMARY KEY,
            model_name   TEXT NOT NULL,
            content_hash TEXT NOT NULL,
            updated_at   TEXT NOT NULL,
            FOREIGN KEY (email_id) REFERENCES emails(id) ON DELETE CASCADE
        )
        """
    )
    if not _HAS_SQLITE_VEC:
        return False
    try:
        conn.execute(
            f"""
            CREATE VIRTUAL TABLE IF NOT EXISTS emails_vec USING vec0(
                email_id INTEGER PRIMARY KEY,
                embedding float[{int(dim)}] distance_metric=cosine
            )
            """
        )
        return True
    except sqlite3.OperationalError as exc:
        logger.debug("emails_vec creation skipped: %s", exc)
        return False


def build_email_embedding_text(
    *,
    subject: str,
    sender_name: str,
    sender_email: str,
    summary: str = "",
    body_text: str = "",
    tags_json: str = "[]",
) -> str:
    """Compose a concise, high-signal bilingual text representation for embedding."""
    parts: list[str] = []
    if subject and subject.strip():
        parts.append(f"Subject: {subject.strip()[:200]}")
    sender = f"{sender_name} <{sender_email}>".strip() if sender_name else (sender_email or "")
    if sender:
        parts.append(f"From: {sender[:120]}")
    if summary and summary.strip():
        parts.append(f"Summary: {summary.strip()[:240]}")
    if tags_json and tags_json not in ("[]", ""):
        parts.append(f"Tags: {tags_json[:120]}")
    body = (body_text or "").strip()[:900]
    if body:
        parts.append(body)
    return "\n".join(parts).strip()


def content_hash(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()[:16]


def get_local_embedder() -> Any | None:
    """Lazy-load fastembed multilingual ONNX model as a process-wide singleton."""
    global _LOCAL_EMBEDDER, _LOCAL_EMBEDDER_FAILED
    if os.getenv("EMAILBUDDY_DISABLE_LOCAL_EMBED", "").strip() in ("1", "true", "yes"):
        return None
    if _LOCAL_EMBEDDER is not None:
        return _LOCAL_EMBEDDER
    if _LOCAL_EMBEDDER_FAILED:
        return None
    with _EMBEDDER_LOCK:
        if _LOCAL_EMBEDDER is not None:
            return _LOCAL_EMBEDDER
        if _LOCAL_EMBEDDER_FAILED:
            return None
        try:
            from fastembed import TextEmbedding  # type: ignore

            _LOCAL_EMBEDDER = TextEmbedding(model_name=DEFAULT_LOCAL_EMBED_MODEL)
            return _LOCAL_EMBEDDER
        except Exception as exc:
            logger.warning("Local multilingual embedder unavailable, falling back to FTS5: %s", exc)
            _LOCAL_EMBEDDER_FAILED = True
            return None


def _fit_vector_dim(vec: list[float], target_dim: int) -> list[float]:
    """Fit an embedding vector to `target_dim` using MRL prefix truncation + L2 normalization.

    Modern embedding models (DashScope text-embedding-v4/v3, OpenAI text-embedding-3, BGE-M3)
    are trained with Matryoshka Representation Learning (MRL), so prefix truncation + L2
    renormalization preserves >99% cosine retrieval quality while keeping a single fixed
    `emails_vec` table compatible across all providers.
    """
    import math

    if len(vec) == target_dim:
        return vec
    if len(vec) > target_dim:
        sliced = vec[:target_dim]
        norm = math.sqrt(sum(x * x for x in sliced))
        return [x / norm for x in sliced] if norm > 1e-12 else sliced
    raise ValueError(f"Embedding dimension too small: expected >= {target_dim}, got {len(vec)}")


def build_cloud_embed_fn(
    *,
    base_url: str,
    api_key: str,
    model: str,
    dimensions: int = DEFAULT_EMBED_DIM,
    timeout: float = 25.0,
) -> EmbedFn:
    """Create an OpenAI-compatible embedding callable (supports DashScope text-embedding-v4, OpenAI, Ollama)."""
    from openai import OpenAI

    client = OpenAI(
        base_url=base_url.strip(),
        api_key=api_key.strip() or "ollama",
        timeout=timeout,
    )
    clean_model = model.strip()
    is_dashscope = "dashscope" in base_url.lower()
    # DashScope text-embedding-v4 supports discrete MRL dims {64,128,256,512,768,1024,1536,2048}
    req_dim = 512 if (is_dashscope and dimensions == 384) else dimensions

    def _embed(texts: list[str]) -> list[list[float]]:
        out: list[list[float]] = []
        # DashScope compatible-mode caps batch size at 10
        batch_size = 10
        for i in range(0, len(texts), batch_size):
            batch = [t[:2000] if t else " " for t in texts[i : i + batch_size]]
            try:
                resp = client.embeddings.create(
                    model=clean_model,
                    input=batch,
                    dimensions=req_dim,
                )
            except Exception:
                # Some Ollama/legacy providers reject the `dimensions` parameter
                resp = client.embeddings.create(model=clean_model, input=batch)
            for item in sorted(resp.data, key=lambda d: d.index):
                out.append(_fit_vector_dim(list(item.embedding), dimensions))
        return out

    return _embed


def test_embedding_connection(
    *,
    base_url: str,
    api_key: str,
    model: str,
    dimensions: int = DEFAULT_EMBED_DIM,
) -> tuple[bool, str]:
    """Verify an OpenAI-compatible embedding endpoint & confirm 384-dim output."""
    import time

    t0 = time.perf_counter()
    try:
        fn = build_cloud_embed_fn(
            base_url=base_url,
            api_key=api_key,
            model=model,
            dimensions=dimensions,
            timeout=15.0,
        )
        vecs = fn(["EmailBuddy 跨语言向量检索连通测试"])
        ms = int((time.perf_counter() - t0) * 1000)
        return True, f"向量模型连通成功（{model}，{len(vecs[0])} 维，耗时 {ms}ms）"
    except Exception as exc:
        return False, f"向量模型连接失败：{exc}"


def resolve_embed_config_from_conn(conn: sqlite3.Connection) -> tuple[EmbedFn | None, str]:
    """Resolve active embedding strategy from SQLite settings without loading local ONNX unless opted in.

    Priority:
      1. Configured cloud / Ollama Embedding API (0 MB extra local RAM)
      2. Opt-in local ONNX multilingual model (`embedding_use_local == 'true'`)
      3. None (graceful fallback to bilingual FTS5, 0 MB extra local RAM)
    """
    try:
        rows = conn.execute(
            """
            SELECT key, value FROM settings
            WHERE key IN (
                'embedding_base_url', 'embedding_api_key_encrypted',
                'embedding_model', 'embedding_use_local'
            )
            """
        ).fetchall()
        cfg = {r["key"]: r["value"] for r in rows}
    except sqlite3.OperationalError:
        cfg = {}

    base_url = (cfg.get("embedding_base_url") or "").strip()
    model = (cfg.get("embedding_model") or "").strip()
    enc_key = (cfg.get("embedding_api_key_encrypted") or "").strip()
    is_local_ollama = "localhost" in base_url or "127.0.0.1" in base_url
    if base_url and model and (enc_key or is_local_ollama):
        api_key = ""
        if enc_key:
            try:
                from app.db.crypto import get_cipher

                api_key = get_cipher().decrypt(enc_key)
            except Exception:
                api_key = ""
        if api_key or is_local_ollama:
            return (
                build_cloud_embed_fn(base_url=base_url, api_key=api_key, model=model),
                f"cloud:{model}",
            )

    if (cfg.get("embedding_use_local") or "false").lower() == "true":
        return None, DEFAULT_LOCAL_EMBED_MODEL

    return None, ""


def embed_texts(texts: list[str], *, embed_fn: EmbedFn | None = None) -> list[list[float]] | None:
    """Embed a batch of texts using injected embed_fn or local multilingual ONNX model."""
    if not texts:
        return []
    if embed_fn is not None:
        return embed_fn(texts)
    model = get_local_embedder()
    if model is None:
        return None
    try:
        return [vec.tolist() for vec in model.embed(texts)]
    except Exception as exc:
        logger.warning("Embedding failed: %s", exc)
        return None


def sync_email_vectors(
    conn: sqlite3.Connection,
    *,
    email_ids: list[int] | None = None,
    limit: int = 200,
    embed_fn: EmbedFn | None = None,
    model_name: str = DEFAULT_LOCAL_EMBED_MODEL,
) -> int:
    """Index or update vectors for new/changed emails. Returns count of indexed emails."""
    if not _HAS_SQLITE_VEC:
        return 0

    if email_ids is not None:
        if not email_ids:
            return 0
        placeholders = ",".join("?" for _ in email_ids)
        rows = conn.execute(
            f"""
            SELECT e.id, e.subject, e.sender_name, e.sender_email, e.body_text,
                   COALESCE(ea.summary, '') AS summary, COALESCE(ea.tags_json, '[]') AS tags_json,
                   vm.content_hash AS prev_hash, vm.model_name AS prev_model
            FROM emails e
            LEFT JOIN email_analyses ea ON ea.email_id = e.id
            LEFT JOIN email_vec_meta vm ON vm.email_id = e.id
            WHERE e.id IN ({placeholders})
            """,
            email_ids,
        ).fetchall()
    else:
        rows = conn.execute(
            """
            SELECT e.id, e.subject, e.sender_name, e.sender_email, e.body_text,
                   COALESCE(ea.summary, '') AS summary, COALESCE(ea.tags_json, '[]') AS tags_json,
                   vm.content_hash AS prev_hash, vm.model_name AS prev_model
            FROM emails e
            LEFT JOIN email_analyses ea ON ea.email_id = e.id
            LEFT JOIN email_vec_meta vm ON vm.email_id = e.id
            WHERE vm.email_id IS NULL OR vm.model_name != ?
            ORDER BY e.received_at DESC
            LIMIT ?
            """,
            (model_name, int(limit)),
        ).fetchall()

    to_embed: list[tuple[int, str, str]] = []
    for r in rows:
        text = build_email_embedding_text(
            subject=r["subject"],
            sender_name=r["sender_name"],
            sender_email=r["sender_email"],
            summary=r["summary"],
            body_text=r["body_text"],
            tags_json=r["tags_json"],
        )
        if not text:
            continue
        h = content_hash(text)
        if r["prev_hash"] == h and r["prev_model"] == model_name:
            continue
        to_embed.append((int(r["id"]), text, h))

    if not to_embed:
        return 0

    vectors = embed_texts([t[1] for t in to_embed], embed_fn=embed_fn)
    if not vectors or len(vectors) != len(to_embed):
        return 0

    from datetime import datetime, timezone

    now = datetime.now(timezone.utc).isoformat()
    indexed = 0
    for (eid, _text, h), vec in zip(to_embed, vectors):
        blob = serialize_f32(vec)
        try:
            conn.execute("DELETE FROM emails_vec WHERE email_id = ?", (eid,))
            conn.execute(
                "INSERT INTO emails_vec(email_id, embedding) VALUES (?, ?)",
                (eid, blob),
            )
            conn.execute(
                """
                INSERT INTO email_vec_meta(email_id, model_name, content_hash, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(email_id) DO UPDATE SET
                    model_name = excluded.model_name,
                    content_hash = excluded.content_hash,
                    updated_at = excluded.updated_at
                """,
                (eid, model_name, h, now),
            )
            indexed += 1
        except sqlite3.OperationalError as exc:
            logger.debug("Vector upsert skipped for email %s: %s", eid, exc)
            break
    return indexed


def vector_search_ids(
    conn: sqlite3.Connection,
    query: str,
    *,
    top_k: int = 30,
    embed_fn: EmbedFn | None = None,
) -> list[tuple[int, float]]:
    """Return [(email_id, cosine_distance), ...] ordered closest-first."""
    if not _HAS_SQLITE_VEC or not query.strip():
        return []
    vecs = embed_texts([query.strip()], embed_fn=embed_fn)
    if not vecs:
        return []
    q_blob = serialize_f32(vecs[0])
    try:
        rows = conn.execute(
            """
            SELECT email_id, distance
            FROM emails_vec
            WHERE embedding MATCH ? AND k = ?
            ORDER BY distance ASC
            """,
            (q_blob, int(top_k)),
        ).fetchall()
        return [(int(r["email_id"]), float(r["distance"])) for r in rows]
    except sqlite3.OperationalError as exc:
        logger.debug("vector_search_ids skipped: %s", exc)
        return []


def fuse_rrf(
    lexical_ids: list[int],
    semantic_ids: list[int],
    *,
    rrf_k: int = 60,
    lexical_weight: float = 1.0,
    semantic_weight: float = 1.0,
) -> list[tuple[int, float, str]]:
    """Reciprocal Rank Fusion merging lexical (FTS5) and semantic (vector) ranked ID lists.

    Returns [(email_id, fused_score, match_source)] sorted by fused_score DESC.
    match_source is one of: 'hybrid' | 'lexical' | 'semantic'.
    """
    scores: dict[int, float] = {}
    sources: dict[int, set[str]] = {}

    for rank, eid in enumerate(lexical_ids, start=1):
        scores[eid] = scores.get(eid, 0.0) + lexical_weight / (rrf_k + rank)
        sources.setdefault(eid, set()).add("lexical")

    for rank, eid in enumerate(semantic_ids, start=1):
        scores[eid] = scores.get(eid, 0.0) + semantic_weight / (rrf_k + rank)
        sources.setdefault(eid, set()).add("semantic")

    ranked = sorted(scores.items(), key=lambda kv: kv[1], reverse=True)
    out: list[tuple[int, float, str]] = []
    for eid, score in ranked:
        srcs = sources[eid]
        label = "hybrid" if len(srcs) == 2 else next(iter(srcs))
        out.append((eid, round(score, 6), label))
    return out
