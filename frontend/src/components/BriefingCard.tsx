import { useState } from "react";
import {
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  MapPin,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { useBriefing, useGenerateBriefing } from "../hooks/useEmailBuddy";
import type { BriefingScope } from "../types";
import { Button } from "./ui/button";

interface BriefingCardProps {
  accountId: number | null;
  onOpenEmailId: (emailId: number) => void;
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

  const handleGenerate = () => {
    generateMut.mutate({ scope, accountId });
  };

  const busy = generateMut.isPending;

  return (
    <section className="mb-7 overflow-hidden rounded-2xl border border-zinc-200/90 bg-gradient-to-b from-zinc-50/90 to-white shadow-[0_1px_4px_rgba(0,0,0,0.03)]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/70 px-5 py-3">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
            <Sparkles className="h-3.5 w-3.5 text-zinc-900" />
            <span>AI 可溯源简报</span>
          </div>

          <div className="flex rounded-lg border border-zinc-200/80 bg-white p-0.5 text-[11px]">
            <button
              onClick={() => setScope("today")}
              className={`cursor-pointer rounded-md px-2.5 py-0.5 font-medium transition ${
                scope === "today" ? "bg-zinc-900 text-white" : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              今日简报
            </button>
            <button
              onClick={() => setScope("week")}
              className={`cursor-pointer rounded-md px-2.5 py-0.5 font-medium transition ${
                scope === "week" ? "bg-zinc-900 text-white" : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              本周汇总
            </button>
          </div>

          {briefing && (
            <span className="hidden text-[11px] text-zinc-400 sm:inline">
              基于 {briefing.source_email_count} 封有效邮件 · {formatGeneratedAt(briefing.generated_at)} 更新
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="sm"
            onClick={handleGenerate}
            disabled={busy}
          >
            <RefreshCw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} />
            <span>{busy ? "生成中..." : briefing ? "刷新简报" : "生成简报"}</span>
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

      {/* Body */}
      {!collapsed && (
        <div className="px-5 py-4">
          {isLoading ? (
            <div className="py-4 text-xs text-zinc-400">正在加载简报缓存...</div>
          ) : !briefing ? (
            <div className="flex flex-wrap items-center justify-between gap-3 py-2">
              <p className="text-xs text-zinc-500">
                尚未生成{scope === "today" ? "今日" : "本周"}简报。点击「生成简报」，30 秒速览所有待办与校园活动，每条均可一键溯源原邮件。
              </p>
              <Button size="sm" onClick={handleGenerate} disabled={busy}>
                <Sparkles className="h-3 w-3" />
                立即生成{scope === "today" ? "今日" : "本周"}简报
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Headline */}
              {briefing.headline && (
                <p className="text-sm font-medium leading-relaxed text-zinc-900">
                  {briefing.headline}
                </p>
              )}

              {/* 3 Structured Columns */}
              {(briefing.highlights.length > 0 ||
                briefing.upcoming_events.length > 0 ||
                briefing.upcoming_deadlines.length > 0) && (
                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
                  {/* Highlights */}
                  <div className="rounded-xl border border-zinc-200/75 bg-white p-3.5">
                    <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-zinc-800">
                      <span className="h-1.5 w-1.5 rounded-full bg-zinc-900" />
                      <span>必看要点 ({briefing.highlights.length})</span>
                    </div>
                    {briefing.highlights.length === 0 ? (
                      <p className="text-xs text-zinc-400">暂无要点</p>
                    ) : (
                      <ul className="space-y-2">
                        {briefing.highlights.map((h, idx) => (
                          <li key={`${h.email_id}-${idx}`} className="text-xs leading-relaxed text-zinc-700">
                            <span>{h.text}</span>
                            <button
                              onClick={() => onOpenEmailId(h.email_id)}
                              title={`查看原文：${h.subject || ""}`}
                              className="ml-1.5 inline-flex cursor-pointer items-center gap-0.5 rounded bg-zinc-100 px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-600 transition hover:bg-zinc-900 hover:text-white"
                            >
                              {h.account_name}
                              <ArrowUpRight className="h-2.5 w-2.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Upcoming Events */}
                  <div className="rounded-xl border border-zinc-200/75 bg-white p-3.5">
                    <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-zinc-800">
                      <Calendar className="h-3.5 w-3.5 text-violet-500" />
                      <span>近期活动时间线 ({briefing.upcoming_events.length})</span>
                    </div>
                    {briefing.upcoming_events.length === 0 ? (
                      <p className="text-xs text-zinc-400">暂无未结束的活动</p>
                    ) : (
                      <ul className="space-y-2.5">
                        {briefing.upcoming_events.map((ev, idx) => (
                          <li key={`${ev.email_id}-${idx}`} className="text-xs">
                            <div className="font-medium text-zinc-800">{ev.title}</div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500">
                              {ev.time && <span className="text-amber-700">{ev.time}</span>}
                              {ev.location && (
                                <span className="inline-flex items-center gap-0.5">
                                  <MapPin className="h-2.5 w-2.5" />
                                  {ev.location}
                                </span>
                              )}
                              <button
                                onClick={() => onOpenEmailId(ev.email_id)}
                                title={`查看原文：${ev.subject || ""}`}
                                className="inline-flex cursor-pointer items-center gap-0.5 rounded bg-violet-50 px-1.5 py-0.5 text-[10.5px] font-medium text-violet-700 transition hover:bg-violet-600 hover:text-white"
                              >
                                {ev.account_name}
                                <ArrowUpRight className="h-2.5 w-2.5" />
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Upcoming Deadlines */}
                  <div className="rounded-xl border border-zinc-200/75 bg-white p-3.5">
                    <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-zinc-800">
                      <CheckCircle2 className="h-3.5 w-3.5 text-red-500" />
                      <span>临近截止 ({briefing.upcoming_deadlines.length})</span>
                    </div>
                    {briefing.upcoming_deadlines.length === 0 ? (
                      <p className="text-xs text-zinc-400">暂无待截止事项</p>
                    ) : (
                      <ul className="space-y-2.5">
                        {briefing.upcoming_deadlines.map((dl, idx) => (
                          <li key={`${dl.email_id}-${idx}`} className="text-xs">
                            <div className="font-medium text-zinc-800">{dl.title}</div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                              {dl.deadline && <span className="font-medium text-red-600">{dl.deadline}</span>}
                              <button
                                onClick={() => onOpenEmailId(dl.email_id)}
                                title={`查看原文：${dl.subject || ""}`}
                                className="inline-flex cursor-pointer items-center gap-0.5 rounded bg-red-50 px-1.5 py-0.5 text-[10.5px] font-medium text-red-700 transition hover:bg-red-600 hover:text-white"
                              >
                                {dl.account_name}
                                <ArrowUpRight className="h-2.5 w-2.5" />
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
