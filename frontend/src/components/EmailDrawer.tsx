import { useMemo, useState } from "react";
import DOMPurify from "dompurify";
import { Check, Clock, MapPin, Sparkles, Star, X, AlertTriangle } from "lucide-react";
import type { EmailItem } from "../types";
import { getTimeStatus } from "../utils/timeStatus";

interface EmailDrawerProps {
  email: EmailItem | null;
  loading: boolean;
  onClose: () => void;
  onToggleHandled: (email: EmailItem) => void;
  onToggleStarred: (email: EmailItem) => void;
}

const CATEGORY_LABEL: Record<string, string> = {
  action_required: "待办与截止",
  event_opportunity: "活动与机会",
  fyi: "值得了解",
  noise: "已过滤噪音",
};

export function EmailDrawer({
  email,
  loading,
  onClose,
  onToggleHandled,
  onToggleStarred,
}: EmailDrawerProps) {
  const [viewMode, setViewMode] = useState<"html" | "text">("html");

  const safeHtml = useMemo(() => {
    if (!email?.body_html) return "";
    return DOMPurify.sanitize(email.body_html, {
      FORBID_TAGS: ["script", "iframe", "object", "embed", "form"],
      FORBID_ATTR: ["onerror", "onload", "onclick"],
    });
  }, [email?.body_html]);

  if (!email) return null;

  const hasHtml = Boolean(safeHtml.trim());
  const timeStatus = getTimeStatus(email.analysis?.event_end_at);

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-zinc-950/25 backdrop-blur-[1px]" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-6 py-4">
          <div className="flex items-center gap-2">
            <span className="rounded bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-700">
              {email.account_name}
            </span>
            {email.analysis && (
              <span className="rounded bg-zinc-900 px-2 py-0.5 text-xs font-medium text-white">
                {CATEGORY_LABEL[email.analysis.category] || email.analysis.category}
              </span>
            )}
          </div>
          <button
            onClick={onClose}
            className="rounded-md p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {email.analysis && (
            <div className="mb-5 rounded-xl border border-zinc-200/90 bg-zinc-50/80 p-4">
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-zinc-700">
                <Sparkles className="h-3.5 w-3.5 text-zinc-900" />
                <span>AI 解析摘要</span>
              </div>
              <p className="text-sm font-medium text-zinc-900">{email.analysis.summary}</p>
              {email.analysis.reason && (
                <p className="mt-1 text-xs text-zinc-500">分流理由：{email.analysis.reason}</p>
              )}
              {(email.analysis.event_time || email.analysis.event_location) && (
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {timeStatus.kind === "expired" && email.analysis.category === "action_required" && !email.is_handled && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-orange-50 px-2 py-0.5 text-xs font-medium text-orange-700 ring-1 ring-inset ring-orange-200">
                      <AlertTriangle className="h-3 w-3" />
                      已过时间 · 请确认是否已完成或需跟进
                    </span>
                  )}
                  {email.analysis.event_time && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${
                        timeStatus.kind === "expired"
                          ? "bg-zinc-100 text-zinc-500 ring-zinc-200 line-through"
                          : timeStatus.kind === "urgent"
                            ? "bg-red-50 text-red-700 ring-red-200"
                            : "bg-amber-50 text-amber-800 ring-amber-200"
                      }`}
                    >
                      <Clock className="h-3 w-3" />
                      {email.analysis.event_time}
                      {timeStatus.kind === "urgent" && timeStatus.badgeText && ` · ${timeStatus.badgeText}`}
                    </span>
                  )}
                  {email.analysis.event_location && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 text-xs text-zinc-600 ring-1 ring-inset ring-zinc-200">
                      <MapPin className="h-3 w-3" />
                      {email.analysis.event_location}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          <h2 className="text-lg font-semibold leading-snug text-zinc-900">{email.subject}</h2>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 pb-4 text-xs text-zinc-500">
            <div>
              <div>
                发件人：<span className="text-zinc-800">{email.sender_name}</span>{" "}
                {email.sender_email && email.sender_email !== email.sender_name && `<${email.sender_email}>`}
              </div>
              <div className="mt-0.5">
                接收邮箱：{email.account_email} · {new Date(email.received_at).toLocaleString("zh-CN")}
              </div>
            </div>

            {hasHtml && (
              <div className="flex rounded-md border border-zinc-200 p-0.5 text-[11px]">
                <button
                  onClick={() => setViewMode("html")}
                  className={`rounded px-2 py-0.5 ${viewMode === "html" ? "bg-zinc-900 text-white" : "text-zinc-500"}`}
                >
                  富文本
                </button>
                <button
                  onClick={() => setViewMode("text")}
                  className={`rounded px-2 py-0.5 ${viewMode === "text" ? "bg-zinc-900 text-white" : "text-zinc-500"}`}
                >
                  纯文本
                </button>
              </div>
            )}
          </div>

          <div className="mt-5">
            {loading ? (
              <div className="py-12 text-center text-sm text-zinc-400">正在加载原文...</div>
            ) : hasHtml && viewMode === "html" ? (
              <div className="email-html-body" dangerouslySetInnerHTML={{ __html: safeHtml }} />
            ) : (
              <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-zinc-800">
                {email.body_text || email.snippet || "(邮件正文为空)"}
              </pre>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-zinc-200 bg-zinc-50/70 px-6 py-3.5">
          <span className="text-xs text-zinc-400">仅本地状态标记，绝不修改原邮箱</span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => onToggleStarred(email)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                email.is_starred
                  ? "border-amber-300 bg-amber-50 text-amber-700"
                  : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
              }`}
            >
              <Star className={`h-3.5 w-3.5 ${email.is_starred ? "fill-amber-400" : ""}`} />
              {email.is_starred ? "已收藏" : "收藏"}
            </button>
            <button
              onClick={() => onToggleHandled(email)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                email.is_handled
                  ? "bg-emerald-600 text-white hover:bg-emerald-700"
                  : "bg-zinc-900 text-white hover:bg-zinc-800"
              }`}
            >
              <Check className="h-3.5 w-3.5" />
              {email.is_handled ? "已处理（点击撤销）" : "标记已处理"}
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
