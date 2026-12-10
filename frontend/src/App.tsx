import { useEffect, useMemo, useRef, useState } from "react";
import { Bell, BellOff, ChevronDown, ChevronRight, MailPlus, RotateCcw, Search, Sparkles, X } from "lucide-react";
import { api } from "./api/client";
import { BriefingCard } from "./components/BriefingCard";
import { EmailCard } from "./components/EmailCard";
import { EmailDrawer } from "./components/EmailDrawer";
import { SettingsModal } from "./components/SettingsModal";
import { Sidebar, type ViewFilter } from "./components/Sidebar";
import { Button } from "./components/ui/button";
import {
  useAccounts,
  useCorrectCategory,
  useCreateRule,
  useEmailDetail,
  useEmails,
  useSettings,
  useSyncJobController,
  useUpdateEmailState,
} from "./hooks/useEmailBuddy";
import type { EmailCategory, EmailItem, RuleType, TimeWindow } from "./types";
import {
  getTimeStatus,
  isAcademicLecture,
  isCsTechLecture,
  sortEmailsByTimeliness,
  sortEventsByRelevance,
  sortLecturesCsFirst,
} from "./utils/timeStatus";

const SECTION_META: Array<{ key: EmailCategory; title: string; subtitle: string; dot: string }> = [
  { key: "action_required", title: "待办与截止", subtitle: "未处理优先，已处理自动沉底", dot: "bg-red-500" },
  { key: "event_opportunity", title: "活动与机会", subtitle: "学生活动与竞赛优先，学术讲座单独收纳", dot: "bg-violet-500" },
  { key: "fyi", title: "值得了解", subtitle: "课程资料、校园通知与个人互动", dot: "bg-sky-500" },
];

const TIME_WINDOWS: Array<{ value: TimeWindow; label: string }> = [
  { value: 1, label: "今天" },
  { value: 7, label: "近 7 天" },
  { value: null, label: "全部" },
];

const CATEGORY_ZH: Record<EmailCategory, string> = {
  action_required: "待办与截止",
  event_opportunity: "活动与机会",
  fyi: "值得了解",
  noise: "已过滤噪音",
};

