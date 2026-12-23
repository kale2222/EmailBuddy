import {
  Clock,
  Inbox,
  Mail,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Star,
} from "lucide-react";
import type { Account, EmailCategory, SyncJob } from "../types";
import { formatSyncJobMessage } from "../hooks/useEmailBuddy";
import { EmailBuddyMark, MailboxIcon } from "./ProviderIcon";

export type ViewFilter = "all" | "starred" | "snoozed" | EmailCategory;

interface SidebarProps {
  accounts: Account[];
  activeView: ViewFilter;
  selectedAccountId: number | null;
  counts: {
    all: number;
    starred: number;
    action_required: number;
    event_opportunity: number;
    fyi: number;
    noise: number;
  };
  activeJob: SyncJob | null;
  syncing: boolean;
  onSelectView: (view: ViewFilter) => void;
  onSelectAccount: (accountId: number | null) => void;
  onSync: () => void;
  onOpenSettings: (tab?: "accounts" | "ai" | "rules") => void;
  onOpenCommandPalette?: () => void;
  snoozedCount?: number;
}

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30";

const ITEM_BASE = `flex w-full cursor-pointer items-center justify-between rounded-[6px] px-2.5 py-[5px] text-left text-[13px] transition-[color,background-color,box-shadow] duration-150 ${FOCUS_RING}`;
const ITEM_ACTIVE = "bg-canvas font-semibold text-ink shadow-[0_1px_2px_rgba(0,0,0,0.05)]";
const ITEM_INACTIVE = "text-ink-muted hover:bg-hover hover:text-ink";

function Count({ value, active }: { value: number; active: boolean }) {
  return (
    <span
      className={`text-[11px] tabular-nums ${active ? "font-semibold text-accent" : "text-ink-faint"}`}
    >
      {value}
    </span>
  );
}

