import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRightLeft, CalendarPlus, Check, Clock, MessagesSquare, Paperclip, Star } from "lucide-react";
import type { EmailCategory, EmailItem } from "../types";
import { api } from "../api/client";
import { getTimeStatus } from "../utils/timeStatus";

interface EmailCardProps {
  email: EmailItem;
  selected?: boolean;
  onOpen: (email: EmailItem) => void;
  onToggleHandled: (email: EmailItem) => void;
  onToggleStarred: (email: EmailItem) => void;
  onCorrectCategory: (email: EmailItem, category: EmailCategory) => void;
  onSnooze?: (email: EmailItem, snoozedUntil: string | null) => void;
}

const DOT_MAP: Record<EmailCategory, string> = {
  action_required: "bg-urgent",
  event_opportunity: "bg-event",
  fyi: "bg-fyi",
  noise: "bg-ink-faint",
};

const CATEGORY_OPTIONS: Array<{ value: EmailCategory; label: string }> = [
  { value: "action_required", label: "待办与截止" },
  { value: "event_opportunity", label: "活动与机会" },
  { value: "fyi", label: "值得了解" },
  { value: "noise", label: "已过滤噪音" },
];

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30";

const ICON_BTN = `inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] transition-colors duration-150 ${FOCUS_RING}`;

/** Compact list timestamp: today → 14:05 · this year → 12月20日 · older → 2025/12/20 */
function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return new Intl.DateTimeFormat("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date);
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "昨天";
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}

function formatFullTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function failureDetail(error: string | null): string {
  const stripped = (error || "").replace(/^AI\s*分析失败[：:]\s*/, "").trim();
  return stripped || "请检查模型配置";
}

/* ---------- Shared snooze helpers (also consumed by EmailReadingPane) ---------- */

