import { useEffect, useMemo, useState } from "react";
import DOMPurify from "dompurify";
import {
  AlertTriangle,
  Ban,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  MapPin,
  MessagesSquare,
  Paperclip,
  PenLine,
  ShieldPlus,
  Star,
  X,
} from "lucide-react";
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
  onAskAgent?: (email: EmailItem, initialPrompt?: string) => void;
}

const CATEGORY_PILLS: Array<{ key: EmailCategory; label: string; dot: string }> = [
  { key: "action_required", label: "待办与截止", dot: "bg-[#D93025]" },
  { key: "event_opportunity", label: "活动与机会", dot: "bg-[#C26B0A]" },
  { key: "fyi", label: "值得了解", dot: "bg-[#3B6E8C]" },
  { key: "noise", label: "已过滤噪音", dot: "bg-[#98989F]" },
];

const CATEGORY_LABEL: Record<string, string> = {
  action_required: "待办与截止",
  event_opportunity: "活动与机会",
  fyi: "值得了解",
  noise: "已过滤噪音",
};

function getTriageSourceLabel(source?: string): string | null {
  if (!source) return null;
  if (source === "llm_vip") return "VIP 保底 · AI 研判";
  if (source === "rule_vip") return "VIP 保底 · 规则兜底";
  if (source === "manual") return "手动纠偏";
  if (source.startsWith("rule_")) return "0 Token 本地规则";
  return "AI 语义研判";
}

