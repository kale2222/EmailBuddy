import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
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
import { EmailBuddyMark } from "./components/ProviderIcon";
import { SettingsModal } from "./components/SettingsModal";
import { Sidebar, type ViewFilter } from "./components/Sidebar";
import { Button } from "./components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "./components/ui/sheet";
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

type RightPaneMode = "briefing" | "reading" | "agent";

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

const MIN_LIST_WIDTH = 320;
const MAX_LIST_WIDTH = 520;
const DEFAULT_LIST_WIDTH = 396;
const WIDE_BREAKPOINT = 1180;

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

  // Three-pane state & responsive breakpoint
  const [isWideScreen, setIsWideScreen] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= WIDE_BREAKPOINT : true
  );
  const [listWidth, setListWidth] = useState<number>(DEFAULT_LIST_WIDTH);
  const isResizingRef = useRef(false);

  const [selectedEmailId, setSelectedEmailId] = useState<number | null>(null);
  const [focusedEmailId, setFocusedEmailId] = useState<number | null>(null);
  const [rightMode, setRightMode] = useState<RightPaneMode>("briefing");
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);

  const [agentContextEmail, setAgentContextEmail] = useState<EmailItem | null>(null);
  const [agentPendingPrompt, setAgentPendingPrompt] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"accounts" | "ai" | "rules">("accounts");
  const [profileReadiness, setProfileReadiness] = useState<ProfileBootstrapReadiness | null>(null);
  const [profileToastDismissed, setProfileToastDismissed] = useState(false);
  const [dismissedErrorText, setDismissedErrorText] = useState<string | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  const { data: accounts = [], isLoading: accountsLoading } = useAccounts();
  const { data: settings = null } = useSettings();
  const {
    data: emails = [],
    isLoading: emailsLoading,
    error: emailsError,
  } = useEmails(selectedAccountId, timeWindow, searchQuery, hideHandled);
  const { data: readingDetail, isLoading: readingLoading } = useEmailDetail(selectedEmailId);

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

  useRealtimeEvents();

  // Responsive listener for three-pane vs narrow sheet fallback
  useEffect(() => {
    const onResize = () => {
      const wide = window.innerWidth >= WIDE_BREAKPOINT;
      setIsWideScreen(wide);
      if (wide) setMobileSheetOpen(false);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Cleanup drag-resize listeners & body styles on unmount
  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
    };
  }, []);

  // Resizable middle stream splitter drag handling
  const startResize = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      resizeCleanupRef.current?.();
      isResizingRef.current = true;
      const startX = e.clientX;
      const startWidth = listWidth;

      const onMouseMove = (ev: MouseEvent) => {
        if (!isResizingRef.current) return;
        const next = Math.min(
          MAX_LIST_WIDTH,
          Math.max(MIN_LIST_WIDTH, startWidth + (ev.clientX - startX))
        );
        setListWidth(next);
      };
      const cleanup = () => {
        isResizingRef.current = false;
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", cleanup);
        window.removeEventListener("blur", cleanup);
        resizeCleanupRef.current = null;
      };

      resizeCleanupRef.current = cleanup;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", cleanup);
      window.addEventListener("blur", cleanup);
    },
    [listWidth]
  );

  // Auto-dismiss transient status toast after 5s
  useEffect(() => {
    if (!banner) return;
    const timer = setTimeout(() => setBanner(null), 5000);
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
    return emails.find((e) => e.id === selectedEmailId) ?? null;
  }, [selectedEmailId, readingDetail, emails]);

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

  const openEmailById = useCallback(
    (emailId: number) => {
      setFocusedEmailId(emailId);
      setSelectedEmailId(emailId);
      setRightMode("reading");
      if (!isWideScreen) setMobileSheetOpen(true);
    },
    [isWideScreen]
  );

  const openEmail = useCallback(
    (item: EmailItem) => {
      openEmailById(item.id);
    },
    [openEmailById]
  );

  const openBriefing = useCallback(() => {
    setSelectedEmailId(null);
    setRightMode("briefing");
    if (!isWideScreen) setMobileSheetOpen(true);
  }, [isWideScreen]);

  const openAgent = useCallback(
    (emailContext: EmailItem | null, initialPrompt?: string) => {
      setAgentContextEmail(emailContext);
      setAgentPendingPrompt(initialPrompt ?? null);
      setRightMode("agent");
      if (!isWideScreen) setMobileSheetOpen(true);
    },
    [isWideScreen]
  );

  function handleToggleHandled(item: EmailItem) {
    updateState.mutate({ id: item.id, is_handled: !item.is_handled });
  }

  function handleToggleStarred(item: EmailItem) {
    updateState.mutate({ id: item.id, is_starred: !item.is_starred });
  }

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
    correctCategory.mutate(
      { id: item.id, category },
      {
        onSuccess: (res) => {
          setBanner(
            `已移至「${CATEGORY_ZH[category]}」${res.feedback_id ? "，已记住你的偏好" : ""}`
          );
        },
      }
    );
  }

  // Global keyboard shortcuts: ⌘K palette, / search palette, r sync, j/k seamless preview, Enter open, e handled, s star, Esc back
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
        if (!isWideScreen && mobileSheetOpen) {
          setMobileSheetOpen(false);
        } else if (rightMode !== "briefing" || selectedEmailId !== null) {
          setSelectedEmailId(null);
          setRightMode("briefing");
        }
        return;
      }

      // Do not trigger list shortcuts behind an open mobile Sheet unless reading an email
      if (!isWideScreen && mobileSheetOpen && rightMode !== "reading") return;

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
        if (isWideScreen) {
          setSelectedEmailId(nextEmail.id);
          setRightMode("reading");
        } else if (selectedEmailId !== null) {
          setSelectedEmailId(nextEmail.id);
        }
        const el = document.querySelector(`[data-email-id="${nextEmail.id}"]`);
        el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        return;
      }

      const activeId = selectedEmailId ?? focusedEmailId;
      const currentItem =
        navigableEmails.find((item) => item.id === activeId) ??
        (selectedEmailId !== null ? activeEmail : null);
      if (!currentItem) return;

      if (e.key === "Enter") {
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
    isWideScreen,
    mobileSheetOpen,
    rightMode,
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
        : activeView === "noise"
          ? "已过滤噪音"
          : SECTION_META.find((s) => s.key === activeView)?.title || "邮件列表";

  // Zero-box hairline email list directly on bg-canvas
  function renderEmailListGroup(list: EmailItem[]) {
    return (
      <div className="divide-y divide-hairline-soft border-b border-hairline-soft">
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
          <div className="border-b border-hairline-soft px-4 py-4 text-xs text-ink-faint">
            当前暂无进行中的活动或竞赛
          </div>
        )}

        {activeLectures.length > 0 && (
          <div>
            {foldLectures ? (
              <>
                <button
                  type="button"
                  onClick={() => setLecturesExpanded((v) => !v)}
                  className="flex h-8 w-full cursor-pointer items-center justify-between border-b border-hairline-soft px-4 text-xs text-ink-muted transition-colors hover:bg-hover/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/30"
                >
                  <span className="flex min-w-0 items-center gap-1.5 truncate">
                    {lecturesExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-event" aria-hidden="true" />
                    ) : (
                      <ChevronRight
                        className="h-3.5 w-3.5 shrink-0 text-event"
                        aria-hidden="true"
                      />
                    )}
                    <span className="font-medium text-ink-secondary">
                      学术讲座（{activeLectures.length}）
                    </span>
                    {csLectureCount > 0 && (
                      <span className="truncate text-[11px] text-ink-faint">
                        · 含 {csLectureCount} 场计算机 / AI
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-[11px] text-ink-faint">
                    {lecturesExpanded ? "收起" : "展开"}
                  </span>
                </button>
                {lecturesExpanded && renderEmailListGroup(activeLectures)}
              </>
            ) : (
              <div>
                <div className="border-b border-hairline-soft px-4 py-1.5 text-[11px] text-ink-faint">
                  学术讲座（{activeLectures.length} · 计算机 / AI 优先）
                </div>
                {renderEmailListGroup(activeLectures)}
              </div>
            )}
          </div>
        )}

        {expiredEvents.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => setExpiredEventsExpanded((v) => !v)}
              className="flex h-8 w-full cursor-pointer items-center justify-between border-b border-hairline-soft px-4 text-xs text-ink-faint transition-colors hover:bg-hover/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/30"
            >
              <span className="flex items-center gap-1.5">
                {expiredEventsExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>已结束活动与讲座（{expiredEvents.length}）</span>
              </span>
              <span className="text-[11px]">{expiredEventsExpanded ? "收起" : "展开"}</span>
            </button>
            {expiredEventsExpanded && renderEmailListGroup(expiredEvents)}
          </div>
        )}
      </>
    );
  }

  const initialLoading = accountsLoading || (emailsLoading && emails.length === 0);
  const errorToastText = emailsError ? `后端连接失败：${(emailsError as Error).message}` : null;
  const activeToast = banner || (errorToastText && errorToastText !== dismissedErrorText ? errorToastText : null);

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

  const effectiveRightMode: RightPaneMode =
    rightMode === "reading" && selectedEmailId === null ? "briefing" : rightMode;

  function renderRightPaneHeader() {
    const briefingLabel = timeWindow === 1 ? "今日晨报" : "本周晨报";
    return (
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-hairline bg-canvas px-5">
        <div
          role="tablist"
          aria-label="右侧工作区模式"
          className="inline-flex items-center rounded-[7px] bg-sidebar p-0.5 text-xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={effectiveRightMode === "briefing"}
            onClick={() => {
              setSelectedEmailId(null);
              setRightMode("briefing");
            }}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-xs transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 ${
              effectiveRightMode === "briefing"
                ? "bg-canvas font-medium text-ink shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{briefingLabel}</span>
          </button>

          {selectedEmailId !== null && (
            <button
              type="button"
              role="tab"
              aria-selected={effectiveRightMode === "reading"}
              onClick={() => setRightMode("reading")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-xs transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 ${
                effectiveRightMode === "reading"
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
            aria-selected={effectiveRightMode === "agent"}
            onClick={() => setRightMode("agent")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-xs transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 ${
              effectiveRightMode === "agent"
                ? "bg-canvas font-medium text-ink shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>问伙伴</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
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

          {!isWideScreen && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setMobileSheetOpen(false)}
              aria-label="关闭工作区"
              title="关闭"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
        </div>
      </header>
    );
  }

  function renderRightPaneBody() {
    const isAgentVisible = effectiveRightMode === "agent";
    return (
      <div className="relative h-full">
        {/* Keep AgentPanel mounted to preserve streaming state & unsent input across tab switches */}
        <div className={isAgentVisible ? "h-full" : "hidden"}>
          <AgentPanel
            active={isAgentVisible && (isWideScreen || mobileSheetOpen)}
            contextEmail={agentContextEmail}
            pendingPrompt={agentPendingPrompt}
            onConsumePendingPrompt={() => setAgentPendingPrompt(null)}
            onClearContextEmail={() => setAgentContextEmail(null)}
            onOpenEmailId={openEmailById}
          />
        </div>

        {!isAgentVisible && effectiveRightMode === "reading" && selectedEmailId !== null && (
          <EmailReadingPane
            email={activeEmail}
            loading={readingLoading}
            onBackToBriefing={
              isWideScreen
                ? () => {
                    setSelectedEmailId(null);
                    setRightMode("briefing");
                  }
                : () => setMobileSheetOpen(false)
            }
            backLabel={isWideScreen ? "返回晨报" : "返回列表"}
            onToggleHandled={handleToggleHandled}
            onToggleStarred={handleToggleStarred}
            onCorrectCategory={handleCorrectCategory}
            onQuickSenderRule={handleQuickSenderRule}
            onAskAgent={(item, initialPrompt) => openAgent(item, initialPrompt)}
          />
        )}

        {!isAgentVisible && (effectiveRightMode === "briefing" || selectedEmailId === null) && (
          <BriefingFrontpage
            accountId={selectedAccountId}
            timeWindow={timeWindow}
            emails={emails}
            onOpenEmailId={openEmailById}
            onAskAgent={(prompt) => openAgent(null, prompt)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex h-screen overflow-hidden bg-canvas text-ink-secondary">
      {/* Pane 1: 216px Left Navigation */}
      <Sidebar
        accounts={accounts}
        activeView={activeView}
        selectedAccountId={selectedAccountId}
        counts={counts}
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

      {/* Pane 2: Middle Zero-Box Email Stream */}
      <section
        id="main-content"
        aria-label="邮件列表"
        style={isWideScreen && accounts.length > 0 ? { width: `${listWidth}px` } : undefined}
        className={`relative flex h-screen min-w-0 flex-col bg-canvas ${
          isWideScreen && accounts.length > 0
            ? "shrink-0 border-r border-hairline"
            : "flex-1"
        }`}
      >
        {/* Minimal 48px Stream Header */}
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-hairline bg-canvas px-4">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-[15px] font-semibold tracking-[-0.015em] text-ink">
              {viewTitle}
            </h1>
            {selectedAccountId !== null && (
              <span className="truncate text-[11px] text-ink-faint">
                {accounts.find((a) => a.id === selectedAccountId)?.name}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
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
                    className={`cursor-pointer rounded-[5px] px-2 py-0.5 text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 ${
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

            <button
              type="button"
              onClick={() => setHideHandled((v) => !v)}
              aria-pressed={hideHandled}
              aria-label={hideHandled ? "显示已处理邮件" : "隐藏已处理邮件"}
              title={hideHandled ? "当前已隐藏已处理邮件（点击恢复）" : "隐藏已处理邮件"}
              className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 ${
                hideHandled
                  ? "bg-selected text-accent"
                  : "text-ink-faint hover:bg-hover hover:text-ink"
              }`}
            >
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            {!isWideScreen && accounts.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={openBriefing}
                  aria-label="打开晨报"
                  title="打开晨报"
                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-ink-muted transition-colors hover:bg-hover hover:text-ink"
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => openAgent(activeEmail)}
                  aria-label="打开邮件伙伴"
                  title="问伙伴"
                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-accent transition-colors hover:bg-selected"
                >
                  <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        </header>

        {/* Active Search Filter Strip (only visible when searchQuery is set via ⌘K) */}
        {searchQuery && (
          <div className="flex items-center justify-between gap-2 border-b border-hairline-soft bg-sidebar/60 px-4 py-1.5 text-xs">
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
              清除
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

        {/* Scrollable Email Stream */}
        <div className="flex-1 overflow-y-auto">
          {initialLoading ? (
            <div className="divide-y divide-hairline-soft" aria-busy="true" aria-label="正在加载邮件">
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <div key={idx} className="space-y-2 px-4 py-3.5">
                  <div className="h-3 w-32 animate-pulse rounded bg-sidebar" />
                  <div className="h-3.5 w-4/5 animate-pulse rounded bg-sidebar" />
                </div>
              ))}
            </div>
          ) : accounts.length === 0 ? (
            <div className="mx-auto mt-20 max-w-md px-6 text-center">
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
          ) : activeView === "all" && selectedRadarId !== null ? (
            <div>
              <div className="flex items-center justify-between border-b border-hairline-soft bg-sidebar/50 px-4 py-2.5">
                <div className="min-w-0">
                  <h2 className="truncate text-xs font-semibold text-ink">
                    {radarTimelineData?.radar.name || "专项雷达时间线"}
                  </h2>
                  {radarTimelineData?.radar.description && (
                    <p className="mt-0.5 truncate text-[11px] text-ink-muted">
                      {radarTimelineData.radar.description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedRadarId(null)}
                  className="shrink-0 cursor-pointer text-xs text-accent hover:underline"
                >
                  返回全部
                </button>
              </div>
              {radarTimelineLoading ? (
                <div className="py-12 text-center text-xs text-ink-faint">
                  正在聚合相关邮件…
                </div>
              ) : (radarTimelineData?.emails.length || 0) === 0 ? (
                <div className="px-4 py-12 text-center text-xs text-ink-muted">
                  当前时间范围内暂无命中该专项雷达的邮件
                </div>
              ) : (
                renderEmailListGroup(radarTimelineData!.emails)
              )}
            </div>
          ) : emails.length === 0 ? (
            <div className="px-6 py-16 text-center">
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
            <div>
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
                  <div key={sec.key}>
                    <div className="sticky top-0 z-10 flex items-center justify-between border-b border-hairline-soft bg-canvas px-4 py-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${sec.dot}`}
                          aria-hidden="true"
                        />
                        <h2 className="text-[11.5px] font-semibold tracking-[-0.01em] text-ink-muted">
                          {sec.title}
                        </h2>
                        <span className="text-[11px] tabular-nums text-ink-faint">
                          {headerCount}
                        </span>
                      </div>
                    </div>
                    {isEvents ? (
                      renderEventOpportunityContent(rawList)
                    ) : activeList.length > 0 ? (
                      renderEmailListGroup(activeList)
                    ) : (
                      <div className="border-b border-hairline-soft px-4 py-4 text-xs text-ink-faint">
                        当前暂无「{sec.title}」
                      </div>
                    )}
                  </div>
                );
              })}

              {unanalyzedEmails.length > 0 && (
                <div>
                  <div className="sticky top-0 z-10 flex items-center justify-between border-b border-hairline-soft bg-canvas/95 px-4 py-2">
                    <div className="flex items-center gap-2">
                      <span className="h-1.5 w-1.5 rounded-full bg-event" aria-hidden="true" />
                      <h2 className="text-[11.5px] font-semibold text-ink-muted">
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
                      className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-accent hover:underline disabled:opacity-45"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      重试
                    </button>
                  </div>
                  {renderEmailListGroup(unanalyzedEmails)}
                </div>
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
                  clusterMap.promo > 0 ? `推广 ${clusterMap.promo}` : null,
                  clusterMap.otp > 0 ? `验证码 ${clusterMap.otp}` : null,
                  clusterMap.subscription > 0 ? `订阅 ${clusterMap.subscription}` : null,
                  clusterMap.system > 0 ? `通知 ${clusterMap.system}` : null,
                ].filter(Boolean);

                return (
                  <div>
                    <button
                      type="button"
                      onClick={() => setNoiseExpanded((v) => !v)}
                      className="flex h-8 w-full cursor-pointer items-center justify-between border-b border-hairline-soft px-4 text-xs text-ink-muted transition-colors hover:bg-hover/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/30"
                    >
                      <span className="flex min-w-0 items-center gap-1.5 truncate">
                        {noiseExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        )}
                        <span className="font-medium text-ink-secondary">
                          已过滤噪音（{noiseEmails.length}）
                        </span>
                        {clusterLabels.length > 0 && (
                          <span className="truncate text-[11px] text-ink-faint">
                            · {clusterLabels.join(" · ")}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 text-[11px] text-ink-faint">
                        {noiseExpanded ? "收起" : "展开查看"}
                      </span>
                    </button>
                    {noiseExpanded && renderEmailListGroup(noiseEmails)}
                  </div>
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
            <div className="px-4 py-12 text-center text-xs text-ink-faint">
              当前视图下没有邮件
            </div>
          )}
        </div>

        {/* Draggable Splitter Handle (Desktop Three-Pane) */}
        {isWideScreen && accounts.length > 0 && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="调整列表宽度"
            onMouseDown={startResize}
            className="absolute top-0 -right-[3px] bottom-0 z-20 w-[6px] cursor-col-resize transition-colors hover:bg-accent/25 active:bg-accent/40"
          />
        )}
      </section>

      {/* Pane 3: Desktop Always-On Right Workspace (Editorial Briefing | Email Reading | Ask Buddy) */}
      {isWideScreen && accounts.length > 0 && (
        <main
          aria-label="阅读与晨报工作区"
          className="flex h-screen min-w-0 flex-1 flex-col bg-canvas"
        >
          {renderRightPaneHeader()}
          <div className="min-h-0 flex-1 overflow-hidden">{renderRightPaneBody()}</div>
        </main>
      )}

      {/* Narrow-Screen Fallback Sheet (< 1180px) */}
      {!isWideScreen && (
        <Sheet open={mobileSheetOpen} onOpenChange={setMobileSheetOpen}>
          <SheetContent className="max-w-[680px]">
            <SheetTitle className="sr-only">邮件工作区</SheetTitle>
            <SheetDescription className="sr-only">
              查看晨报、邮件原文或与邮件伙伴对话
            </SheetDescription>
            {renderRightPaneHeader()}
            <div className="min-h-0 flex-1 overflow-hidden">{renderRightPaneBody()}</div>
          </SheetContent>
        </Sheet>
      )}

      {/* Quiet Bottom-Right Toast: Status Notice */}
      {activeToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-5 bottom-5 z-40 flex max-w-sm items-center gap-3 rounded-lg border border-hairline bg-canvas px-3.5 py-2.5 text-xs text-ink-secondary shadow-[0_8px_28px_rgba(0,0,0,0.09)] animate-toast-in"
        >
          <span className="leading-relaxed">{activeToast}</span>
          <button
            type="button"
            onClick={() => {
              if (banner) {
                setBanner(null);
              } else if (errorToastText) {
                setDismissedErrorText(errorToastText);
              }
            }}
            aria-label="关闭提示"
            className="shrink-0 cursor-pointer rounded p-0.5 text-ink-faint transition-colors hover:bg-hover hover:text-ink"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Quiet Bottom-Right Toast: Cora Profile Bootstrap Prompt */}
      {showProfileToast && profileReadiness && (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-5 bottom-5 z-30 flex max-w-sm items-center gap-3 rounded-lg border border-hairline bg-canvas px-3.5 py-2.5 text-xs text-ink-secondary shadow-[0_8px_28px_rgba(0,0,0,0.08)] animate-toast-in"
        >
          <Compass className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <div className="min-w-0 flex-1 leading-snug">
            {profileReadiness.pending_count > 0 ? (
              <span>
                有{" "}
                <strong className="font-semibold text-ink tabular-nums">
                  {profileReadiness.pending_count}
                </strong>{" "}
                条专属画像建议待确认
              </span>
            ) : profileReadiness.suggest_refresh ? (
              <span>
                近期新增{" "}
                <strong className="font-semibold text-ink tabular-nums">
                  {profileReadiness.new_emails_since_bootstrap}
                </strong>{" "}
                封邮件，可更新对你的了解
              </span>
            ) : (
              <span>可从历史邮件一键提炼你的专属筛选标准</span>
            )}
          </div>
          <Button variant="accent" size="sm" onClick={() => openSettings("ai")}>
            {profileReadiness.pending_count > 0 ? "去确认" : "了解我"}
          </Button>
          <button
            type="button"
            onClick={() => setProfileToastDismissed(true)}
            aria-label="收起画像提示"
            className="shrink-0 cursor-pointer rounded p-0.5 text-ink-faint transition-colors hover:bg-hover hover:text-ink"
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
