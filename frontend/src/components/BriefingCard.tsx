import { useMemo, useState } from "react";
import { ArrowUpRight, ChevronDown, ChevronUp, RefreshCw, Sparkles } from "lucide-react";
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
  return dt.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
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
        dotClass: "bg-red-500",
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
        dotClass: "bg-violet-500",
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
        kindLabel: "提醒",
        dotClass: "bg-zinc-400",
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
    <section className="mb-7 overflow-hidden rounded-2xl border border-zinc-200/90 bg-zinc-50/50">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800">
            <Sparkles className="h-3.5 w-3.5 text-zinc-900" />
            <span>AI 简报</span>
          </div>

          <div className="flex rounded-lg border border-zinc-200/80 bg-white p-0.5 text-xs">
            <button
              onClick={() => setScope("today")}
              className={`cursor-pointer rounded-md px-2.5 py-0.5 text-[11.5px] font-medium transition ${
                scope === "today" ? "bg-zinc-900 text-white" : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              今日
            </button>
            <button
              onClick={() => setScope("week")}
              className={`cursor-pointer rounded-md px-2.5 py-0.5 text-[11.5px] font-medium transition ${
                scope === "week" ? "bg-zinc-900 text-white" : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              本周
            </button>
          </div>

          {briefing && (
            <span className="hidden text-xs text-zinc-400 sm:inline">
              {formatGeneratedAt(briefing.generated_at)} 更新 · 基于 {briefing.source_email_count} 封有效邮件
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => generateMut.mutate({ scope, accountId })}
            disabled={busy}
            className="text-zinc-500"
          >
            <RefreshCw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} />
            <span>{busy ? "生成中..." : briefing ? "刷新" : "生成简报"}</span>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? "展开简报" : "折叠简报"}
          >
            {collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </div>

      {/* Body: Single-column breathable executive digest */}
      {!collapsed && (
        <div className="border-t border-zinc-200/70 bg-white px-5 py-4">
          {isLoading ? (
            <div className="py-2 text-sm text-zinc-400">正在加载简报...</div>
          ) : !briefing ? (
            <div className="flex flex-wrap items-center justify-between gap-3 py-1">
              <p className="text-sm text-zinc-500">
                点击生成{scope === "today" ? "今日" : "本周"}一句总结与 Top 5 精选事项，点任意一条直达原邮件。
              </p>
              <Button size="sm" onClick={() => generateMut.mutate({ scope, accountId })} disabled={busy}>
                <Sparkles className="h-3.5 w-3.5" />
                生成{scope === "today" ? "今日" : "本周"}简报
              </Button>
            </div>
          ) : (
            <div>
              {briefing.headline && (
                <p className="text-[15px] font-semibold leading-relaxed text-zinc-900">
                  {briefing.headline}
                </p>
              )}

              {digestRows.length > 0 && (
                <ul className="mt-3 divide-y divide-zinc-100">
                  {digestRows.map((row) => (
                    <li key={row.email_id}>
                      <button
                        onClick={() => onOpenEmailId(row.email_id)}
                        title={row.subject ? `查看原文：${row.subject}` : "查看原文"}
                        className="group flex w-full cursor-pointer items-center justify-between gap-4 rounded-lg px-2 py-2.5 text-left transition hover:bg-zinc-50"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${row.dotClass}`} />
                          <span className="shrink-0 text-xs font-medium text-zinc-400">
                            {row.kindLabel}
                          </span>
                          <span className="truncate text-sm text-zinc-800 group-hover:text-zinc-950">
                            {row.text}
                          </span>
                        </div>

                        <div className="flex shrink-0 items-center gap-2 text-xs text-zinc-400">
                          {row.timeText && (
                            <span
                              className={
                                row.kind === "deadline"
                                  ? "font-medium text-red-600"
                                  : "text-zinc-500"
                              }
                            >
                              {row.timeText}
                            </span>
                          )}
                          <span className="hidden sm:inline">· {row.accountName}</span>
                          <ArrowUpRight className="h-3.5 w-3.5 text-zinc-300 transition group-hover:text-zinc-700" />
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
