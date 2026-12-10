import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  Check,
  Clock,
  MapPin,
  MessagesSquare,
  Paperclip,
  Star,
} from "lucide-react";
import type { EmailCategory, EmailItem } from "../types";
import { getTimeStatus } from "../utils/timeStatus";

interface EmailCardProps {
  email: EmailItem;
  selected?: boolean;
  onOpen: (email: EmailItem) => void;
  onToggleHandled: (email: EmailItem) => void;
  onToggleStarred: (email: EmailItem) => void;
  onCorrectCategory: (email: EmailItem, category: EmailCategory) => void;
}

const DOT_MAP: Record<EmailCategory, string> = {
  action_required: "bg-[#C43B2B]",
  event_opportunity: "bg-[#C47B1B]",
  fyi: "bg-[#3B6E8C]",
  noise: "bg-stone-400",
};

const CATEGORY_OPTIONS: Array<{ value: EmailCategory; label: string; dot: string }> = [
  { value: "action_required", label: "待办与截止", dot: "bg-[#C43B2B]" },
  { value: "event_opportunity", label: "活动与机会", dot: "bg-[#C47B1B]" },
  { value: "fyi", label: "值得了解", dot: "bg-[#3B6E8C]" },
  { value: "noise", label: "已过滤噪音", dot: "bg-stone-400" },
];

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();
  const hhmm = new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  if (isToday) return `今天 ${hhmm}`;
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hhmm}`;
}

export function EmailCard({
  email,
  selected = false,
  onOpen,
  onToggleHandled,
  onToggleStarred,
  onCorrectCategory,
}: EmailCardProps) {
  const analysis = email.analysis;
  const dotClass = analysis ? DOT_MAP[analysis.category] : "bg-[#C47B1B]";
  const timeStatus = getTimeStatus(analysis?.event_end_at);
  const isExpired = timeStatus.kind === "expired";
  const isExpiredUnhandledAction =
    isExpired && analysis?.category === "action_required" && !email.is_handled;
  const isVip = analysis?.triage_source === "llm_vip" || analysis?.triage_source === "rule_vip";

  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const moveBtnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      const t = ev.target as Node;
      if (menuRef.current?.contains(t) || moveBtnRef.current?.contains(t)) return;
      setMenuOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setMenuOpen(false);
    };
    const onScroll = () => setMenuOpen(false);
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [menuOpen]);

  function openCategoryMenu() {
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    const rect = moveBtnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const menuWidth = 156;
    const menuHeight = 164;
    const top =
      rect.bottom + 6 + menuHeight > window.innerHeight
        ? Math.max(8, rect.top - menuHeight - 6)
        : rect.bottom + 6;
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    setMenuPos({ top, left });
    setMenuOpen(true);
  }

  return (
    <article
      data-email-id={email.id}
      aria-selected={selected}
      className={`group relative px-4 py-3.5 transition-colors duration-150 ${
        selected
          ? "bg-[#EFECE4]/80"
          : email.is_handled
            ? "bg-white/60 hover:bg-[#F8F6F1]"
            : "bg-white hover:bg-[#FAF9F6]"
      }`}
    >
      <div className="flex items-start justify-between gap-4">
        {/* Main clickable row surface */}
        <button
          type="button"
          onClick={() => onOpen(email)}
          className={`min-w-0 flex-1 cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5643]/35 focus-visible:ring-offset-2 focus-visible:ring-offset-white ${
            email.is_handled ? "opacity-55" : isExpired ? "opacity-75" : ""
          }`}
        >
          {/* Row 1: Quiet sender + account + timestamp */}
          <div className="flex items-center gap-2 text-xs text-stone-500">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`}
              aria-hidden="true"
            />
            <span className="truncate font-medium text-stone-700">
              {email.sender_name || email.sender_email}
            </span>
            {isVip && (
              <span className="shrink-0 rounded bg-[#FDF6EC] px-1.5 py-px text-[10px] font-semibold tracking-wide text-[#9A560A] ring-1 ring-inset ring-[#E9CFA8]/80">
                VIP
              </span>
            )}
            <span className="text-stone-300" aria-hidden="true">
              ·
            </span>
            <span className="shrink-0 text-[11.5px] text-stone-400">{email.account_name}</span>
            {(email.thread_count ?? 1) > 1 && (
              <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] tabular-nums text-stone-400">
                <MessagesSquare className="h-2.5 w-2.5" aria-hidden="true" />
                {email.thread_count}
              </span>
            )}
            {email.has_attachments && (
              <Paperclip
                className="h-3 w-3 shrink-0 text-stone-400"
                aria-label="含附件"
              />
            )}
          </div>

          {/* Row 2: Crisp headline (AI summary or subject) */}
          <h3 className="mt-1 text-[14.5px] font-medium leading-snug tracking-[-0.005em] text-[#1C1917]">
            {analysis ? analysis.summary : email.subject}
          </h3>

          {/* Row 3: Original subject + minimal actionable time/location signal */}
          {analysis ? (
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
              <span className="max-w-[52ch] truncate text-stone-400">{email.subject}</span>

              {isExpiredUnhandledAction && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded bg-[#FFF4E8] px-1.5 py-0.5 text-[11px] font-medium text-[#B54708] ring-1 ring-inset ring-[#F6D0A7]/90">
                  <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                  已过时间 · 待确认
                </span>
              )}

              {analysis.event_time && (
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${
                    timeStatus.kind === "expired"
                      ? "bg-stone-100 text-stone-400 line-through"
                      : timeStatus.kind === "urgent"
                        ? "bg-[#FEF2F0] text-[#B42318] ring-1 ring-inset ring-[#F5C6BE]/90"
                        : "bg-[#FDF6EC] text-[#9A560A] ring-1 ring-inset ring-[#E9CFA8]/80"
                  }`}
                >
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  {analysis.event_time}
                  {timeStatus.kind === "urgent" && timeStatus.badgeText && (
                    <span className="font-semibold">· {timeStatus.badgeText}</span>
                  )}
                </span>
              )}

              {analysis.event_location && (
                <span className="inline-flex max-w-[26ch] items-center gap-1 truncate text-[11.5px] text-stone-400">
                  <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">{analysis.event_location}</span>
                </span>
              )}
            </div>
          ) : (
            <p className="mt-1 flex items-center gap-1 text-xs text-[#9A560A]">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {email.analysis_status === "failed"
                  ? `AI 分析失败：${email.analysis_error || "请检查模型配置"}`
                  : "等待 AI 分析…"}
              </span>
            </p>
          )}
        </button>

        {/* Right column: Timestamp at rest, crisp quick actions on hover/focus */}
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <span className="text-[11.5px] tabular-nums text-stone-400">
            {formatTime(email.received_at)}
          </span>

          <div
            className={`flex items-center gap-0.5 rounded-lg border border-stone-200/80 bg-[#FCFBF9] p-0.5 transition-opacity duration-150 ${
              menuOpen || email.is_starred || email.is_handled || selected
                ? "opacity-100"
                : "opacity-0 focus-within:opacity-100 group-hover:opacity-100"
            }`}
          >
            <button
              ref={moveBtnRef}
              type="button"
              onClick={openCategoryMenu}
              aria-label="修改分类"
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              title="修改分类"
              className="cursor-pointer rounded-md p-1 text-stone-400 transition-colors hover:bg-stone-200/60 hover:text-[#1C1917] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5643]/35"
            >
              <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => onToggleStarred(email)}
              aria-label={email.is_starred ? "取消收藏" : "收藏邮件"}
              title={email.is_starred ? "取消收藏 (s)" : "收藏 (s)"}
              className={`cursor-pointer rounded-md p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5643]/35 ${
                email.is_starred
                  ? "text-[#C47B1B] hover:bg-[#FDF6EC]"
                  : "text-stone-400 hover:bg-stone-200/60 hover:text-[#1C1917]"
              }`}
            >
              <Star
                className={`h-3.5 w-3.5 ${email.is_starred ? "fill-[#C47B1B]" : ""}`}
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              onClick={() => onToggleHandled(email)}
              aria-label={email.is_handled ? "取消已处理" : "标记已处理"}
              title={email.is_handled ? "取消已处理 (e)" : "标记已处理 (e)"}
              className={`cursor-pointer rounded-md p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5643]/35 ${
                email.is_handled
                  ? "bg-[#ECF5F1] text-[#1E5643]"
                  : "text-stone-400 hover:bg-stone-200/60 hover:text-[#1E5643]"
              }`}
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Portal Category Popover (never clipped by overflow ancestors) */}
      {menuOpen &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label="移动到分类"
            style={{ top: menuPos.top, left: menuPos.left }}
            className="fixed z-50 w-40 rounded-xl border border-stone-200/90 bg-white p-1 shadow-[0_12px_32px_rgba(28,25,23,0.12)]"
          >
            <div className="px-2 py-1 text-[10.5px] font-medium text-stone-400">移至分类</div>
            {CATEGORY_OPTIONS.map((opt) => {
              const active = analysis?.category === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => {
                    setMenuOpen(false);
                    if (!active) onCorrectCategory(email, opt.value);
                  }}
                  className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5643]/35 ${
                    active
                      ? "bg-[#F5F3EE] font-medium text-[#1C1917]"
                      : "text-stone-700 hover:bg-[#FAF9F6]"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span className={`h-1.5 w-1.5 rounded-full ${opt.dot}`} aria-hidden="true" />
                    <span>{opt.label}</span>
                  </span>
                  {active && <Check className="h-3 w-3 text-[#1E5643]" aria-hidden="true" />}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </article>
  );
}
