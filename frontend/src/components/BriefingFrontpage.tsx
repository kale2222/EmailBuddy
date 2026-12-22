import { useMemo } from "react";
import { ArrowUpRight, Check, CheckCircle2, MessageSquare, RefreshCw } from "lucide-react";
import { useBriefing, useGenerateBriefing } from "../hooks/useEmailBuddy";
import type { BriefingScope, EmailItem, TimeWindow } from "../types";
import { Button } from "./ui/button";

export interface BriefingFrontpageProps {
  accountId: number | null;
  timeWindow: TimeWindow;
  emails: EmailItem[];
  onOpenEmailId: (emailId: number) => void;
  onAskAgent: (prompt?: string) => void;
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

const SUGGESTION_PROMPTS = [
  "这周有哪些值得关注的活动？",
  "帮我梳理近期关键截止时间",
] as const;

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
  onAskAgent,
}: BriefingFrontpageProps) {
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
    <div className="h-full overflow-y-auto bg-canvas px-8 py-10 lg:px-12">
      <article
        aria-label={scopeTitle}
        className="mx-auto max-w-[660px] animate-fade-in"
      >
        {/* Top Eyebrow Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-medium tabular-nums text-ink-faint">
            <span className="text-ink-muted">{formatEditorialDate()}</span>
            {briefing && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  更新于 {formatGeneratedAt(briefing.generated_at)} ·{" "}
                  {briefing.source_email_count} 封有效邮件
                </span>
              </>
            )}
          </div>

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
        </div>

        {/* 24px Editorial Display Title */}
        <h1 className="mt-2 text-[24px] font-bold leading-tight tracking-[-0.025em] text-ink">
          {scopeTitle}
        </h1>

        {/* Main Content */}
        {isLoading ? (
          <div className="mt-6 space-y-3" aria-busy="true" aria-label="正在加载晨报">
            <div className="h-4 w-4/5 animate-pulse rounded bg-hover" />
            <div className="h-4 w-full animate-pulse rounded bg-hover" />
            <div className="mt-8 space-y-2.5 border-y border-hairline-soft py-4">
              <div className="h-4 w-11/12 animate-pulse rounded bg-hover" />
              <div className="h-4 w-5/6 animate-pulse rounded bg-hover" />
              <div className="h-4 w-3/4 animate-pulse rounded bg-hover" />
            </div>
          </div>
        ) : !briefing ? (
          <div className="mt-6 py-4">
            <p className="max-w-[56ch] text-[15px] leading-[1.7] text-ink-secondary">
              将{scope === "today" ? "今日" : "本周"}收件箱中的关键截止、活动与要事浓缩为一份静谧的头版清单，点击任意条目即可核验原文。
            </p>
            <div className="mt-6">
              <Button
                variant="accent"
                size="md"
                onClick={() => generateMut.mutate({ scope, accountId })}
                disabled={busy}
              >
                {busy ? "正在生成…" : `生成${scopeTitle}`}
              </Button>
            </div>
          </div>
        ) : (
          <>
            {/* Lead Paragraph */}
            {briefing.headline && (
              <p className="mt-3 max-w-[58ch] text-pretty text-[15px] leading-[1.7] text-ink-secondary">
                {briefing.headline}
              </p>
            )}

            {/* Cora Completion Ceremony / Quiet Status Strip */}
            {actionStats.allClear ? (
              <div className="mt-6 inline-flex items-center gap-2 rounded-full bg-success/10 px-3.5 py-1.5 text-[12px] font-medium text-success">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>当前待办已全部清零，保持这份轻松。</span>
              </div>
            ) : actionStats.unhandledAction > 0 ? (
              <p className="mt-5 text-[12px] tabular-nums text-ink-muted">
                待处理 <span className="font-medium text-ink">{actionStats.unhandledAction}</span> 项
                <span className="mx-1.5 text-ink-faint" aria-hidden="true">
                  ·
                </span>
                选中左侧任意邮件查看原文
              </p>
            ) : null}

            {/* Top 5 Priority Digest Items */}
            {digestRows.length > 0 && (
              <section aria-label="优先关注事项" className="mt-7">
                <ul className="divide-y divide-hairline-soft border-y border-hairline-soft">
                  {digestRows.map((row) => {
                    const isHandled = handledEmailIds.has(row.email_id);
                    return (
                      <li key={row.email_id}>
                        <button
                          type="button"
                          onClick={() => onOpenEmailId(row.email_id)}
                          title={row.subject ? `查看原文：${row.subject}` : "查看原文"}
                          className="group flex w-full cursor-pointer items-center justify-between gap-4 py-3 text-left transition-colors duration-150 hover:bg-hover/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/30"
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
                              className={`truncate text-[14px] font-medium ${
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
              </section>
            )}
          </>
        )}

        {/* Quiet Ask-Buddy Footer */}
        <footer className="mt-10 border-t border-hairline-soft pt-6">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink-faint">
            <MessageSquare className="h-3 w-3" aria-hidden="true" />
            <span>问问伙伴</span>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {SUGGESTION_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => onAskAgent(prompt)}
                className="group inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-hairline bg-canvas px-3 py-1.5 text-[12px] text-ink-secondary transition-colors duration-150 hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30"
              >
                <span>{prompt}</span>
                <ArrowUpRight
                  className="h-3 w-3 text-ink-faint transition-[color,transform] duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent"
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>
        </footer>
      </article>
    </div>
  );
}
