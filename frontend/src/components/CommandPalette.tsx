import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  Bell,
  BellRing,
  Bot,
  CalendarRange,
  CheckCheck,
  CornerDownLeft,
  Eye,
  EyeOff,
  Filter,
  Inbox,
  Mail,
  MessageCircleQuestion,
  RefreshCw,
  Search,
  Settings,
  ShieldBan,
  Star,
  UserRound,
} from "lucide-react";
import type { Account, EmailCategory, EmailItem, TimeWindow } from "../types";
import type { ViewFilter } from "./Sidebar";
import { MailboxIcon } from "./ProviderIcon";

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  emails: EmailItem[];
  accounts: Account[];
  timeWindow: TimeWindow;
  hideHandled: boolean;
  notifPermission: NotificationPermission;
  syncing: boolean;
  onSelectEmail: (email: EmailItem) => void;
  onSelectView: (view: ViewFilter) => void;
  onSelectAccount: (accountId: number | null) => void;
  onSetTimeWindow: (tw: TimeWindow) => void;
  onToggleHideHandled: () => void;
  onRequestNotification: () => void;
  onSync: () => void;
  onOpenAgent: (initialPrompt?: string) => void;
  onOpenSettings: (tab?: "accounts" | "ai" | "rules") => void;
  onSetSearchQuery: (q: string) => void;
}

type SectionKey = "emails" | "search" | "commands" | "views" | "mailboxes" | "settings";

const SECTION_LABEL: Record<SectionKey, string> = {
  emails: "邮件",
  search: "搜索",
  commands: "常用操作",
  views: "跳转视图",
  mailboxes: "跳转邮箱",
  settings: "设置",
};

const SECTION_ORDER: SectionKey[] = ["emails", "search", "commands", "views", "mailboxes", "settings"];

interface PaletteItem {
  id: string;
  section: SectionKey;
  label: ReactNode;
  /** Text used for fuzzy matching (label + synonyms). */
  keywords: string;
  icon: ReactNode;
  hint?: ReactNode;
  shortcut?: string;
  active?: boolean;
  disabled?: boolean;
  /** Always shown regardless of query (already filtered upstream). */
  alwaysShow?: boolean;
  run: () => void;
}

const DOT_CLASS: Record<EmailCategory, string> = {
  action_required: "bg-urgent",
  event_opportunity: "bg-event",
  fyi: "bg-fyi",
  noise: "bg-ink-faint",
};

const ICON_CLS = "h-3.5 w-3.5";

function Dot({ className }: { className: string }) {
  return (
    <span className="flex h-3.5 w-3.5 items-center justify-center" aria-hidden="true">
      <span className={`h-1.5 w-1.5 rounded-full ${className}`} />
    </span>
  );
}

