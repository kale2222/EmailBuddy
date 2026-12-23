import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Compass,
  EyeOff,
  Mail,
  MailPlus,
  MessageSquareText,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "./api/client";
import { AgentPanel } from "./components/AgentPanel";
import { BriefingFrontpage } from "./components/BriefingFrontpage";
import { CommandPalette } from "./components/CommandPalette";
import { EmailCard } from "./components/EmailCard";
import { EmailReadingPane } from "./components/EmailReadingPane";
import { FocusRadarBar } from "./components/FocusRadarBar";
import { PrepCardsStrip } from "./components/PrepCardsStrip";
import { EmailBuddyMark } from "./components/ProviderIcon";
import { SettingsModal } from "./components/SettingsModal";
import { Sidebar, type ViewFilter } from "./components/Sidebar";
import { Button } from "./components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "./components/ui/sheet";
import {
  useAccounts,
  useBatchUpdateEmailState,
  useCorrectCategory,
  useCreateRule,
  useDismissPrepCard,
  useEmailDetail,
  useEmails,
  usePrepCards,
  useRadars,
  useRadarTimeline,
  useRealtimeEvents,
  useSettings,
  useSnoozedEmails,
  useSyncJobController,
  useUpdateEmailState,
} from "./hooks/useEmailBuddy";
import type {
  EmailCategory,
  EmailItem,
  ProfileBootstrapReadiness,
  RuleSuggestion,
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

type DrawerMode = "reading" | "agent";

const SECTION_META: Array<{ key: EmailCategory; title: string; dot: string }> = [
  { key: "action_required", title: "待办与截止", dot: "bg-urgent" },
  { key: "event_opportunity", title: "活动与机会", dot: "bg-event" },
  { key: "fyi", title: "值得了解", dot: "bg-fyi" },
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

  // Slide-in drawer state (Reading Email | Ask Buddy)
  const [selectedEmailId, setSelectedEmailId] = useState<number | null>(null);
  const [focusedEmailId, setFocusedEmailId] = useState<number | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<DrawerMode>("reading");

  const [agentContextEmail, setAgentContextEmail] = useState<EmailItem | null>(null);
  const [agentPendingPrompt, setAgentPendingPrompt] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"accounts" | "ai" | "rules">("accounts");
  const [profileReadiness, setProfileReadiness] = useState<ProfileBootstrapReadiness | null>(null);
  const [profileToastDismissed, setProfileToastDismissed] = useState(false);
  const [dismissedErrorText, setDismissedErrorText] = useState<string | null>(null);
  const [ruleSuggestion, setRuleSuggestion] = useState<RuleSuggestion | null>(null);
  const [lastSweptIds, setLastSweptIds] = useState<number[] | null>(null);

  const { data: accounts = [], isLoading: accountsLoading } = useAccounts();
  const { data: settings = null } = useSettings();
  const {
    data: emails = [],
    isLoading: emailsLoading,
    error: emailsError,
  } = useEmails(selectedAccountId, timeWindow, searchQuery, hideHandled);
  const { data: snoozedEmails = [] } = useSnoozedEmails(selectedAccountId, accounts.length > 0);
  const { data: prepCards = [] } = usePrepCards(accounts.length > 0 && !searchQuery.trim());
  const { data: readingDetail, isLoading: readingLoading } = useEmailDetail(selectedEmailId);

  const updateState = useUpdateEmailState();
  const batchUpdateState = useBatchUpdateEmailState();
  const dismissPrepCard = useDismissPrepCard();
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

  useRealtimeEvents();

  // Auto-dismiss transient status toast after 5s
  useEffect(() => {
    if (!banner) return;
    const timer = setTimeout(() => {
      setBanner(null);
      setLastSweptIds(null);
    }, 5000);
    return () => clearTimeout(timer);
  }, [banner, setBanner]);

  // Handle Gmail OAuth2 callback query params cleanly
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("gmail_connected");
    const oauthErr = params.get("gmail_error");
    if (connected) {
      setBanner(`Gmail（${connected}）已通过只读授权接入，正在后台同步近 7 天邮件`);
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

  // Desktop notification for newly arrived urgent emails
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

  const activeEmail = useMemo(() => {
    if (selectedEmailId === null) return null;
    if (readingDetail && readingDetail.id === selectedEmailId) return readingDetail;
    return (
      emails.find((e) => e.id === selectedEmailId) ??
      snoozedEmails.find((e) => e.id === selectedEmailId) ??
      null
    );
  }, [selectedEmailId, readingDetail, emails, snoozedEmails]);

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
    if (activeView === "snoozed") return snoozedEmails;
    if (activeView === "starred") return sortEmailsByTimeliness(emails.filter((e) => e.is_starred));
    if (activeView !== "all") {
      return sortEmailsByTimeliness(emails.filter((e) => e.analysis?.category === activeView));
    }
    return emails;
  }, [emails, snoozedEmails, activeView]);

  const navigableEmails = useMemo<EmailItem[]>(() => {
    if (activeView === "all" && selectedRadarId !== null) {
      return radarTimelineData?.emails ?? [];
    }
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
    selectedRadarId,
    radarTimelineData?.emails,
    emails,
    foldLectures,
    lecturesExpanded,
    expiredEventsExpanded,
    noiseExpanded,
    unanalyzedEmails,
    visibleFiltered,
  ]);

  const openEmailById = useCallback((emailId: number) => {
    setFocusedEmailId(emailId);
    setSelectedEmailId(emailId);
    setDrawerMode("reading");
    setSheetOpen(true);
  }, []);

  const openEmail = useCallback(
    (item: EmailItem) => {
      openEmailById(item.id);
    },
    [openEmailById]
  );

  const openAgent = useCallback((emailContext: EmailItem | null, initialPrompt?: string) => {
    setAgentContextEmail(emailContext);
    setAgentPendingPrompt(initialPrompt ?? null);
    setDrawerMode("agent");
    setSheetOpen(true);
  }, []);

  function handleToggleHandled(item: EmailItem) {
    updateState.mutate({ id: item.id, is_handled: !item.is_handled });
  }

  function handleToggleStarred(item: EmailItem) {
    updateState.mutate({ id: item.id, is_starred: !item.is_starred });
  }

  function handleSnooze(item: EmailItem, snoozedUntil: string | null) {
    setLastSweptIds(null);
    updateState.mutate(
      {
        id: item.id,
        snoozed_until: snoozedUntil,
        clear_snooze: snoozedUntil === null,
      },
      {
        onSuccess: () => {
          setBanner(
            snoozedUntil === null
              ? "已取消延后，邮件已放回正常列表"
              : "已设置稍后提醒，到点将自动浮回列表（仅本地标记）"
          );
        },
      }
    );
  }

  function handleSweep(list: EmailItem[], label: string) {
    const targetIds = list.filter((e) => !e.is_handled).map((e) => e.id);
    if (targetIds.length === 0) return;
    batchUpdateState.mutate(
      { emailIds: targetIds, isHandled: true },
      {
        onSuccess: (res) => {
          setLastSweptIds(targetIds);
          setBanner(`已将「${label}」中 ${res.updated} 封邮件全部标为已处理`);
        },
      }
    );
  }

  function handleUndoSweep() {
    if (!lastSweptIds || lastSweptIds.length === 0) return;
    const ids = lastSweptIds;
    setLastSweptIds(null);
    batchUpdateState.mutate(
      { emailIds: ids, isHandled: false },
      {
        onSuccess: () => {
          setBanner(`已撤销，恢复 ${ids.length} 封邮件为未处理`);
        },
      }
    );
  }

  const handleAskAgentByEmailId = useCallback(
    async (emailId: number, initialPrompt?: string) => {
      const localMatch =
        emails.find((e) => e.id === emailId) ??
        snoozedEmails.find((e) => e.id === emailId) ??
        null;
      if (localMatch) {
        openAgent(localMatch, initialPrompt);
        return;
      }
      try {
        const res = await api.getEmail(emailId);
        openAgent(res.email, initialPrompt);
      } catch {
        openAgent(null, initialPrompt);
      }
    },
    [emails, snoozedEmails, openAgent]
  );

  async function handleRequestNotification() {
    if (typeof Notification === "undefined") return;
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
  }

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
            `已将 ${senderEmail} 设为${ruleType === "vip" ? "重要发件人" : "屏蔽发件人"}（同步更新 ${res.updated_emails} 封已有邮件）`
          );
        },
      }
    );
  }

  function handleCorrectCategory(item: EmailItem, category: EmailCategory) {
    setLastSweptIds(null);
    correctCategory.mutate(
      { id: item.id, category },
      {
        onSuccess: (res) => {
          if (res.rule_suggestion) {
            setRuleSuggestion(res.rule_suggestion);
            setBanner(null);
          } else {
            setBanner(
              `已移至「${CATEGORY_ZH[category]}」${res.feedback_id ? "，已记住你的偏好" : ""}`
            );
          }
        },
      }
    );
  }

  // Keyboard shortcuts: ⌘K command palette, / command palette, r sync, j/k navigate, Enter open, e handled, s star, Esc close
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        if (settingsOpen) return;
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;

      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;

      if (isTyping || settingsOpen || paletteOpen) return;

      if (e.key === "Escape") {
        if (sheetOpen) {
          setSheetOpen(false);
        }
        return;
      }

      // When Agent sheet is open, do not fire background list shortcuts
      if (sheetOpen && drawerMode === "agent") return;

      if (e.key === "/") {
        e.preventDefault();
        setPaletteOpen(true);
        return;
      }

      if (e.key === "r" && !isRunning && accounts.length > 0) {
        e.preventDefault();
        startSync({ account_id: selectedAccountId, days: settings?.sync_days || 7 });
        return;
      }

      if ((e.key === "j" || e.key === "k") && navigableEmails.length > 0) {
        e.preventDefault();
        const anchorId = (sheetOpen ? selectedEmailId : null) ?? focusedEmailId;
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
        if (sheetOpen && drawerMode === "reading") {
          setSelectedEmailId(nextEmail.id);
        }
        const el = document.querySelector(`[data-email-id="${nextEmail.id}"]`);
        el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        return;
      }

      const activeId = (sheetOpen ? selectedEmailId : null) ?? focusedEmailId;
      const currentItem =
        navigableEmails.find((item) => item.id === activeId) ??
        (sheetOpen && selectedEmailId !== null ? activeEmail : null);
      if (!currentItem) return;

      if (e.key === "Enter" && !sheetOpen) {
        const isInteractiveFocus = Boolean(
          target?.closest(
            "button, a, [role='button'], [role='menuitem'], [role='menuitemradio'], [role='tab']"
          )
        );
        if (isInteractiveFocus) return;
        e.preventDefault();
        openEmail(currentItem);
      } else if (e.key === "e") {
        e.preventDefault();
        updateState.mutate({ id: currentItem.id, is_handled: !currentItem.is_handled });
      } else if (e.key === "s") {
        e.preventDefault();
        updateState.mutate({ id: currentItem.id, is_starred: !currentItem.is_starred });
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    settingsOpen,
    paletteOpen,
    sheetOpen,
    drawerMode,
    isRunning,
    accounts.length,
    selectedAccountId,
    settings?.sync_days,
    startSync,
    navigableEmails,
    selectedEmailId,
    focusedEmailId,
    activeEmail,
    openEmail,
    updateState,
  ]);

  const viewTitle =
    activeView === "all"
      ? "全部视图"
      : activeView === "starred"
        ? "我的收藏"
        : activeView === "snoozed"
          ? "稍后提醒"
          : activeView === "noise"
            ? "已过滤噪音"
            : SECTION_META.find((s) => s.key === activeView)?.title || "邮件列表";

  // Zero-box hairline email list directly on pure white canvas
  function renderEmailListGroup(list: EmailItem[]) {
    return (
      <div className="divide-y divide-hairline-soft border-y border-hairline-soft">
        {list.map((e) => (
          <EmailCard
            key={e.id}
            email={e}
            selected={(sheetOpen ? selectedEmailId : focusedEmailId) === e.id}
            onOpen={openEmail}
            onToggleHandled={handleToggleHandled}
            onToggleStarred={handleToggleStarred}
            onCorrectCategory={handleCorrectCategory}
            onSnooze={handleSnooze}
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
          <div className="border-y border-hairline-soft py-4 text-xs text-ink-faint">
            当前时间范围内暂无进行中的活动或竞赛
          </div>
        )}

        {activeLectures.length > 0 && (
          <div>
            {foldLectures ? (
              <>
                <div className="flex h-8 w-full items-center justify-between gap-2 border-b border-hairline-soft px-1 text-xs text-ink-muted">
                  <button
                    type="button"
                    onClick={() => setLecturesExpanded((v) => !v)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 truncate text-left transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30"
                  >
                    {lecturesExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-event" aria-hidden="true" />
                    ) : (
                      <ChevronRight
                        className="h-3.5 w-3.5 shrink-0 text-event"
                        aria-hidden="true"
                      />
                    )}
                    <span className="font-medium text-ink-secondary">
                      学术讲座（{activeLectures.length} 场）
                    </span>
                    {csLectureCount > 0 && (
                      <span className="truncate text-[11px] text-ink-faint">
                        · 含 {csLectureCount} 场计算机 / AI，已排最前
                      </span>
                    )}
                  </button>
                  <div className="flex shrink-0 items-center gap-2.5">
                    {activeLectures.some((e) => !e.is_handled) && (
                      <button
                        type="button"
                        onClick={() => handleSweep(activeLectures, "学术讲座")}
                        disabled={batchUpdateState.isPending}
                        className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-ink-muted transition-colors hover:text-ink disabled:opacity-45"
                        title="一键将本区所有讲座标为已处理"
                      >
                        <CheckCheck className="h-3 w-3" aria-hidden="true" />
                        全部已处理
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setLecturesExpanded((v) => !v)}
                      className="cursor-pointer text-[11px] text-ink-faint hover:text-ink"
                    >
                      {lecturesExpanded ? "收起" : "展开查看"}
                    </button>
                  </div>
                </div>
                {lecturesExpanded && renderEmailListGroup(activeLectures)}
              </>
            ) : (
              <div className="mt-3">
                <div className="mb-1.5 flex items-center justify-between text-[11px] text-ink-faint">
                  <span>学术讲座（{activeLectures.length} 场 · 计算机 / AI 相关优先）</span>
                  {activeLectures.some((e) => !e.is_handled) && (
                    <button
                      type="button"
                      onClick={() => handleSweep(activeLectures, "学术讲座")}
                      disabled={batchUpdateState.isPending}
                      className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-ink-muted transition-colors hover:text-ink disabled:opacity-45"
                    >
                      <CheckCheck className="h-3 w-3" aria-hidden="true" />
                      全部已处理
                    </button>
                  )}
                </div>
                {renderEmailListGroup(activeLectures)}
              </div>
            )}
          </div>
        )}

        {expiredEvents.length > 0 && (
          <div>
            <div className="flex h-8 w-full items-center justify-between gap-2 border-b border-hairline-soft px-1 text-xs text-ink-faint">
              <button
                type="button"
                onClick={() => setExpiredEventsExpanded((v) => !v)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30"
              >
                {expiredEventsExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>已结束活动与讲座（{expiredEvents.length} 封）</span>
              </button>
              <div className="flex shrink-0 items-center gap-2.5">
                {expiredEvents.some((e) => !e.is_handled) && (
                  <button
                    type="button"
                    onClick={() => handleSweep(expiredEvents, "已结束活动")}
                    disabled={batchUpdateState.isPending}
                    className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-ink-muted transition-colors hover:text-ink disabled:opacity-45"
                  >
                    <CheckCheck className="h-3 w-3" aria-hidden="true" />
                    全部已处理
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setExpiredEventsExpanded((v) => !v)}
                  className="cursor-pointer text-[11px] hover:text-ink"
                >
                  {expiredEventsExpanded ? "收起" : "展开"}
                </button>
              </div>
            </div>
            {expiredEventsExpanded && renderEmailListGroup(expiredEvents)}
          </div>
        )}
      </>
    );
  }

  const initialLoading = accountsLoading || (emailsLoading && emails.length === 0);
  const errorToastText = emailsError ? `后端连接失败：${(emailsError as Error).message}` : null;
  const activeToast =
    banner || (errorToastText && errorToastText !== dismissedErrorText ? errorToastText : null);

  const showProfileToast =
    !activeToast &&
    !profileToastDismissed &&
    accounts.length > 0 &&
    profileReadiness !== null &&
    (profileReadiness.pending_count > 0 ||
      profileReadiness.suggest_refresh ||
      (profileReadiness.can_bootstrap &&
        profileReadiness.confirmed_count === 0 &&
        profileReadiness.rejected_count === 0));

  const effectiveDrawerMode: DrawerMode =
    drawerMode === "reading" && selectedEmailId === null ? "agent" : drawerMode;

  return (
    <div className="flex h-screen overflow-hidden bg-canvas text-ink-secondary">
      {/* Left Pane: 216px Category & Mailbox Sidebar */}
      <Sidebar
        accounts={accounts}
        activeView={activeView}
        selectedAccountId={selectedAccountId}
        counts={counts}
        snoozedCount={snoozedEmails.length}
        activeJob={activeJob}
        syncing={isRunning}
        onSelectView={(v) => {
          setActiveView(v);
          if (v !== "all") setSelectedRadarId(null);
        }}
        onSelectAccount={setSelectedAccountId}
        onSync={() =>
          startSync({
            account_id: selectedAccountId,
            days: settings?.sync_days || 7,
          })
        }
        onOpenSettings={openSettings}
        onOpenCommandPalette={() => setPaletteOpen(true)}
      />

      {/* Right Main Canvas: Editorial Briefing on Top + Zero-Box Email Stream Below */}
      <main id="main-content" className="flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
        {/* Minimal 48px Topbar */}
        <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-hairline bg-canvas px-7">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="truncate text-[15px] font-semibold tracking-[-0.015em] text-ink">
              {viewTitle}
            </h1>
            <span className="hidden truncate text-xs text-ink-faint sm:inline">
              {selectedAccountId
                ? accounts.find((a) => a.id === selectedAccountId)?.name
                : `${accounts.length} 个邮箱`}
            </span>

            {/* Single-source Time Window Switcher */}
            <div
              role="group"
              aria-label="时间范围"
              className="flex rounded-[7px] bg-sidebar p-0.5 text-xs"
            >
              {TIME_WINDOWS.map((tw) => {
                const active = timeWindow === tw.value;
                return (
                  <button
                    key={tw.label}
                    type="button"
                    onClick={() => setTimeWindow(tw.value)}
                    aria-pressed={active}
                    className={`cursor-pointer rounded-[5px] px-2.5 py-0.5 text-[11.5px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 ${
                      active
                        ? "bg-canvas text-ink shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                        : "text-ink-muted hover:text-ink"
                    }`}
                  >
                    {tw.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setHideHandled((v) => !v)}
              aria-pressed={hideHandled}
              aria-label={hideHandled ? "显示已处理邮件" : "隐藏已处理邮件"}
              title={hideHandled ? "当前已隐藏已处理邮件（点击恢复）" : "隐藏已处理邮件"}
              className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[6px] px-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 ${
                hideHandled
                  ? "bg-selected font-medium text-accent"
                  : "text-ink-muted hover:bg-hover hover:text-ink"
              }`}
            >
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden md:inline">隐藏已处理</span>
            </button>

            {accounts.length > 0 && (
              <Button
                variant="accent"
                size="sm"
                disabled={isRunning}
                onClick={() =>
                  startSync({
                    account_id: selectedAccountId,
                    days: settings?.sync_days || 7,
                  })
                }
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isRunning ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>{isRunning ? "同步中" : "同步"}</span>
              </Button>
            )}
          </div>
        </header>

        {/* Active Search Filter Strip (when filtered via ⌘K) */}
        {searchQuery && (
          <div className="flex items-center justify-between gap-2 border-b border-hairline-soft bg-sidebar/60 px-7 py-1.5 text-xs">
            <span className="flex min-w-0 items-center gap-1.5 text-ink-muted">
              <Search className="h-3 w-3 shrink-0 text-accent" aria-hidden="true" />
              <span className="truncate">
                筛选：<strong className="font-medium text-ink">{searchQuery}</strong>
              </span>
            </span>
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="shrink-0 cursor-pointer text-[11px] text-accent hover:underline"
            >
              清除筛选
            </button>
          </div>
        )}

        {/* Quiet Focus Radar Hairline Strip */}
        {activeView === "all" && accounts.length > 0 && (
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

        {/* Scrollable Editorial Stream: Briefing on Top -> Emails Below */}
        <div className="flex-1 overflow-y-auto px-7 py-8 pb-24">
          <div className="mx-auto max-w-[860px]">
            {initialLoading ? (
              <div className="space-y-6" aria-busy="true" aria-label="正在加载邮件">
                <div className="space-y-3 border-b border-hairline pb-6">
                  <div className="h-3 w-36 animate-pulse rounded bg-hover" />
                  <div className="h-7 w-44 animate-pulse rounded bg-hover" />
                  <div className="h-4 w-3/4 animate-pulse rounded bg-hover" />
                </div>
                <div className="divide-y divide-hairline-soft">
                  {[0, 1, 2, 3, 4].map((idx) => (
                    <div key={idx} className="space-y-2 py-3.5">
                      <div className="h-3 w-40 animate-pulse rounded bg-sidebar" />
                      <div className="h-3.5 w-4/5 animate-pulse rounded bg-sidebar" />
                    </div>
                  ))}
                </div>
              </div>
            ) : accounts.length === 0 ? (
              <div className="mx-auto mt-16 max-w-md text-center">
                <div className="mx-auto mb-4 flex justify-center">
                  <EmailBuddyMark className="h-10 w-10" />
                </div>
                <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-ink">
                  欢迎使用 EmailBuddy
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-ink-muted">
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
                {/* Top: Cora-style Borderless Editorial Briefing */}
                {activeView === "all" && selectedRadarId === null && (
                  <>
                    <BriefingFrontpage
                      accountId={selectedAccountId}
                      timeWindow={timeWindow}
                      emails={emails}
                      onOpenEmailId={openEmailById}
                    />
                    <PrepCardsStrip
                      cards={prepCards}
                      onOpenEmail={openEmailById}
                      onAskAgent={handleAskAgentByEmailId}
                      onDismiss={(emailId) => dismissPrepCard.mutate(emailId)}
                    />
                  </>
                )}

                {/* Bottom: All Emails */}
                {activeView === "snoozed" ? (
                  snoozedEmails.length > 0 ? (
                    renderEmailListGroup(snoozedEmails)
                  ) : (
                    <div className="py-14 text-center text-xs text-ink-muted">
                      暂无稍后提醒的邮件（悬浮邮件行点击时钟图标即可延后至指定时间）
                    </div>
                  )
                ) : activeView === "all" && selectedRadarId !== null ? (
                  <section className="space-y-3">
                    <div className="flex items-center justify-between border-b border-hairline pb-2.5">
                      <div>
                        <h2 className="text-[15px] font-semibold text-ink">
                          {radarTimelineData?.radar.name || "专项雷达时间线"}
                        </h2>
                        {radarTimelineData?.radar.description && (
                          <p className="mt-0.5 text-xs text-ink-muted">
                            {radarTimelineData.radar.description}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedRadarId(null)}
                        className="cursor-pointer text-xs text-accent hover:underline"
                      >
                        返回全部邮件
                      </button>
                    </div>
                    {radarTimelineLoading ? (
                      <div className="py-10 text-center text-xs text-ink-faint">
                        正在按时间线聚合相关邮件…
                      </div>
                    ) : (radarTimelineData?.emails.length || 0) === 0 ? (
                      <div className="py-12 text-center text-xs text-ink-muted">
                        当前时间窗口内暂无命中该专项雷达的邮件
                      </div>
                    ) : (
                      renderEmailListGroup(radarTimelineData!.emails)
                    )}
                  </section>
                ) : emails.length === 0 ? (
                  <div className="py-14 text-center">
                    <p className="text-[13.5px] text-ink-muted">
                      {searchQuery
                        ? `未找到包含「${searchQuery}」的邮件`
                        : timeWindow === 1
                          ? "今天暂无新邮件"
                          : timeWindow === 7
                            ? "近 7 天暂无邮件"
                            : "本地还没有同步邮件"}
                    </p>
                    <div className="mt-4 flex justify-center gap-2">
                      {searchQuery ? (
                        <Button variant="outline" size="sm" onClick={() => setSearchQuery("")}>
                          清空搜索词
                        </Button>
                      ) : timeWindow !== null ? (
                        <Button variant="outline" size="sm" onClick={() => setTimeWindow(null)}>
                          查看全部历史邮件
                        </Button>
                      ) : null}
                      <Button
                        variant="accent"
                        size="sm"
                        onClick={() =>
                          startSync({
                            account_id: selectedAccountId,
                            days: settings?.sync_days || 7,
                          })
                        }
                        disabled={isRunning}
                      >
                        立即同步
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
                          <div className="mb-2 flex items-center justify-between gap-2 px-1">
                            <div className="flex items-center gap-2">
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${sec.dot}`}
                                aria-hidden="true"
                              />
                              <h2 className="text-[12px] font-semibold tracking-[-0.01em] text-ink-muted">
                                {sec.title}
                              </h2>
                              <span className="text-[11px] tabular-nums text-ink-faint">
                                {headerCount}
                              </span>
                            </div>
                            {sec.key === "fyi" && activeList.some((e) => !e.is_handled) && (
                              <button
                                type="button"
                                onClick={() => handleSweep(activeList, "值得了解")}
                                disabled={batchUpdateState.isPending}
                                className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-ink-muted transition-colors hover:text-ink disabled:opacity-45"
                                title="一键将「值得了解」全部标为已处理"
                              >
                                <CheckCheck className="h-3 w-3" aria-hidden="true" />
                                全部已处理
                              </button>
                            )}
                          </div>
                          {isEvents ? (
                            renderEventOpportunityContent(rawList)
                          ) : activeList.length > 0 ? (
                            renderEmailListGroup(activeList)
                          ) : (
                            <div className="border-y border-hairline-soft py-4 text-xs text-ink-faint">
                              当前时间范围内暂无进行中的「{sec.title}」
                            </div>
                          )}
                        </section>
                      );
                    })}

                    {unanalyzedEmails.length > 0 && (
                      <section>
                        <div className="mb-2 flex items-center justify-between gap-2 px-1">
                          <div className="flex items-center gap-2">
                            <span
                              className="h-1.5 w-1.5 rounded-full bg-event"
                              aria-hidden="true"
                            />
                            <h2 className="text-[12px] font-semibold text-ink-muted">
                              待分析 / 分析失败
                            </h2>
                            <span className="text-[11px] tabular-nums text-ink-faint">
                              {unanalyzedEmails.length}
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={isRunning}
                            onClick={() => startReanalyze({ forceAll: false })}
                            className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-accent hover:underline disabled:opacity-45"
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            重试失败邮件
                          </button>
                        </div>
                        {renderEmailListGroup(unanalyzedEmails)}
                      </section>
                    )}

                    {/* Quiet 32px Hairline Noise Strip */}
                    {(() => {
                      const noiseEmails = emails.filter((e) => e.analysis?.category === "noise");
                      if (noiseEmails.length === 0) return null;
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
                          <div className="flex h-8 w-full items-center justify-between gap-2 border-y border-hairline-soft px-1 text-xs text-ink-muted">
                            <button
                              type="button"
                              onClick={() => setNoiseExpanded((v) => !v)}
                              className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 truncate text-left transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30"
                            >
                              {noiseExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              )}
                              <span className="font-medium text-ink-secondary">
                                已过滤噪音（{noiseEmails.length} 封）
                              </span>
                              {clusterLabels.length > 0 && (
                                <span className="truncate text-[11px] text-ink-faint">
                                  · {clusterLabels.join(" · ")}
                                </span>
                              )}
                            </button>
                            <div className="flex shrink-0 items-center gap-2.5">
                              {noiseEmails.some((e) => !e.is_handled) && (
                                <button
                                  type="button"
                                  onClick={() => handleSweep(noiseEmails, "已过滤噪音")}
                                  disabled={batchUpdateState.isPending}
                                  className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-ink-muted transition-colors hover:text-ink disabled:opacity-45"
                                  title="一键将已过滤噪音全部标为已处理"
                                >
                                  <CheckCheck className="h-3 w-3" aria-hidden="true" />
                                  全部已处理
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setNoiseExpanded((v) => !v)}
                                className="cursor-pointer text-[11px] text-ink-faint hover:text-ink"
                              >
                                {noiseExpanded ? "收起" : "展开查看"}
                              </button>
                            </div>
                          </div>
                          {noiseExpanded && renderEmailListGroup(noiseEmails)}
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
                  <div className="py-12 text-center text-xs text-ink-faint">
                    当前视图下没有邮件
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </main>

      {/* On-Demand Slide-in Sheet (Email Reading | Ask Buddy) */}
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent className="max-w-[700px]">
          <SheetTitle className="sr-only">
            {effectiveDrawerMode === "agent" ? "邮件伙伴" : "邮件原文"}
          </SheetTitle>
          <SheetDescription className="sr-only">
            查看邮件原文或与邮件伙伴对话
          </SheetDescription>

          {/* Clean 48px Sheet Header */}
          <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-hairline bg-canvas px-5">
            <div
              role="tablist"
              aria-label="侧栏模式"
              className="inline-flex items-center rounded-[7px] bg-sidebar p-0.5 text-xs"
            >
              {selectedEmailId !== null && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveDrawerMode === "reading"}
                  onClick={() => setDrawerMode("reading")}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-xs transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 ${
                    effectiveDrawerMode === "reading"
                      ? "bg-canvas font-medium text-ink shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>邮件原文</span>
                </button>
              )}

              <button
                type="button"
                role="tab"
                aria-selected={effectiveDrawerMode === "agent"}
                onClick={() => setDrawerMode("agent")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-xs transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 ${
                  effectiveDrawerMode === "agent"
                    ? "bg-canvas font-medium text-ink shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                <span>问伙伴</span>
              </button>
            </div>

            <Button
              variant="ghost"
              size="icon"
              onClick={() => setSheetOpen(false)}
              aria-label="关闭侧栏"
              title="关闭 (Esc)"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>

          {/* Sheet Body (keeps AgentPanel mounted while Sheet is open to preserve stream/input) */}
          <div className="relative min-h-0 flex-1 overflow-hidden">
            <div className={effectiveDrawerMode === "agent" ? "h-full" : "hidden"}>
              <AgentPanel
                active={sheetOpen && effectiveDrawerMode === "agent"}
                contextEmail={agentContextEmail}
                pendingPrompt={agentPendingPrompt}
                onConsumePendingPrompt={() => setAgentPendingPrompt(null)}
                onClearContextEmail={() => setAgentContextEmail(null)}
                onOpenEmailId={openEmailById}
              />
            </div>

            {effectiveDrawerMode === "reading" && selectedEmailId !== null && (
              <EmailReadingPane
                email={activeEmail}
                loading={readingLoading}
                onToggleHandled={handleToggleHandled}
                onToggleStarred={handleToggleStarred}
                onCorrectCategory={handleCorrectCategory}
                onQuickSenderRule={handleQuickSenderRule}
                onSnooze={handleSnooze}
                onAskAgent={(item, initialPrompt) => openAgent(item, initialPrompt)}
              />
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* Notion-style Floating "问伙伴" Trigger at Bottom-Right */}
      {accounts.length > 0 && !sheetOpen && (
        <button
          type="button"
          onClick={() => openAgent(null)}
          aria-label="打开邮件伙伴"
          title="问邮件伙伴"
          className="fixed right-6 bottom-6 z-30 inline-flex cursor-pointer items-center gap-2 rounded-full border border-hairline bg-canvas px-4 py-2 text-[13px] font-medium text-ink shadow-[0_8px_28px_rgba(0,0,0,0.10)] transition-[transform,border-color,box-shadow] duration-150 hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-[0_10px_32px_rgba(0,0,0,0.13)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent text-canvas">
            <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <span>问伙伴</span>
        </button>
      )}

      {/* Quiet Bottom-Center Floating Toast: Progressive Rule Suggestion */}
      {ruleSuggestion && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 left-1/2 z-40 flex max-w-lg -translate-x-1/2 items-center gap-3 rounded-full border border-hairline bg-canvas py-1.5 pr-2 pl-4 text-xs text-ink-secondary shadow-[0_8px_28px_rgba(0,0,0,0.10)] animate-toast-in"
        >
          <span className="truncate">{ruleSuggestion.reason}</span>
          <Button
            variant="accent"
            size="sm"
            onClick={() => {
              const s = ruleSuggestion;
              setRuleSuggestion(null);
              handleQuickSenderRule(s.match_value, s.rule_type, "多次纠偏自动升级");
            }}
          >
            {ruleSuggestion.rule_type === "vip" ? "设为重要发件人" : "一键屏蔽"}
          </Button>
          <button
            type="button"
            onClick={() => setRuleSuggestion(null)}
            aria-label="忽略建议"
            className="shrink-0 cursor-pointer rounded-full p-1 text-ink-faint transition-colors hover:bg-hover hover:text-ink"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Quiet Bottom-Center Floating Toast: Status Notice (with Sweep Undo) */}
      {!ruleSuggestion && activeToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 left-1/2 z-40 flex max-w-md -translate-x-1/2 items-center gap-3 rounded-full border border-hairline bg-canvas px-4 py-2 text-xs text-ink-secondary shadow-[0_8px_28px_rgba(0,0,0,0.10)] animate-toast-in"
        >
          <span className="truncate">{activeToast}</span>
          {lastSweptIds && lastSweptIds.length > 0 && (
            <button
              type="button"
              onClick={handleUndoSweep}
              className="shrink-0 cursor-pointer font-medium text-accent hover:underline"
            >
              撤销
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (banner) {
                setBanner(null);
                setLastSweptIds(null);
              } else if (errorToastText) {
                setDismissedErrorText(errorToastText);
              }
            }}
            aria-label="关闭提示"
            className="shrink-0 cursor-pointer rounded-full p-0.5 text-ink-faint transition-colors hover:bg-hover hover:text-ink"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Quiet Bottom-Center Floating Toast: Cora Profile Bootstrap Prompt */}
      {!ruleSuggestion && showProfileToast && profileReadiness && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 left-1/2 z-30 flex max-w-md -translate-x-1/2 items-center gap-3 rounded-full border border-hairline bg-canvas py-1.5 pr-2 pl-4 text-xs text-ink-secondary shadow-[0_8px_28px_rgba(0,0,0,0.09)] animate-toast-in"
        >
          <Compass className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <span className="truncate">
            {profileReadiness.pending_count > 0 ? (
              <>
                有{" "}
                <strong className="font-semibold text-ink tabular-nums">
                  {profileReadiness.pending_count}
                </strong>{" "}
                条专属画像建议待确认
              </>
            ) : profileReadiness.suggest_refresh ? (
              <>
                近期新增{" "}
                <strong className="font-semibold text-ink tabular-nums">
                  {profileReadiness.new_emails_since_bootstrap}
                </strong>{" "}
                封邮件，可更新了解
              </>
            ) : (
              "可从历史邮件一键提炼你的专属筛选标准"
            )}
          </span>
          <Button variant="accent" size="sm" onClick={() => openSettings("ai")}>
            {profileReadiness.pending_count > 0 ? "去确认" : "了解我"}
          </Button>
          <button
            type="button"
            onClick={() => setProfileToastDismissed(true)}
            aria-label="收起画像提示"
            className="shrink-0 cursor-pointer rounded-full p-1 text-ink-faint transition-colors hover:bg-hover hover:text-ink"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Global ⌘K Command Palette */}
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        emails={emails}
        accounts={accounts}
        timeWindow={timeWindow}
        hideHandled={hideHandled}
        notifPermission={notifPermission}
        syncing={isRunning}
        onSelectEmail={openEmail}
        onSelectView={(v) => {
          setActiveView(v);
          if (v !== "all") setSelectedRadarId(null);
        }}
        onSelectAccount={setSelectedAccountId}
        onSetTimeWindow={setTimeWindow}
        onToggleHideHandled={() => setHideHandled((v) => !v)}
        onRequestNotification={handleRequestNotification}
        onSync={() =>
          startSync({
            account_id: selectedAccountId,
            days: settings?.sync_days || 7,
          })
        }
        onOpenAgent={(prompt) => openAgent(null, prompt)}
        onOpenSettings={openSettings}
        onSetSearchQuery={setSearchQuery}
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
