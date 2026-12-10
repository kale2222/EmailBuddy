import { useEffect, useMemo, useState } from "react";
import DOMPurify from "dompurify";
import { AlertTriangle, Ban, Check, ChevronDown, ChevronRight, Clock, MapPin, MessagesSquare, Paperclip, ShieldPlus, Sparkles, Star, X } from "lucide-react";
import type { EmailCategory, EmailItem, RuleType } from "../types";
import { getTimeStatus } from "../utils/timeStatus";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "./ui/sheet";

function sanitizeEmailHtml(html?: string): string {
  if (!html) return "";
  return DOMPurify.sanitize(html, {
    FORBID_TAGS: ["script", "iframe", "object", "embed", "form"],
    FORBID_ATTR: ["onerror", "onload", "onclick"],
  });
}

interface EmailDrawerProps {
  email: EmailItem | null;
  loading: boolean;
  onClose: () => void;
  onToggleHandled: (email: EmailItem) => void;
  onToggleStarred: (email: EmailItem) => void;
  onCorrectCategory: (email: EmailItem, category: EmailCategory) => void;
  onQuickSenderRule: (senderEmail: string, ruleType: RuleType, note?: string) => void;
}

const CATEGORY_PILLS: Array<{ key: EmailCategory; label: string }> = [
  { key: "action_required", label: "待办与截止" },
  { key: "event_opportunity", label: "活动与机会" },
  { key: "fyi", label: "值得了解" },
  { key: "noise", label: "已过滤噪音" },
];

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
  onCorrectCategory,
  onQuickSenderRule,
}: EmailDrawerProps) {
  const [viewMode, setViewMode] = useState<"html" | "text">("html");
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    setHistoryOpen(false);
  }, [email?.id]);

  const safeHtml = useMemo(() => sanitizeEmailHtml(email?.body_html), [email?.body_html]);

  const sanitizedHistory = useMemo(
    () =>
      (email?.thread_history || []).map((item) => ({
        ...item,
        safeHtml: sanitizeEmailHtml(item.body_html),
      })),
    [email?.thread_history],
  );

  const hasHtml = Boolean(safeHtml.trim());
  const hasAnyHtml = hasHtml || sanitizedHistory.some((item) => Boolean(item.safeHtml.trim()));
  const timeStatus = getTimeStatus(email?.analysis?.event_end_at);

  return (
    <Sheet open={email !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent>
        {email && (
          <>
            {/* Header */}
            <div className="flex items-center justify-between border-b border-zinc-200 px-6 py-4">
              <div className="flex items-center gap-2">
                <Badge variant="secondary">{email.account_name}</Badge>
                {email.analysis && (
                  <Badge variant="default">
                    {CATEGORY_LABEL[email.analysis.category] || email.analysis.category}
                  </Badge>
                )}
                {email.has_attachments && (
                  <Badge variant="outline">
                    <Paperclip className="h-3 w-3" />
                    含附件
                  </Badge>
                )}
              </div>
              <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭抽屉">
                <X className="h-4 w-4" />
              </Button>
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
                      {timeStatus.kind === "expired" &&
                        email.analysis.category === "action_required" &&
                        !email.is_handled && (
                          <Badge variant="warning">
                            <AlertTriangle className="h-3 w-3" />
                            已过时间 · 请确认是否已完成或需跟进
                          </Badge>
                        )}
                      {email.analysis.event_time && (
                        <Badge
                          variant={
                            timeStatus.kind === "expired"
                              ? "secondary"
                              : timeStatus.kind === "urgent"
                                ? "danger"
                                : "amber"
                          }
                          className={timeStatus.kind === "expired" ? "line-through text-zinc-500" : ""}
                        >
                          <Clock className="h-3 w-3" />
                          {email.analysis.event_time}
                          {timeStatus.kind === "urgent" &&
                            timeStatus.badgeText &&
                            ` · ${timeStatus.badgeText}`}
                        </Badge>
                      )}
                      {email.analysis.event_location && (
                        <Badge variant="outline">
                          <MapPin className="h-3 w-3" />
                          {email.analysis.event_location}
                        </Badge>
                      )}
                    </div>
                  )}

                  {/* 1-click category correction + VIP/Block sender rules */}
                  <div className="mt-3 space-y-2 border-t border-zinc-200/80 pt-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 text-[11px] text-zinc-400">纠偏分类：</span>
                      {CATEGORY_PILLS.map((cat) => {
                        const active = email.analysis?.category === cat.key;
                        return (
                          <button
                            key={cat.key}
                            onClick={() => !active && onCorrectCategory(email, cat.key)}
                            className={`cursor-pointer rounded-md px-2 py-0.5 text-[11px] transition ${
                              active
                                ? "bg-zinc-900 font-medium text-white"
                                : "border border-zinc-200 bg-white text-zinc-600 hover:border-zinc-400 hover:text-zinc-900"
                            }`}
                          >
                            {cat.label}
                          </button>
                        );
                      })}
                    </div>

                    {email.sender_email && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="mr-1 text-[11px] text-zinc-400">发件人规则：</span>
                        <button
                          onClick={() =>
                            onQuickSenderRule(email.sender_email, "vip", email.sender_name || "")
                          }
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50/70 px-2 py-0.5 text-[11px] font-medium text-emerald-700 transition hover:bg-emerald-100"
                        >
                          <ShieldPlus className="h-3 w-3" />
                          设为 VIP（以后直进待办）
                        </button>
                        <button
                          onClick={() =>
                            onQuickSenderRule(email.sender_email, "block", email.sender_name || "")
                          }
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-600 transition hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                        >
                          <Ban className="h-3 w-3" />
                          屏蔽发件人（0 Token 拦截）
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <SheetTitle className="text-lg font-semibold leading-snug text-zinc-900">
                {email.subject}
              </SheetTitle>
              <SheetDescription className="sr-only">邮件原文内容查看</SheetDescription>

              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 pb-4 text-xs text-zinc-500">
                <div>
                  <div>
                    发件人：<span className="text-zinc-800">{email.sender_name}</span>{" "}
                    {email.sender_email &&
                      email.sender_email !== email.sender_name &&
                      `<${email.sender_email}>`}
                  </div>
                  <div className="mt-0.5">
                    接收邮箱：{email.account_email} · {new Date(email.received_at).toLocaleString("zh-CN")}
                  </div>
                </div>

                {hasAnyHtml && (
                  <div className="flex rounded-md border border-zinc-200 p-0.5 text-[11px]">
                    <button
                      onClick={() => setViewMode("html")}
                      className={`cursor-pointer rounded px-2 py-0.5 ${
                        viewMode === "html" ? "bg-zinc-900 text-white" : "text-zinc-500"
                      }`}
                    >
                      富文本
                    </button>
                    <button
                      onClick={() => setViewMode("text")}
                      className={`cursor-pointer rounded px-2 py-0.5 ${
                        viewMode === "text" ? "bg-zinc-900 text-white" : "text-zinc-500"
                      }`}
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

              {/* Earlier messages in the same thread */}
              {sanitizedHistory.length > 0 && (
                <div className="mt-8 border-t border-zinc-200 pt-5">
                  <button
                    onClick={() => setHistoryOpen((v) => !v)}
                    className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-zinc-200 bg-zinc-50/70 px-3.5 py-2.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100/70"
                  >
                    <span className="flex items-center gap-1.5">
                      {historyOpen ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                      <MessagesSquare className="h-3.5 w-3.5 text-zinc-500" />
                      <span>历史往返邮件（{sanitizedHistory.length} 封更早邮件）</span>
                    </span>
                    <span className="text-zinc-400">{historyOpen ? "收起" : "展开查看"}</span>
                  </button>
                  {historyOpen && (
                    <div className="mt-3 space-y-3">
                      {sanitizedHistory.map((h) => {
                        const itemHasHtml = Boolean(h.safeHtml.trim());
                        return (
                          <div
                            key={h.id}
                            className="rounded-xl border border-zinc-200/80 bg-white p-4 shadow-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
                              <span className="font-medium text-zinc-800">
                                {h.sender_name || h.sender_email}
                              </span>
                              <span>{new Date(h.received_at).toLocaleString("zh-CN")}</span>
                            </div>
                            <div className="mt-1 border-b border-zinc-100 pb-2 text-xs font-medium text-zinc-700">
                              {h.subject}
                            </div>
                            <div className="mt-3">
                              {itemHasHtml && viewMode === "html" ? (
                                <div
                                  className="email-html-body overflow-x-auto"
                                  dangerouslySetInnerHTML={{ __html: h.safeHtml }}
                                />
                              ) : (
                                <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-zinc-600">
                                  {h.body_text || h.snippet || "(邮件正文为空)"}
                                </pre>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between border-t border-zinc-200 bg-zinc-50/70 px-6 py-3.5">
              <span className="text-xs text-zinc-400">仅本地状态标记，绝不修改原邮箱</span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  onClick={() => onToggleStarred(email)}
                  className={
                    email.is_starred
                      ? "border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100"
                      : ""
                  }
                >
                  <Star className={`h-3.5 w-3.5 ${email.is_starred ? "fill-amber-400" : ""}`} />
                  {email.is_starred ? "已收藏" : "收藏"}
                </Button>
                <Button
                  variant={email.is_handled ? "success" : "default"}
                  onClick={() => onToggleHandled(email)}
                >
                  <Check className="h-3.5 w-3.5" />
                  {email.is_handled ? "已处理（点击撤销）" : "标记已处理"}
                </Button>
              </div>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
