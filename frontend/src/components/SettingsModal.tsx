import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { api } from "../api/client";
import { queryKeys, useFeedbackSummary, useImapPresets } from "../hooks/useEmailBuddy";
import type { Account, AppSettings } from "../types";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

interface SettingsModalProps {
  open: boolean;
  initialTab: "accounts" | "ai";
  accounts: Account[];
  settings: AppSettings | null;
  onClose: () => void;
  onTriggerSyncAccount: (accountId: number) => void;
  onTriggerReanalyzeRecent: () => void;
}

export function SettingsModal({
  open,
  initialTab,
  accounts,
  settings,
  onClose,
  onTriggerSyncAccount,
  onTriggerReanalyzeRecent,
}: SettingsModalProps) {
  const qc = useQueryClient();
  const { data: presets = [] } = useImapPresets(open);
  const { data: feedback } = useFeedbackSummary(open);
  const [tab, setTab] = useState<"accounts" | "ai">(initialTab);
  const [selectedPreset, setSelectedPreset] = useState("qq");

  // Account form
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [imapHost, setImapHost] = useState("imap.qq.com");
  const [imapPort, setImapPort] = useState(993);
  const [useSsl, setUseSsl] = useState(true);
  const [password, setPassword] = useState("");
  const [accountMsg, setAccountMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // AI & Sync form
  const [aiBaseUrl, setAiBaseUrl] = useState("");
  const [aiApiKey, setAiApiKey] = useState("");
  const [aiModel, setAiModel] = useState("");
  const [preference, setPreference] = useState("");
  const [syncDays, setSyncDays] = useState(7);
  const [autoSyncMin, setAutoSyncMin] = useState(15);
  const [aiMsg, setAiMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [aiSavedFlash, setAiSavedFlash] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, open]);

  useEffect(() => {
    if (settings && open) {
      setAiBaseUrl(settings.ai_base_url);
      setAiModel(settings.ai_model);
      setPreference(settings.user_preference_prompt);
      setSyncDays(settings.sync_days || 7);
      setAutoSyncMin(settings.auto_sync_interval_minutes ?? 15);
      setAiApiKey("");
    }
  }, [settings, open]);

  const activePresetObj = presets.find((p) => p.id === selectedPreset);

  function handlePresetChange(id: string) {
    setSelectedPreset(id);
    const p = presets.find((item) => item.id === id);
    if (p) {
      setImapHost(p.imap_host);
      setImapPort(p.imap_port);
      setUseSsl(p.use_ssl);
    }
  }

  async function handleTestNewAccount() {
    setBusy(true);
    setAccountMsg(null);
    try {
      const res = await api.testAccount({
        email,
        imap_host: imapHost,
        imap_port: imapPort,
        use_ssl: useSsl,
        password,
      });
      setAccountMsg({ ok: res.ok, text: res.message });
    } catch (err) {
      setAccountMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function handleAddAccount(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setAccountMsg(null);
    try {
      const res = await api.createAccount({
        name: name.trim() || email.split("@")[0],
        email,
        imap_host: imapHost,
        imap_port: imapPort,
        use_ssl: useSsl,
        password,
      });
      setName("");
      setEmail("");
      setPassword("");
      setAccountMsg({ ok: true, text: "邮箱已保存并自动开始首次同步 ✓" });
      qc.invalidateQueries({ queryKey: queryKeys.accounts });
      onTriggerSyncAccount(res.account.id);
    } catch (err) {
      setAccountMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function handleTestSaved(id: number) {
    setBusy(true);
    setAccountMsg(null);
    try {
      const res = await api.testSavedAccount(id);
      setAccountMsg({ ok: res.ok, text: res.message });
    } catch (err) {
      setAccountMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAccount(id: number) {
    setBusy(true);
    try {
      await api.deleteAccount(id);
      qc.invalidateQueries({ queryKey: queryKeys.accounts });
      qc.invalidateQueries({ queryKey: ["emails"] });
    } finally {
      setBusy(false);
    }
  }

  async function handleTestAi() {
    setBusy(true);
    setAiMsg(null);
    try {
      const res = await api.testAi({
        ai_base_url: aiBaseUrl,
        ai_api_key: aiApiKey || undefined,
        ai_model: aiModel,
      });
      setAiMsg({ ok: res.ok, text: res.message });
    } catch (err) {
      setAiMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAi(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setAiMsg(null);
    try {
      await api.updateSettings({
        ai_base_url: aiBaseUrl,
        ai_api_key: aiApiKey || undefined,
        ai_model: aiModel,
        user_preference_prompt: preference,
        sync_days: syncDays,
        auto_sync_interval_minutes: autoSyncMin,
      });
      setAiApiKey("");
      setAiMsg({ ok: true, text: "AI 模型、同步策略与关注偏好已保存 ✓" });
      setAiSavedFlash(true);
      setTimeout(() => setAiSavedFlash(false), 2200);
      qc.invalidateQueries({ queryKey: queryKeys.settings });
    } catch (err) {
      setAiMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        <div className="border-b border-zinc-200 px-6 py-4">
          <DialogTitle>EmailBuddy 设置</DialogTitle>
          <DialogDescription className="sr-only">管理 IMAP 邮箱账户、同步策略与 AI 模型配置</DialogDescription>
        </div>

        <Tabs
          value={tab}
          onValueChange={(val) => setTab(val as "accounts" | "ai")}
          className="flex min-h-0 flex-1 flex-col"
        >
          <TabsList>
            <TabsTrigger value="accounts">邮箱账户（IMAP 只读）</TabsTrigger>
            <TabsTrigger value="ai">AI 模型、同步与偏好</TabsTrigger>
          </TabsList>

          <TabsContent value="accounts">
            <div className="space-y-5">
              {accountMsg && (
                <div
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                    accountMsg.ok
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-red-200 bg-red-50 text-red-700"
                  }`}
                >
                  {accountMsg.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <AlertCircle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{accountMsg.text}</span>
                </div>
              )}

              {accounts.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-medium text-zinc-500">已连接邮箱 ({accounts.length})</div>
                  {accounts.map((acc) => (
                    <div
                      key={acc.id}
                      className="flex items-center justify-between rounded-xl border border-zinc-200 px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-medium text-zinc-900">
                          <span>{acc.name}</span>
                          <Badge variant="outline">{acc.email_count ?? 0} 封</Badge>
                        </div>
                        <div className="truncate text-xs text-zinc-500">
                          {acc.email} · {acc.imap_host}:{acc.imap_port}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleTestSaved(acc.id)}
                          disabled={busy}
                        >
                          测试连接
                        </Button>
                        <Button
                          variant="destructive"
                          size="icon"
                          onClick={() => handleDeleteAccount(acc.id)}
                          disabled={busy}
                          title="删除邮箱"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleAddAccount} className="space-y-3 rounded-xl border border-zinc-200 bg-zinc-50/50 p-4">
                <div className="text-sm font-semibold text-zinc-900">添加新邮箱（严格只读）</div>

                <div className="flex flex-wrap gap-1.5">
                  {presets.map((p) => (
                    <Button
                      key={p.id}
                      size="sm"
                      variant={selectedPreset === p.id ? "default" : "outline"}
                      onClick={() => handlePresetChange(p.id)}
                    >
                      {p.label}
                    </Button>
                  ))}
                </div>

                {activePresetObj && <p className="text-xs text-zinc-500">{activePresetObj.hint}</p>}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-600">邮箱显示名</label>
                    <input
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="例如：南科大邮箱 / 深理工邮箱"
                      className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs outline-none focus:border-zinc-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-600">邮箱地址</label>
                    <input
                      required
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@mail.sustech.edu.cn"
                      className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs outline-none focus:border-zinc-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-600">IMAP 服务器地址</label>
                    <input
                      required
                      value={imapHost}
                      onChange={(e) => setImapHost(e.target.value)}
                      placeholder="imap.exmail.qq.com"
                      className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs outline-none focus:border-zinc-900"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-zinc-600">端口</label>
                      <input
                        required
                        type="number"
                        value={imapPort}
                        onChange={(e) => setImapPort(Number(e.target.value))}
                        className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs outline-none focus:border-zinc-900"
                      />
                    </div>
                    <div className="flex items-end pb-2">
                      <label className="flex items-center gap-2 text-xs text-zinc-700">
                        <input
                          type="checkbox"
                          checked={useSsl}
                          onChange={(e) => setUseSsl(e.target.checked)}
                        />
                        启用 SSL
                      </label>
                    </div>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-600">
                    IMAP 授权码 / 客户端专用密码（本地加密保存）
                  </label>
                  <input
                    required
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="输入授权码"
                    className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs outline-none focus:border-zinc-900"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <Button
                    variant="outline"
                    disabled={busy || !email || !imapHost || !password}
                    onClick={handleTestNewAccount}
                  >
                    {busy && <Loader2 className="h-3 w-3 animate-spin" />}
                    测试连接
                  </Button>
                  <Button type="submit" disabled={busy}>
                    保存并立即同步
                  </Button>
                </div>
              </form>
            </div>
          </TabsContent>

          <TabsContent value="ai">
            <form onSubmit={handleSaveAi} className="space-y-4">
              {aiMsg && (
                <div
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                    aiMsg.ok
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-red-200 bg-red-50 text-red-700"
                  }`}
                >
                  {aiMsg.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <AlertCircle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{aiMsg.text}</span>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-600">
                  API Base URL（支持 DeepSeek / 通义千问 / OpenAI / 本地 Ollama）
                </label>
                <input
                  required
                  value={aiBaseUrl}
                  onChange={(e) => setAiBaseUrl(e.target.value)}
                  placeholder="https://api.deepseek.com/v1"
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs outline-none focus:border-zinc-900"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 flex items-center justify-between text-xs font-medium text-zinc-600">
                    <span>API Key（本地加密存储）</span>
                    {settings?.has_api_key && (
                      <Badge variant="success">
                        <CheckCircle2 className="h-3 w-3" />
                        已加密保存
                      </Badge>
                    )}
                  </label>
                  <input
                    type="password"
                    value={aiApiKey}
                    onChange={(e) => setAiApiKey(e.target.value)}
                    placeholder={
                      settings?.has_api_key
                        ? "••••••••••••••••（留空则保持当前 Key）"
                        : "sk-...（本地 Ollama 可留空）"
                    }
                    className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs outline-none focus:border-zinc-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-600">模型名称</label>
                  <input
                    required
                    value={aiModel}
                    onChange={(e) => setAiModel(e.target.value)}
                    placeholder="deepseek-chat"
                    className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs outline-none focus:border-zinc-900"
                  />
                </div>
              </div>

              {/* Sync window & periodic polling */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-600">
                    同步拉取窗口（调大时自动回溯补拉）
                  </label>
                  <select
                    value={syncDays}
                    onChange={(e) => setSyncDays(Number(e.target.value))}
                    className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs outline-none focus:border-zinc-900"
                  >
                    <option value={7}>最近 7 天（推荐）</option>
                    <option value={14}>最近 14 天</option>
                    <option value={30}>最近 30 天</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-600">
                    打开自动增量 / 后台轮询间隔
                  </label>
                  <select
                    value={autoSyncMin}
                    onChange={(e) => setAutoSyncMin(Number(e.target.value))}
                    className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs outline-none focus:border-zinc-900"
                  >
                    <option value={0}>关闭自动同步（仅手动）</option>
                    <option value={15}>每 15 分钟（推荐）</option>
                    <option value={30}>每 30 分钟</option>
                    <option value={60}>每 60 分钟</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-medium text-zinc-600">
                    我的自然语言关注偏好（直接决定 AI 如何四分类）
                  </label>
                  {feedback && feedback.total_corrections > 0 && (
                    <Badge variant="outline">已沉淀 {feedback.total_corrections} 条纠偏样本</Badge>
                  )}
                </div>
                <textarea
                  rows={4}
                  value={preference}
                  onChange={(e) => setPreference(e.target.value)}
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs leading-relaxed outline-none focus:border-zinc-900"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    disabled={busy || !aiBaseUrl || !aiModel}
                    onClick={handleTestAi}
                  >
                    {busy && <Loader2 className="h-3 w-3 animate-spin" />}
                    测试模型连通
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy || accounts.length === 0}
                    onClick={() => {
                      onTriggerReanalyzeRecent();
                      onClose();
                    }}
                    title="使用当前偏好重跑最近 7 天邮件"
                  >
                    <RotateCcw className="h-3 w-3" />
                    按新偏好重跑近 7 天
                  </Button>
                </div>
                <div className="flex items-center gap-2.5">
                  {aiSavedFlash && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      已保存
                    </span>
                  )}
                  <Button type="submit" variant={aiSavedFlash ? "success" : "default"} disabled={busy}>
                    {aiSavedFlash ? "✓ 已保存配置" : "保存配置"}
                  </Button>
                </div>
              </div>
            </form>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
