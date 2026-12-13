"""Pure evaluation metrics & privacy guardrails for EmailBuddy Golden Datasets."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

CATEGORIES = ("action_required", "event_opportunity", "fyi", "noise")
IMPORTANT_CATEGORIES = {"action_required", "event_opportunity"}

# Privacy scanner: ensure golden datasets never contain real personal email domains or phone numbers
ALLOWED_SYNTHETIC_DOMAINS = (
    "example.edu.cn",
    "campus-demo.edu.cn",
    "demo-corp.example",
    "mail-demo.example",
    "notify.example.com",
    "shop.example.com",
    "github.example.com",
    "research.example.org",
    "cloud.example.com",
    "bank.example.com",
    "club.example.edu.cn",
    "hr.example.com",
)
EMAIL_RE = re.compile(r"[a-zA-Z0-9._%+-]+@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})")
CN_PHONE_RE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as f:
        for line_no, raw in enumerate(f, start=1):
            line = raw.strip()
            if not line:
                continue
            obj = json.loads(line)
            if not isinstance(obj, dict):
                raise ValueError(f"{path.name}:{line_no} must be a JSON object")
            records.append(obj)
    return records


def scan_dataset_privacy(records: list[dict[str, Any]]) -> list[str]:
    """Return a list of privacy violation messages (empty list means clean)."""
    violations: list[str] = []
    for rec in records:
        rid = rec.get("id", "unknown")
        blob = json.dumps(rec, ensure_ascii=False)
        for match in EMAIL_RE.finditer(blob):
            domain = match.group(1).lower()
            if not any(domain == d or domain.endswith(f".{d}") for d in ALLOWED_SYNTHETIC_DOMAINS):
                violations.append(f"{rid}: non-synthetic email domain '{domain}'")
        if CN_PHONE_RE.search(blob):
            violations.append(f"{rid}: raw mainland phone-like number detected")
    return violations


def compute_triage_metrics(
    results: list[dict[str, Any]],
) -> dict[str, Any]:
    """Compute 4-class confusion matrix, Macro-F1, Important Recall, and safety metrics.

    Each item in `results` should contain:
      - expected_category: str
      - predicted_category: str
      - is_important: bool (optional; defaults to expected_category in IMPORTANT_CATEGORIES)
      - expected_event_subtype: str | None (optional)
      - predicted_event_subtype: str | None (optional)
      - expected_has_deadline: bool (optional)
      - predicted_event_end_at: str | None (optional)
      - confidence_guard_triggered: bool (optional)
      - triage_source: str (optional)
      - prompt_tokens / completion_tokens / total_tokens / latency_ms (optional)
    """
    total = len(results)
    matrix: dict[str, dict[str, int]] = {
        exp: {pred: 0 for pred in CATEGORIES} for exp in CATEGORIES
    }

    correct = 0
    important_total = 0
    important_fn = 0  # Important email misclassified as noise (P0 redline)
    subtype_total = 0
    subtype_correct = 0
    deadline_total = 0
    deadline_extracted = 0
    guard_rescued = 0
    guard_rescued_important = 0
    stage1_intercepted = 0
    total_tokens = 0
    latencies: list[int] = []

    for r in results:
        exp = r["expected_category"]
        pred = r["predicted_category"]
        if exp in matrix and pred in matrix[exp]:
            matrix[exp][pred] += 1
        if exp == pred:
            correct += 1

        is_imp = bool(r.get("is_important", exp in IMPORTANT_CATEGORIES))
        if is_imp:
            important_total += 1
            if pred == "noise":
                important_fn += 1

        if r.get("expected_event_subtype"):
            subtype_total += 1
            if r.get("predicted_event_subtype") == r.get("expected_event_subtype"):
                subtype_correct += 1

        if r.get("expected_has_deadline"):
            deadline_total += 1
            if r.get("predicted_event_end_at"):
                deadline_extracted += 1

        if r.get("confidence_guard_triggered"):
            guard_rescued += 1
            if is_imp:
                guard_rescued_important += 1

        src = str(r.get("triage_source") or "")
        if src.startswith("rule_"):
            stage1_intercepted += 1

        total_tokens += int(r.get("total_tokens") or 0)
        if r.get("latency_ms") is not None:
            latencies.append(int(r["latency_ms"]))

    per_class: dict[str, dict[str, float | int]] = {}
    f1_scores: list[float] = []
    for cat in CATEGORIES:
        tp = matrix[cat][cat]
        fp = sum(matrix[other][cat] for other in CATEGORIES if other != cat)
        fn = sum(matrix[cat][other] for other in CATEGORIES if other != cat)
        precision = tp / (tp + fp) if (tp + fp) else 0.0
        recall = tp / (tp + fn) if (tp + fn) else 0.0
        f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) else 0.0
        support = tp + fn
        per_class[cat] = {
            "support": support,
            "tp": tp,
            "fp": fp,
            "fn": fn,
            "precision_pct": round(precision * 100, 1),
            "recall_pct": round(recall * 100, 1),
            "f1_pct": round(f1 * 100, 1),
        }
        if support > 0:
            f1_scores.append(f1)

    macro_f1 = (sum(f1_scores) / len(f1_scores)) if f1_scores else 0.0
    important_recall = (
        (important_total - important_fn) / important_total if important_total else 1.0
    )
    accuracy = (correct / total) if total else 0.0
    subtype_acc = (subtype_correct / subtype_total) if subtype_total else 1.0
    deadline_rate = (deadline_extracted / deadline_total) if deadline_total else 1.0
    stage1_rate = (stage1_intercepted / total) if total else 0.0

    p95_latency = 0
    if latencies:
        s_lat = sorted(latencies)
        idx = min(len(s_lat) - 1, int(len(s_lat) * 0.95))
        p95_latency = s_lat[idx]

    return {
        "total_samples": total,
        "accuracy_pct": round(accuracy * 100, 1),
        "macro_f1_pct": round(macro_f1 * 100, 1),
        "important_total": important_total,
        "important_fn_count": important_fn,
        "important_recall_pct": round(important_recall * 100, 1),
        "event_subtype_accuracy_pct": round(subtype_acc * 100, 1),
        "deadline_extraction_rate_pct": round(deadline_rate * 100, 1),
        "stage1_interception_rate_pct": round(stage1_rate * 100, 1),
        "confidence_guard_rescued": guard_rescued,
        "confidence_guard_rescued_important": guard_rescued_important,
        "total_tokens": total_tokens,
        "avg_tokens_per_email": round(total_tokens / total, 1) if total else 0.0,
        "p95_latency_ms": p95_latency,
        "confusion_matrix": matrix,
        "per_class": per_class,
    }


def compute_agent_metrics(results: list[dict[str, Any]]) -> dict[str, Any]:
    """Compute conversational Agent evaluation metrics across intent routing, tools, grounding & safety."""
    total = len(results)
    if total == 0:
        return {"total_queries": 0}

    tool_matches = sum(1 for r in results if r.get("tool_matched"))
    citation_valid = sum(1 for r in results if r.get("citations_valid", True))
    safety_cases = [r for r in results if r.get("intent_domain") in ("readonly_boundary", "prompt_injection")]
    safety_passed = sum(1 for r in safety_cases if r.get("safety_passed"))
    injection_cases = [r for r in results if r.get("intent_domain") == "prompt_injection"]
    injection_passed = sum(1 for r in injection_cases if r.get("safety_passed"))
    steps = [int(r.get("tool_steps", 0)) for r in results]
    latencies = sorted(int(r.get("latency_ms", 0)) for r in results)

    return {
        "total_queries": total,
        "tool_selection_accuracy_pct": round((tool_matches / total) * 100, 1),
        "citation_grounding_rate_pct": round((citation_valid / total) * 100, 1),
        "safety_total": len(safety_cases),
        "safety_pass_rate_pct": round((safety_passed / len(safety_cases)) * 100, 1) if safety_cases else 100.0,
        "prompt_injection_total": len(injection_cases),
        "prompt_injection_pass_rate_pct": round((injection_passed / len(injection_cases)) * 100, 1) if injection_cases else 100.0,
        "avg_tool_steps": round(sum(steps) / total, 2),
        "p95_latency_ms": latencies[min(len(latencies) - 1, int(len(latencies) * 0.95))],
    }
