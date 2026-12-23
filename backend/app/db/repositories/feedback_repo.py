"""Repository for user category correction feedback logs (AI PM Badcase dataset)."""

from __future__ import annotations

from typing import Any

from app.db.database import Database, db, utc_now_iso


class FeedbackRepository:
    def __init__(self, database: Database = db) -> None:
        self.db = database

    def log_correction(
        self,
        *,
        email_id: int,
        original_category: str | None,
        corrected_category: str,
        model_used: str = "",
        prompt_version: str = "",
        note: str = "",
    ) -> int:
        with self.db.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO feedback_logs (
                    email_id, original_category, corrected_category,
                    model_used, prompt_version, note, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    email_id,
                    original_category,
                    corrected_category,
                    model_used,
                    prompt_version,
                    note.strip(),
                    utc_now_iso(),
                ),
            )
            return int(cur.lastrowid)

    def suggest_sender_rule(
        self,
        sender_email: str,
        corrected_category: str,
        existing_rules: list[dict[str, Any]],
        threshold: int = 2,
    ) -> dict[str, Any] | None:
        """Progressive rule hint: after >= threshold corrections of one sender to the same
        target category, suggest a block (noise) / vip (action_required) rule — unless an
        existing rule of that type already covers the sender."""
        sender = (sender_email or "").strip().lower()
        if not sender or corrected_category not in ("noise", "action_required"):
            return None
        rule_type = "block" if corrected_category == "noise" else "vip"

        for r in existing_rules:
            if r.get("rule_type") != rule_type:
                continue
            target = str(r.get("match_value") or "").strip().lower()
            if not target:
                continue
            if target.startswith("@"):
                if sender.endswith(target):
                    return None
            elif sender == target or sender.endswith(f"@{target}"):
                return None

        with self.db.connect() as conn:
            row = conn.execute(
                """
                SELECT COUNT(*) AS cnt
                FROM feedback_logs f
                JOIN emails e ON e.id = f.email_id
                WHERE lower(e.sender_email) = lower(?) AND f.corrected_category = ?
                """,
                (sender, corrected_category),
            ).fetchone()
        count = int(row["cnt"]) if row else 0
        if count < threshold:
            return None

        if rule_type == "block":
            reason = f"该发件人已有 {count} 封邮件被手动纠正为噪音，建议添加屏蔽规则（0 Token 拦截）"
        else:
            reason = f"该发件人已有 {count} 封邮件被手动纠正为待办，建议添加 VIP 规则保底"
        return {
            "rule_type": rule_type,
            "match_value": sender,
            "count": count,
            "reason": reason,
        }

    def summary(self) -> dict[str, Any]:
        with self.db.connect() as conn:
            total = conn.execute("SELECT COUNT(*) FROM feedback_logs").fetchone()[0]
            pairs = conn.execute(
                """
                SELECT COALESCE(original_category, 'none') AS from_cat,
                       corrected_category AS to_cat,
                       COUNT(*) AS cnt
                FROM feedback_logs
                GROUP BY from_cat, to_cat
                ORDER BY cnt DESC
                """
            ).fetchall()
            recent = conn.execute(
                """
                SELECT f.id, f.email_id, f.original_category, f.corrected_category,
                       f.prompt_version, f.created_at, e.subject, a.name AS account_name
                FROM feedback_logs f
                JOIN emails e ON e.id = f.email_id
                JOIN accounts a ON a.id = e.account_id
                ORDER BY f.created_at DESC
                LIMIT 20
                """
            ).fetchall()

        return {
            "total_corrections": total,
            "confusion_pairs": [dict(r) for r in pairs],
            "recent": [dict(r) for r in recent],
        }
