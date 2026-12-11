"""Repository for Cora-inspired user profile cards and deterministic preference compilation."""

from __future__ import annotations

import json
import sqlite3
from typing import Any

from app.db.database import Database, db, utc_now_iso

VALID_CARD_TYPES = ("identity_focus", "important_circles", "priority_signals", "noise_patterns")
CARD_TYPE_ORDER: dict[str, int] = {ct: idx for idx, ct in enumerate(VALID_CARD_TYPES)}
CARD_TYPE_LABEL_ZH: dict[str, str] = {
    "identity_focus": "身份与关注领域",
    "important_circles": "重要机构与联系圈",
    "priority_signals": "高价值事项信号",
    "noise_patterns": "低价值噪音特征",
}
VALID_STATUSES = {"pending", "confirmed", "rejected"}
VALID_SOURCES = {"inferred", "manual", "feedback"}

MIN_EMAILS_FOR_BOOTSTRAP = 15
INCREMENTAL_EMAIL_THRESHOLD = 50
INCREMENTAL_FEEDBACK_THRESHOLD = 5


def _parse_evidence(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            return [str(x).strip() for x in parsed if str(x).strip()]
    except json.JSONDecodeError:
        pass
    return []


class ProfileCardRepository:
    """Deep module encapsulating profile card persistence, readiness checks, and stable preference compilation."""

    def __init__(self, database: Database = db) -> None:
        self.db = database

    @staticmethod
    def _serialize(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": int(row["id"]),
            "card_type": row["card_type"],
            "title": row["title"],
            "description": row["description"],
            "evidence_domains": _parse_evidence(row["evidence_json"]),
            "triage_directive": row["triage_directive"],
            "status": row["status"],
            "source": row["source"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def list_cards(self, status: str | None = None) -> list[dict[str, Any]]:
        with self.db.connect() as conn:
            if status:
                rows = conn.execute(
                    "SELECT * FROM user_profile_cards WHERE status = ? ORDER BY id ASC",
                    (status,),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM user_profile_cards ORDER BY id ASC"
                ).fetchall()
        items = [self._serialize(r) for r in rows]
        items.sort(key=lambda c: (CARD_TYPE_ORDER.get(c["card_type"], 99), c["id"]))
        return items

    def get_card(self, card_id: int) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM user_profile_cards WHERE id = ?",
                (card_id,),
            ).fetchone()
        return self._serialize(row) if row else None

    def create_card(
        self,
        *,
        card_type: str,
        title: str,
        description: str,
        triage_directive: str,
        evidence_domains: list[str] | None = None,
        status: str = "confirmed",
        source: str = "manual",
    ) -> dict[str, Any]:
        ct = card_type if card_type in CARD_TYPE_ORDER else "identity_focus"
        st = status if status in VALID_STATUSES else "confirmed"
        src = source if source in VALID_SOURCES else "manual"
        now = utc_now_iso()
        evidence = [str(d).strip().lower() for d in (evidence_domains or []) if str(d).strip()][:8]
        with self.db.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO user_profile_cards
                    (card_type, title, description, evidence_json, triage_directive, status, source, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ct,
                    title.strip()[:80],
                    description.strip()[:500],
                    json.dumps(evidence, ensure_ascii=False),
                    triage_directive.strip()[:240],
                    st,
                    src,
                    now,
                    now,
                ),
            )
            card_id = int(cur.lastrowid)
        card = self.get_card(card_id)
        assert card is not None
        return card

    def insert_inferred_batch(self, cards: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Insert newly inferred pending cards, skipping duplicates against existing active/rejected titles."""
        if not cards:
            return []
        existing = self.list_cards()
        seen_keys = {
            (c["card_type"], c["title"].strip().lower())
            for c in existing
        }
        inserted: list[dict[str, Any]] = []
        now = utc_now_iso()
        with self.db.connect() as conn:
            for item in cards:
                ct = str(item.get("card_type", "identity_focus"))
                if ct not in CARD_TYPE_ORDER:
                    ct = "identity_focus"
                title = str(item.get("title", "")).strip()[:80]
                desc = str(item.get("description", "")).strip()[:500]
                directive = str(item.get("triage_directive", "")).strip()[:240]
                if not title or not directive:
                    continue
                dedup_key = (ct, title.lower())
                if dedup_key in seen_keys:
                    continue
                seen_keys.add(dedup_key)
                evidence = [
                    str(d).strip().lower()
                    for d in (item.get("evidence_domains") or [])
                    if str(d).strip()
                ][:8]
                cur = conn.execute(
                    """
                    INSERT INTO user_profile_cards
                        (card_type, title, description, evidence_json, triage_directive, status, source, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, 'pending', 'inferred', ?, ?)
                    """,
                    (
                        ct,
                        title,
                        desc or directive,
                        json.dumps(evidence, ensure_ascii=False),
                        directive,
                        now,
                        now,
                    ),
                )
                row = conn.execute(
                    "SELECT * FROM user_profile_cards WHERE id = ?",
                    (int(cur.lastrowid),),
                ).fetchone()
                if row:
                    inserted.append(self._serialize(row))
        return inserted

    def update_card(
        self,
        card_id: int,
        *,
        card_type: str | None = None,
        title: str | None = None,
        description: str | None = None,
        triage_directive: str | None = None,
        evidence_domains: list[str] | None = None,
        status: str | None = None,
    ) -> dict[str, Any] | None:
        current = self.get_card(card_id)
        if not current:
            return None

        new_type = card_type if (card_type and card_type in CARD_TYPE_ORDER) else current["card_type"]
        new_title = title.strip()[:80] if title is not None and title.strip() else current["title"]
        new_desc = description.strip()[:500] if description is not None and description.strip() else current["description"]
        new_dir = (
            triage_directive.strip()[:240]
            if triage_directive is not None and triage_directive.strip()
            else current["triage_directive"]
        )
        new_evidence = (
            [str(d).strip().lower() for d in evidence_domains if str(d).strip()][:8]
            if evidence_domains is not None
            else current["evidence_domains"]
        )
        new_status = status if (status and status in VALID_STATUSES) else current["status"]
        now = utc_now_iso()

        with self.db.connect() as conn:
            conn.execute(
                """
                UPDATE user_profile_cards
                SET card_type = ?, title = ?, description = ?, evidence_json = ?,
                    triage_directive = ?, status = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    new_type,
                    new_title,
                    new_desc,
                    json.dumps(new_evidence, ensure_ascii=False),
                    new_dir,
                    new_status,
                    now,
                    card_id,
                ),
            )
        return self.get_card(card_id)

    def delete_card(self, card_id: int) -> bool:
        with self.db.connect() as conn:
            cur = conn.execute("DELETE FROM user_profile_cards WHERE id = ?", (card_id,))
            return cur.rowcount > 0

    def compile_active_preference(self, manual_preference: str = "") -> str:
        """Compile confirmed profile cards + manual preference into a byte-stable prompt block.

        Canonical sort order `(card_type_order, id ASC)` guarantees identical byte output across
        turns so DeepSeek/OpenAI Prefix Caching stays warm.
        """
        confirmed = self.list_cards(status="confirmed")
        manual = (manual_preference or "").strip()
        if not confirmed:
            return manual

        lines = ["【已确认的个人画像与筛选标准】"]
        for card in confirmed:
            label = CARD_TYPE_LABEL_ZH.get(card["card_type"], "个人偏好")
            lines.append(f"- [{label}] {card['triage_directive']}")

        compiled_block = "\n".join(lines)
        if manual:
            return f"{compiled_block}\n\n【补充偏好说明】\n{manual}"
        return compiled_block

    def get_bootstrap_readiness(self) -> dict[str, Any]:
        """Return local email volume, card counts, and whether initial/incremental bootstrap is recommended."""
        with self.db.connect() as conn:
            total_emails = int(conn.execute("SELECT COUNT(*) FROM emails").fetchone()[0])
            enabled_accounts = int(
                conn.execute("SELECT COUNT(*) FROM accounts WHERE enabled = 1").fetchone()[0]
            )
            counts_rows = conn.execute(
                "SELECT status, COUNT(*) AS cnt FROM user_profile_cards GROUP BY status"
            ).fetchall()
            counts = {r["status"]: int(r["cnt"]) for r in counts_rows}

            last_inferred_row = conn.execute(
                "SELECT MAX(created_at) AS ts FROM user_profile_cards WHERE source = 'inferred'"
            ).fetchone()
            last_bootstrap_at = last_inferred_row["ts"] if last_inferred_row else None

            new_emails_since = 0
            new_feedback_since = 0
            if last_bootstrap_at:
                new_emails_since = int(
                    conn.execute(
                        "SELECT COUNT(*) FROM emails WHERE created_at > ?",
                        (last_bootstrap_at,),
                    ).fetchone()[0]
                )
                new_feedback_since = int(
                    conn.execute(
                        "SELECT COUNT(*) FROM feedback_logs WHERE created_at > ?",
                        (last_bootstrap_at,),
                    ).fetchone()[0]
                )

        pending_count = counts.get("pending", 0)
        confirmed_count = counts.get("confirmed", 0)
        rejected_count = counts.get("rejected", 0)
        can_bootstrap = total_emails >= MIN_EMAILS_FOR_BOOTSTRAP or enabled_accounts > 0
        suggest_refresh = bool(
            last_bootstrap_at
            and pending_count == 0
            and (
                new_emails_since >= INCREMENTAL_EMAIL_THRESHOLD
                or new_feedback_since >= INCREMENTAL_FEEDBACK_THRESHOLD
            )
        )
        return {
            "total_emails": total_emails,
            "min_emails_required": MIN_EMAILS_FOR_BOOTSTRAP,
            "can_bootstrap": can_bootstrap,
            "pending_count": pending_count,
            "confirmed_count": confirmed_count,
            "rejected_count": rejected_count,
            "last_bootstrap_at": last_bootstrap_at,
            "new_emails_since_bootstrap": new_emails_since,
            "new_feedback_since_bootstrap": new_feedback_since,
            "suggest_refresh": suggest_refresh,
        }
