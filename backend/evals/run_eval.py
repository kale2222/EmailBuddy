"""Anonymized offline evaluation script for EmailBuddy AI PM closed-loop metrics.

Usage:
    cd backend && uv run python evals/run_eval.py

Never prints raw personal email bodies, subjects, or addresses — only aggregate
accuracy, recall, interception rate, and token cost metrics.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.db.database import db
from app.db.repositories.email_repo import EmailRepository
from app.db.repositories.feedback_repo import FeedbackRepository
from app.db.repositories.rule_repo import RuleRepository
from app.services.rule_engine import evaluate_local_rules


def main() -> None:
    db.init()
    email_repo = EmailRepository(db)
    fb_repo = FeedbackRepository(db)
    rules = RuleRepository(db).list_all()

    stats = email_repo.get_triage_stats()
    fb = fb_repo.summary()

    # Simulate Stage-1 local rule coverage on existing emails in DB
    with db.connect() as conn:
        rows = conn.execute(
            """
            SELECT e.id, e.sender_email, e.sender_name, e.subject, e.body_text,
                   e.list_unsubscribe, ea.category AS llm_cat
            FROM emails e
            LEFT JOIN email_analyses ea ON ea.email_id = e.id
            """
        ).fetchall()

    total = len(rows)
    stage1_hits = 0
    stage1_by_source: dict[str, int] = {}
    potential_fn = 0  # Rule marked noise, but LLM thought action_required / event_opportunity

    for r in rows:
        hit = evaluate_local_rules(
            sender_email=r["sender_email"],
            sender_name=r["sender_name"],
            subject=r["subject"],
            body_text=r["body_text"],
            list_unsubscribe=r["list_unsubscribe"] or "",
            rules=rules,
        )
        if hit:
            stage1_hits += 1
            stage1_by_source[hit.triage_source] = stage1_by_source.get(hit.triage_source, 0) + 1
            if hit.category == "noise" and r["llm_cat"] in ("action_required", "event_opportunity"):
                potential_fn += 1

    sim_rate = round((stage1_hits / total) * 100, 1) if total else 0.0
    print("=== EmailBuddy Anonymized Eval Report ===")
    print(json.dumps({
        "total_emails_in_db": total,
        "triage_stats": stats,
        "feedback_total_corrections": fb["total_corrections"],
        "feedback_confusion_pairs": fb["confusion_pairs"],
        "stage1_rule_simulation": {
            "intercepted_count": stage1_hits,
            "interception_rate_pct": sim_rate,
            "by_source": stage1_by_source,
            "potential_false_negatives_vs_llm": potential_fn,
        },
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