export default function App() {
  const [activeView, setActiveView] = useState<ViewFilter>("all");
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(null);
  const [timeWindow, setTimeWindow] = useState<TimeWindow>(7);
  const [searchQuery, setSearchQuery] = useState("");
  const [hideHandled, setHideHandled] = useState(false);
  const [noiseExpanded, setNoiseExpanded] = useState(false);
  const [lecturesExpanded, setLecturesExpanded] = useState(false);
  const [expiredEventsExpanded, setExpiredEventsExpanded] = useState(false);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(
    typeof Notification !== "undefined" ? Notification.permission : "denied"
  );
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const lastVisibilitySyncRef = useRef<number>(Date.now());

  const [selectedEmailId, setSelectedEmailId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"accounts" | "ai" | "rules">("accounts");

  const { data: accounts = [], isLoading: accountsLoading } = useAccounts();
  const { data: settings = null } = useSettings();
  const {
    data: emails = [],
    isLoading: emailsLoading,
    error: emailsError,
  } = useEmails(selectedAccountId, timeWindow, searchQuery, hideHandled);
  const { data: drawerDetail, isLoading: drawerLoading } = useEmailDetail(selectedEmailId);

  const updateState = useUpdateEmailState();
  const correctCategory = useCorrectCategory();
  const createRule = useCreateRule();
  const { activeJob, isRunning, banner, setBanner, startSync, startReanalyze } =
    useSyncJobController();

  // Handle Gmail OAuth2 callback query params cleanly
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("gmail_connected");
    const oauthErr = params.get("gmail_error");
    if (connected) {
      setBanner(`Gmail（${connected}）已通过 OAuth2 只读授权接入，正在后台同步近 7 天邮件 ✓`);
      window.history.replaceState({}, "", window.location.pathname);
    } else if (oauthErr) {
      setBanner(oauthErr);
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, [setBanner]);

  // Auto incremental sync on dashboard open when stale > auto_sync_interval_minutes
  const autoCheckedRef = useRef(false);
  useEffect(() => {
    if (autoCheckedRef.current || accounts.length === 0 || !settings || isRunning) return;
    autoCheckedRef.current = true;

    const intervalMin = settings.auto_sync_interval_minutes ?? 15;
    if (intervalMin <= 0) return;

    const nowMs = Date.now();
    const stale = accounts.some((acc) => {
      if (!acc.enabled) return false;
      if (!acc.last_sync_at) return true;
      const lastMs = Date.parse(acc.last_sync_at);
      return Number.isNaN(lastMs) || nowMs - lastMs >= intervalMin * 60_000;
    });

    if (stale) {
      startSync({ days: settings.sync_days || 7 });
    }
  }, [accounts, settings, isRunning, startSync]);

  // Silent incremental refresh when returning to tab (throttled to >= 3 min)
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      if (accounts.length === 0 || isRunning) return;
      const now = Date.now();
      if (now - lastVisibilitySyncRef.current < 3 * 60_000) return;
      lastVisibilitySyncRef.current = now;
      startSync({ days: settings?.sync_days || 7 });
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [accounts.length, isRunning, settings?.sync_days, startSync]);

  // Keyboard shortcuts: "/" focuses search, "r" triggers sync, "Esc" clears search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;

      if (e.key === "/" && !isTyping && !settingsOpen) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "r" && !isTyping && !settingsOpen && !isRunning && accounts.length > 0) {
        e.preventDefault();
        startSync({ account_id: selectedAccountId, days: settings?.sync_days || 7 });
      } else if (e.key === "Escape" && document.activeElement === searchInputRef.current) {
        setSearchQuery("");
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [settingsOpen, isRunning, accounts.length, selectedAccountId, settings?.sync_days, startSync]);

  // Tab title badge for unhandled urgent action_required items
  const unhandledUrgentCount = useMemo(
    () => emails.filter((e) => e.analysis?.category === "action_required" && !e.is_handled).length,
    [emails]
  );
  useEffect(() => {
    document.title =
      unhandledUrgentCount > 0
        ? `(${unhandledUrgentCount}) EmailBuddy — 多邮箱 AI 伙伴`
        : "EmailBuddy — 多邮箱 AI 伙伴";
  }, [unhandledUrgentCount]);

  // Deduplicated Mac/Browser desktop notification for newly arrived urgent action_required emails
  useEffect(() => {
    if (notifPermission !== "granted" || typeof Notification === "undefined") return;
    if (isRunning || accounts.length === 0) return;

    api
      .getPendingNotifications()
      .then((res) => {
        if (!res.items.length) return;
        const ids = res.items.map((i) => i.id);
        const first = res.items[0];
        const title =
          res.items.length === 1
            ? `EmailBuddy 新待办 · ${first.account_name}`
            : `EmailBuddy 收到 ${res.items.length} 封新待办邮件`;
        const body =
          res.items.length === 1
            ? first.summary || first.subject
            : `${first.summary || first.subject} 等 ${res.items.length} 项`;
        new Notification(title, { body });
        api.ackNotifications(ids).catch(() => {});
      })
      .catch(() => {});
  }, [activeJob?.finished_at, notifPermission, isRunning, accounts.length]);

  const drawerEmail = useMemo(() => {
    if (selectedEmailId === null) return null;
    if (drawerDetail && drawerDetail.id === selectedEmailId) return drawerDetail;
    return emails.find((e) => e.id === selectedEmailId) ?? null;
  }, [selectedEmailId, drawerDetail, emails]);

  const counts = useMemo(
    () => ({
      all: emails.length,
      starred: emails.filter((e) => e.is_starred).length,
      action_required: emails.filter((e) => e.analysis?.category === "action_required").length,
      event_opportunity: emails.filter((e) => e.analysis?.category === "event_opportunity").length,
      fyi: emails.filter((e) => e.analysis?.category === "fyi").length,
      noise: emails.filter((e) => e.analysis?.category === "noise").length,
    }),
    [emails]
  );

  const unanalyzedEmails = useMemo(() => emails.filter((e) => !e.analysis), [emails]);

  const visibleFiltered = useMemo(() => {
    if (activeView === "starred") return sortEmailsByTimeliness(emails.filter((e) => e.is_starred));
    if (activeView !== "all") {
      return sortEmailsByTimeliness(emails.filter((e) => e.analysis?.category === activeView));
    }
    return emails;
  }, [emails, activeView]);

  const viewTitle =
    activeView === "all"
      ? "全部视图"
      : activeView === "starred"
        ? "我的收藏"
        : activeView === "noise"
          ? "已过滤噪音"
          : SECTION_META.find((s) => s.key === activeView)?.title || "邮件列表";

  function openSettings(tab: "accounts" | "ai" | "rules" = "accounts") {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }

  function handleQuickSenderRule(senderEmail: string, ruleType: RuleType, note?: string) {
    createRule.mutate(
      { rule_type: ruleType, match_value: senderEmail, note },
      {
        onSuccess: (res) => {
          setBanner(
            `已将 ${senderEmail} 设为${ruleType === "vip" ? " VIP 发件人" : "屏蔽发件人"}（同步更新 ${res.updated_emails} 封已有邮件）`
          );
        },
      }
    );
  }

  function handleToggleHandled(item: EmailItem) {
    updateState.mutate({ id: item.id, is_handled: !item.is_handled });
  }

  function handleToggleStarred(item: EmailItem) {
    updateState.mutate({ id: item.id, is_starred: !item.is_starred });
  }

  function handleCorrectCategory(item: EmailItem, category: EmailCategory) {
    correctCategory.mutate(
      { id: item.id, category },
      {
        onSuccess: (res) => {
          setBanner(
            `已纠偏至「${CATEGORY_ZH[category]}」${res.feedback_id ? "，并自动记入 Badcase 评测日志" : ""}`
          );
        },
      }
    );
  }

  const foldLectures = settings?.fold_lectures ?? true;

  function renderEventOpportunityContent(rawList: EmailItem[]) {
    const activeAll = rawList.filter((e) => getTimeStatus(e.analysis?.event_end_at).kind !== "expired");
    const expiredEvents = sortEmailsByTimeliness(
      rawList.filter((e) => getTimeStatus(e.analysis?.event_end_at).kind === "expired")
    );
    const activeActivities = sortEventsByRelevance(activeAll.filter((e) => !isAcademicLecture(e)));
    const activeLectures = sortLecturesCsFirst(activeAll.filter((e) => isAcademicLecture(e)));
    const csLectureCount = activeLectures.filter((e) => isCsTechLecture(e)).length;

    return (
      <>
        {activeActivities.length > 0 ? (
          <div className="space-y-2">
            {activeActivities.map((e) => (
              <EmailCard
                key={e.id}
                email={e}
                onOpen={(item) => setSelectedEmailId(item.id)}
                onToggleHandled={handleToggleHandled}
                onToggleStarred={handleToggleStarred}
                onCorrectCategory={handleCorrectCategory}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-zinc-200 py-5 text-center text-xs text-zinc-400">
            当前时间范围内暂无进行中的学生活动 / 竞赛 / 实习机会
          </div>
        )}

        {activeLectures.length > 0 && (
          <div className="mt-2.5">
            {foldLectures ? (
              <>
                <button
                  onClick={() => setLecturesExpanded((v) => !v)}
                  className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-dashed border-violet-200/90 bg-violet-50/40 px-3.5 py-2 text-xs text-zinc-600 transition hover:bg-violet-50/80"
                >
                  <span className="flex flex-wrap items-center gap-1.5">
                    {lecturesExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5 text-violet-600" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-violet-600" />
                    )}
                    <span className="font-medium text-zinc-800">
                      学术讲座（{activeLectures.length} 场）
                    </span>
                    <span className="text-zinc-500">
                      · {csLectureCount > 0 ? `含 ${csLectureCount} 场计算机/AI 相关，已排最前` : "计算机/AI 相关优先"}
                    </span>
                  </span>
                  <span className="shrink-0 text-zinc-400">
                    {lecturesExpanded ? "收起" : "展开查看"}
                  </span>
                </button>
                {lecturesExpanded && (
                  <div className="mt-2 space-y-2">
                    {activeLectures.map((e) => (
                      <EmailCard
                        key={e.id}
                        email={e}
                        onOpen={(item) => setSelectedEmailId(item.id)}
                        onToggleHandled={handleToggleHandled}
                        onToggleStarred={handleToggleStarred}
                        onCorrectCategory={handleCorrectCategory}
                      />
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="mt-3 space-y-2">
                <div className="flex items-center justify-between px-1 text-[11.5px] text-zinc-400">
                  <span>学术讲座（{activeLectures.length} 场 · 计算机/AI 相关优先）</span>
                </div>
                {activeLectures.map((e) => (
                  <EmailCard
                    key={e.id}
                    email={e}
                    onOpen={(item) => setSelectedEmailId(item.id)}
                    onToggleHandled={handleToggleHandled}
                    onToggleStarred={handleToggleStarred}
                    onCorrectCategory={handleCorrectCategory}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {expiredEvents.length > 0 && (
          <div className="mt-2.5">
            <button
              onClick={() => setExpiredEventsExpanded((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-dashed border-zinc-200/90 bg-zinc-50/60 px-3.5 py-2 text-xs text-zinc-500 transition hover:bg-zinc-100/70"
            >
              <span className="flex items-center gap-1.5">
                {expiredEventsExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                <span>已结束活动与讲座（{expiredEvents.length} 封）</span>
              </span>
              <span className="text-zinc-400">{expiredEventsExpanded ? "收起" : "展开"}</span>
            </button>
            {expiredEventsExpanded && (
              <div className="mt-2 space-y-2">
                {expiredEvents.map((e) => (
                  <EmailCard
                    key={e.id}
                    email={e}
                    onOpen={(item) => setSelectedEmailId(item.id)}
                    onToggleHandled={handleToggleHandled}
                    onToggleStarred={handleToggleStarred}
                    onCorrectCategory={handleCorrectCategory}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </>
    );
  }

  const initialLoading = accountsLoading || (emailsLoading && emails.length === 0);
  const topNotice = banner || (emailsError ? `后端连接失败：${(emailsError as Error).message}` : null);

  return (
    <div className="flex h-screen overflow-hidden bg-white">
      <Sidebar
        accounts={accounts}
        activeView={activeView}
        selectedAccountId={selectedAccountId}
        counts={counts}
        activeJob={activeJob}
        syncing={isRunning}
        onSelectView={setActiveView}
        onSelectAccount={setSelectedAccountId}
        onSync={() =>
          startSync({
            account_id: selectedAccountId,
            days: settings?.sync_days || 7,
          })
        }
        onOpenSettings={openSettings}
      />

      <main className="flex flex-1 flex-col overflow-hidden">
        {/* Top Bar */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200/80 px-7 py-3.5">
          <div className="flex items-center gap-3">
            <h1 className="text-base font-semibold text-zinc-900">{viewTitle}</h1>
            <span className="text-xs text-zinc-400">
              {selectedAccountId
                ? accounts.find((a) => a.id === selectedAccountId)?.name
                : `共 ${accounts.length} 个邮箱`}
            </span>

            {/* Time Window Switcher */}
            <div className="ml-2 flex rounded-lg border border-zinc-200/80 bg-zinc-50 p-0.5 text-xs">
              {TIME_WINDOWS.map((tw) => {
                const active = timeWindow === tw.value;
                return (
                  <button
                    key={tw.label}
                    onClick={() => setTimeWindow(tw.value)}
                    className={`cursor-pointer rounded-md px-2.5 py-0.5 text-[11.5px] font-medium transition ${
                      active ? "bg-white text-zinc-900 shadow-xs" : "text-zinc-500 hover:text-zinc-800"
                    }`}
                  >
                    {tw.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Search Input ("/" shortcut) */}
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
              <input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索邮件… (按 /)"
                className="h-7 w-44 rounded-lg border border-zinc-200 bg-zinc-50/70 pr-7 pl-8 text-xs text-zinc-800 outline-none transition placeholder:text-zinc-400 focus:w-56 focus:border-zinc-900 focus:bg-white"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  aria-label="清空搜索"
                  className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-zinc-400 hover:text-zinc-700"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            {typeof Notification !== "undefined" && (
              <Button
                variant="ghost"
                size="sm"
                onClick={async () => {
                  if (notifPermission === "granted") {
                    setBanner("待办桌面提醒已开启：收到新的红色「待办与截止」邮件时将提醒一次");
                    return;
                  }
                  const perm = await Notification.requestPermission();
                  setNotifPermission(perm);
                  setBanner(
                    perm === "granted"
                      ? "已开启桌面提醒 ✓（仅针对新的「待办与截止」邮件，绝不打扰）"
                      : "未授予浏览器通知权限，可在浏览器地址栏左侧重新开启"
                  );
                }}
                title="开启/查看待办桌面提醒"
                className={notifPermission === "granted" ? "text-emerald-700" : "text-zinc-500"}
              >
                {notifPermission === "granted" ? (
                  <Bell className="h-3.5 w-3.5" />
                ) : (
                  <BellOff className="h-3.5 w-3.5" />
                )}
                <span className="hidden lg:inline">
                  {notifPermission === "granted" ? "提醒已开" : "待办提醒"}
                </span>
              </Button>
            )}

            {unanalyzedEmails.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => startReanalyze({ forceAll: false })}
                disabled={isRunning}
                className="border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
              >
                <RotateCcw className="h-3 w-3" />
                分析未完成 ({unanalyzedEmails.length})
              </Button>
            )}

            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-zinc-600">
              <input
                type="checkbox"
                checked={hideHandled}
                onChange={(e) => setHideHandled(e.target.checked)}
                className="rounded border-zinc-300"
              />
              隐藏已处理
            </label>
          </div>
        </header>

        {/* Status Banner */}
        {topNotice && (
          <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-50 px-7 py-2 text-xs text-zinc-700">
            <span>{topNotice}</span>
            <button onClick={() => setBanner(null)} className="cursor-pointer text-zinc-400 hover:text-zinc-700">
              关闭
            </button>
          </div>
        )}

        {/* Content Stream */}
        <div className="flex-1 overflow-y-auto px-7 py-6">
          <div className="mx-auto max-w-4xl">
            {initialLoading ? (
              <div className="py-20 text-center text-sm text-zinc-400">加载中...</div>
            ) : accounts.length === 0 ? (
              <div className="mx-auto mt-14 max-w-md rounded-2xl border border-zinc-200 bg-zinc-50/60 p-8 text-center">
                <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-zinc-900 text-white">
                  <Sparkles className="h-5 w-5" />
                </div>
                <h2 className="text-base font-semibold text-zinc-900">欢迎使用 EmailBuddy</h2>
                <p className="mt-2 text-xs leading-relaxed text-zinc-500">
                  连接你的高校邮箱（南科大、深理工等）与 QQ 邮箱，以严格只读模式拉取近 7 天邮件，由 AI 自动按行动意图分类并生成可溯源简报。
                </p>
                <div className="mt-5 flex justify-center gap-2.5">
                  <Button onClick={() => openSettings("accounts")}>
                    <MailPlus className="h-3.5 w-3.5" />
                    1. 添加邮箱账户
                  </Button>
                  <Button variant="outline" onClick={() => openSettings("ai")}>
                    2. 配置 AI 模型
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {activeView === "all" && (
                  <BriefingCard
                    accountId={selectedAccountId}
                    onOpenEmailId={(id) => setSelectedEmailId(id)}
                  />
                )}

                {emails.length === 0 ? (
                  <div className="mt-6 rounded-2xl border border-dashed border-zinc-200 py-14 text-center">
                    <p className="text-sm text-zinc-500">
                      {timeWindow === 1
                        ? "今天暂无新邮件"
                        : timeWindow === 7
                          ? "近 7 天暂无邮件"
                          : "本地还没有同步邮件"}
                    </p>
                    <div className="mt-3 flex justify-center gap-2">
                      {timeWindow !== null && (
                        <Button variant="outline" onClick={() => setTimeWindow(null)}>
                          查看全部历史邮件
                        </Button>
                      )}
                      <Button
                        onClick={() =>
                          startSync({
                            account_id: selectedAccountId,
                            days: settings?.sync_days || 7,
                          })
                        }
                        disabled={isRunning}
                      >
                        立即同步并分析
                      </Button>
                    </div>
                  </div>
                ) : activeView === "all" ? (
                  <div className="space-y-7">
                    {SECTION_META.map((sec) => {
                      const rawList = emails.filter((e) => e.analysis?.category === sec.key);
                      const isEvents = sec.key === "event_opportunity";
                      const activeList = isEvents ? [] : sortEmailsByTimeliness(rawList);
                      const headerCount = isEvents
                        ? rawList.filter(
                            (e) =>
                              getTimeStatus(e.analysis?.event_end_at).kind !== "expired" &&
                              !isAcademicLecture(e)
                          ).length
                        : activeList.length;

                      return (
                        <section key={sec.key}>
                          <div className="mb-2.5 flex items-baseline justify-between">
                            <div className="flex items-center gap-2">
                              <span className={`h-2 w-2 rounded-full ${sec.dot}`} />
                              <h2 className="text-sm font-semibold text-zinc-900">{sec.title}</h2>
                              <span className="text-xs tabular-nums text-zinc-400">{headerCount}</span>
                            </div>
                            <span className="text-xs text-zinc-400">{sec.subtitle}</span>
                          </div>
                          {isEvents ? (
                            renderEventOpportunityContent(rawList)
                          ) : activeList.length > 0 ? (
                            <div className="space-y-2">
                              {activeList.map((e) => (
                                <EmailCard
                                  key={e.id}
                                  email={e}
                                  onOpen={(item) => setSelectedEmailId(item.id)}
                                  onToggleHandled={handleToggleHandled}
                                  onToggleStarred={handleToggleStarred}
                                  onCorrectCategory={handleCorrectCategory}
                                />
                              ))}
                            </div>
                          ) : (
                            <div className="rounded-xl border border-dashed border-zinc-200 py-5 text-center text-xs text-zinc-400">
                              当前时间范围内暂无进行中的「{sec.title}」邮件
                            </div>
                          )}
                        </section>
                      );
                    })}

                    {unanalyzedEmails.length > 0 && (
                      <section>
                        <div className="mb-2.5 flex items-center gap-2">
                          <span className="h-2 w-2 rounded-full bg-amber-400" />
                          <h2 className="text-sm font-semibold text-zinc-900">待分析 / 分析失败</h2>
                          <span className="text-xs tabular-nums text-zinc-400">{unanalyzedEmails.length}</span>
                        </div>
                        <div className="space-y-2">
                          {unanalyzedEmails.map((e) => (
                            <EmailCard
                              key={e.id}
                              email={e}
                              onOpen={(item) => setSelectedEmailId(item.id)}
                              onToggleHandled={handleToggleHandled}
                              onToggleStarred={handleToggleStarred}
                              onCorrectCategory={handleCorrectCategory}
                            />
                          ))}
                        </div>
                      </section>
                    )}

                    {/* Transparent Auditable Noise Queue */}
                    {(() => {
                      const noiseEmails = emails.filter((e) => e.analysis?.category === "noise");
                      const clusterMap: Record<string, number> = {
                        recalled: 0,
                        otp: 0,
                        promo: 0,
                        subscription: 0,
                        system: 0,
                      };
                      noiseEmails.forEach((e) => {
                        const isRecalled =
                          e.analysis?.triage_source === "rule_recalled" ||
                          (e.analysis?.tags || []).includes("已撤回");
                        if (isRecalled) {
                          clusterMap.recalled += 1;
                        } else {
                          const nt = e.analysis?.noise_type || "system";
                          clusterMap[nt] = (clusterMap[nt] || 0) + 1;
                        }
                      });
                      const clusterLabels = [
                        clusterMap.recalled > 0 ? `已撤回 ${clusterMap.recalled}` : null,
                        clusterMap.promo > 0 ? `广告推广 ${clusterMap.promo}` : null,
                        clusterMap.otp > 0 ? `验证码 ${clusterMap.otp}` : null,
                        clusterMap.subscription > 0 ? `自动订阅 ${clusterMap.subscription}` : null,
                        clusterMap.system > 0 ? `系统通知 ${clusterMap.system}` : null,
                      ].filter(Boolean);

                      return (
                        <section>
                          <button
                            onClick={() => setNoiseExpanded((v) => !v)}
                            className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-dashed border-zinc-200 bg-zinc-50/70 px-4 py-3 text-xs text-zinc-600 transition hover:bg-zinc-100/70"
                          >
                            <span className="flex flex-wrap items-center gap-2">
                              {noiseExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" />
                              )}
                              <strong className="font-medium text-zinc-800">
                                已过滤噪音（{noiseEmails.length} 封）
                              </strong>
                              {clusterLabels.length > 0 ? (
                                <span className="text-zinc-500">· {clusterLabels.join(" · ")}</span>
                              ) : (
                                <span className="text-zinc-400">默认折叠，可随时核查并一键捞回</span>
                              )}
                            </span>
                            <span className="shrink-0 text-zinc-400">
                              {noiseExpanded ? "收起" : "3 秒扫标题"}
                            </span>
                          </button>
                          {noiseExpanded && (
                            <div className="mt-2 space-y-2">
                              {noiseEmails.map((e) => (
                                <EmailCard
                                  key={e.id}
                                  email={e}
                                  onOpen={(item) => setSelectedEmailId(item.id)}
                                  onToggleHandled={handleToggleHandled}
                                  onToggleStarred={handleToggleStarred}
                                  onCorrectCategory={handleCorrectCategory}
                                />
                              ))}
                            </div>
                          )}
                        </section>
                      );
                    })()}
                  </div>
                ) : activeView === "event_opportunity" ? (
                  <div>
                    {renderEventOpportunityContent(
                      emails.filter((e) => e.analysis?.category === "event_opportunity")
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {visibleFiltered.length > 0 ? (
                      visibleFiltered.map((e) => (
                        <EmailCard
                          key={e.id}
                          email={e}
                          onOpen={(item) => setSelectedEmailId(item.id)}
                          onToggleHandled={handleToggleHandled}
                          onToggleStarred={handleToggleStarred}
                          onCorrectCategory={handleCorrectCategory}
                        />
                      ))
                    ) : (
                      <div className="rounded-xl border border-dashed border-zinc-200 py-12 text-center text-xs text-zinc-400">
                        当前视图下没有邮件
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </main>

      <EmailDrawer
        email={drawerEmail}
        loading={drawerLoading}
        onClose={() => setSelectedEmailId(null)}
        onToggleHandled={handleToggleHandled}
        onToggleStarred={handleToggleStarred}
        onCorrectCategory={handleCorrectCategory}
        onQuickSenderRule={handleQuickSenderRule}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        accounts={accounts}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onTriggerSyncAccount={(accountId) =>
          startSync({ account_id: accountId, days: settings?.sync_days || 7 })
        }
        onTriggerReanalyzeRecent={() => startReanalyze({ forceAll: true, days: 7 })}
      />
    </div>
  );
}
