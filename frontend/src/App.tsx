import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  BellOff,
  ChevronDown,
  ChevronRight,
  Compass,
  MailPlus,
  MessageSquareText,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "./api/client";
import { AgentDrawer } from "./components/AgentDrawer";
import { BriefingCard } from "./components/BriefingCard";
import { EmailCard } from "./components/EmailCard";
import { EmailDrawer } from "./components/EmailDrawer";
import { FocusRadarBar } from "./components/FocusRadarBar";
import { EmailBuddyMark } from "./components/ProviderIcon";
import { SettingsModal } from "./components/SettingsModal";
import { Sidebar, type ViewFilter } from "./components/Sidebar";
import { Button } from "./components/ui/button";
import {
  useAccounts,
  useCorrectCategory,
  useCreateRule,
  useEmailDetail,
  useEmails,
  useRadars,
  useRadarTimeline,
  useRealtimeEvents,
  useSettings,
  useSyncJobController,
  useUpdateEmailState,
} from "./hooks/useEmailBuddy";
import type {
  EmailCategory,
  EmailItem,
  ProfileBootstrapReadiness,
  RuleType,
  TimeWindow,
} from "./types";
import {
  getTimeStatus,
  isAcademicLecture,
  isCsTechLecture,
  sortEmailsByTimeliness,
  sortEventsByRelevance,
  sortLecturesCsFirst,
} from "./utils/timeStatus";

