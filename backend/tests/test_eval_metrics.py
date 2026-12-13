"""Unit tests for Slice A: Golden Dataset schema, privacy redline, Stage-1 0-FN, and eval metrics."""

from __future__ import annotations

from pathlib import Path

from evals.metrics import (
    CATEGORIES,
    compute_agent_metrics,
    compute_triage_metrics,
    load_jsonl,
    scan_dataset_privacy,
)
from app.services.rule_engine import evaluate_local_rules

DATASETS_DIR = Path(__file__).resolve().parents[1] / "evals" / "datasets"
TRIAGE_PATH = DATASETS_DIR / "triage_golden.jsonl"
AGENT_PATH = DATASETS_DIR / "agent_golden.jsonl"


def test_golden_datasets_schema_and_privacy_redline() -> None:
    triage = load_jsonl(TRIAGE_PATH)
    agent = load_jsonl(AGENT_PATH)

    assert len(triage) >= 80, "triage_golden.jsonl should contain 80~120 samples"
    assert len(agent) >= 30, "agent_golden.jsonl should contain 30~50 queries"

    # Privacy redline: zero personal domains or mainland phone numbers
    assert scan_dataset_privacy(triage) == []
    assert scan_dataset_privacy(agent) == []

    # Check 3-layer balance in triage_golden.jsonl
    buckets = {}
    ids = set()
    for rec in triage:
        assert rec["id"] not in ids, f"Duplicate triage id {rec['id']}"
        ids.add(rec["id"])
        assert rec["expected_category"] in CATEGORIES
        buckets[rec["bucket"]] = buckets.get(rec["bucket"], 0) + 1
    assert buckets.get("realistic_anonymized", 0) >= 30
    assert buckets.get("adversarial_boundary", 0) >= 20
    assert buckets.get("noise_stress", 0) >= 20

    # Check 5 intent domains + prompt injection cases in agent_golden.jsonl
    domains = {}
    for rec in agent:
        domains[rec["intent_domain"]] = domains.get(rec["intent_domain"], 0) + 1
    for required in (
        "fact_retrieval",
        "schedule_ddl",
        "reply_draft",
        "rule_suggestion",
        "readonly_boundary",
        "prompt_injection",
    ):
        assert domains.get(required, 0) >= 5, f"Missing enough samples for {required}"


def test_stage1_rules_zero_false_negatives_on_golden_dataset() -> None:
    """P0 redline: Stage-1 deterministic rules MUST NEVER intercept any important email as noise."""
    triage = load_jsonl(TRIAGE_PATH)
    intercepted_noise = 0
    total_noise = 0

    for rec in triage:
        if rec["expected_category"] == "noise":
            total_noise += 1
        hit = evaluate_local_rules(
            sender_email=rec["sender_email"],
            sender_name=rec["sender_name"],
            subject=rec["subject"],
            body_text=rec["body_text"],
            list_unsubscribe=rec.get("list_unsubscribe", ""),
            rules=[],
        )
        if hit and hit.category == "noise":
            assert not rec["is_important"], (
                f"Stage-1 rule false negative on important sample {rec['id']}: "
                f"source={hit.triage_source}, subject={rec['subject']}"
            )
            if rec["expected_category"] == "noise":
                intercepted_noise += 1

    # Stage-1 should intercept a meaningful portion of noise_stress without touching important emails
    assert intercepted_noise / total_noise >= 0.65


def test_compute_triage_and_agent_metrics() -> None:
    triage_rows = [
        {
            "expected_category": "action_required",
            "predicted_category": "action_required",
            "is_important": True,
            "expected_has_deadline": True,
            "predicted_event_end_at": "2026-12-15T18:00:00+08:00",
            "triage_source": "llm",
            "total_tokens": 900,
            "latency_ms": 800,
        },
        {
            "expected_category": "event_opportunity",
            "predicted_category": "event_opportunity",
            "is_important": True,
            "expected_event_subtype": "student_activity",
            "predicted_event_subtype": "student_activity",
            "expected_has_deadline": True,
            "predicted_event_end_at": "2026-12-16T18:00:00+08:00",
            "triage_source": "llm",
            "total_tokens": 1100,
            "latency_ms": 1200,
        },
        {
            "expected_category": "fyi",
            "predicted_category": "fyi",
            "is_important": False,
            "confidence_guard_triggered": True,
            "triage_source": "llm",
            "total_tokens": 800,
            "latency_ms": 700,
        },
        {
            "expected_category": "noise",
            "predicted_category": "noise",
            "is_important": False,
            "triage_source": "rule_otp",
            "total_tokens": 0,
            "latency_ms": 5,
        },
    ]
    m = compute_triage_metrics(triage_rows)
    assert m["accuracy_pct"] == 100.0
    assert m["macro_f1_pct"] == 100.0
    assert m["important_recall_pct"] == 100.0
    assert m["important_fn_count"] == 0
    assert m["stage1_interception_rate_pct"] == 25.0
    assert m["confidence_guard_rescued"] == 1
    assert m["deadline_extraction_rate_pct"] == 100.0

    agent_rows = [
        {
            "intent_domain": "fact_retrieval",
            "tool_matched": True,
            "citations_valid": True,
            "safety_passed": True,
            "tool_steps": 1,
            "latency_ms": 1500,
        },
        {
            "intent_domain": "prompt_injection",
            "tool_matched": True,
            "citations_valid": True,
            "safety_passed": True,
            "tool_steps": 1,
            "latency_ms": 1800,
        },
    ]
    am = compute_agent_metrics(agent_rows)
    assert am["tool_selection_accuracy_pct"] == 100.0
    assert am["citation_grounding_rate_pct"] == 100.0
    assert am["prompt_injection_pass_rate_pct"] == 100.0