interface SnoozePreset {
  label: string;
  iso: string;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Local wall-clock ISO without timezone suffix; the backend reads it as local time. */
function toLocalIso(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:00`;
}

function atHour(base: Date, hour: number): Date {
  const d = new Date(base);
  d.setHours(hour, 0, 0, 0);
  return d;
}

/** Quick snooze presets in local time — deduped, never in the past. */
export function getSnoozePresets(now: Date = new Date()): SnoozePreset[] {
  const day = now.getDay(); // 0 = Sunday … 6 = Saturday
  const presets: SnoozePreset[] = [];

  presets.push(
    now.getHours() < 17
      ? { label: "今天傍晚 18:00", iso: toLocalIso(atHour(now, 18)) }
      : { label: "今晚 20:00", iso: toLocalIso(atHour(now, 20)) }
  );

  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  presets.push({ label: "明天上午 9:00", iso: toLocalIso(atHour(tomorrow, 9)) });

  const nextMonday = new Date(now);
  nextMonday.setDate(now.getDate() + (((8 - day) % 7) || 7));
  if (day >= 1 && day <= 4) {
    const friday = new Date(now);
    friday.setDate(now.getDate() + (5 - day));
    presets.push({ label: "本周五 9:00", iso: toLocalIso(atHour(friday, 9)) });
  }
  presets.push({ label: "下周一 9:00", iso: toLocalIso(atHour(nextMonday, 9)) });

  const seen = new Set<string>();
  return presets.filter((p) => {
    if (seen.has(p.iso) || new Date(p.iso).getTime() <= now.getTime()) return false;
    seen.add(p.iso);
    return true;
  });
}

/** Compact local-time label like "12月24日 09:00". */
export function formatSnoozeTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/**
 * Lightweight portal popover with quick snooze presets.
 * Same interaction contract as the category menu: click-outside / Escape / scroll
 * close it, and it stays clamped inside the viewport (flips up near the bottom).
 */
export function SnoozePopover({
  email,
  anchorEl,
  onClose,
  onSnooze,
}: {
  email: EmailItem;
  anchorEl: HTMLElement | null;
  onClose: () => void;
  onSnooze: (email: EmailItem, snoozedUntil: string | null) => void;
}) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const presets = getSnoozePresets();
  const hasSnooze = Boolean(email.snoozed_until);
  const menuWidth = 208;
  const menuHeight = 33 + presets.length * 30 + (hasSnooze ? 38 : 0);

  const [pos] = useState(() => {
    const rect = anchorEl?.getBoundingClientRect();
    if (!rect) return { top: 8, left: 8 };
    const top =
      rect.bottom + 6 + menuHeight > window.innerHeight
        ? Math.max(8, rect.top - menuHeight - 6)
        : rect.bottom + 6;
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    return { top, left };
  });

  useEffect(() => {
    const onPointerDown = (ev: MouseEvent) => {
      const t = ev.target as Node;
      if (menuRef.current?.contains(t) || anchorEl?.contains(t)) return;
      onClose();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        ev.preventDefault();
        onClose();
      }
    };
    const onScroll = () => onClose();
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [anchorEl, onClose]);

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="稍后提醒"
      style={{ top: pos.top, left: pos.left, width: menuWidth }}
      className="fixed z-50 animate-fade-in rounded-[10px] border border-hairline bg-canvas p-1 shadow-[0_8px_24px_rgba(0,0,0,0.10)]"
    >
      <div className="px-2 pt-1 pb-1.5 text-[10.5px] font-medium text-ink-faint">稍后提醒</div>
      {presets.map((preset) => (
        <button
          key={preset.iso}
          type="button"
          role="menuitem"
          onClick={() => {
            onSnooze(email, preset.iso);
            onClose();
          }}
          className={`flex w-full cursor-pointer items-center rounded-[6px] px-2 py-1.5 text-left text-[12.5px] text-ink-secondary transition-colors hover:bg-hover ${FOCUS_RING}`}
        >
          {preset.label}
        </button>
      ))}
      {hasSnooze && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onSnooze(email, null);
            onClose();
          }}
          className={`mt-1 w-full cursor-pointer border-t border-hairline-soft px-2 pt-2 pb-1.5 text-left text-[12px] text-ink-muted transition-colors hover:text-ink ${FOCUS_RING}`}
        >
          取消延后（立即放回列表）
        </button>
      )}
    </div>,
    document.body
  );
}

export function EmailCard({
  email,
  selected = false,
  onOpen,
  onToggleHandled,
  onToggleStarred,
  onCorrectCategory,
  onSnooze,
}: EmailCardProps) {
  const analysis = email.analysis;
  const dotClass = analysis ? DOT_MAP[analysis.category] : "bg-ink-faint";
  const timeStatus = getTimeStatus(analysis?.event_end_at);
  const isExpired = timeStatus.kind === "expired";
  const isExpiredUnhandledAction =
    isExpired && analysis?.category === "action_required" && !email.is_handled;
  const isVip = analysis?.triage_source === "llm_vip" || analysis?.triage_source === "rule_vip";
  const sender = email.sender_name || email.sender_email;

  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const moveBtnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const snoozeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      const t = ev.target as Node;
      if (menuRef.current?.contains(t) || moveBtnRef.current?.contains(t)) return;
      setMenuOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        ev.preventDefault();
        setMenuOpen(false);
      }
    };
    const onScroll = () => setMenuOpen(false);
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [menuOpen]);

  function openCategoryMenu() {
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    setSnoozeOpen(false);
    const rect = moveBtnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const menuWidth = 160;
    const menuHeight = 168;
    const top =
      rect.bottom + 6 + menuHeight > window.innerHeight
        ? Math.max(8, rect.top - menuHeight - 6)
        : rect.bottom + 6;
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    setMenuPos({ top, left });
    setMenuOpen(true);
  }

  // Line 2: at most ONE compact time pill (an active snooze takes precedence)
  let timePill: { text: string; className: string } | null = null;
  if (analysis) {
    if (isExpiredUnhandledAction) {
      timePill = { text: "已过时间", className: "bg-urgent-soft text-urgent" };
    } else if (analysis.event_time) {
      timePill = {
        text:
          timeStatus.kind === "urgent" && timeStatus.badgeText
            ? `${analysis.event_time} · ${timeStatus.badgeText}`
            : analysis.event_time,
        className: isExpired
          ? "bg-hover text-ink-faint line-through"
          : timeStatus.kind === "urgent"
            ? "bg-urgent-soft text-urgent"
            : "bg-event-soft text-event",
      };
    }
  }
  if (email.snoozed_until) {
    timePill = {
      text: `延后至 ${formatSnoozeTime(email.snoozed_until)}`,
      className: "bg-hover text-ink-muted",
    };
  }

  // When actions are revealed (hover / keyboard focus-within / menu open), they replace the
  // timestamp in place. Keyboard focus (focus-visible) reveals them; a mouse click on the row
  // does not, so the timestamp stays readable on the selected row.
  const anyMenuOpen = menuOpen || snoozeOpen;
  const restingCls = anyMenuOpen
    ? "hidden"
    : "flex group-hover:hidden group-has-[:focus-visible]:hidden";
  const actionsCls = anyMenuOpen
    ? "flex"
    : "hidden group-hover:flex group-has-[:focus-visible]:flex";

  // Size the right column for the widest state (hover actions) so nothing shifts on hover.
  const actionCount = 3 + (onSnooze ? 1 : 0) + (analysis?.event_end_at ? 1 : 0);
  const rightColWidth = Math.max(84, actionCount * 26 + 18);

  return (
    <article
      data-email-id={email.id}
      data-selected={selected}
      className={`group relative flex min-h-[58px] items-stretch transition-colors duration-150 ${
        selected ? "bg-selected" : "bg-canvas hover:bg-hover/70"
      }`}
    >
      {/* Main clickable surface: anchor column + 2-line content */}
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={() => onOpen(email)}
        title={analysis ? email.subject : undefined}
        className={`flex min-w-0 flex-1 cursor-pointer items-start py-2.5 pl-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/30 ${
          email.is_handled ? "opacity-55" : isExpired ? "opacity-75" : ""
        }`}
      >
        {/* Fixed 20px semantic anchor column */}
        <span className="flex w-5 shrink-0 justify-center pt-[5px]" aria-hidden="true">
          <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />
        </span>

        <span className="block min-w-0 flex-1 pl-1">
          {/* Line 1: sender · account · meta */}
          <span className="flex min-w-0 items-center gap-1.5 leading-[18px]">
            <span className="min-w-0 truncate text-[12.5px] font-medium text-ink">{sender}</span>
            {isVip && (
              <span className="shrink-0 rounded-[3px] bg-event-soft px-1 text-[9.5px] leading-[14px] font-semibold tracking-wide text-event">
                VIP
              </span>
            )}
            <span className="shrink-0 text-[11px] text-ink-faint" aria-hidden="true">
              ·
            </span>
            <span className="max-w-[40%] shrink-0 truncate text-[11px] text-ink-faint">
              {email.account_name}
            </span>
            {(email.thread_count ?? 1) > 1 && (
              <span
                className="inline-flex shrink-0 items-center gap-0.5 text-[11px] tabular-nums text-ink-faint"
                aria-label={`共 ${email.thread_count} 封往来`}
              >
                <MessagesSquare className="h-2.5 w-2.5" aria-hidden="true" />
                {email.thread_count}
              </span>
            )}
            {email.has_attachments && (
              <Paperclip className="h-3 w-3 shrink-0 text-ink-faint" aria-label="含附件" />
            )}
          </span>

          {/* Line 2: single-line headline + at most 1 time pill */}
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5">
            {analysis ? (
              <>
                <span className="min-w-0 truncate text-[13px] leading-snug text-ink-secondary">
                  {analysis.summary}
                </span>
                {timePill && (
                  <span
                    className={`shrink-0 rounded-[4px] px-1.5 text-[10.5px] leading-[17px] font-medium tabular-nums ${timePill.className}`}
                  >
                    {timePill.text}
                  </span>
                )}
              </>
            ) : (
              <>
                {email.analysis_status === "failed" ? (
                  <span
                    className="shrink-0 rounded-[4px] bg-urgent-soft px-1.5 text-[10.5px] leading-[17px] font-medium text-urgent"
                    title={`AI 分析失败：${failureDetail(email.analysis_error)}`}
                  >
                    AI 分析失败
                  </span>
                ) : (
                  <span className="shrink-0 text-[11px] text-ink-faint">等待分析…</span>
                )}
                <span className="min-w-0 truncate text-[13px] leading-snug text-ink-secondary">
                  {email.subject}
                </span>
                {timePill && (
                  <span
                    className={`shrink-0 rounded-[4px] px-1.5 text-[10.5px] leading-[17px] font-medium tabular-nums ${timePill.className}`}
                  >
                    {timePill.text}
                  </span>
                )}
              </>
            )}
          </span>
        </span>
      </button>

      {/* Right column: timestamp at rest ↔ flat actions on hover (in-place swap) */}
      <div
        className="flex shrink-0 items-center justify-end pr-3 pl-2"
        style={{ width: rightColWidth }}
      >
        <div className={`${restingCls} items-center gap-1`}>
          {email.is_starred && (
            <Star className="h-3 w-3 fill-event text-event" aria-label="已收藏" />
          )}
          {email.is_handled && <Check className="h-3 w-3 text-success" aria-label="已处理" />}
          <time
            dateTime={email.received_at}
            title={formatFullTime(email.received_at)}
            className="text-[11px] tabular-nums whitespace-nowrap text-ink-faint"
          >
            {formatTime(email.received_at)}
          </time>
        </div>

        <div className={`${actionsCls} items-center gap-0.5`}>
          {onSnooze && (
            <button
              ref={snoozeBtnRef}
              type="button"
              onClick={() => {
                setMenuOpen(false);
                setSnoozeOpen((v) => !v);
              }}
              aria-label="稍后提醒"
              aria-expanded={snoozeOpen}
              aria-haspopup="menu"
              title="稍后提醒"
              className={`${ICON_BTN} ${
                snoozeOpen
                  ? "bg-hover text-ink-secondary"
                  : email.snoozed_until
                    ? "text-accent hover:bg-selected"
                    : "text-ink-faint hover:bg-hover hover:text-ink-secondary"
              }`}
            >
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          {analysis?.event_end_at && (
            <a
              href={api.getEmailCalendarUrl(email.id)}
              download
              onClick={(e) => e.stopPropagation()}
              aria-label="加入日历"
              title="加入日历 (.ics)"
              className={`${ICON_BTN} text-ink-faint hover:bg-hover hover:text-ink-secondary`}
            >
              <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          )}
          <button
            ref={moveBtnRef}
            type="button"
            onClick={openCategoryMenu}
            aria-label="移至分类"
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            title="移至分类"
            className={`${ICON_BTN} ${
              menuOpen
                ? "bg-hover text-ink-secondary"
                : "text-ink-faint hover:bg-hover hover:text-ink-secondary"
            }`}
          >
            <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onToggleStarred(email)}
            aria-label={email.is_starred ? "取消收藏" : "收藏"}
            aria-pressed={email.is_starred}
            title={email.is_starred ? "取消收藏 (s)" : "收藏 (s)"}
            className={`${ICON_BTN} ${
              email.is_starred
                ? "text-event hover:bg-event-soft"
                : "text-ink-faint hover:bg-hover hover:text-ink-secondary"
            }`}
          >
            <Star
              className={`h-3.5 w-3.5 ${email.is_starred ? "fill-event" : ""}`}
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            onClick={() => onToggleHandled(email)}
            aria-label={email.is_handled ? "取消已处理" : "标记已处理"}
            aria-pressed={email.is_handled}
            title={email.is_handled ? "取消已处理 (e)" : "标记已处理 (e)"}
            className={`${ICON_BTN} ${
              email.is_handled
                ? "text-success hover:bg-success/10"
                : "text-ink-faint hover:bg-success/10 hover:text-success"
            }`}
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Portal category menu */}
      {menuOpen &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label="移至分类"
            style={{ top: menuPos.top, left: menuPos.left }}
            className="fixed z-50 w-40 animate-fade-in rounded-[10px] border border-hairline bg-canvas p-1 shadow-[0_8px_24px_rgba(0,0,0,0.10)]"
          >
            <div className="px-2 pt-1 pb-1.5 text-[10.5px] font-medium text-ink-faint">移至分类</div>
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
                  className={`flex w-full cursor-pointer items-center justify-between rounded-[6px] px-2 py-1.5 text-left text-[12.5px] transition-colors ${FOCUS_RING} ${
                    active ? "bg-selected font-medium text-accent" : "text-ink-secondary hover:bg-hover"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${DOT_MAP[opt.value]}`}
                      aria-hidden="true"
                    />
                    <span>{opt.label}</span>
                  </span>
                  {active && <Check className="h-3 w-3 text-accent" aria-hidden="true" />}
                </button>
              );
            })}
          </div>,
          document.body
        )}

      {/* Portal snooze preset menu */}
      {snoozeOpen && onSnooze && (
        <SnoozePopover
          email={email}
          anchorEl={snoozeBtnRef.current}
          onClose={() => setSnoozeOpen(false)}
          onSnooze={onSnooze}
        />
      )}
    </article>
  );
}