export function Sidebar({
  accounts,
  activeView,
  selectedAccountId,
  counts,
  activeJob,
  syncing,
  onSelectView,
  onSelectAccount,
  onSync,
  onOpenSettings,
  onOpenCommandPalette,
  snoozedCount = 0,
}: SidebarProps) {
  const navItems: Array<{
    key: ViewFilter;
    label: string;
    count?: number;
    icon?: typeof Inbox;
    dotColor?: string;
  }> = [
    { key: "all", label: "全部视图", count: counts.all, icon: Inbox },
    { key: "starred", label: "我的收藏", count: counts.starred, icon: Star },
    {
      key: "snoozed",
      label: "稍后提醒",
      count: snoozedCount > 0 ? snoozedCount : undefined,
      icon: Clock,
    },
    {
      key: "action_required",
      label: "待办与截止",
      count: counts.action_required,
      dotColor: "bg-urgent",
    },
    {
      key: "event_opportunity",
      label: "活动与机会",
      count: counts.event_opportunity,
      dotColor: "bg-event",
    },
    { key: "fyi", label: "值得了解", count: counts.fyi, dotColor: "bg-fyi" },
    { key: "noise", label: "已过滤噪音", count: counts.noise, dotColor: "bg-ink-faint" },
  ];

  const totalAccountEmails = accounts.reduce((sum, a) => sum + (a.email_count ?? 0), 0);
  const selectedAccount = accounts.find((a) => a.id === selectedAccountId);

  const progressPct =
    activeJob && activeJob.phase === "analyzing" && activeJob.total_to_analyze > 0
      ? Math.min(
          100,
          Math.round(
            ((activeJob.analyzed_ok + activeJob.analyzed_failed) / activeJob.total_to_analyze) *
              100
          )
        )
      : null;

  return (
    <aside
      aria-label="主导航"
      className="flex h-screen w-[216px] shrink-0 flex-col border-r border-hairline bg-sidebar"
    >
      {/* Brand header — 48px, aligned with the topbars of the other panes */}
      <div className="flex h-12 shrink-0 items-center justify-between pr-2.5 pl-4">
        <div className="flex min-w-0 items-center gap-2">
          <EmailBuddyMark className="h-[22px] w-[22px] shrink-0" />
          <span
            translate="no"
            className="truncate text-[14px] font-bold tracking-[-0.02em] text-ink"
          >
            EmailBuddy
          </span>
        </div>

        <button
          type="button"
          onClick={onSync}
          disabled={syncing || accounts.length === 0}
          aria-label={
            selectedAccount ? `立即检查「${selectedAccount.name}」` : "立即检查全部邮箱 (快捷键 r)"
          }
          title={
            syncing
              ? "正在检查新邮件…"
              : selectedAccount
                ? `已自动同步 · 点击立即检查「${selectedAccount.name}」(r)`
                : "每 3 分钟自动同步 · 点击立即检查 (r)"
          }
          className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-ink-faint transition-[color,background-color,transform] duration-150 hover:bg-hover hover:text-ink-secondary active:scale-[0.95] disabled:pointer-events-none disabled:opacity-45 ${FOCUS_RING}`}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${syncing ? "animate-spin text-accent" : ""}`}
            aria-hidden="true"
          />
        </button>
      </div>

      {/* Search / command trigger */}
      {onOpenCommandPalette && (
        <div className="px-2.5 pb-2">
          <button
            type="button"
            onClick={onOpenCommandPalette}
            aria-label="搜索邮件或命令 (⌘K)"
            aria-keyshortcuts="Meta+K"
            className={`group flex h-8 w-full cursor-pointer items-center gap-2 rounded-[7px] border border-hairline bg-canvas/80 px-2.5 text-left text-[12.5px] text-ink-faint transition-[border-color,background-color,color] duration-150 hover:border-ink-faint/50 hover:bg-canvas hover:text-ink-muted ${FOCUS_RING}`}
          >
            <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">搜索邮件或命令…</span>
            <kbd className="shrink-0 rounded-[4px] border border-hairline bg-sidebar px-1 py-px font-sans text-[10.5px] font-medium text-ink-faint">
              ⌘K
            </kbd>
          </button>
        </div>
      )}

      {/* Live sync progress strip */}
      {syncing && activeJob && (
        <div
          role="status"
          aria-live="polite"
          className="mx-2.5 mb-2 rounded-[7px] border border-hairline bg-canvas px-2.5 py-2 text-[11px]"
        >
          <div className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-accent" aria-hidden="true" />
            <span className="truncate font-medium text-ink-secondary">
              {formatSyncJobMessage(activeJob)}
            </span>
          </div>
          {progressPct !== null && (
            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-hover">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Navigation */}
      <div className="flex-1 overflow-y-auto px-2.5 pt-1.5 pb-3">
        <div className="px-2.5 pb-1 text-[11px] font-medium text-ink-faint">视图</div>
        <nav aria-label="邮件分类" className="space-y-px">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelectView(item.key)}
                aria-current={active ? "page" : undefined}
                className={`${ITEM_BASE} ${active ? ITEM_ACTIVE : ITEM_INACTIVE}`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="flex w-3.5 shrink-0 justify-center" aria-hidden="true">
                    {item.dotColor ? (
                      <span className={`h-1.5 w-1.5 rounded-full ${item.dotColor}`} />
                    ) : Icon ? (
                      <Icon
                        className={`h-3.5 w-3.5 ${active ? "text-accent" : "text-ink-faint"}`}
                      />
                    ) : null}
                  </span>
                  <span className="truncate">{item.label}</span>
                </span>
                {item.count !== undefined && <Count value={item.count} active={active} />}
              </button>
            );
          })}
        </nav>

        {/* Mailboxes */}
        <div className="mt-5 flex items-center justify-between px-2.5 pb-1">
          <span className="text-[11px] font-medium text-ink-faint">邮箱</span>
          <button
            type="button"
            onClick={() => onOpenSettings("accounts")}
            aria-label="添加邮箱"
            title="添加邮箱"
            className={`cursor-pointer rounded-[5px] p-0.5 text-ink-faint transition-colors hover:bg-hover hover:text-ink-secondary ${FOCUS_RING}`}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-px">
          <button
            type="button"
            onClick={() => onSelectAccount(null)}
            aria-current={selectedAccountId === null ? "true" : undefined}
            className={`${ITEM_BASE} ${selectedAccountId === null ? ITEM_ACTIVE : ITEM_INACTIVE}`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="flex w-3.5 shrink-0 justify-center" aria-hidden="true">
                <Mail
                  className={`h-3.5 w-3.5 ${
                    selectedAccountId === null ? "text-accent" : "text-ink-faint"
                  }`}
                />
              </span>
              <span className="truncate">全部邮箱</span>
            </span>
            <Count value={totalAccountEmails} active={selectedAccountId === null} />
          </button>

          {accounts.map((acc) => {
            const active = selectedAccountId === acc.id;
            return (
              <button
                key={acc.id}
                type="button"
                onClick={() => onSelectAccount(acc.id)}
                aria-current={active ? "true" : undefined}
                title={acc.email}
                className={`${ITEM_BASE} ${active ? ITEM_ACTIVE : ITEM_INACTIVE}`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <MailboxIcon account={acc} className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{acc.name}</span>
                </span>
                <Count value={acc.email_count ?? 0} active={active} />
              </button>
            );
          })}
        </div>
      </div>

      {/* Footer: settings + read-only assurance */}
      <div className="shrink-0 border-t border-hairline px-2.5 py-2">
        <button
          type="button"
          onClick={() => onOpenSettings("accounts")}
          className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[6px] px-2.5 py-[5px] text-[13px] text-ink-muted transition-[color,background-color] duration-150 hover:bg-hover hover:text-ink ${FOCUS_RING}`}
        >
          <Settings className="h-3.5 w-3.5 shrink-0 text-ink-faint" aria-hidden="true" />
          <span>设置与偏好</span>
        </button>
        <div
          className="mt-1 flex items-center gap-1.5 px-2.5 text-[11px] text-ink-faint"
          title="EmailBuddy 只读取邮件，不会删除、移动或修改你邮箱里的任何内容"
        >
          <ShieldCheck className="h-3 w-3 shrink-0 text-success" aria-hidden="true" />
          <span>原邮箱严格只读</span>
        </div>
      </div>
    </aside>
  );
}
