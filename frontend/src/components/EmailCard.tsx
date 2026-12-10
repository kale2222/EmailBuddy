import { AlertCircle, AlertTriangle, Check, Clock, MapPin, MessagesSquare, Paperclip, Star } from "lucide-react";
import type { EmailCategory, EmailItem } from "../types";
import { getTimeStatus } from "../utils/timeStatus";

interface EmailCardProps {
  email: EmailItem;
  onOpen: (email: EmailItem) => void;
  onToggleHandled: (email: EmailItem) => void;
  onToggleStarred: (email: EmailItem) => void;
  onCorrectCategory: (email: EmailItem, category: EmailCategory) => void;
}

const DOT_MAP: Record<EmailCategory, string> = {
  action_required: "bg-red-500",
  event_opportunity: "bg-violet-500",
  fyi: "bg-sky-500",
  noise: "bg-zinc-400",
};

const CATEGORY_OPTIONS: Array<{ value: EmailCategory; label: string }> = [
  { value: "action_required", label: "移至：待办与截止" },
  { value: "event_opportunity", label: "移至：活动与机会" },
  { value: "fyi", label: "移至：值得了解" },
  { value: "noise", label: "移至：已过滤噪音" },
];

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();
  const hhmm = date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (isToday) return `今天 ${hhmm}`;
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hhmm}`;
}

export function EmailCard({
  email,
  onOpen,
  onToggleHandled,
  onToggleStarred,
  onCorrectCategory,
}: EmailCardProps) {
  const analysis = email.analysis;
  const dotClass = analysis ? DOT_MAP[analysis.category] : "bg-amber-400";
  const timeStatus = getTimeStatus(analysis?.event_end_at);
  const isExpired = timeStatus.kind === "expired";
  const isExpiredUnhandledAction =
    isExpired && analysis?.category === "action_required" && !email.is_handled;

  return (
    <article
      onClick={() => onOpen(email)}
      className={`group relative cursor-pointer rounded-xl border px-4 py-3.5 transition hover:border-zinc-300 hover:shadow-[0_2px_12px_rgba(0,0,0,0.04)] ${
        email.is_handled
          ? "border-zinc-200/70 bg-white opacity-55"
          : isExpired
            ? "border-zinc-200/70 bg-zinc-50/75 opacity-80"
            : "border-zinc-200/80 bg-white"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {/* Meta row */}
          <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
            <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-700">
              {email.account_name}
            </span>
            <span className="truncate font-medium text-zinc-700">
              {email.sender_name || email.sender_email}
            </span>
            <span className="text-zinc-300">·</span>
            <span className="tabular-nums text-zinc-400">{formatTime(email.received_at)}</span>
            {email.has_attachments && (
              <Paperclip className="h-3 w-3 text-zinc-400" aria-label="含附件" />
            )}
            {(email.thread_count ?? 1) > 1 && (
              <span className="inline-flex items-center gap-0.5 rounded bg-zinc-100 px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-600">
                <MessagesSquare className="h-2.5 w-2.5" />
                {email.thread_count} 封往返
              </span>
            )}
          </div>

          {/* Primary summary or subject */}
          <h3 className="text-[14.5px] font-medium leading-snug text-zinc-900">
            {analysis ? analysis.summary : email.subject}
          </h3>

          {/* Original subject when analyzed */}
          {analysis && (
            <p className="mt-0.5 truncate text-xs text-zinc-500">原主题：{email.subject}</p>
          )}

          {/* Failed/pending hint */}
          {!analysis && (
            <p className="mt-1 flex items-center gap-1 text-xs text-amber-600">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>
                {email.analysis_status === "failed"
                  ? `AI 分析失败：${email.analysis_error || "请检查模型配置"}`
                  : "等待 AI 分析（可点击上方同步或重试）"}
              </span>
            </p>
          )}

          {/* Pills & Reason */}
          {analysis && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {analysis.category === "event_opportunity" &&
                (analysis.relevance_score ?? 3) >= 4 &&
                !isExpired && (
                  <span className="inline-flex items-center rounded-md bg-violet-50 px-1.5 py-0.5 text-[11px] font-medium text-violet-700 ring-1 ring-inset ring-violet-200/80">
                    高相关
                  </span>
                )}
              {(analysis.triage_source === "llm_vip" || analysis.triage_source === "rule_vip") && (
                <span className="inline-flex items-center rounded-md bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-800 ring-1 ring-inset ring-amber-200/80">
                  VIP 保底
                </span>
              )}
              {analysis.triage_source?.startsWith("rule_") &&
                analysis.triage_source !== "rule_vip" && (
                  <span className="inline-flex items-center rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200/80">
                    0 Token 规则
                  </span>
                )}
              {isExpiredUnhandledAction && (
                <span className="inline-flex items-center gap-1 rounded-md bg-orange-50 px-2 py-0.5 text-[11.5px] font-medium text-orange-700 ring-1 ring-inset ring-orange-200/80">
                  <AlertTriangle className="h-3 w-3" />
                  已过时间 · 待确认处理
                </span>
              )}
              {analysis.event_time && (
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-medium ring-1 ring-inset ${
                    timeStatus.kind === "expired"
                      ? "bg-zinc-100 text-zinc-500 ring-zinc-200/80 line-through"
                      : timeStatus.kind === "urgent"
                        ? "bg-red-50 text-red-700 ring-red-200/80"
                        : "bg-amber-50 text-amber-800 ring-amber-200/70"
                  }`}
                >
                  <Clock className="h-3 w-3" />
                  {analysis.event_time}
                  {timeStatus.kind === "urgent" && timeStatus.badgeText && (
                    <span className="ml-0.5 font-semibold">· {timeStatus.badgeText}</span>
                  )}
                </span>
              )}
              {analysis.event_location && (
                <span className="inline-flex items-center gap-1 rounded-md bg-zinc-100 px-2 py-0.5 text-[11.5px] text-zinc-600">
                  <MapPin className="h-3 w-3" />
                  {analysis.event_location}
                </span>
              )}
              {analysis.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-md bg-zinc-50 px-1.5 py-0.5 text-[11px] text-zinc-500 ring-1 ring-inset ring-zinc-200/70"
                >
                  #{tag}
                </span>
              ))}
              {analysis.reason && (
                <span className="ml-auto text-[11px] text-zinc-400">{analysis.reason}</span>
              )}
            </div>
          )}
        </div>

        {/* Hover / Active quick actions + 1-click category correction */}
        <div
          className="flex shrink-0 items-center gap-1"
          onClick={(e) => e.stopPropagation()}
        >
          <select
            aria-label="修改分类"
            title="AI 分错了？一键纠偏分类"
            value={analysis?.category ?? ""}
            onChange={(e) => {
              const val = e.target.value as EmailCategory;
              if (val) onCorrectCategory(email, val);
            }}
            className="h-7 cursor-pointer rounded-md border border-zinc-200 bg-white px-1.5 text-[11px] text-zinc-500 opacity-0 outline-none transition hover:border-zinc-300 hover:text-zinc-900 focus:opacity-100 group-hover:opacity-100"
          >
            {!analysis && <option value="">手动分类…</option>}
            {CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <button
            onClick={() => onToggleStarred(email)}
            title={email.is_starred ? "取消收藏" : "本地收藏"}
            className={`cursor-pointer rounded-md p-1.5 transition ${
              email.is_starred
                ? "text-amber-500 hover:bg-amber-50"
                : "text-zinc-300 opacity-0 hover:bg-zinc-100 hover:text-zinc-600 group-hover:opacity-100"
            }`}
          >
            <Star className={`h-4 w-4 ${email.is_starred ? "fill-amber-400" : ""}`} />
          </button>
          <button
            onClick={() => onToggleHandled(email)}
            title={email.is_handled ? "取消已处理" : "本地标记已处理"}
            className={`cursor-pointer rounded-md p-1.5 transition ${
              email.is_handled
                ? "bg-emerald-50 text-emerald-600"
                : "text-zinc-300 opacity-0 hover:bg-zinc-100 hover:text-zinc-700 group-hover:opacity-100"
            }`}
          >
            <Check className="h-4 w-4" />
          </button>
        </div>
      </div>
    </article>
  );
}
