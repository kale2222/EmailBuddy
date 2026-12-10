import { useMemo, useState } from "react";
import { ArrowUpRight, ChevronDown, ChevronUp, RefreshCw } from "lucide-react";
import { useBriefing, useGenerateBriefing } from "../hooks/useEmailBuddy";
import type { BriefingScope } from "../types";
import { Button } from "./ui/button";

interface BriefingCardProps {
  accountId: number | null;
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

function formatTodayHeader(): string {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    weekday: "short",
  }).format(new Date());
}

export function BriefingCard({ accountId, onOpenEmailId }: BriefingCardProps) {
  const [scope, setScope] = useState<BriefingScope>("week");
  const [collapsed, setCollapsed] = useState(false);

  const { data: briefing, isLoading } = useBriefing(scope, accountId);
  const generateMut = useGenerateBriefing();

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
        dotClass: "bg-[#C43B2B]",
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
        dotClass: "bg-[#C47B1B]",
        text: ev.title,
        timeText: [ev.time, ev.location].filter(Boolean).join(" · "),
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
        dotClass: "bg-[#3B6E8C]",
        text: hl.text,
        timeText: "",
        accountName: hl.account_name,
        subject: hl.subject,
      });
    }

    return rows.slice(0, 5);
  }, [briefing]);

  const busy = generateMut.isPending;

  return (
    <section
      aria-label="邮件晨报"
      className="mb-8 overflow-hidden rounded-xl border border-stone-200/85 bg-white"
    >
      {/* Editorial Masthead */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200/70 bg-[#F8F6F1] px-5 py-2.5">
        <div className="flex items-center gap-4">
          <div className="flex items-baseline gap-2">
            <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-[#1C1917]">
              {scope === "today" ? "今日简报" : "本周简报"}
            </h2>
            <span className="text-xs tabular-nums text-stone-400">{formatTodayHeader()}</span>
          </div>

          <div
            role="tablist"
            aria-label="简报周期"
            className="flex items-center gap-3 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={scope === "today"}
              onClick={() => setScope("today")}
              className={`cursor-pointer border-b-[1.5px] py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5643]/35 ${
                scope === "today"
                  ? "border-[#1E5643] font-medium text-[#1C1917]"
                  : "border-transparent text-stone-400 hover:text-stone-700"
              }`}
            >
              今日
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scope === "week"}
              onClick={() => setScope("week")}
              className={`cursor-pointer border-b-[1.5px] py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5643]/35 ${
                scope === "week"
                  ? "border-[#1E5643] font-medium text-[#1C1917]"
                  : "border-transparent text-stone-400 hover:text-stone-700"
              }`}
            >
              本周
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {briefing && (
            <span className="mr-1 hidden text-[11.5px] tabular-nums text-stone-400 sm:inline">
              {formatGeneratedAt(briefing.generated_at)} 更新 · {briefing.source_email_count} 封有效邮件
            </span>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => generateMut.mutate({ scope, accountId })}
            disabled={busy}
            className="h-6 px-2 text-[11.5px] text-stone-500"
          >
            <RefreshCw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>{busy ? "生成中…" : briefing ? "更新" : "生成简报"}</span>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? "展开简报" : "收起简报"}
            className="h-6 w-6 text-stone-400"
          >
            {collapsed ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </Button>
        </div>
      </div>

      {/* Body */}
      {!collapsed && (
        <div className="px-5 py-4">
          {isLoading ? (
            <div className="space-y-2.5 py-1" aria-busy="true" aria-label="正在加载简报">
              <div className="h-4 w-3/4 animate-pulse rounded bg-stone-100" />
              <div className="h-3.5 w-full animate-pulse rounded bg-stone-100/80" />
              <div className="h-3.5 w-5/6 animate-pulse rounded bg-stone-100/80" />
            </div>
          ) : !briefing ? (
            <div className="flex flex-wrap items-center justify-between gap-3 py-1">
              <p className="text-[13.5px] text-stone-500">
                汇总{scope === "today" ? "今日" : "本周"}最值得关注的 5 件事，点击任意条目直达原文核验。
              </p>
              <Button
                variant="accent"
                size="sm"
                onClick={() => generateMut.mutate({ scope, accountId })}
                disabled={busy}
              >
                {busy ? "生成中…" : `生成${scope === "today" ? "今日" : "本周"}简报`}
              </Button>
            </div>
          ) : (
            <div>
              {briefing.headline && (
                <p className="max-w-[66ch] text-pretty text-[15px] font-semibold leading-relaxed tracking-[-0.01em] text-[#1C1917]">
                  {briefing.headline}
                </p>
              )}

              {digestRows.length > 0 && (
                <ul className="mt-3.5 divide-y divide-stone-100 border-t border-stone-100">
                  {digestRows.map((row) => (
                    <li key={row.email_id}>
                      <button
                        type="button"
                        onClick={() => onOpenEmailId(row.email_id)}
                        title={row.subject ? `查看原文：${row.subject}` : "查看原文"}
                        className="group flex w-full cursor-pointer items-center justify-between gap-4 py-2.5 text-left transition-colors duration-150 hover:bg-[#FAF9F6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#1E5643]/35"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${row.dotClass}`}
                            aria-hidden="true"
                          />
                          <span className="w-7 shrink-0 text-[11.5px] font-medium text-stone-400">
                            {row.kindLabel}
                          </span>
                          <span className="truncate text-[13.5px] text-stone-800 group-hover:text-[#1C1917]">
                            {row.text}
                          </span>
                        </div>

                        <div className="flex shrink-0 items-center gap-2 text-xs tabular-nums text-stone-400">
                          {row.timeText && (
                            <span
                              className={
                                row.kind === "deadline"
                                  ? "font-medium text-[#B42318]"
                                  : "text-stone-500"
                              }
                            >
                              {row.timeText}
                            </span>
                          )}
                          <span className="hidden text-stone-400 sm:inline">
                            {row.accountName}
                          </span>
                          <ArrowUpRight
                            className="h-3.5 w-3.5 text-stone-300 transition-[color,transform] duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#1E5643]"
                            aria-hidden="true"
                          />
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
