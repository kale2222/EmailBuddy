import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RefreshCw,
} from "lucide-react";
import { useBriefing, useGenerateBriefing } from "../hooks/useEmailBuddy";
import type { BriefingScope, EmailItem, TimeWindow } from "../types";
import { Button } from "./ui/button";

export interface BriefingFrontpageProps {
  accountId: number | null;
  timeWindow: TimeWindow;
  emails: EmailItem[];
  onOpenEmailId: (emailId: number) => void;
}

interface DigestRow {
  email_id: number;
  kind: "deadline" | "event" | "highlight";
  kindLabel: string;
  dotClass: string;
  text: string;
  timeText: string;
  accountName: string;
  subject?: string;
}

function formatGeneratedAt(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(dt);
}

function formatEditorialDate(): string {
  const now = new Date();
  const datePart = new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
  }).format(now);
  const weekdayPart = new Intl.DateTimeFormat("zh-CN", {
    weekday: "long",
  }).format(now);
  return `${datePart} · ${weekdayPart}`;
}

export function BriefingFrontpage({
  accountId,
  timeWindow,
  emails,
  onOpenEmailId,
}: BriefingFrontpageProps) {
  const [collapsed, setCollapsed] = useState(false);
  const scope: BriefingScope = timeWindow === 1 ? "today" : "week";
  const { data: briefing, isLoading } = useBriefing(scope, accountId);
  const generateMut = useGenerateBriefing();

  const handledEmailIds = useMemo(() => {
    const set = new Set<number>();
    for (const email of emails) {
      if (email.is_handled) {
        set.add(email.id);
      }
    }
    return set;
  }, [emails]);

  const actionStats = useMemo(() => {
    let totalAction = 0;
    let unhandledAction = 0;
    for (const email of emails) {
      if (email.analysis?.category === "action_required") {
        totalAction += 1;
        if (!email.is_handled) {
          unhandledAction += 1;
        }
      }
    }
    return {
      totalAction,
      unhandledAction,
      allClear: emails.length > 0 && unhandledAction === 0,
    };
  }, [emails]);

  // Deduplicate across deadlines -> events -> highlights by email_id, keeping Top 5 cleanest items
  const digestRows = useMemo<DigestRow[]>(() => {
    if (!briefing) return [];
    const seen = new Set<number>();
    const rows: DigestRow[] = [];

    for (const dl of briefing.upcoming_deadlines) {
      if (seen.has(dl.email_id)) continue;
      seen.add(dl.email_id);
      rows.push({
        email_id: dl.email_id,
        kind: "deadline",
        kindLabel: "截止",
        dotClass: "bg-urgent",
        text: dl.title,
        timeText: dl.deadline || "",
        accountName: dl.account_name,
        subject: dl.subject,
      });
    }

    for (const ev of briefing.upcoming_events) {
      if (seen.has(ev.email_id)) continue;
      seen.add(ev.email_id);
      rows.push({
        email_id: ev.email_id,
        kind: "event",
        kindLabel: "活动",
        dotClass: "bg-event",
        text: ev.title,
        timeText: ev.time || "",
        accountName: ev.account_name,
        subject: ev.subject,
      });
    }

    for (const hl of briefing.highlights) {
      if (seen.has(hl.email_id)) continue;
      seen.add(hl.email_id);
      rows.push({
        email_id: hl.email_id,
        kind: "highlight",
        kindLabel: "关注",
        dotClass: "bg-fyi",
        text: hl.text,
        timeText: "",
        accountName: hl.account_name,
        subject: hl.subject,
      });
    }

    return rows.slice(0, 5);
  }, [briefing]);

  const busy = generateMut.isPending;
  const scopeTitle = scope === "today" ? "今日晨报" : "本周晨报";

  return (
    <section
      aria-label={scopeTitle}
      className="mb-8 border-b border-hairline pb-7 animate-fade-in"
    >
      {/* Top Eyebrow + Actions Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium tabular-nums text-ink-faint">
          <span className="text-ink-muted">{formatEditorialDate()}</span>
          {briefing && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                更新于 {formatGeneratedAt(briefing.generated_at)} · {briefing.source_email_count}{" "}
                封有效邮件
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => generateMut.mutate({ scope, accountId })}
            disabled={busy}
            aria-label={busy ? "正在更新晨报" : "重新生成晨报"}
            title={busy ? "正在更新晨报…" : "重新生成晨报"}
            className="h-7 w-7 text-ink-faint hover:text-ink"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${busy ? "animate-spin text-accent" : ""}`}
              aria-hidden="true"
            />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? "展开晨报" : "收起晨报"}
            title={collapsed ? "展开晨报" : "收起晨报"}
            className="h-7 w-7 text-ink-faint hover:text-ink"
          >
            {collapsed ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </Button>
        </div>
      </div>

      {/* 24px Editorial Display Title + Quiet Completion Status */}
      <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-[24px] font-bold leading-tight tracking-[-0.025em] text-ink">
          {scopeTitle}
        </h2>

        {!collapsed && actionStats.allClear ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-success/10 px-2.5 py-0.5 text-[11.5px] font-medium text-success">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            当前待办已全部清零
          </span>
        ) : !collapsed && actionStats.unhandledAction > 0 ? (
          <span className="text-[12px] tabular-nums text-ink-faint">
            待处理 <strong className="font-medium text-ink">{actionStats.unhandledAction}</strong>{" "}
            项
          </span>
        ) : null}
      </div>

      {/* Body */}
      {!collapsed && (
        <div className="mt-3">
          {isLoading ? (
            <div className="space-y-2.5 py-1" aria-busy="true" aria-label="正在加载晨报">
              <div className="h-4 w-4/5 animate-pulse rounded bg-hover" />
              <div className="mt-4 space-y-2 border-t border-hairline-soft pt-3">
                <div className="h-4 w-11/12 animate-pulse rounded bg-hover" />
                <div className="h-4 w-5/6 animate-pulse rounded bg-hover" />
              </div>
            </div>
          ) : !briefing ? (
            <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
              <p className="max-w-[58ch] text-[14px] leading-relaxed text-ink-muted">
                将{scope === "today" ? "今日" : "本周"}收件箱中的关键截止、活动与要事浓缩为一份清爽头版清单，点击任意条目直达原文。
              </p>
              <Button
                variant="accent"
                size="sm"
                onClick={() => generateMut.mutate({ scope, accountId })}
                disabled={busy}
              >
                {busy ? "正在生成…" : `生成${scopeTitle}`}
              </Button>
            </div>
          ) : (
            <>
              {briefing.headline && (
                <p className="max-w-[66ch] text-pretty text-[15px] leading-[1.68] text-ink-secondary">
                  {briefing.headline}
                </p>
              )}

              {digestRows.length > 0 && (
                <ul className="mt-5 divide-y divide-hairline-soft border-t border-hairline-soft">
                  {digestRows.map((row) => {
                    const isHandled = handledEmailIds.has(row.email_id);
                    return (
                      <li key={row.email_id}>
                        <button
                          type="button"
                          onClick={() => onOpenEmailId(row.email_id)}
                          title={row.subject ? `查看原文：${row.subject}` : "查看原文"}
                          className="group flex w-full cursor-pointer items-center justify-between gap-4 py-2.5 text-left transition-colors duration-150 hover:bg-hover/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/30"
                        >
                          <div className="flex min-w-0 items-center gap-2.5 pl-1">
                            {isHandled ? (
                              <Check
                                className="h-3.5 w-3.5 shrink-0 text-success"
                                aria-hidden="true"
                              />
                            ) : (
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${row.dotClass}`}
                                aria-hidden="true"
                              />
                            )}
                            <span className="w-7 shrink-0 text-[11px] font-medium text-ink-faint">
                              {row.kindLabel}
                            </span>
                            <span
                              className={`truncate text-[13.5px] font-medium ${
                                isHandled
                                  ? "text-ink-muted line-through decoration-ink-faint/60"
                                  : "text-ink"
                              }`}
                            >
                              {row.text}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-2.5 pr-1 text-[12px] tabular-nums text-ink-faint">
                            {row.timeText && (
                              <span
                                className={
                                  !isHandled && row.kind === "deadline"
                                    ? "font-medium text-urgent"
                                    : "text-ink-muted"
                                }
                              >
                                {row.timeText}
                              </span>
                            )}
                            <span className="hidden text-ink-faint sm:inline">
                              {row.accountName}
                            </span>
                            <ArrowUpRight
                              className="h-3.5 w-3.5 text-ink-faint transition-[color,transform] duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent"
                              aria-hidden="true"
                            />
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
