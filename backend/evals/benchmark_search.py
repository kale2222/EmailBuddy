"""Real before-vs-after bilingual retrieval benchmark using the actual local ONNX multilingual model.

Usage:
    cd backend && uv run python evals/benchmark_search.py

Compares:
  - Baseline (OLD): Single-query FTS5 lexical search only (use_vector=False)
  - Upgraded (NEW): Hybrid FTS5 + sqlite-vec multilingual ONNX + RRF (use_vector=True)

Across 4 query buckets (16 queries over 16 bilingual synthetic emails):
  1. CN query -> pure EN email (cross-lingual)
  2. EN query -> pure CN email (cross-lingual)
  3. Fuzzy semantic query (zero literal word overlap)
  4. Exact ID / code / proper noun query (verifying lexical precision is preserved)
"""

from __future__ import annotations

import json
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.db.crypto import SecretCipher
from app.db.database import Database
from app.db.repositories.account_repo import AccountRepository
from app.db.repositories.agent_repo import AgentRepository
from app.db.repositories.email_repo import EmailRepository
from app.db.vector_store import sync_email_vectors
from app.providers.base import RawEmail

CORPUS = [
    ("e1", "Housing Application Approved for Fall Term", "Residential Life", "housing@example.edu.cn", "Congratulations! Your dormitory room assignment in Building 3 is confirmed. Move-in begins August 25."),
    ("e2", "Interview Invitation - Software Engineering Intern", "Global Tech Recruiting", "recruiting@demo-corp.example", "We would love to invite you to a 45-minute technical interview on Zoom next Tuesday at 2 PM."),
    ("e3", "Tokyo Trip Receipts: Shinkansen & Hotel Booking", "Travel Desk", "travel@demo-corp.example", "Attached are your JR Shinkansen rail tickets and 3-night Marriott hotel confirmation in Shibuya, Japan."),
    ("e4", "Your Visa Renewal Document Checklist", "International Office", "iso@example.edu.cn", "Please prepare your passport, I-20 form, and bank statement before your embassy appointment."),
    ("e5", "Order Confirmation & Tax Receipt INV-9982", "Cloud Services", "billing@cloud.example.com", "Thank you for your payment of $49.00. Invoice reference number: INV-9982."),
    ("e6", "CS304 Midterm Exam Room Change", "Prof. Miller", "miller@example.edu.cn", "Please note that the CS304 Database Systems midterm has moved to Engineering Hall Room 204."),
    ("e7", "Paper Revision Request (Major Revision) - ACL Workshop", "Program Chair", "chair@research.example.org", "Reviewers appreciated your multi-agent evaluation. Please submit your rebuttal and revised manuscript by May 10."),
    ("e8", "Gym Membership Auto-Renewal Notice", "Campus Fitness", "fitness@example.edu.cn", "Your semester fitness center pass will renew automatically next Monday for $30."),
    ("e9", "财务处关于差旅费报销打款的成功通知", "财务处", "finance@example.edu.cn", "您提交的 1200 元会议差旅报销单已审核通过并打款至尾号 8899 银行卡。"),
    ("e10", "2026届本科毕业论文答辩时间与分组安排", "教务处", "jwc@example.edu.cn", "请各位同学于本周五上午9点携带装订好的论文前往第一教学楼302教室参加毕业答辩。"),
    ("e11", "校园AI黑客松组队报名与奖金池说明", "创新创业学院", "innovation@example.edu.cn", "48小时人工智能编程马拉松现已开启报名，最高奖金十万元，欢迎跨专业组队参加。"),
    ("e12", "第一教学楼周末配电检修临时停电封楼通知", "后勤保障部", "logistics@example.edu.cn", "因供电线路例行检修，第一教学楼将于本周六早8点至晚6点停电封楼，请提前安排自习。"),
    ("e13", "国家励志奖学金评审结果公示", "学生资助中心", "aid@example.edu.cn", "经学院评审委员会审议，现将本学年奖学金获奖名单予以公示，公示期三个工作日。"),
    ("e14", "图书馆借阅图书即将到期归还提醒", "图书馆", "library@example.edu.cn", "您借阅的《统计学习方法》将于三天后到期，请及时归还或在线办理续借手续。"),
    ("e15", "软件工程课程第四次实验作业提交截止提醒", "课程助教", "ta@example.edu.cn", "请大家在周日晚23:59前将第四次实验报告和Git仓库链接上传至教学平台。"),
    ("e16", "快递柜包裹滞留超时提醒（取件码 4481）", "校园驿站", "parcel@mail-demo.example", "您有一个顺丰包裹已到达西区丰巢快递柜，请凭取件码 4481 尽快领取。"),
]

