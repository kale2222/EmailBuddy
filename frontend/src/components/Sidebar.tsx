import {
  Bell,
  Calendar,
  CheckCircle2,
  Inbox,
  Mail,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  Star,
  VolumeX,
} from "lucide-react";
import type { Account, EmailCategory, SyncJob } from "../types";
import { formatSyncJobMessage } from "../hooks/useEmailBuddy";
import { EmailBuddyMark, MailboxIcon } from "./ProviderIcon";

export type ViewFilter = "all" | "starred" | EmailCategory;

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
}: SidebarProps) {
  const navItems: Array<{
    key: ViewFilter;
    label: string;
    count: number;
    icon: typeof Inbox;
    dotColor?: string;
  }> = [
    { key: "all", label: "全部视图", count: counts.all, icon: Inbox },
    { key: "starred", label: "我的收藏", count: counts.starred, icon: Star },
    {
      key: "action_required",
      label: "待办与截止",
      count: counts.action_required,
      icon: CheckCircle2,
      dotColor: "bg-[#D93025]",
    },
    {
      key: "event_opportunity",
      label: "活动与机会",
      count: counts.event_opportunity,
      icon: Calendar,
      dotColor: "bg-[#C26B0A]",
    },
    {
      key: "fyi",
      label: "值得了解",
      count: counts.fyi,
      icon: Bell,
      dotColor: "bg-[#3B6E8C]",
    },
    {
      key: "noise",
      label: "已过滤噪音",
      count: counts.noise,
      icon: VolumeX,
      dotColor: "bg-[#98989F]",
    },
  ];

  const totalAccountEmails = accounts.reduce((sum, a) => sum + (a.email_count ?? 0), 0);
  const selectedAccount = accounts.find((a) => a.id === selectedAccountId);

  return (
    <aside
      aria-label="主导航"
      className="flex h-screen w-60 shrink-0 flex-col border-r border-black/[0.07] bg-[#F5F6F8]"
    >
      {/* Brand + Quiet Sync Trigger */}
      <div className="flex items-center justify-between px-4 pt-4 pb-3">
        <div className="flex items-center gap-2.5">
          <EmailBuddyMark className="h-6 w-6 shrink-0" />
          <span
            translate="no"
            className="text-[14.5px] font-semibold tracking-[-0.02em] text-[#1D1D1F]"
          >
            EmailBuddy
          </span>
        </div>

        <button
          type="button"
          onClick={onSync}
          disabled={syncing || accounts.length === 0}
          aria-label={
            selectedAccount ? `同步「${selectedAccount.name}」` : "同步全部邮箱 (快捷键 r)"
          }
          title={
            syncing
              ? "后台同步分析中…"
              : selectedAccount
                ? `同步「${selectedAccount.name}」(r)`
                : "同步全部邮箱 (r)"
          }
          className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-black/[0.08] bg-white px-2 text-xs font-medium text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-[color,background-color,border-color,transform] duration-150 hover:border-black/[0.15] hover:bg-[#FAFAFB] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/35 disabled:pointer-events-none disabled:opacity-45"
        >
          <RefreshCw
            className={`h-3 w-3 ${syncing ? "animate-spin text-[#0071E3]" : "text-[#6E6E73]"}`}
            aria-hidden="true"
          />
          <span>{syncing ? "同步中" : "同步"}</span>
        </button>
      </div>

      {/* Live Sync Progress Strip (only visible while running) */}
      {syncing && activeJob && (
        <div className="mx-3 mb-3 rounded-lg border border-black/[0.07] bg-white px-2.5 py-2 text-[11px] text-[#6E6E73]">
          <div className="truncate font-medium text-[#1D1D1F]">
            {formatSyncJobMessage(activeJob)}
          </div>
          {activeJob.phase === "analyzing" && activeJob.total_to_analyze > 0 && (
            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-black/[0.06]">
              <div
                className="h-full rounded-full bg-[#0071E3] transition-[width] duration-300"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round(
                      ((activeJob.analyzed_ok + activeJob.analyzed_failed) /
                        activeJob.total_to_analyze) *
                        100
                    )
                  )}%`,
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* Navigation */}
      <div className="flex-1 overflow-y-auto px-2.5 pt-2">
        <div className="px-2.5 pb-1.5 text-[11px] font-medium text-[#86868B]">视图</div>
        <nav aria-label="邮件分类" className="space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelectView(item.key)}
                aria-current={active ? "page" : undefined}
                className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-[color,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/35 ${
                  active
                    ? "bg-[#0071E3]/[0.10] font-medium text-[#0071E3]"
                    : "text-[#424245] hover:bg-black/[0.045] hover:text-[#1D1D1F]"
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  {item.dotColor ? (
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${item.dotColor}`}
                      aria-hidden="true"
                    />
                  ) : (
                    <Icon
                      className={`h-3.5 w-3.5 shrink-0 ${
                        active ? "text-[#0071E3]" : "text-[#6E6E73]"
                      }`}
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate">{item.label}</span>
                </span>
                <span
                  className={`text-[11px] tabular-nums ${
                    active ? "text-[#0071E3]/80" : "text-[#86868B]"
                  }`}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Mailboxes */}
        <div className="mt-6 flex items-center justify-between px-2.5 pb-1.5">
          <span className="text-[11px] font-medium text-[#86868B]">邮箱</span>
          <button
            type="button"
            onClick={() => onOpenSettings("accounts")}
            aria-label="添加邮箱账户"
            title="添加邮箱账户"
            className="cursor-pointer rounded-md p-0.5 text-[#86868B] transition-colors hover:bg-black/[0.06] hover:text-[#1D1D1F] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/35"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => onSelectAccount(null)}
            className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-[color,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/35 ${
              selectedAccountId === null
                ? "bg-black/[0.06] font-medium text-[#1D1D1F]"
                : "text-[#424245] hover:bg-black/[0.045] hover:text-[#1D1D1F]"
            }`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <Mail className="h-3.5 w-3.5 shrink-0 text-[#6E6E73]" aria-hidden="true" />
              <span className="truncate">全部邮箱</span>
            </span>
            <span className="text-[11px] tabular-nums text-[#86868B]">{totalAccountEmails}</span>
          </button>

          {accounts.map((acc) => {
            const active = selectedAccountId === acc.id;
            return (
              <button
                key={acc.id}
                type="button"
                onClick={() => onSelectAccount(acc.id)}
                className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-[color,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/35 ${
                  active
                    ? "bg-black/[0.06] font-medium text-[#1D1D1F]"
                    : "text-[#424245] hover:bg-black/[0.045] hover:text-[#1D1D1F]"
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <MailboxIcon account={acc} className="h-4 w-4 shrink-0" />
                  <span className="truncate">{acc.name}</span>
                </span>
                <span className="text-[11px] tabular-nums text-[#86868B]">
                  {acc.email_count ?? 0}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Quiet Footer: Settings + Subtle Read-only Assurance */}
      <div className="border-t border-black/[0.07] px-2.5 py-2.5">
        <button
          type="button"
          onClick={() => onOpenSettings("accounts")}
          className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] text-[#424245] transition-[color,background-color] duration-150 hover:bg-black/[0.05] hover:text-[#1D1D1F] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/35"
        >
          <Settings className="h-3.5 w-3.5 text-[#6E6E73]" aria-hidden="true" />
          <span>邮箱与偏好设置</span>
        </button>
        <div className="mt-1.5 flex items-center gap-1.5 px-2.5 text-[11px] text-[#86868B]">
          <ShieldCheck className="h-3 w-3 shrink-0 text-[#188038]/80" aria-hidden="true" />
          <span>原邮箱严格只读</span>
        </div>
      </div>
    </aside>
  );
}