export function EmailDrawer({
  email,
  loading,
  onClose,
  onToggleHandled,
  onToggleStarred,
  onCorrectCategory,
  onQuickSenderRule,
  onAskAgent,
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
    [email?.thread_history]
  );

  const hasHtml = Boolean(safeHtml.trim());
  const hasAnyHtml = hasHtml || sanitizedHistory.some((item) => Boolean(item.safeHtml.trim()));
  const timeStatus = getTimeStatus(email?.analysis?.event_end_at);
  const sourceLabel = getTriageSourceLabel(email?.analysis?.triage_source);

  return (
    <Sheet open={email !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent>
        {email && (
          <>
            {/* Header */}
            <div className="flex items-center justify-between border-b border-black/[0.07] bg-[#F5F6F8] px-6 py-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{email.account_name}</Badge>
                {email.analysis && (
                  <Badge variant="default">
                    {CATEGORY_LABEL[email.analysis.category] || email.analysis.category}
                  </Badge>
                )}
                {sourceLabel && <Badge variant="outline">{sourceLabel}</Badge>}
                {email.has_attachments && (
                  <Badge variant="outline">
                    <Paperclip className="h-3 w-3" aria-hidden="true" />
                    含附件
                  </Badge>
                )}
              </div>
              <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭原文抽屉">
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-6 py-5">
              {email.analysis && (
                <section
                  aria-label="邮件研判详情"
                  className="mb-6 rounded-xl border border-black/[0.08] bg-[#F5F6F8]/70 p-4"
                >
                  <p className="text-[14.5px] font-medium leading-relaxed text-[#1D1D1F]">
                    {email.analysis.summary}
                  </p>

                  {email.analysis.reason && (
                    <p className="mt-1 text-xs leading-relaxed text-[#6E6E73]">
                      研判依据：{email.analysis.reason}
                    </p>
                  )}

                  {(email.analysis.event_time ||
                    email.analysis.event_location ||
                    email.analysis.tags.length > 0) && (
                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      {timeStatus.kind === "expired" &&
                        email.analysis.category === "action_required" &&
                        !email.is_handled && (
                          <Badge variant="warning">
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            已过时间 · 请确认是否已完成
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
                          className={
                            timeStatus.kind === "expired" ? "text-[#86868B] line-through" : ""
                          }
                        >
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {email.analysis.event_time}
                          {timeStatus.kind === "urgent" &&
                            timeStatus.badgeText &&
                            ` · ${timeStatus.badgeText}`}
                        </Badge>
                      )}
                      {email.analysis.event_location && (
                        <Badge variant="outline">
                          <MapPin className="h-3 w-3" aria-hidden="true" />
                          {email.analysis.event_location}
                        </Badge>
                      )}
                      {email.analysis.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md bg-white px-1.5 py-0.5 text-[11px] text-[#6E6E73] ring-1 ring-inset ring-black/[0.08]/80"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* 1-click category correction + VIP/Block sender rules */}
                  <div className="mt-3.5 space-y-2 border-t border-black/[0.07] pt-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 text-[11px] text-[#86868B]">纠偏分类</span>
                      {CATEGORY_PILLS.map((cat) => {
                        const active = email.analysis?.category === cat.key;
                        return (
                          <button
                            key={cat.key}
                            type="button"
                            onClick={() => !active && onCorrectCategory(email, cat.key)}
                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/35 ${
                              active
                                ? "bg-[#1D1D1F] font-medium text-[#FFFFFF]"
                                : "border border-black/[0.08] bg-white text-[#515154] hover:border-black/[0.15] hover:text-[#1D1D1F]"
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${active ? "bg-white/80" : cat.dot}`}
                              aria-hidden="true"
                            />
                            {cat.label}
                          </button>
                        );
                      })}
                    </div>

                    {email.sender_email && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="mr-1 text-[11px] text-[#86868B]">发件人规则</span>
                        <button
                          type="button"
                          onClick={() =>
                            onQuickSenderRule(email.sender_email, "vip", email.sender_name || "")
                          }
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[#C5DDFC] bg-[#EEF5FF] px-2 py-0.5 text-[11px] font-medium text-[#0071E3] transition-colors hover:bg-[#DCEEE6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/35"
                        >
                          <ShieldPlus className="h-3 w-3" aria-hidden="true" />
                          设为 VIP（待办保底）
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onQuickSenderRule(email.sender_email, "block", email.sender_name || "")
                          }
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-black/[0.08] bg-white px-2 py-0.5 text-[11px] font-medium text-[#515154] transition-colors hover:border-[#F5C6BE] hover:bg-[#FFF2F1] hover:text-[#B42318] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/35"
                        >
                          <Ban className="h-3 w-3" aria-hidden="true" />
                          屏蔽发件人（0 Token 拦截）
                        </button>
                      </div>
                    )}
                  </div>
                </section>
              )}

              <SheetTitle className="max-w-[58ch] text-pretty text-[18px] font-semibold leading-snug tracking-[-0.015em] text-[#1D1D1F]">
                {email.subject}
              </SheetTitle>
              <SheetDescription className="sr-only">邮件原文内容查看</SheetDescription>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.07] pb-4 text-xs text-[#6E6E73]">
                <div>
                  <div>
                    <span className="font-medium text-[#1D1D1F]">{email.sender_name}</span>{" "}
                    {email.sender_email && email.sender_email !== email.sender_name && (
                      <span className="text-[#86868B]">&lt;{email.sender_email}&gt;</span>
                    )}
                  </div>
                  <div className="mt-0.5 tabular-nums text-[#86868B]">
                    收件箱 {email.account_email} ·{" "}
                    {new Intl.DateTimeFormat("zh-CN", {
                      year: "numeric",
                      month: "2-digit",
                      day: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                      hour12: false,
                    }).format(new Date(email.received_at))}
                  </div>
                </div>

                {hasAnyHtml && (
                  <div className="flex rounded-lg border border-black/[0.08] bg-[#F5F6F8] p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setViewMode("html")}
                      className={`cursor-pointer rounded-md px-2 py-0.5 transition-colors ${
                        viewMode === "html"
                          ? "bg-white font-medium text-[#1D1D1F] shadow-2xs"
                          : "text-[#6E6E73] hover:text-[#1D1D1F]"
                      }`}
                    >
                      富文本
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode("text")}
                      className={`cursor-pointer rounded-md px-2 py-0.5 transition-colors ${
                        viewMode === "text"
                          ? "bg-white font-medium text-[#1D1D1F] shadow-2xs"
                          : "text-[#6E6E73] hover:text-[#1D1D1F]"
                      }`}
                    >
                      纯文本
                    </button>
                  </div>
                )}
              </div>

              <div className="mt-5">
                {loading ? (
                  <div className="space-y-3 py-4" aria-busy="true" aria-label="正在加载原文">
                    <div className="h-4 w-5/6 animate-pulse rounded bg-black/[0.06]" />
                    <div className="h-4 w-full animate-pulse rounded bg-black/[0.05]" />
                    <div className="h-4 w-4/5 animate-pulse rounded bg-black/[0.05]" />
                    <div className="h-4 w-2/3 animate-pulse rounded bg-black/[0.04]" />
                  </div>
                ) : hasHtml && viewMode === "html" ? (
                  <div
                    className="email-html-body"
                    dangerouslySetInnerHTML={{ __html: safeHtml }}
                  />
                ) : (
                  <pre className="max-w-[68ch] whitespace-pre-wrap font-sans text-[14.5px] leading-[1.78] text-[#1D1D1F]">
                    {email.body_text || email.snippet || "(邮件正文为空)"}
                  </pre>
                )}
              </div>

              {/* Earlier messages in the same thread */}
              {sanitizedHistory.length > 0 && (
                <div className="mt-8 border-t border-black/[0.07] pt-5">
                  <button
                    type="button"
                    onClick={() => setHistoryOpen((v) => !v)}
                    className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-black/[0.08] bg-[#F5F6F8]/70 px-3.5 py-2.5 text-xs font-medium text-[#3A3A3C] transition-colors hover:bg-[#EDEEF1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/35"
                  >
                    <span className="flex items-center gap-1.5">
                      {historyOpen ? (
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <MessagesSquare className="h-3.5 w-3.5 text-[#6E6E73]" aria-hidden="true" />
                      <span>历史往返邮件（{sanitizedHistory.length} 封更早邮件）</span>
                    </span>
                    <span className="text-[#86868B]">{historyOpen ? "收起" : "展开查看"}</span>
                  </button>
                  {historyOpen && (
                    <div className="mt-3 divide-y divide-black/[0.06] overflow-hidden rounded-xl border border-black/[0.08] bg-white">
                      {sanitizedHistory.map((h) => {
                        const itemHasHtml = Boolean(h.safeHtml.trim());
                        return (
                          <div key={h.id} className="p-4">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6E6E73]">
                              <span className="font-medium text-[#1D1D1F]">
                                {h.sender_name || h.sender_email}
                              </span>
                              <span className="tabular-nums text-[#86868B]">
                                {new Date(h.received_at).toLocaleString("zh-CN")}
                              </span>
                            </div>
                            <div className="mt-1 pb-2 text-xs font-medium text-[#515154]">
                              {h.subject}
                            </div>
                            <div className="mt-2">
                              {itemHasHtml && viewMode === "html" ? (
                                <div
                                  className="email-html-body overflow-x-auto"
                                  dangerouslySetInnerHTML={{ __html: h.safeHtml }}
                                />
                              ) : (
                                <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#515154]">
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
            <div className="flex items-center justify-between border-t border-black/[0.07] bg-[#F5F6F8] px-6 py-3">
              <span className="text-[11.5px] text-[#86868B]">
                <span className="hidden sm:inline">j/k 切换 · e 已处理 · s 收藏 · </span>
                仅本地标记，不改动原邮箱
              </span>
              <div className="flex items-center gap-2">
                {onAskAgent && (
                  <Button
                    variant="accent"
                    onClick={() => onAskAgent(email)}
                    title="对着这封邮件提问或一键拟回复"
                  >
                    <PenLine className="h-3.5 w-3.5" aria-hidden="true" />
                    问伙伴 / 拟回复
                  </Button>
                )}
                <Button
                  variant="outline"
                  onClick={() => onToggleStarred(email)}
                  className={
                    email.is_starred
                      ? "border-[#E9CFA8] bg-[#FFF7EB] text-[#9A560A] hover:bg-[#FAECD8]"
                      : ""
                  }
                >
                  <Star
                    className={`h-3.5 w-3.5 ${email.is_starred ? "fill-[#C26B0A] text-[#C26B0A]" : ""}`}
                    aria-hidden="true"
                  />
                  {email.is_starred ? "已收藏" : "收藏"}
                </Button>
                <Button
                  variant={email.is_handled ? "success" : "default"}
                  onClick={() => onToggleHandled(email)}
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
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