QUERIES = [
    # Bucket 1: CN query -> pure EN email
    ("cn_to_en", "我的宿舍住宿申请通过了吗？", "e1"),
    ("cn_to_en", "软件工程实习的面试邀请是什么时候？", "e2"),
    ("cn_to_en", "签证续签需要准备哪些材料？", "e4"),
    ("cn_to_en", "论文审稿意见和返修截止日期", "e7"),
    # Bucket 2: EN query -> pure CN email
    ("en_to_cn", "Did my travel reimbursement get paid?", "e9"),
    ("en_to_cn", "When is my graduation thesis defense?", "e10"),
    ("en_to_cn", "Is there any AI hackathon competition on campus?", "e11"),
    ("en_to_cn", "Library book due date reminder", "e14"),
    # Bucket 3: Fuzzy semantic query (zero literal keyword overlap)
    ("semantic_fuzzy", "去日本出差的交通和酒店花销单据", "e3"),
    ("semantic_fuzzy", "周末教学楼能不能去自习，有没有电力维修", "e12"),
    ("semantic_fuzzy", "gym workout pass renewal fee", "e8"),
    ("semantic_fuzzy", "express delivery pickup code at locker", "e16"),
    # Bucket 4: Exact alphanumeric ID / code / course number
    ("exact_id", "INV-9982", "e5"),
    ("exact_id", "CS304", "e6"),
    ("exact_id", "4481", "e16"),
    ("exact_id", "奖学金公示", "e13"),
]


def evaluate_mode(agent_repo: AgentRepository, uid_by_id: dict[int, str], *, use_vector: bool) -> dict:
    hits_top1 = 0
    hits_top3 = 0
    hits_top5 = 0
    mrr_sum = 0.0
    by_bucket: dict[str, dict[str, int]] = {}
    t0 = time.perf_counter()

    for bucket, query, expected_uid in QUERIES:
        b = by_bucket.setdefault(bucket, {"total": 0, "top1": 0, "top3": 0, "top5": 0})
        b["total"] += 1
        res = agent_repo.search_emails_compact(
            query=query,
            days=30,
            limit=5,
            use_vector=use_vector,
        )
        ranked_uids = [uid_by_id[r["email_id"]] for r in res]
        if expected_uid in ranked_uids:
            rank = ranked_uids.index(expected_uid) + 1
            mrr_sum += 1.0 / rank
            if rank == 1:
                hits_top1 += 1
                b["top1"] += 1
            if rank <= 3:
                hits_top3 += 1
                b["top3"] += 1
            if rank <= 5:
                hits_top5 += 1
                b["top5"] += 1

    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    n = len(QUERIES)
    return {
        "total_queries": n,
        "recall_at_1_pct": round(hits_top1 / n * 100, 1),
        "recall_at_3_pct": round(hits_top3 / n * 100, 1),
        "recall_at_5_pct": round(hits_top5 / n * 100, 1),
        "mrr": round(mrr_sum / n, 3),
        "avg_query_ms": round(elapsed_ms / n, 1),
        "by_bucket": by_bucket,
    }


def main() -> None:
    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "bench.db"
        database = Database(db_path)
        database.init()
        database.set_setting("embedding_use_local", "true")
        cipher = SecretCipher(Path(tmpdir) / "secret.key")
        acc = AccountRepository(database).create(
            name="Benchmark Mail",
            email="bench@example.edu.cn",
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
                    uid=uid,
                    message_id=f"<{uid}@example.edu.cn>",
                    subject=subj,
                    sender_name=sname,
                    sender_email=semail,
                    received_at=now,
                    snippet=body[:80],
                    body_text=body,
                    body_html="",
                )
                for uid, subj, sname, semail, body in CORPUS
            ],
        )
        with database.connect() as conn:
            rows = conn.execute("SELECT id, message_uid FROM emails").fetchall()
            uid_by_id = {int(r["id"]): str(r["message_uid"]) for r in rows}
            t_idx = time.perf_counter()
            indexed = sync_email_vectors(conn, limit=100)
            idx_ms = int((time.perf_counter() - t_idx) * 1000)

        agent_repo = AgentRepository(database)
        baseline = evaluate_mode(agent_repo, uid_by_id, use_vector=False)
        hybrid = evaluate_mode(agent_repo, uid_by_id, use_vector=True)

        print(
            json.dumps(
                {
                    "indexed_vectors": indexed,
                    "indexing_ms_including_model_load": idx_ms,
                    "baseline_fts5_only": baseline,
                    "upgraded_hybrid_rrf": hybrid,
                },
                ensure_ascii=False,
                indent=2,
            )
        )


if __name__ == "__main__":
    main()