const SECTION_META: Array<{ key: EmailCategory; title: string; subtitle: string; dot: string }> = [
  {
    key: "action_required",
    title: "待办与截止",
    subtitle: "未处理优先，已处理自动沉底",
    dot: "bg-[#C8332B]",
  },
  {
    key: "event_opportunity",
    title: "活动与机会",
    subtitle: "学生活动与竞赛优先，学术讲座折叠收纳",
    dot: "bg-[#DD5B00]",
  },
  {
    key: "fyi",
    title: "值得了解",
    subtitle: "课程资料、常规通知与个人互动",
    dot: "bg-[#2A9D99]",
  },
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

  const [selectedEmailId, setSelectedEmailId] = useState<number | null>(null);
  const [focusedEmailId, setFocusedEmailId] = useState<number | null>(null);
  const [agentOpen, setAgentOpen] = useState(false);
  const [agentContextEmail, setAgentContextEmail] = useState<EmailItem | null>(null);
  const [agentPendingPrompt, setAgentPendingPrompt] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"accounts" | "ai" | "rules">("accounts");
  const [profileReadiness, setProfileReadiness] = useState<ProfileBootstrapReadiness | null>(null);
  const [profileBannerDismissed, setProfileBannerDismissed] = useState(false);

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

  const qc = useQueryClient();
  const [selectedRadarId, setSelectedRadarId] = useState<number | null>(null);
  const { data: radars = [] } = useRadars(false);
  const { data: radarTimelineData, isLoading: radarTimelineLoading } = useRadarTimeline(
    selectedRadarId,
    timeWindow
  );

  // Subscribe to backend silent sync & auto-refreshed briefing SSE events (zero spinners on tab open)
  useRealtimeEvents();

  // Handle Gmail OAuth2 callback query params cleanly
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("gmail_connected");
    const oauthErr = params.get("gmail_error");
    if (connected) {
      setBanner(`Gmail（${connected}）已通过 OAuth2 只读授权接入，正在后台同步近 7 天邮件`);
      window.history.replaceState({}, "", window.location.pathname);
    } else if (oauthErr) {
      setBanner(oauthErr);
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, [setBanner]);

  // Tab title badge for unhandled urgent action_required items
  const unhandledUrgentCount = useMemo(
    () => emails.filter((e) => e.analysis?.category === "action_required" && !e.is_handled).length,
    [emails]
  );

  // Check Cora-style profile bootstrap readiness quietly when accounts/settings update
  useEffect(() => {
    if (accounts.length === 0) return;
    api
      .listProfileCards()
      .then((res) => setProfileReadiness(res.readiness))
      .catch(() => {});
  }, [accounts.length, settingsOpen, isRunning]);
  useEffect(() => {
    document.title =
      unhandledUrgentCount > 0 ? `(${unhandledUrgentCount}) EmailBuddy` : "EmailBuddy";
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
  const foldLectures = settings?.fold_lectures ?? true;

  const visibleFiltered = useMemo(() => {
    if (activeView === "starred") return sortEmailsByTimeliness(emails.filter((e) => e.is_starred));
    if (activeView !== "all") {
      return sortEmailsByTimeliness(emails.filter((e) => e.analysis?.category === activeView));
    }
    return emails;
  }, [emails, activeView]);

  // Flat ordered list of currently visible emails for j/k keyboard navigation
  const navigableEmails = useMemo<EmailItem[]>(() => {
    if (activeView === "all") {
      const list: EmailItem[] = [];
      for (const sec of SECTION_META) {
        const raw = emails.filter((e) => e.analysis?.category === sec.key);
        if (sec.key === "event_opportunity") {
          const activeAll = raw.filter(
            (e) => getTimeStatus(e.analysis?.event_end_at).kind !== "expired"
          );
          list.push(...sortEventsByRelevance(activeAll.filter((e) => !isAcademicLecture(e))));
          if (!foldLectures || lecturesExpanded) {
            list.push(...sortLecturesCsFirst(activeAll.filter((e) => isAcademicLecture(e))));
          }
          if (expiredEventsExpanded) {
            list.push(
              ...sortEmailsByTimeliness(
                raw.filter((e) => getTimeStatus(e.analysis?.event_end_at).kind === "expired")
              )
            );
          }
        } else {
          list.push(...sortEmailsByTimeliness(raw));
        }
      }
      list.push(...unanalyzedEmails);
      if (noiseExpanded) {
        list.push(...emails.filter((e) => e.analysis?.category === "noise"));
      }
      return list;
    }
    if (activeView === "event_opportunity") {
      const raw = emails.filter((e) => e.analysis?.category === "event_opportunity");
      const activeAll = raw.filter(
        (e) => getTimeStatus(e.analysis?.event_end_at).kind !== "expired"
      );
      const list = [...sortEventsByRelevance(activeAll.filter((e) => !isAcademicLecture(e)))];
      if (!foldLectures || lecturesExpanded) {
        list.push(...sortLecturesCsFirst(activeAll.filter((e) => isAcademicLecture(e))));
      }
      if (expiredEventsExpanded) {
        list.push(
          ...sortEmailsByTimeliness(
            raw.filter((e) => getTimeStatus(e.analysis?.event_end_at).kind === "expired")
          )
        );
      }
      return list;
    }
    return visibleFiltered;
  }, [
    activeView,
    emails,
    foldLectures,
    lecturesExpanded,
    expiredEventsExpanded,
    noiseExpanded,
    unanalyzedEmails,
    visibleFiltered,
  ]);

  function openEmail(item: EmailItem) {
    setFocusedEmailId(item.id);
    setSelectedEmailId(item.id);
  }

  function handleToggleHandled(item: EmailItem) {
    updateState.mutate({ id: item.id, is_handled: !item.is_handled });
  }

  function handleToggleStarred(item: EmailItem) {
    updateState.mutate({ id: item.id, is_starred: !item.is_starred });
  }

  // Keyboard shortcuts: "⌘K/Ctrl+K" agent, "/" search, "r" sync, "j"/"k" navigate, "Enter" open, "e" handled, "s" star, "Esc" dismiss
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setAgentOpen((v) => !v);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;

      if (e.key === "Escape") {
        if (document.activeElement === searchInputRef.current) {
          setSearchQuery("");
          searchInputRef.current?.blur();
        }
        return;
      }

      if (isTyping || settingsOpen || agentOpen) return;

      if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (e.key === "r" && !isRunning && accounts.length > 0) {
        e.preventDefault();
        startSync({ account_id: selectedAccountId, days: settings?.sync_days || 7 });
        return;
      }

      if ((e.key === "j" || e.key === "k") && navigableEmails.length > 0) {
        e.preventDefault();
        const anchorId = selectedEmailId ?? focusedEmailId;
        const idx = navigableEmails.findIndex((item) => item.id === anchorId);
        const nextIdx =
          e.key === "j"
            ? idx < 0
              ? 0
              : Math.min(navigableEmails.length - 1, idx + 1)
            : idx < 0
              ? navigableEmails.length - 1
              : Math.max(0, idx - 1);
        const nextEmail = navigableEmails[nextIdx];
        if (!nextEmail) return;
        setFocusedEmailId(nextEmail.id);
        if (selectedEmailId !== null) {
          setSelectedEmailId(nextEmail.id);
        }
        const el = document.querySelector(`[data-email-id="${nextEmail.id}"]`);
        el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        return;
      }

      const activeId = selectedEmailId ?? focusedEmailId;
      const activeEmail = navigableEmails.find((item) => item.id === activeId);
      if (!activeEmail) return;

      if (e.key === "Enter" && selectedEmailId === null) {
        e.preventDefault();
        setSelectedEmailId(activeEmail.id);
      } else if (e.key === "e") {
        e.preventDefault();
        updateState.mutate({ id: activeEmail.id, is_handled: !activeEmail.is_handled });
      } else if (e.key === "s") {
        e.preventDefault();
        updateState.mutate({ id: activeEmail.id, is_starred: !activeEmail.is_starred });
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    settingsOpen,
    agentOpen,
    isRunning,
    accounts.length,
    selectedAccountId,
    settings?.sync_days,
    startSync,
    navigableEmails,
    selectedEmailId,
    focusedEmailId,
    updateState,
  ]);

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

  function handleCorrectCategory(item: EmailItem, category: EmailCategory) {
    correctCategory.mutate(
      { id: item.id, category },
      {
        onSuccess: (res) => {
          setBanner(
            `已移至「${CATEGORY_ZH[category]}」${res.feedback_id ? "，并记入纠偏评测日志" : ""}`
          );
        },
      }
    );
  }

  function renderEmailListGroup(list: EmailItem[]) {
    return (
      <div className="divide-y divide-black/[0.055] overflow-hidden rounded-xl border border-black/[0.08] bg-white">
        {list.map((e) => (
          <EmailCard
            key={e.id}
            email={e}
            selected={(selectedEmailId ?? focusedEmailId) === e.id}
            onOpen={openEmail}
            onToggleHandled={handleToggleHandled}
            onToggleStarred={handleToggleStarred}
            onCorrectCategory={handleCorrectCategory}
          />
        ))}
      </div>
    );
  }

  function renderEventOpportunityContent(rawList: EmailItem[]) {
    const activeAll = rawList.filter(
      (e) => getTimeStatus(e.analysis?.event_end_at).kind !== "expired"
    );
    const expiredEvents = sortEmailsByTimeliness(
      rawList.filter((e) => getTimeStatus(e.analysis?.event_end_at).kind === "expired")
    );
    const activeActivities = sortEventsByRelevance(activeAll.filter((e) => !isAcademicLecture(e)));
    const activeLectures = sortLecturesCsFirst(activeAll.filter((e) => isAcademicLecture(e)));
    const csLectureCount = activeLectures.filter((e) => isCsTechLecture(e)).length;

    return (
      <>
        {activeActivities.length > 0 ? (
          renderEmailListGroup(activeActivities)
        ) : (
          <div className="rounded-xl border border-dashed border-black/[0.08] bg-white/50 py-5 text-center text-xs text-[#A39E98]">
            当前时间范围内暂无进行中的学生活动 / 竞赛 / 实习机会
          </div>
        )}

        {activeLectures.length > 0 && (
          <div className="mt-2.5">
            {foldLectures ? (
              <>
                <button
                  type="button"
                  onClick={() => setLecturesExpanded((v) => !v)}
                  className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-black/[0.07] bg-[#F6F5F4] px-4 py-2.5 text-xs text-[#515154] transition-colors hover:bg-[#F0EFEE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0075DE]/35"
                >
                  <span className="flex flex-wrap items-center gap-1.5">
                    {lecturesExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5 text-[#DD5B00]" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-[#DD5B00]" aria-hidden="true" />
                    )}
                    <span className="font-medium text-[#31302E]">
                      学术讲座（{activeLectures.length} 场）
                    </span>
                    <span className="text-[#615D59]">
                      ·{" "}
                      {csLectureCount > 0
                        ? `含 ${csLectureCount} 场计算机 / AI 相关，已排最前`
                        : "计算机 / AI 相关优先"}
                    </span>
                  </span>
                  <span className="shrink-0 text-[#A39E98]">
                    {lecturesExpanded ? "收起" : "展开查看"}
                  </span>
                </button>
                {lecturesExpanded && <div className="mt-2">{renderEmailListGroup(activeLectures)}</div>}
              </>
            ) : (
              <div className="mt-3">
                <div className="mb-1.5 px-1 text-[11.5px] text-[#A39E98]">
                  学术讲座（{activeLectures.length} 场 · 计算机 / AI 相关优先）
                </div>
                {renderEmailListGroup(activeLectures)}
              </div>
            )}
          </div>
        )}

        {expiredEvents.length > 0 && (
          <div className="mt-2.5">
            <button
              type="button"
              onClick={() => setExpiredEventsExpanded((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-dashed border-black/[0.08] bg-transparent px-4 py-2 text-xs text-[#615D59] transition-colors hover:bg-[#F6F5F4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0075DE]/35"
            >
              <span className="flex items-center gap-1.5">
                {expiredEventsExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>已结束活动与讲座（{expiredEvents.length} 封）</span>
              </span>
              <span className="text-[#A39E98]">{expiredEventsExpanded ? "收起" : "展开"}</span>
            </button>
            {expiredEventsExpanded && (
              <div className="mt-2">{renderEmailListGroup(expiredEvents)}</div>
            )}
          </div>
        )}
      </>
    );
  }

  const initialLoading = accountsLoading || (emailsLoading && emails.length === 0);
  const topNotice =
    banner || (emailsError ? `后端连接失败：${(emailsError as Error).message}` : null);

  return (
    <div className="flex h-screen overflow-hidden bg-[#FFFFFF] text-[#31302E]">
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

      <main id="main-content" className="flex flex-1 flex-col overflow-hidden">
        {/* Top Bar */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.07] bg-[#FFFFFF] px-7 py-3">
          <div className="flex items-center gap-3">
            <h1 className="text-[15px] font-semibold tracking-[-0.015em] text-[#31302E]">
              {viewTitle}
            </h1>
            <span className="text-xs text-[#A39E98]">
              {selectedAccountId
                ? accounts.find((a) => a.id === selectedAccountId)?.name
                : `${accounts.length} 个邮箱`}
            </span>

            {/* Time Window Switcher */}
            <div
              role="group"
              aria-label="时间范围"
              className="ml-1 flex rounded-lg bg-[#F0EFEE]/85 p-0.5 text-xs"
            >
              {TIME_WINDOWS.map((tw) => {
                const active = timeWindow === tw.value;
                return (
                  <button
                    key={tw.label}
                    type="button"
                    onClick={() => setTimeWindow(tw.value)}
                    aria-pressed={active}
                    className={`cursor-pointer rounded-md px-2.5 py-0.5 text-[11.5px] font-medium transition-[color,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0075DE]/35 ${
                      active
                        ? "bg-white text-[#31302E] shadow-2xs"
                        : "text-[#615D59] hover:text-[#31302E]"
                    }`}
                  >
                    {tw.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Search Input ("/" shortcut) */}
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#A39E98]"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                name="email-search"
                type="search"
                autoComplete="off"
                spellCheck={false}
                aria-label="搜索邮件"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索邮件… (/)"
                className="h-7 w-44 rounded-lg border border-black/[0.08] bg-white pr-7 pl-8 text-xs text-[#31302E] transition-[width,border-color,box-shadow] duration-150 placeholder:text-[#A39E98] focus:w-56 focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="清空搜索"
                  className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-[#A39E98] hover:text-[#31302E]"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>

            {typeof Notification !== "undefined" && (
              <Button
                variant="ghost"
                size="sm"
                onClick={async () => {
                  if (notifPermission === "granted") {
                    setBanner("待办桌面提醒已开启：仅在收到新的「待办与截止」邮件时提醒一次");
                    return;
                  }
                  const perm = await Notification.requestPermission();
                  setNotifPermission(perm);
                  setBanner(
                    perm === "granted"
                      ? "已开启桌面提醒（仅针对新的「待办与截止」邮件，绝不打扰）"
                      : "未授予浏览器通知权限，可在浏览器地址栏左侧重新开启"
                  );
                }}
                title="开启或查看待办桌面提醒"
                className={notifPermission === "granted" ? "text-[#0075DE]" : "text-[#615D59]"}
              >
                {notifPermission === "granted" ? (
                  <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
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
                className="border-[#E9CFA8] bg-[#FFF3E8] text-[#DD5B00] hover:bg-[#FAECD8]"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                分析未完成 ({unanalyzedEmails.length})
              </Button>
            )}

            <label className="flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-[#515154] transition-colors hover:bg-[#F0EFEE]/70">
              <input
                type="checkbox"
                checked={hideHandled}
                onChange={(e) => setHideHandled(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#0075DE]"
              />
              <span>隐藏已处理</span>
            </label>
          </div>
        </header>

        {/* Status Banner */}
        {topNotice && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-between border-b border-black/[0.07] bg-[#F6F5F4] px-7 py-2 text-xs text-[#3A3A3C]"
          >
            <span>{topNotice}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="cursor-pointer text-[#A39E98] transition-colors hover:text-[#31302E]"
            >
              关闭
            </button>
          </div>
        )}

        {/* Content Stream */}
        <div className="flex-1 overflow-y-auto px-7 py-6">
          <div className="mx-auto max-w-[880px]">
            {initialLoading ? (
              <div className="space-y-4" aria-busy="true" aria-label="正在加载邮件">
                <div className="h-32 animate-pulse rounded-xl border border-black/[0.06] bg-white" />
                <div className="divide-y divide-black/[0.05] overflow-hidden rounded-xl border border-black/[0.06] bg-white">
                  {[0, 1, 2, 3].map((idx) => (
                    <div key={idx} className="space-y-2 px-4 py-4">
                      <div className="h-3 w-40 animate-pulse rounded bg-[#F6F5F4]" />
                      <div className="h-4 w-3/4 animate-pulse rounded bg-[#F6F5F4]" />
                      <div className="h-3 w-1/2 animate-pulse rounded bg-[#F6F5F4]" />
                    </div>
                  ))}
                </div>
              </div>
            ) : accounts.length === 0 ? (
              <div className="mx-auto mt-16 max-w-md rounded-2xl border border-black/[0.08] bg-white p-8 text-center">
                <div className="mx-auto mb-4 flex justify-center">
                  <EmailBuddyMark className="h-10 w-10" />
                </div>
                <h2 className="text-base font-semibold tracking-[-0.015em] text-[#31302E]">
                  欢迎使用 EmailBuddy
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-[#615D59]">
                  本地只读聚合你的多个邮箱（高校邮箱、QQ、企业邮与 Gmail），自动过滤低价值噪音，每天 30 秒掌握真正重要的事。
                </p>
                <div className="mt-6 flex justify-center gap-2.5">
                  <Button variant="accent" onClick={() => openSettings("accounts")}>
                    <MailPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    1. 添加邮箱账户
                  </Button>
                  <Button variant="outline" onClick={() => openSettings("ai")}>
                    2. 配置 AI 模型
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {activeView === "all" &&
                  !profileBannerDismissed &&
                  profileReadiness &&
                  (profileReadiness.pending_count > 0 ||
                    profileReadiness.suggest_refresh ||
                    (profileReadiness.can_bootstrap &&
                      profileReadiness.confirmed_count === 0 &&
                      profileReadiness.rejected_count === 0)) && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/[0.07] bg-[#F6F5F4] px-4 py-2.5 text-xs text-[#3A3A3C]"
                    >
                      <div className="flex items-center gap-2.5">
                        <Compass className="h-4 w-4 shrink-0 text-[#0075DE]" aria-hidden="true" />
                        {profileReadiness.pending_count > 0 ? (
                          <span>
                            EmailBuddy 初步了解了你的邮件习惯，有{" "}
                            <strong className="font-semibold text-[#31302E] tabular-nums">
                              {profileReadiness.pending_count}
                            </strong>{" "}
                            条画像建议待确认。
                          </span>
                        ) : profileReadiness.suggest_refresh ? (
                          <span>
                            近期新增了{" "}
                            <strong className="font-semibold text-[#31302E] tabular-nums">
                              {profileReadiness.new_emails_since_bootstrap}
                            </strong>{" "}
                            封邮件，可一键更新 EmailBuddy 对你的了解。
                          </span>
                        ) : (
                          <span>
                            已同步{" "}
                            <strong className="font-semibold text-[#31302E] tabular-nums">
                              {profileReadiness.total_emails}
                            </strong>{" "}
                            封邮件，想让 EmailBuddy 自动提炼你的专属筛选标准吗？
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="accent"
                          size="sm"
                          onClick={() => openSettings("ai")}
                        >
                          {profileReadiness.pending_count > 0
                            ? "去确认画像"
                            : profileReadiness.suggest_refresh
                            ? "更新了解"
                            : "一键了解我"}
                        </Button>
                        <button
                          type="button"
                          aria-label="暂时收起画像提示"
                          onClick={() => setProfileBannerDismissed(true)}
                          className="rounded-md p-1 text-[#A39E98] transition-colors duration-150 hover:bg-black/[0.05] hover:text-[#3A3A3C]"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  )}

                {activeView === "all" && (
                  <FocusRadarBar
                    radars={radars}
                    selectedRadarId={selectedRadarId}
                    onSelectRadar={setSelectedRadarId}
                    onRenewRadar={async (id) => {
                      await api.renewRadar(id, 30);
                      await qc.invalidateQueries({ queryKey: ["radars"] });
                    }}
                    onArchiveRadar={async (id) => {
                      await api.archiveRadar(id);
                      if (selectedRadarId === id) setSelectedRadarId(null);
                      await qc.invalidateQueries({ queryKey: ["radars"] });
                    }}
                  />
                )}

                {activeView === "all" && selectedRadarId === null && (
                  <BriefingCard
                    accountId={selectedAccountId}
                    onOpenEmailId={(id) => {
                      setFocusedEmailId(id);
                      setSelectedEmailId(id);
                    }}
                  />
                )}

                {activeView === "all" && selectedRadarId !== null ? (
                  <section className="space-y-3">
                    <div className="flex items-center justify-between border-b border-black/[0.06] pb-2">
                      <div>
                        <h2 className="text-[13.5px] font-semibold text-[#31302E]">
                          {radarTimelineData?.radar.name || "专项雷达时间线"}
                        </h2>
                        {radarTimelineData?.radar.description && (
                          <p className="mt-0.5 text-xs text-[#615D59]">
                            {radarTimelineData.radar.description}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedRadarId(null)}
                        className="cursor-pointer text-xs text-[#0075DE] hover:underline"
                      >
                        返回全部邮件
                      </button>
                    </div>
                    {radarTimelineLoading ? (
                      <div className="py-10 text-center text-xs text-[#A39E98]">
                        正在按时间线聚合相关邮件…
                      </div>
                    ) : (radarTimelineData?.emails.length || 0) === 0 ? (
                      <div className="rounded-xl border border-dashed border-black/[0.08] py-12 text-center text-xs text-[#615D59]">
                        当前时间窗口内暂无命中该专项雷达的邮件。
                      </div>
                    ) : (
                      renderEmailListGroup(radarTimelineData!.emails)
                    )}
                  </section>
                ) : emails.length === 0 ? (
                  <div className="mt-6 rounded-xl border border-dashed border-black/[0.08] bg-white/60 py-14 text-center">
                    <p className="text-sm text-[#615D59]">
                      {timeWindow === 1
                        ? "今天暂无新邮件"
                        : timeWindow === 7
                          ? "近 7 天暂无邮件"
                          : "本地还没有同步邮件"}
                    </p>
                    <div className="mt-4 flex justify-center gap-2">
                      {timeWindow !== null && (
                        <Button variant="outline" onClick={() => setTimeWindow(null)}>
                          查看全部历史邮件
                        </Button>
                      )}
                      <Button
                        variant="accent"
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
                  <div className="space-y-8">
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
                          <div className="mb-2.5 flex items-baseline justify-between px-0.5">
                            <div className="flex items-center gap-2">
                              <span
                                className={`h-2 w-2 rounded-full ${sec.dot}`}
                                aria-hidden="true"
                              />
                              <h2 className="text-[13.5px] font-semibold tracking-[-0.01em] text-[#31302E]">
                                {sec.title}
                              </h2>
                              <span className="text-xs tabular-nums text-[#A39E98]">
                                {headerCount}
                              </span>
                            </div>
                            <span className="hidden text-xs text-[#A39E98] sm:inline">
                              {sec.subtitle}
                            </span>
                          </div>
                          {isEvents ? (
                            renderEventOpportunityContent(rawList)
                          ) : activeList.length > 0 ? (
                            renderEmailListGroup(activeList)
                          ) : (
                            <div className="rounded-xl border border-dashed border-black/[0.08] bg-white/50 py-5 text-center text-xs text-[#A39E98]">
                              当前时间范围内暂无进行中的「{sec.title}」邮件
                            </div>
                          )}
                        </section>
                      );
                    })}

                    {unanalyzedEmails.length > 0 && (
                      <section>
                        <div className="mb-2.5 flex items-center justify-between gap-2 px-0.5">
                          <div className="flex items-center gap-2">
                            <span
                              className="h-2 w-2 rounded-full bg-[#DD5B00]"
                              aria-hidden="true"
                            />
                            <h2 className="text-[13.5px] font-semibold text-[#31302E]">
                              待分析 / 分析失败
                            </h2>
                            <span className="text-xs tabular-nums text-[#A39E98]">
                              {unanalyzedEmails.length}
                            </span>
                          </div>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={isRunning}
                            onClick={() => startReanalyze({ forceAll: false })}
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            重试失败邮件
                          </Button>
                        </div>
                        {renderEmailListGroup(unanalyzedEmails)}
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
                            type="button"
                            onClick={() => setNoiseExpanded((v) => !v)}
                            className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-black/[0.07] bg-[#F6F5F4]/70 px-4 py-3 text-xs text-[#515154] transition-colors hover:bg-[#F0EFEE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0075DE]/35"
                          >
                            <span className="flex flex-wrap items-center gap-2">
                              {noiseExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              <strong className="font-medium text-[#31302E]">
                                已过滤噪音（{noiseEmails.length} 封）
                              </strong>
                              {clusterLabels.length > 0 ? (
                                <span className="text-[#615D59]">
                                  · {clusterLabels.join(" · ")}
                                </span>
                              ) : (
                                <span className="text-[#A39E98]">
                                  默认折叠，可随时核查并一键捞回
                                </span>
                              )}
                            </span>
                            <span className="shrink-0 text-[#A39E98]">
                              {noiseExpanded ? "收起" : "3 秒扫标题"}
                            </span>
                          </button>
                          {noiseExpanded && noiseEmails.length > 0 && (
                            <div className="mt-2">{renderEmailListGroup(noiseEmails)}</div>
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
                ) : visibleFiltered.length > 0 ? (
                  renderEmailListGroup(visibleFiltered)
                ) : (
                  <div className="rounded-xl border border-dashed border-black/[0.08] bg-white/50 py-12 text-center text-xs text-[#A39E98]">
                    当前视图下没有邮件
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
        onAskAgent={(item, initialPrompt) => {
          setSelectedEmailId(null);
          setAgentContextEmail(item);
          setAgentPendingPrompt(initialPrompt ?? null);
          setAgentOpen(true);
        }}
      />

      <AgentDrawer
        open={agentOpen}
        contextEmail={agentContextEmail}
        pendingPrompt={agentPendingPrompt}
        onConsumePendingPrompt={() => setAgentPendingPrompt(null)}
        onClearContextEmail={() => setAgentContextEmail(null)}
        onClose={() => setAgentOpen(false)}
        onOpenEmailId={(id) => {
          setAgentOpen(false);
          setFocusedEmailId(id);
          setSelectedEmailId(id);
        }}
      />

      {/* Refined Warm Editorial Floating Trigger (Notion AI style) */}
      {accounts.length > 0 && !agentOpen && (
        <button
          type="button"
          onClick={() => {
            setAgentContextEmail(null);
            setAgentOpen(true);
          }}
          aria-label="打开邮件伙伴（快捷键 ⌘K）"
          title="问邮件伙伴 (⌘K)"
          className="fixed right-6 bottom-6 z-30 inline-flex cursor-pointer items-center gap-2 rounded-full border border-black/[0.08] bg-white px-4 py-2.5 text-[13px] font-medium text-[#31302E] shadow-[0_8px_28px_rgba(0,0,0,0.10)] transition-transform duration-150 hover:-translate-y-0.5 hover:border-[#0075DE]/35 hover:bg-[#FFFFFF] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0075DE]/40"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0075DE] text-white">
            <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <span>问伙伴</span>
          <kbd className="hidden rounded border border-black/[0.08] bg-[#F6F5F4] px-1.5 py-0.5 font-sans text-[10px] text-[#615D59] sm:inline">
            ⌘K
          </kbd>
        </button>
      )}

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
