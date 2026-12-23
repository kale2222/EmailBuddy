import { useEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "dompurify";
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  MapPin,
  MessagesSquare,
  Paperclip,
  PenLine,
  ShieldPlus,
  SlidersHorizontal,
  Star,
} from "lucide-react";
import type { EmailCategory, EmailItem, RuleType } from "../types";
import { api } from "../api/client";
import { getTimeStatus } from "../utils/timeStatus";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { SnoozePopover, formatSnoozeTime } from "./EmailCard";

let emailPurifyHookRegistered = false;

function ensureEmailPurifyHook(): void {
  if (emailPurifyHookRegistered) return;
  emailPurifyHookRegistered = true;
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "IMG") {
      // Prevent hotlink 403s from external Chinese CDNs (WeChat/QQ/campus) and protect privacy
      const src = node.getAttribute("src") || "";
      if (src.startsWith("http://") || src.startsWith("https://") || src.startsWith("//")) {
        node.setAttribute("referrerpolicy", "no-referrer");
      }
      if (!node.getAttribute("loading")) {
        node.setAttribute("loading", "lazy");
      }
    } else if (node.tagName === "A") {
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener noreferrer");
    }
  });
}

function sanitizeEmailHtml(html?: string): string {
  if (!html) return "";
  ensureEmailPurifyHook();
  return DOMPurify.sanitize(html, {
    FORBID_TAGS: ["script", "iframe", "object", "embed", "form"],
    FORBID_ATTR: ["onerror", "onload", "onclick"],
    ADD_ATTR: ["target", "rel", "referrerpolicy", "loading"],
  });
}

export interface EmailReadingPaneProps {
  email: EmailItem | null;
  loading: boolean;
  onBackToBriefing?: () => void;
  backLabel?: string;
  onToggleHandled: (email: EmailItem) => void;
  onToggleStarred: (email: EmailItem) => void;
  onCorrectCategory: (email: EmailItem, category: EmailCategory) => void;
  onQuickSenderRule: (senderEmail: string, ruleType: RuleType, note?: string) => void;
  onAskAgent?: (email: EmailItem, initialPrompt?: string) => void;
  onSnooze?: (email: EmailItem, snoozedUntil: string | null) => void;
}

const CATEGORY_PILLS: Array<{ key: EmailCategory; label: string; dot: string }> = [
  { key: "action_required", label: "待办与截止", dot: "bg-urgent" },
  { key: "event_opportunity", label: "活动与机会", dot: "bg-event" },
  { key: "fyi", label: "值得了解", dot: "bg-fyi" },
  { key: "noise", label: "已过滤噪音", dot: "bg-ink-faint" },
];

const CATEGORY_LABEL: Record<string, string> = {
  action_required: "待办与截止",
  event_opportunity: "活动与机会",
  fyi: "值得了解",
  noise: "已过滤噪音",
};

function getTriageSourceLabel(source?: string): string | null {
  if (!source) return null;
  if (source === "llm_vip" || source === "rule_vip") return "重要发件人";
  if (source === "manual") return "手动调整";
  if (source.startsWith("rule_")) return "按你的规则";
  return "智能归类";
}

function formatReceivedAt(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(dt);
}

