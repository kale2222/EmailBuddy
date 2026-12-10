import type { EmailItem } from "../types";

export type TimeStatusKind = "urgent" | "upcoming" | "expired" | "none";

export interface TimeStatus {
  kind: TimeStatusKind;
  badgeText: string | null;
  timestamp: number | null;
}

export function getTimeStatus(eventEndAt: string | null | undefined, nowMs: number = Date.now()): TimeStatus {
  if (!eventEndAt) {
    return { kind: "none", badgeText: null, timestamp: null };
  }
  const ts = Date.parse(eventEndAt);
  if (Number.isNaN(ts)) {
    return { kind: "none", badgeText: null, timestamp: null };
  }
  const diffMs = ts - nowMs;
  if (diffMs < 0) {
    return { kind: "expired", badgeText: "已过时间", timestamp: ts };
  }
  const diffHours = diffMs / (3600 * 1000);
  if (diffHours <= 48) {
    const label =
      diffHours < 1
        ? "即将到来"
        : diffHours < 24
          ? `${Math.ceil(diffHours)} 小时内`
          : "48 小时内";
    return { kind: "urgent", badgeText: label, timestamp: ts };
  }
  return { kind: "upcoming", badgeText: null, timestamp: ts };
}

/** Sort emails so unhandled items ALWAYS rank above handled items, then active/urgent deadlines first, expired at bottom. */
export function sortEmailsByTimeliness(items: EmailItem[], nowMs: number = Date.now()): EmailItem[] {
  return [...items].sort((a, b) => {
    // Unhandled ALWAYS ranks above handled
    if (a.is_handled !== b.is_handled) {
      return a.is_handled ? 1 : -1;
    }

    const ta = getTimeStatus(a.analysis?.event_end_at, nowMs);
    const tb = getTimeStatus(b.analysis?.event_end_at, nowMs);

    const rank = (k: TimeStatusKind) => (k === "urgent" ? 0 : k === "upcoming" ? 1 : k === "none" ? 2 : 3);
    const ra = rank(ta.kind);
    const rb = rank(tb.kind);
    if (ra !== rb) return ra - rb;

    // For urgent/upcoming items, soonest deadline first
    if ((ta.kind === "urgent" || ta.kind === "upcoming") && ta.timestamp && tb.timestamp) {
      return ta.timestamp - tb.timestamp;
    }

    // Otherwise newest email first
    return Date.parse(b.received_at) - Date.parse(a.received_at);
  });
}

const LECTURE_FALLBACK_RE = /(讲座|讲堂|讲坛|学术报告|\bseminar\b|\bcolloquium\b|\btalk\b)/i;
const NON_LECTURE_ACTIVITY_RE = /(校友分享|社团招新|招募|黑客松|竞赛|语言角|母校行|升旗|团体辅导|心理急救)/i;

/** Identify pure academic lectures inside event_opportunity (uses structured event_subtype with regex fallback). */
export function isAcademicLecture(item: EmailItem): boolean {
  const subtype = item.analysis?.event_subtype;
  if (subtype === "academic_lecture") return true;
  if (subtype === "student_activity" || subtype === "career_competition") return false;
  const text = `${item.subject} ${item.analysis?.summary || ""}`;
  return LECTURE_FALLBACK_RE.test(text) && !NON_LECTURE_ACTIVITY_RE.test(text);
}

const CS_TECH_LECTURE_RE =
  /(计算机|人工智能|大模型|智能体|算法|机器学习|深度学习|自然语言|视觉|高性能计算|软件工程|数据科学|网络安全|算力|芯片|编程|系统设计|\bAI\b|\bLLM\b|\bAgent\b|\bNLP\b|\bCV\b|\bML\b|\bComputing\b|\bComputer\b)/i;

/** Check whether an academic lecture is related to Computer Science / AI / Tech industry. */
export function isCsTechLecture(item: EmailItem): boolean {
  const text = `${item.subject} ${item.analysis?.summary || ""} ${(item.analysis?.tags || []).join(" ")}`;
  return CS_TECH_LECTURE_RE.test(text);
}

/** Sort campus student activities / competitions: unhandled first, urgent deadlines (<=48h) first, then relevance & date. */
export function sortEventsByRelevance(items: EmailItem[], nowMs: number = Date.now()): EmailItem[] {
  return [...items].sort((a, b) => {
    if (a.is_handled !== b.is_handled) {
      return a.is_handled ? 1 : -1;
    }

    const ta = getTimeStatus(a.analysis?.event_end_at, nowMs);
    const tb = getTimeStatus(b.analysis?.event_end_at, nowMs);
    const aUrgent = ta.kind === "urgent";
    const bUrgent = tb.kind === "urgent";
    if (aUrgent !== bUrgent) return aUrgent ? -1 : 1;

    const relA = a.analysis?.relevance_score ?? 3;
    const relB = b.analysis?.relevance_score ?? 3;
    if (relA !== relB) return relB - relA;

    if (ta.timestamp && tb.timestamp && ta.timestamp !== tb.timestamp) {
      return ta.timestamp - tb.timestamp;
    }
    return Date.parse(b.received_at) - Date.parse(a.received_at);
  });
}

/** Sort academic lectures with Computer Science / AI / Tech related lectures ALWAYS ranked first. */
export function sortLecturesCsFirst(items: EmailItem[], nowMs: number = Date.now()): EmailItem[] {
  return [...items].sort((a, b) => {
    if (a.is_handled !== b.is_handled) {
      return a.is_handled ? 1 : -1;
    }

    const csA = isCsTechLecture(a);
    const csB = isCsTechLecture(b);
    if (csA !== csB) return csA ? -1 : 1;

    const relA = a.analysis?.relevance_score ?? 3;
    const relB = b.analysis?.relevance_score ?? 3;
    if (relA !== relB) return relB - relA;

    const ta = getTimeStatus(a.analysis?.event_end_at, nowMs);
    const tb = getTimeStatus(b.analysis?.event_end_at, nowMs);
    if (ta.timestamp && tb.timestamp && ta.timestamp !== tb.timestamp) {
      return ta.timestamp - tb.timestamp;
    }
    return Date.parse(b.received_at) - Date.parse(a.received_at);
  });
}
