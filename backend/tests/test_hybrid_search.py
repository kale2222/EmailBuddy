"""Unit tests for Shortwave-style Hybrid Bilingual Search (FTS5 + sqlite-vec + RRF)."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from app.db.crypto import SecretCipher
from app.db.database import Database
from app.db.fts_tokenizer import build_fts_multi_match_query, tokenize_for_fts
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.agent_repo import AgentRepository
from app.db.repositories.email_repo import EmailRepository
from app.db.vector_store import DEFAULT_EMBED_DIM, fuse_rrf
from app.providers.base import RawEmail


def _fake_bilingual_embed(texts: list[str]) -> list[list[float]]:
    """Deterministic 384-dim semantic stub mapping bilingual concepts to orthogonal axes."""
    out: list[list[float]] = []
    for t in texts:
        low = t.lower()
        vec = [0.0] * DEFAULT_EMBED_DIM
        if any(k in low for k in ("housing", "dormitory", "住宿", "宿舍")):
            vec[0] = 1.0
        if any(k in low for k in ("reimbursement", "expense", "invoice", "报销", "打款", "发票")):
            vec[1] = 1.0
        if any(k in low for k in ("interview", "zoom", "面试", "hr")):
            vec[2] = 1.0
        if any(k in low for k in ("shinkansen", "tokyo", "hotel", "东京", "出差", "机票")):
            vec[3] = 1.0
        if sum(vec) == 0.0:
            vec[10] = 1.0
        out.append(vec)
    return out


def test_rrf_fusion_boosts_items_matching_both_lexical_and_semantic() -> None:
    fused = fuse_rrf(lexical_ids=[10, 20, 30], semantic_ids=[20, 40, 10], rrf_k=60)
    ids = [eid for eid, _score, _src in fused]
    sources = {eid: src for eid, _score, src in fused}
    assert set(ids[:2]) == {10, 20}
    assert sources[10] == "hybrid"
    assert sources[20] == "hybrid"
    assert sources[30] == "lexical"
    assert sources[40] == "semantic"


def test_english_stemming_and_multi_query_fts_expression() -> None:
    toks = tokenize_for_fts("Housing Applications Submitted", for_query=False)
    assert "applications" in toks
    assert "applic" in toks  # Snowball stem matches both "application" and "applications"
    expr = build_fts_multi_match_query(["住宿 申请", "housing application"])
    assert " OR " in expr
    assert "housing" in expr


def test_hybrid_search_cross_lingual_exact_id_and_sender_filter(tmp_path: Path) -> None:
    database = Database(tmp_path / "hybrid.db")
    database.init()
    cipher = SecretCipher(tmp_path / "secret.key")
    acc = AccountRepository(database).create(
        name="Campus Mail",
        email="student@example.edu.cn",
        imap_host="imap.example.edu.cn",
        imap_port=993,
        use_ssl=True,
        encrypted_password=cipher.encrypt("pw"),
    )
    email_repo = EmailRepository(database)
    now = datetime.now(timezone.utc)
    email_repo.insert_batch(
        acc["id"],
        [
            RawEmail(
                uid="h1",
                message_id="<h1@example.edu.cn>",
                subject="Housing Application Approved for Fall Term",
                sender_name="Residential Life",
                sender_email="housing@example.edu.cn",
                received_at=now,
                snippet="Your dormitory room assignment is confirmed.",
                body_text="Congratulations! Your dormitory room assignment is confirmed for Building 3.",
                body_html="",
            ),
            RawEmail(
                uid="h2",
                message_id="<h2@example.edu.cn>",
                subject="财务处报销打款通知",
                sender_name="财务处",
                sender_email="finance@example.edu.cn",
                received_at=now,
                snippet="您的差旅费报销已打款至银行卡。",
                body_text="您的差旅费报销款项 1200 元已打款至尾号 8899 银行卡。",
                body_html="",
            ),
            RawEmail(
                uid="h3",
                message_id="<h3@example.edu.cn>",
                subject="Order Confirmation INV-9982",
                sender_name="Cloud Billing",
                sender_email="billing@cloud.example.com",
                received_at=now,
                snippet="Receipt for order INV-9982.",
                body_text="Thank you for your payment. Reference code: INV-9982.",
                body_html="",
            ),
        ],
    )

    agent_repo = AgentRepository(database)

    # 1. Cross-lingual CN query -> pure EN email (impossible for single-query FTS5 alone!)
    old_fts_only = agent_repo.search_emails_compact(
        query="住宿申请通过了吗",
        days=30,
        use_vector=False,
    )
    assert len(old_fts_only) == 0

    new_hybrid = agent_repo.search_emails_compact(
        query="住宿申请通过了吗",
        days=30,
        use_vector=True,
        embed_fn=_fake_bilingual_embed,
    )
    assert len(new_hybrid) >= 1
    assert new_hybrid[0]["subject"] == "Housing Application Approved for Fall Term"
    assert new_hybrid[0]["match_source"] == "semantic"

    # 2. Cross-lingual EN query -> pure CN email
    en_to_cn = agent_repo.search_emails_compact(
        query="reimbursement status",
        days=30,
        use_vector=True,
        embed_fn=_fake_bilingual_embed,
    )
    assert len(en_to_cn) >= 1
    assert en_to_cn[0]["subject"] == "财务处报销打款通知"

    # 3. Exact alphanumeric ID query (BM25 / lexical path locks onto INV-9982)
    exact_hits = agent_repo.search_emails_compact(
        query="INV-9982",
        days=30,
        use_vector=True,
        embed_fn=_fake_bilingual_embed,
    )
    assert len(exact_hits) >= 1
    assert exact_hits[0]["subject"] == "Order Confirmation INV-9982"

    # 4. Hard metadata filter (sender) restricts both lexical & vector paths
    filtered = agent_repo.search_emails_compact(
        query="住宿",
        sender="finance@example.edu.cn",
        days=30,
        use_vector=True,
        embed_fn=_fake_bilingual_embed,
    )
    assert all("finance@example.edu.cn" in r["sender_email"] for r in filtered)