export function EmailReadingPane({
  email,
  loading,
  onBackToBriefing,
  backLabel = "返回晨报",
  onToggleHandled,
  onToggleStarred,
  onCorrectCategory,
  onQuickSenderRule,
  onAskAgent,
  onSnooze,
}: EmailReadingPaneProps) {
  const [viewMode, setViewMode] = useState<"html" | "text">("html");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const snoozeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setHistoryOpen(false);
    setControlsOpen(false);
    setSnoozeOpen(false);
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

  if (!email) {
    if (!loading) return null;
    return (
      <div className="flex h-full flex-col bg-canvas animate-fade-in">
        <div className="flex-1 overflow-y-auto px-6 py-8 lg:px-10">
          <div className="mx-auto w-full max-w-[720px] space-y-4" aria-busy="true" aria-label="正在加载邮件">
            <div className="h-4 w-40 animate-pulse rounded bg-hover" />
            <div className="h-6 w-3/4 animate-pulse rounded bg-hover" />
            <div className="h-4 w-1/2 animate-pulse rounded bg-hover" />
            <div className="mt-6 space-y-3 pt-4">
              <div className="h-4 w-full animate-pulse rounded bg-hover" />
              <div className="h-4 w-11/12 animate-pulse rounded bg-hover" />
              <div className="h-4 w-4/5 animate-pulse rounded bg-hover" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  const hasHtml = Boolean(safeHtml.trim());
  const hasAnyHtml = hasHtml || sanitizedHistory.some((item) => Boolean(item.safeHtml.trim()));
  const timeStatus = getTimeStatus(email.analysis?.event_end_at);
  const sourceLabel = getTriageSourceLabel(email.analysis?.triage_source);

  return (
    <div className="flex h-full flex-col bg-canvas animate-fade-in">
      {/* Scrollable Reading Area */}
      <div className="flex-1 overflow-y-auto px-6 py-6 lg:px-10 lg:py-8">
        <div className="mx-auto w-full max-w-[720px]">
          {/* Breadcrumb & Meta Row */}
          <div className="flex flex-wrap items-center gap-2">
            {onBackToBriefing && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onBackToBriefing}
                className="-ml-2 mr-1 text-ink-muted hover:text-ink"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                {backLabel}
              </Button>
            )}
            <Badge variant="secondary">{email.account_name}</Badge>
            {email.analysis && (
              <Badge variant="default">
                {CATEGORY_LABEL[email.analysis.category] || email.analysis.category}
              </Badge>
            )}
            {sourceLabel && <Badge variant="outline">{sourceLabel}</Badge>}
            {email.has_attachments &&
              (onAskAgent ? (
                <button
                  type="button"
                  onClick={() => onAskAgent(email, "帮我读取这封邮件的附件内容并总结要点")}
                  title="点击让伙伴按需解读附件"
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-hairline bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30"
                >
                  <Paperclip className="h-3 w-3" aria-hidden="true" />
                  含附件
                </button>
              ) : (
                <Badge variant="outline">
                  <Paperclip className="h-3 w-3" aria-hidden="true" />
                  含附件
                </Badge>
              ))}
          </div>

          {/* 20px Email Subject */}
          <h1 className="mt-3 text-pretty text-[20px] font-semibold leading-snug tracking-[-0.02em] text-ink">
            {email.subject}
          </h1>

          {/* Sender, Timestamp & Format Switcher */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-b border-hairline-soft pb-4 text-[12px] text-ink-muted">
            <div className="min-w-0">
              <div className="truncate">
                <span className="font-medium text-ink">{email.sender_name}</span>
                {email.sender_email && email.sender_email !== email.sender_name && (
                  <span className="ml-1.5 text-ink-faint">&lt;{email.sender_email}&gt;</span>
                )}
              </div>
              <div className="mt-0.5 tabular-nums text-ink-faint">
                收件箱 {email.account_email} · {formatReceivedAt(email.received_at)}
              </div>
            </div>

            {hasAnyHtml && (
              <div
                role="group"
                aria-label="邮件显示模式"
                className="flex shrink-0 rounded-md border border-hairline-soft bg-sidebar p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  onClick={() => setViewMode("html")}
                  className={`cursor-pointer rounded-[5px] px-2 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 ${
                    viewMode === "html"
                      ? "bg-canvas font-medium text-ink"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  富文本
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("text")}
                  className={`cursor-pointer rounded-[5px] px-2 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 ${
                    viewMode === "text"
                      ? "bg-canvas font-medium text-ink"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  纯文本
                </button>
              </div>
            )}
          </div>

          {/* Lightweight Collapsible AI Insight Bar */}
          {email.analysis && (
            <section
              aria-label="邮件要点摘要"
              className="mt-5 rounded-lg bg-sidebar/80 px-4 py-3"
            >
              <p className="text-[13.5px] font-medium leading-relaxed text-ink-secondary">
                {email.analysis.summary}
              </p>

              {email.analysis.reason && (
                <p className="mt-1 text-[12px] leading-relaxed text-ink-muted">
                  为什么在这里：{email.analysis.reason}
                </p>
              )}

              {(email.analysis.event_time ||
                email.analysis.event_end_at ||
                email.analysis.event_location ||
                email.analysis.tags.length > 0) && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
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
                        timeStatus.kind === "expired" ? "text-ink-faint line-through" : ""
                      }
                    >
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {email.analysis.event_time}
                      {timeStatus.kind === "urgent" &&
                        timeStatus.badgeText &&
                        ` · ${timeStatus.badgeText}`}
                    </Badge>
                  )}
                  {email.analysis.event_end_at && (
                    <a
                      href={api.getEmailCalendarUrl(email.id)}
                      download
                      title="加入日历 (.ics)"
                      className="inline-flex items-center gap-1 rounded-full border border-hairline bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30"
                    >
                      <CalendarPlus className="h-3 w-3" aria-hidden="true" />
                      加入日历
                    </a>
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
                      className="rounded-md bg-canvas px-1.5 py-0.5 text-[11px] text-ink-muted ring-1 ring-inset ring-hairline"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}

              {/* Toggleable Category & Sender Rule Controls */}
              <div className="mt-3 border-t border-hairline-soft pt-2.5">
                <button
                  type="button"
                  onClick={() => setControlsOpen((v) => !v)}
                  aria-expanded={controlsOpen}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-ink-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30"
                >
                  <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
                  <span>调整分类与规则</span>
                  {controlsOpen ? (
                    <ChevronDown className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3 w-3" aria-hidden="true" />
                  )}
                </button>

                {controlsOpen && (
                  <div className="mt-2.5 space-y-2 animate-fade-in">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 text-[11px] text-ink-faint">移到…</span>
                      {CATEGORY_PILLS.map((cat) => {
                        const active = email.analysis?.category === cat.key;
                        return (
                          <button
                            key={cat.key}
                            type="button"
                            onClick={() => !active && onCorrectCategory(email, cat.key)}
                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 ${
                              active
                                ? "bg-ink font-medium text-white"
                                : "border border-hairline bg-canvas text-ink-secondary hover:bg-hover hover:text-ink"
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${active ? "bg-canvas/80" : cat.dot}`}
                              aria-hidden="true"
                            />
                            {cat.label}
                          </button>
                        );
                      })}
                    </div>

                    {email.sender_email && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="mr-1 text-[11px] text-ink-faint">发件人</span>
                        <button
                          type="button"
                          onClick={() =>
                            onQuickSenderRule(email.sender_email, "vip", email.sender_name || "")
                          }
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-selected px-2 py-0.5 text-[11px] font-medium text-accent transition-colors hover:bg-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30"
                        >
                          <ShieldPlus className="h-3 w-3" aria-hidden="true" />
                          设为重要发件人
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onQuickSenderRule(email.sender_email, "block", email.sender_name || "")
                          }
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-hairline bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink-secondary transition-colors hover:border-urgent/30 hover:bg-urgent-soft hover:text-urgent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30"
                        >
                          <Ban className="h-3 w-3" aria-hidden="true" />
                          屏蔽此发件人
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Email Body */}
          <div className="mt-6">
            {loading ? (
              <div className="space-y-3 py-4" aria-busy="true" aria-label="正在加载原文">
                <div className="h-4 w-5/6 animate-pulse rounded bg-hover" />
                <div className="h-4 w-full animate-pulse rounded bg-hover" />
                <div className="h-4 w-4/5 animate-pulse rounded bg-hover" />
                <div className="h-4 w-2/3 animate-pulse rounded bg-hover" />
              </div>
            ) : hasHtml && viewMode === "html" ? (
              <div
                className="email-html-body"
                dangerouslySetInnerHTML={{ __html: safeHtml }}
              />
            ) : (
              <pre className="max-w-[68ch] whitespace-pre-wrap font-sans text-[14.5px] leading-[1.78] text-ink-secondary">
                {email.body_text || email.snippet || "(邮件正文为空)"}
              </pre>
            )}
          </div>

          {/* Collapsible Thread History (Hairline Style) */}
          {sanitizedHistory.length > 0 && (
            <section aria-label="历史往返邮件" className="mt-8 border-t border-hairline-soft pt-4">
              <button
                type="button"
                onClick={() => setHistoryOpen((v) => !v)}
                aria-expanded={historyOpen}
                className="flex w-full cursor-pointer items-center justify-between rounded-md px-2 py-2 text-[12px] font-medium text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30"
              >
                <span className="flex items-center gap-1.5">
                  {historyOpen ? (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <MessagesSquare className="h-3.5 w-3.5 text-ink-faint" aria-hidden="true" />
                  <span>历史往返邮件（{sanitizedHistory.length} 封更早邮件）</span>
                </span>
                <span className="text-[11px] text-ink-faint">
                  {historyOpen ? "收起" : "展开查看"}
                </span>
              </button>

              {historyOpen && (
                <div className="mt-2 divide-y divide-hairline-soft border-t border-hairline-soft">
                  {sanitizedHistory.map((h) => {
                    const itemHasHtml = Boolean(h.safeHtml.trim());
                    return (
                      <div key={h.id} className="py-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-muted">
                          <span className="font-medium text-ink">
                            {h.sender_name || h.sender_email}
                          </span>
                          <span className="tabular-nums text-ink-faint">
                            {formatReceivedAt(h.received_at)}
                          </span>
                        </div>
                        <div className="mt-1 pb-2 text-[12px] font-medium text-ink-secondary">
                          {h.subject}
                        </div>
                        <div className="mt-1.5">
                          {itemHasHtml && viewMode === "html" ? (
                            <div
                              className="email-html-body overflow-x-auto"
                              dangerouslySetInnerHTML={{ __html: h.safeHtml }}
                            />
                          ) : (
                            <pre className="max-w-[68ch] whitespace-pre-wrap font-sans text-[13.5px] leading-relaxed text-ink-secondary">
                              {h.body_text || h.snippet || "(邮件正文为空)"}
                            </pre>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {/* Quiet Sticky Footer */}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline bg-canvas px-6 py-2.5">
        <span className="text-[11px] text-ink-faint">
          <span className="hidden sm:inline">j/k 切换 · e 已处理 · s 收藏 · </span>
          仅本地标记
        </span>

        <div className="flex items-center gap-2">
          {onAskAgent && (
            <Button
              variant="outline"
              onClick={() => onAskAgent(email)}
              title="对着这封邮件提问或一键拟回复"
            >
              <PenLine className="h-3.5 w-3.5" aria-hidden="true" />
              问伙伴 / 拟回复
            </Button>
          )}
          {onSnooze && (
            <Button
              ref={snoozeBtnRef}
              variant="outline"
              onClick={() => setSnoozeOpen((v) => !v)}
              aria-expanded={snoozeOpen}
              aria-haspopup="menu"
              title={
                email.snoozed_until
                  ? `已延后至 ${formatSnoozeTime(email.snoozed_until)} · 点击调整或取消`
                  : "稍后提醒"
              }
              className={
                email.snoozed_until
                  ? "border-accent/30 bg-selected text-accent hover:bg-selected/80"
                  : ""
              }
            >
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              稍后提醒
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => onToggleStarred(email)}
            className={
              email.is_starred
                ? "border-event/30 bg-event-soft text-event hover:bg-event-soft/80"
                : ""
            }
          >
            <Star
              className={`h-3.5 w-3.5 ${email.is_starred ? "fill-event text-event" : ""}`}
              aria-hidden="true"
            />
            {email.is_starred ? "已收藏" : "收藏"}
          </Button>
          <Button
            variant={email.is_handled ? "success" : "default"}
            onClick={() => onToggleHandled(email)}
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            {email.is_handled ? "已处理" : "标记已处理"}
          </Button>
        </div>
      </footer>

      {/* Upward snooze preset menu (portal, clamped to viewport) */}
      {snoozeOpen && onSnooze && (
        <SnoozePopover
          email={email}
          anchorEl={snoozeBtnRef.current}
          onClose={() => setSnoozeOpen(false)}
          onSnooze={onSnooze}
        />
      )}
    </div>
  );
}