function matches(haystack: string, query: string): boolean {
  if (!query) return true;
  const h = haystack.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((token) => h.includes(token));
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return new Intl.DateTimeFormat("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d);
  }
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function CommandPalette({
  open,
  onOpenChange,
  emails,
  accounts,
  timeWindow,
  hideHandled,
  notifPermission,
  syncing,
  onSelectEmail,
  onSelectView,
  onSelectAccount,
  onSetTimeWindow,
  onToggleHideHandled,
  onRequestNotification,
  onSync,
  onOpenAgent,
  onOpenSettings,
  onSetSearchQuery,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Reset each time the palette opens
  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
    }
  }, [open]);

  const trimmed = query.trim();

  const items = useMemo<PaletteItem[]>(() => {
    /** Close first, then run, so focus returns cleanly before the action opens new UI. */
    const act = (fn: () => void) => () => {
      onOpenChange(false);
      fn();
    };

    const list: PaletteItem[] = [];

    // --- Matching emails (only when typing) ---
    if (trimmed) {
      const q = trimmed.toLowerCase();
      const matched = emails
        .filter((e) =>
          [e.subject, e.analysis?.summary ?? "", e.sender_name, e.sender_email]
            .join(" ")
            .toLowerCase()
            .includes(q)
        )
        .slice(0, 6);

      for (const e of matched) {
        list.push({
          id: `email-${e.id}`,
          section: "emails",
          alwaysShow: true,
          keywords: "",
          icon: <Dot className={e.analysis ? DOT_CLASS[e.analysis.category] : "bg-ink-faint"} />,
          label: (
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-[13px] text-ink">
                {e.analysis?.summary || e.subject || "（无主题）"}
              </span>
              <span className="truncate text-[11px] text-ink-faint">
                {e.sender_name || e.sender_email} · {e.account_name}
              </span>
            </span>
          ),
          hint: (
            <span className="text-[11px] tabular-nums text-ink-faint">
              {formatShortDate(e.received_at)}
            </span>
          ),
          run: act(() => onSelectEmail(e)),
        });
      }

      list.push({
        id: "search-filter",
        section: "search",
        alwaysShow: true,
        keywords: "",
        icon: <Filter className={ICON_CLS} aria-hidden="true" />,
        label: (
          <span className="truncate">
            在列表中筛选「<span className="font-medium text-ink">{trimmed}</span>」
          </span>
        ),
        run: act(() => onSetSearchQuery(trimmed)),
      });
      list.push({
        id: "search-agent",
        section: "search",
        alwaysShow: true,
        keywords: "",
        icon: <MessageCircleQuestion className={ICON_CLS} aria-hidden="true" />,
        label: (
          <span className="truncate">
            问邮件伙伴「<span className="font-medium text-ink">{trimmed}</span>」
          </span>
        ),
        run: act(() => onOpenAgent(trimmed)),
      });
    }

    // --- Quick commands ---
    list.push({
      id: "cmd-sync",
      section: "commands",
      keywords: "同步新邮件 刷新 检查 收信 sync refresh",
      icon: <RefreshCw className={`${ICON_CLS} ${syncing ? "animate-spin" : ""}`} aria-hidden="true" />,
      label: syncing ? "正在同步新邮件…" : "同步新邮件",
      shortcut: "R",
      disabled: syncing || accounts.length === 0,
      run: act(onSync),
    });
    list.push({
      id: "cmd-agent",
      section: "commands",
      keywords: "问邮件伙伴 助手 提问 对话 聊天 ai agent",
      icon: <Bot className={ICON_CLS} aria-hidden="true" />,
      label: "问邮件伙伴",
      run: act(() => onOpenAgent()),
    });

    const windows: Array<{ value: TimeWindow; label: string; kw: string }> = [
      { value: 1, label: "今天", kw: "today" },
      { value: 7, label: "近 7 天", kw: "week 一周 本周" },
      { value: null, label: "全部", kw: "all" },
    ];
    for (const w of windows) {
      const current = timeWindow === w.value;
      list.push({
        id: `cmd-tw-${w.value ?? "all"}`,
        section: "commands",
        keywords: `时间范围 切换 ${w.label} ${w.kw}`,
        icon: <CalendarRange className={ICON_CLS} aria-hidden="true" />,
        label: (
          <span className="truncate">
            时间范围：<span className={current ? "font-medium text-ink" : ""}>{w.label}</span>
          </span>
        ),
        active: current,
        hint: current ? <span className="text-[11px] text-accent">当前</span> : undefined,
        run: act(() => onSetTimeWindow(w.value)),
      });
    }

    list.push({
      id: "cmd-hide-handled",
      section: "commands",
      keywords: "隐藏已处理 显示已处理 完成 过滤 handled",
      icon: hideHandled ? (
        <Eye className={ICON_CLS} aria-hidden="true" />
      ) : (
        <EyeOff className={ICON_CLS} aria-hidden="true" />
      ),
      label: hideHandled ? "显示已处理的邮件" : "隐藏已处理的邮件",
      hint: (
        <span className="text-[11px] text-ink-faint">
          {hideHandled ? "目前已隐藏" : "目前全部显示"}
        </span>
      ),
      run: act(onToggleHideHandled),
    });

    list.push({
      id: "cmd-notify",
      section: "commands",
      keywords: "桌面提醒 通知 待办提醒 notification",
      icon:
        notifPermission === "granted" ? (
          <BellRing className={ICON_CLS} aria-hidden="true" />
        ) : (
          <Bell className={ICON_CLS} aria-hidden="true" />
        ),
      label:
        notifPermission === "granted"
          ? "查看待办桌面提醒"
          : notifPermission === "denied"
            ? "桌面提醒已被浏览器关闭"
            : "开启待办桌面提醒",
      hint:
        notifPermission === "granted" ? (
          <span className="text-[11px] text-success">已开启</span>
        ) : notifPermission === "denied" ? (
          <span className="text-[11px] text-ink-faint">可在浏览器设置中重新允许</span>
        ) : undefined,
      run: act(onRequestNotification),
    });

    // --- Views ---
    const views: Array<{ key: ViewFilter; label: string; icon: ReactNode; kw: string }> = [
      { key: "all", label: "全部视图", icon: <Inbox className={ICON_CLS} aria-hidden="true" />, kw: "全部 收件箱 inbox" },
      { key: "starred", label: "我的收藏", icon: <Star className={ICON_CLS} aria-hidden="true" />, kw: "收藏 星标 star" },
      { key: "action_required", label: "待办与截止", icon: <Dot className="bg-urgent" />, kw: "待办 截止 ddl todo" },
      { key: "event_opportunity", label: "活动与机会", icon: <Dot className="bg-event" />, kw: "活动 机会 讲座 比赛" },
      { key: "fyi", label: "值得了解", icon: <Dot className="bg-fyi" />, kw: "了解 通知 资讯" },
      { key: "noise", label: "已过滤噪音", icon: <Dot className="bg-ink-faint" />, kw: "噪音 广告 验证码 垃圾" },
    ];
    for (const v of views) {
      list.push({
        id: `view-${v.key}`,
        section: "views",
        keywords: `跳转 视图 ${v.label} ${v.kw}`,
        icon: v.icon,
        label: v.label,
        run: act(() => onSelectView(v.key)),
      });
    }

    // --- Mailboxes ---
    list.push({
      id: "account-all",
      section: "mailboxes",
      keywords: "跳转 邮箱 全部邮箱 所有",
      icon: <Mail className={ICON_CLS} aria-hidden="true" />,
      label: "全部邮箱",
      run: act(() => onSelectAccount(null)),
    });
    for (const acc of accounts) {
      list.push({
        id: `account-${acc.id}`,
        section: "mailboxes",
        keywords: `跳转 邮箱 ${acc.name} ${acc.email}`,
        icon: <MailboxIcon account={acc} className="h-3.5 w-3.5" />,
        label: acc.name,
        hint: <span className="truncate text-[11px] text-ink-faint">{acc.email}</span>,
        run: act(() => onSelectAccount(acc.id)),
      });
    }

    // --- Settings ---
    list.push({
      id: "settings-accounts",
      section: "settings",
      keywords: "打开设置 邮箱设置 添加邮箱 账户 account",
      icon: <Settings className={ICON_CLS} aria-hidden="true" />,
      label: "设置：邮箱",
      run: act(() => onOpenSettings("accounts")),
    });
    list.push({
      id: "settings-ai",
      section: "settings",
      keywords: "打开设置 ai 画像 偏好 模型 profile",
      icon: <UserRound className={ICON_CLS} aria-hidden="true" />,
      label: "设置：AI 画像",
      run: act(() => onOpenSettings("ai")),
    });
    list.push({
      id: "settings-rules",
      section: "settings",
      keywords: "打开设置 规则 vip 屏蔽 白名单 黑名单 rules",
      icon: <ShieldBan className={ICON_CLS} aria-hidden="true" />,
      label: "设置：规则",
      run: act(() => onOpenSettings("rules")),
    });

    return list.filter((it) => it.alwaysShow || matches(it.keywords, trimmed));
  }, [
    trimmed,
    emails,
    accounts,
    timeWindow,
    hideHandled,
    notifPermission,
    syncing,
    onOpenChange,
    onSelectEmail,
    onSelectView,
    onSelectAccount,
    onSetTimeWindow,
    onToggleHideHandled,
    onRequestNotification,
    onSync,
    onOpenAgent,
    onOpenSettings,
    onSetSearchQuery,
  ]);

  // Ordered by section so keyboard index matches visual order
  const ordered = useMemo(
    () => SECTION_ORDER.flatMap((s) => items.filter((it) => it.section === s)),
    [items]
  );

  // Keep active index in range when results change
  useEffect(() => {
    setActiveIndex((i) => {
      if (ordered.length === 0) return 0;
      if (i >= ordered.length) return 0;
      if (ordered[i]?.disabled) {
        const next = ordered.findIndex((it) => !it.disabled);
        return next === -1 ? 0 : next;
      }
      return i;
    });
  }, [ordered]);

  useEffect(() => {
    setActiveIndex(0);
  }, [trimmed]);

  // Scroll active item into view
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  function move(delta: 1 | -1) {
    if (ordered.length === 0) return;
    let next = activeIndex;
    for (let step = 0; step < ordered.length; step += 1) {
      next = (next + delta + ordered.length) % ordered.length;
      if (!ordered[next].disabled) break;
    }
    setActiveIndex(next);
  }

  function onKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing) return; // don't hijack IME (pinyin) selection
    if (e.key === "ArrowDown") {
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = ordered[activeIndex];
      if (item && !item.disabled) item.run();
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (query) setQuery("");
      else onOpenChange(false);
    }
  }

  const activeId = ordered[activeIndex] ? `cmdk-item-${ordered[activeIndex].id}` : undefined;

  let runningIndex = -1;

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 animate-fade-in bg-ink/15" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            inputRef.current?.focus();
          }}
          onEscapeKeyDown={(e) => {
            // Escape is handled in onKeyDown (clear query first, then close)
            if (query) e.preventDefault();
          }}
          onKeyDown={onKeyDown}
          style={{ transform: "translate(-50%, -50%)" }}
          className="fixed top-[42%] left-1/2 z-50 flex max-h-[min(520px,76vh)] w-[min(540px,calc(100vw-32px))] max-w-[540px] animate-dialog-in flex-col overflow-hidden rounded-xl border border-hairline bg-canvas shadow-[0_16px_48px_rgba(0,0,0,0.12)] focus:outline-none"
        >
          <DialogPrimitive.Title className="sr-only">搜索与命令</DialogPrimitive.Title>

          {/* Search input */}
          <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-hairline px-4">
            <Search className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden="true" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索邮件、跳转视图或执行命令…"
              aria-label="搜索邮件、跳转视图或执行命令"
              role="combobox"
              aria-expanded="true"
              aria-controls="cmdk-list"
              aria-activedescendant={activeId}
              autoComplete="off"
              spellCheck={false}
              className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-ink placeholder:text-ink-faint focus:outline-none"
            />
            <kbd className="shrink-0 rounded-[4px] border border-hairline bg-sidebar px-1.5 py-px font-sans text-[10.5px] font-medium text-ink-faint">
              Esc
            </kbd>
          </div>

          {/* Results */}
          <div
            ref={listRef}
            id="cmdk-list"
            role="listbox"
            aria-label="结果"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5"
          >
            {ordered.length === 0 ? (
              <div className="px-3 py-10 text-center text-[13px] text-ink-faint">
                没有找到相关邮件或命令
              </div>
            ) : (
              SECTION_ORDER.map((section) => {
                const sectionItems = ordered.filter((it) => it.section === section);
                if (sectionItems.length === 0) return null;
                return (
                  <div key={section} role="group" aria-label={SECTION_LABEL[section]} className="pb-1">
                    <div className="px-2.5 pt-2 pb-1 text-[11px] font-medium text-ink-faint">
                      {SECTION_LABEL[section]}
                    </div>
                    {sectionItems.map((item) => {
                      runningIndex += 1;
                      const index = runningIndex;
                      const isActive = index === activeIndex;
                      return (
                        <div
                          key={item.id}
                          id={`cmdk-item-${item.id}`}
                          role="option"
                          aria-selected={isActive}
                          aria-disabled={item.disabled || undefined}
                          data-index={index}
                          onMouseMove={() => {
                            if (!item.disabled && activeIndex !== index) setActiveIndex(index);
                          }}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            if (!item.disabled) item.run();
                          }}
                          className={`flex min-h-9 cursor-pointer items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-[13px] select-none ${
                            item.disabled
                              ? "cursor-default text-ink-faint"
                              : isActive
                                ? "bg-hover text-ink"
                                : "text-ink-secondary"
                          }`}
                        >
                          <span
                            className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center ${
                              isActive && !item.disabled ? "text-ink-secondary" : "text-ink-faint"
                            }`}
                          >
                            {item.icon}
                          </span>
                          <span className="flex min-w-0 flex-1 items-center">{item.label}</span>
                          {item.hint && <span className="max-w-[40%] shrink-0 truncate">{item.hint}</span>}
                          {item.shortcut && (
                            <kbd className="shrink-0 rounded-[4px] border border-hairline bg-sidebar px-1.5 py-px font-sans text-[10.5px] font-medium text-ink-faint">
                              {item.shortcut}
                            </kbd>
                          )}
                          {isActive && !item.disabled && !item.shortcut && (
                            <CornerDownLeft className="h-3 w-3 shrink-0 text-ink-faint" aria-hidden="true" />
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>

          {/* Footer hints */}
          <div className="flex h-8 shrink-0 items-center gap-3 border-t border-hairline-soft bg-sidebar/60 px-4 text-[11px] text-ink-faint">
            <span className="flex items-center gap-1">
              <kbd className="font-sans">↑↓</kbd> 选择
            </span>
            <span className="flex items-center gap-1">
              <kbd className="font-sans">↵</kbd> 确认
            </span>
            <span className="flex items-center gap-1">
              <kbd className="font-sans">Esc</kbd> 关闭
            </span>
            <span className="ml-auto flex items-center gap-1">
              <CheckCheck className="h-3 w-3 text-success" aria-hidden="true" />
              只读，不会改动原邮箱
            </span>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
