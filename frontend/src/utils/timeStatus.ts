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

/** Sort emails so active/urgent deadlines come first, normal items next, and expired items sink to the bottom. */
export function sortEmailsByTimeliness(items: EmailItem[], nowMs: number = Date.now()): EmailItem[] {
  return [...items].sort((a, b) => {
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

/** Sort campus events by personal relevance_score (5 -> 1) first, then urgency/date. */
export function sortEventsByRelevance(items: EmailItem[], nowMs: number = Date.now()): EmailItem[] {
  return [...items].sort((a, b) => {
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
