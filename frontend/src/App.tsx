import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, MailPlus, RotateCcw, Sparkles } from "lucide-react";
import { api } from "./api/client";
import { EmailCard } from "./components/EmailCard";
import { EmailDrawer } from "./components/EmailDrawer";
import { SettingsModal } from "./components/SettingsModal";
import { Sidebar, type ViewFilter } from "./components/Sidebar";
import type { Account, AppSettings, EmailCategory, EmailItem } from "./types";
import { getTimeStatus, sortEmailsByTimeliness } from "./utils/timeStatus";

const SECTION_META: Array<{ key: EmailCategory; title: string; subtitle: string; dot: string }> = [
  { key: "action_required", title: "待办与截止", subtitle: "需要回复、提交材料或有明确 DDL", dot: "bg-red-500" },
  { key: "event_opportunity", title: "活动与机会", subtitle: "校园讲座、比赛、宣讲会与实践机会", dot: "bg-violet-500" },
  { key: "fyi", title: "值得了解", subtitle: "课程资料、常规通知与账单提醒", dot: "bg-sky-500" },
];

export default function App() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [emails, setEmails] = useState<EmailItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<ViewFilter>("all");
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(null);
  const [hideHandled, setHideHandled] = useState(false);
  const [noiseExpanded, setNoiseExpanded] = useState(false);
  const [expiredEventsExpanded, setExpiredEventsExpanded] = useState(false);

  const [drawerEmail, setDrawerEmail] = useState<EmailItem | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"accounts" | "ai">("accounts");

  const loadAll = useCallback(async () => {
    try {
      const [accRes, setRes, emailRes] = await Promise.all([
        api.listAccounts(),
        api.getSettings(),
        api.listEmails({ account_id: selectedAccountId, hide_handled: hideHandled }),
      ]);
      setAccounts(accRes.accounts);
      setSettings(setRes);
      setEmails(emailRes.emails);
    } catch (err) {
      setBanner(`后端连接失败：${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  }, [selectedAccountId, hideHandled]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const counts = useMemo(() => {
    return {
      all: emails.length,
      starred: emails.filter((e) => e.is_starred).length,
      action_required: emails.filter((e) => e.analysis?.category === "action_required").length,
      event_opportunity: emails.filter((e) => e.analysis?.category === "event_opportunity").length,
      fyi: emails.filter((e) => e.analysis?.category === "fyi").length,
      noise: emails.filter((e) => e.analysis?.category === "noise").length,
    };
  }, [emails]);

  const unanalyzedEmails = useMemo(() => emails.filter((e) => !e.analysis), [emails]);

  async function handleSync() {
    setSyncing(true);
    setBanner(null);
    try {
      const report = await api.syncAndAnalyze({ account_id: selectedAccountId, days: 7 });
      const errors = report.accounts.filter((a) => a.error).map((a) => `${a.account_name}: ${a.error}`);
      const parts = [
        `同步完成：新增 ${report.total_inserted} 封`,
        report.analyzed_ok > 0 ? `AI 分析成功 ${report.analyzed_ok} 封` : null,
        report.analyzed_failed > 0 ? `分析失败 ${report.analyzed_failed} 封` : null,
        report.ai_skipped_reason,
        errors.length ? `异常：${errors.join("；")}` : null,
      ].filter(Boolean);
      setBanner(parts.join(" · "));
      await loadAll();
    } catch (err) {
      setBanner(`同步出错：${(err as Error).message}`);
    } finally {
      setSyncing(false);
    }
  }

  async function handleReanalyze() {
    setSyncing(true);
    setBanner(null);
    try {
      const res = await api.reanalyze();
      setBanner(
        res.ai_skipped_reason ||
          `重新分析完成：成功 ${res.analyzed_ok} 封${res.analyzed_failed ? `，失败 ${res.analyzed_failed} 封` : ""}`
      );
      await loadAll();
    } catch (err) {
      setBanner(`重跑分析失败：${(err as Error).message}`);
    } finally {
      setSyncing(false);
    }
  }

  async function handleOpenEmail(item: EmailItem) {
    setDrawerEmail(item);
    setDrawerLoading(true);
    try {
      const res = await api.getEmail(item.id);
      setDrawerEmail(res.email);
    } finally {
      setDrawerLoading(false);
    }
  }

  async function handleToggleHandled(item: EmailItem) {
    const next = !item.is_handled;
    await api.updateEmailState(item.id, { is_handled: next });
    setEmails((prev) => prev.map((e) => (e.id === item.id ? { ...e, is_handled: next } : e)));
    if (drawerEmail?.id === item.id) {
      setDrawerEmail((prev) => (prev ? { ...prev, is_handled: next } : null));
    }
  }

  async function handleToggleStarred(item: EmailItem) {
    const next = !item.is_starred;
    await api.updateEmailState(item.id, { is_starred: next });
    setEmails((prev) => prev.map((e) => (e.id === item.id ? { ...e, is_starred: next } : e)));
    if (drawerEmail?.id === item.id) {
      setDrawerEmail((prev) => (prev ? { ...prev, is_starred: next } : null));
    }
  }

  function openSettings(tab: "accounts" | "ai" = "accounts") {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }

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

  return (
    <div className="flex h-screen overflow-hidden bg-white">
      <Sidebar
        accounts={accounts}
        activeView={activeView}
        selectedAccountId={selectedAccountId}
        counts={counts}
        syncing={syncing}
        onSelectView={setActiveView}
        onSelectAccount={setSelectedAccountId}
        onSync={handleSync}
        onOpenSettings={openSettings}
      />

      <main className="flex flex-1 flex-col overflow-hidden">
        {/* Top Bar */}
        <header className="flex items-center justify-between border-b border-zinc-200/80 px-7 py-3.5">
          <div className="flex items-center gap-3">
            <h1 className="text-base font-semibold text-zinc-900">{viewTitle}</h1>
            <span className="text-xs text-zinc-400">
              {selectedAccountId
                ? accounts.find((a) => a.id === selectedAccountId)?.name
                : `共 ${accounts.length} 个邮箱`}
            </span>
          </div>

          <div className="flex items-center gap-3">
            {unanalyzedEmails.length > 0 && (
              <button
                onClick={handleReanalyze}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
              >
                <RotateCcw className="h-3 w-3" />
                分析未完成 ({unanalyzedEmails.length})
              </button>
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
        {banner && (
          <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-50 px-7 py-2 text-xs text-zinc-700">
            <span>{banner}</span>
            <button onClick={() => setBanner(null)} className="text-zinc-400 hover:text-zinc-700">
              关闭
            </button>
          </div>
        )}

        {/* Content Stream */}
        <div className="flex-1 overflow-y-auto px-7 py-6">
          <div className="mx-auto max-w-4xl">
            {loading ? (
              <div className="py-20 text-center text-sm text-zinc-400">加载中...</div>
            ) : accounts.length === 0 ? (
              /* Onboarding Empty State */
              <div className="mx-auto mt-14 max-w-md rounded-2xl border border-zinc-200 bg-zinc-50/60 p-8 text-center">
                <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-zinc-900 text-white">
                  <Sparkles className="h-5 w-5" />
                </div>
                <h2 className="text-base font-semibold text-zinc-900">欢迎使用 EmailBuddy</h2>
                <p className="mt-2 text-xs leading-relaxed text-zinc-500">
                  连接你的高校邮箱（南科大、深理工等）与 QQ 邮箱，以严格只读模式拉取近 7 天邮件，由 AI 自动按行动意图分类。
                </p>
                <div className="mt-5 flex justify-center gap-2.5">
                  <button
                    onClick={() => openSettings("accounts")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800"
                  >
                    <MailPlus className="h-3.5 w-3.5" />
                    1. 添加邮箱账户
                  </button>
                  <button
                    onClick={() => openSettings("ai")}
                    className="rounded-lg border border-zinc-200 bg-white px-4 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                  >
                    2. 配置 AI 模型
                  </button>
                </div>
              </div>
            ) : emails.length === 0 ? (
              <div className="mt-14 rounded-2xl border border-dashed border-zinc-200 py-16 text-center">
                <p className="text-sm text-zinc-500">本地还没有同步邮件</p>
                <button
                  onClick={handleSync}
                  disabled={syncing}
                  className="mt-3 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800"
                >
                  立即拉取近 7 天邮件并分析
                </button>
              </div>
            ) : activeView === "all" ? (
              <div className="space-y-7">
                {SECTION_META.map((sec) => {
                  const rawList = emails.filter((e) => e.analysis?.category === sec.key);
                  const list = sortEmailsByTimeliness(rawList);
                  const isEvents = sec.key === "event_opportunity";
                  const activeList = isEvents
                    ? list.filter((e) => getTimeStatus(e.analysis?.event_end_at).kind !== "expired")
                    : list;
                  const expiredEvents = isEvents
                    ? list.filter((e) => getTimeStatus(e.analysis?.event_end_at).kind === "expired")
                    : [];

                  return (
                    <section key={sec.key}>
                      <div className="mb-2.5 flex items-baseline justify-between">
                        <div className="flex items-center gap-2">
                          <span className={`h-2 w-2 rounded-full ${sec.dot}`} />
                          <h2 className="text-sm font-semibold text-zinc-900">{sec.title}</h2>
                          <span className="text-xs tabular-nums text-zinc-400">{activeList.length}</span>
                        </div>
                        <span className="text-xs text-zinc-400">{sec.subtitle}</span>
                      </div>
                      {activeList.length > 0 ? (
                        <div className="space-y-2">
                          {activeList.map((e) => (
                            <EmailCard
                              key={e.id}
                              email={e}
                              onOpen={handleOpenEmail}
                              onToggleHandled={handleToggleHandled}
                              onToggleStarred={handleToggleStarred}
                            />
                          ))}
                        </div>
                      ) : (
                        <div className="rounded-xl border border-dashed border-zinc-200 py-5 text-center text-xs text-zinc-400">
                          暂无进行中的「{sec.title}」邮件
                        </div>
                      )}

                      {isEvents && expiredEvents.length > 0 && (
                        <div className="mt-2.5">
                          <button
                            onClick={() => setExpiredEventsExpanded((v) => !v)}
                            className="flex w-full items-center justify-between rounded-lg border border-dashed border-zinc-200/90 bg-zinc-50/60 px-3.5 py-2 text-xs text-zinc-500 transition hover:bg-zinc-100/70"
                          >
                            <span className="flex items-center gap-1.5">
                              {expiredEventsExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" />
                              )}
                              <span>已结束活动（{expiredEvents.length} 封）</span>
                            </span>
                            <span className="text-zinc-400">{expiredEventsExpanded ? "收起" : "展开"}</span>
                          </button>
                          {expiredEventsExpanded && (
                            <div className="mt-2 space-y-2">
                              {expiredEvents.map((e) => (
                                <EmailCard
                                  key={e.id}
                                  email={e}
                                  onOpen={handleOpenEmail}
                                  onToggleHandled={handleToggleHandled}
                                  onToggleStarred={handleToggleStarred}
                                />
                              ))}
                            </div>
                          )}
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
                          onOpen={handleOpenEmail}
                          onToggleHandled={handleToggleHandled}
                          onToggleStarred={handleToggleStarred}
                        />
                      ))}
                    </div>
                  </section>
                )}

                {/* Collapsible Noise Section */}
                <section>
                  <button
                    onClick={() => setNoiseExpanded((v) => !v)}
                    className="flex w-full items-center justify-between rounded-xl border border-dashed border-zinc-200 bg-zinc-50/70 px-4 py-3 text-xs text-zinc-600 transition hover:bg-zinc-100/70"
                  >
                    <span className="flex items-center gap-2">
                      {noiseExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                      <strong className="font-medium text-zinc-800">已过滤噪音（{counts.noise} 封）</strong>
                      <span className="text-zinc-400">验证码、推广广告与自动订阅，默认折叠，可随时核查</span>
                    </span>
                    <span className="text-zinc-400">{noiseExpanded ? "收起" : "展开"}</span>
                  </button>
                  {noiseExpanded && (
                    <div className="mt-2 space-y-2">
                      {emails
                        .filter((e) => e.analysis?.category === "noise")
                        .map((e) => (
                          <EmailCard
                            key={e.id}
                            email={e}
                            onOpen={handleOpenEmail}
                            onToggleHandled={handleToggleHandled}
                            onToggleStarred={handleToggleStarred}
                          />
                        ))}
                    </div>
                  )}
                </section>
              </div>
            ) : (
              <div className="space-y-2">
                {visibleFiltered.length > 0 ? (
                  visibleFiltered.map((e) => (
                    <EmailCard
                      key={e.id}
                      email={e}
                      onOpen={handleOpenEmail}
                      onToggleHandled={handleToggleHandled}
                      onToggleStarred={handleToggleStarred}
                    />
                  ))
                ) : (
                  <div className="rounded-xl border border-dashed border-zinc-200 py-12 text-center text-xs text-zinc-400">
                    当前视图下没有邮件
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </main>

      <EmailDrawer
        email={drawerEmail}
        loading={drawerLoading}
        onClose={() => setDrawerEmail(null)}
        onToggleHandled={handleToggleHandled}
        onToggleStarred={handleToggleStarred}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        accounts={accounts}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onChanged={loadAll}
      />
    </div>
  );
}
