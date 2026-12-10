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
import type { Account, EmailCategory } from "../types";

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
  syncing: boolean;
  onSelectView: (view: ViewFilter) => void;
  onSelectAccount: (accountId: number | null) => void;
  onSync: () => void;
  onOpenSettings: (tab?: "accounts" | "ai") => void;
}

export function Sidebar({
  accounts,
  activeView,
  selectedAccountId,
  counts,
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
    { key: "action_required", label: "待办与截止", count: counts.action_required, icon: CheckCircle2, dotColor: "bg-red-500" },
    { key: "event_opportunity", label: "活动与机会", count: counts.event_opportunity, icon: Calendar, dotColor: "bg-violet-500" },
    { key: "fyi", label: "值得了解", count: counts.fyi, icon: Bell, dotColor: "bg-sky-500" },
    { key: "noise", label: "已过滤噪音", count: counts.noise, icon: VolumeX, dotColor: "bg-zinc-400" },
  ];

  return (
    <aside className="flex h-screen w-64 shrink-0 flex-col border-r border-zinc-200/80 bg-zinc-50/70">
      {/* Brand */}
      <div className="flex items-center justify-between px-4 pt-5 pb-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-900 text-xs font-semibold text-white">
            EB
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-semibold tracking-tight text-zinc-900">EmailBuddy</span>
              <span className="rounded bg-zinc-200/70 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600">v0.1</span>
            </div>
            <div className="flex items-center gap-1 text-[11px] text-emerald-600">
              <ShieldCheck className="h-3 w-3" />
              <span>原邮箱只读模式</span>
            </div>
          </div>
        </div>
      </div>

      {/* Primary Sync Action */}
      <div className="px-3 pb-4">
        <button
          onClick={onSync}
          disabled={syncing || accounts.length === 0}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-zinc-900 px-3 py-2 text-xs font-medium text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
          <span>{syncing ? "同步并分析中..." : "同步并分析"}</span>
        </button>
      </div>

      {/* Views */}
      <div className="flex-1 overflow-y-auto px-2.5">
        <div className="px-2 pb-1.5 text-[11px] font-medium text-zinc-400">行动意图视图</div>
        <nav className="space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.key;
            return (
              <button
                key={item.key}
                onClick={() => onSelectView(item.key)}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[13px] transition ${
                  active
                    ? "bg-zinc-200/80 font-medium text-zinc-900"
                    : "text-zinc-600 hover:bg-zinc-200/40 hover:text-zinc-900"
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  {item.dotColor ? (
                    <span className={`h-2 w-2 rounded-full ${item.dotColor}`} />
                  ) : (
                    <Icon className="h-3.5 w-3.5 text-zinc-500" />
                  )}
                  <span className="truncate">{item.label}</span>
                </span>
                <span className="text-[11px] tabular-nums text-zinc-400">{item.count}</span>
              </button>
            );
          })}
        </nav>

        {/* Mailboxes */}
        <div className="mt-6 flex items-center justify-between px-2 pb-1.5">
          <span className="text-[11px] font-medium text-zinc-400">已连接邮箱</span>
          <button
            onClick={() => onOpenSettings("accounts")}
            className="rounded p-0.5 text-zinc-400 hover:bg-zinc-200/60 hover:text-zinc-700"
            title="添加邮箱"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="space-y-0.5">
          <button
            onClick={() => onSelectAccount(null)}
            className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] transition ${
              selectedAccountId === null
                ? "bg-zinc-200/80 font-medium text-zinc-900"
                : "text-zinc-600 hover:bg-zinc-200/40 hover:text-zinc-900"
            }`}
          >
            <Mail className="h-3.5 w-3.5 text-zinc-400" />
            <span>全部邮箱</span>
          </button>

          {accounts.map((acc) => {
            const active = selectedAccountId === acc.id;
            return (
              <button
                key={acc.id}
                onClick={() => onSelectAccount(acc.id)}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[13px] transition ${
                  active
                    ? "bg-zinc-200/80 font-medium text-zinc-900"
                    : "text-zinc-600 hover:bg-zinc-200/40 hover:text-zinc-900"
                }`}
              >
                <span className="truncate">{acc.name}</span>
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500/80" />
              </button>
            );
          })}
        </div>
      </div>

      {/* Footer Settings */}
      <div className="border-t border-zinc-200/80 p-2.5">
        <button
          onClick={() => onOpenSettings("accounts")}
          className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-[13px] text-zinc-600 transition hover:bg-zinc-200/50 hover:text-zinc-900"
        >
          <Settings className="h-4 w-4 text-zinc-500" />
          <span>邮箱与 AI 设置</span>
        </button>
      </div>
    </aside>
  );
}
