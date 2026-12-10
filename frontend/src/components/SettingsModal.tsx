import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, Trash2, X, AlertCircle } from "lucide-react";
import { api } from "../api/client";
import type { Account, AppSettings, ImapPreset } from "../types";

interface SettingsModalProps {
  open: boolean;
  initialTab: "accounts" | "ai";
  accounts: Account[];
  settings: AppSettings | null;
  onClose: () => void;
  onChanged: () => void;
}

export function SettingsModal({
  open,
  initialTab,
  accounts,
  settings,
  onClose,
  onChanged,
}: SettingsModalProps) {
  const [tab, setTab] = useState<"accounts" | "ai">(initialTab);
  const [presets, setPresets] = useState<ImapPreset[]>([]);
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

  // AI form
  const [aiBaseUrl, setAiBaseUrl] = useState("");
  const [aiApiKey, setAiApiKey] = useState("");
  const [aiModel, setAiModel] = useState("");
  const [preference, setPreference] = useState("");
  const [aiMsg, setAiMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [aiSavedFlash, setAiSavedFlash] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, open]);

  useEffect(() => {
    if (!open) return;
    api.getPresets().then((res) => setPresets(res.presets)).catch(() => {});
  }, [open]);

  useEffect(() => {
    if (settings) {
      setAiBaseUrl(settings.ai_base_url);
      setAiModel(settings.ai_model);
      setPreference(settings.user_preference_prompt);
      setAiApiKey("");
    }
  }, [settings, open]);

  if (!open) return null;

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
      await api.createAccount({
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
      setAccountMsg({ ok: true, text: "邮箱已保存（授权码已本地加密）" });
      onChanged();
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
      onChanged();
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
      });
      setAiApiKey("");
      setAiMsg({ ok: true, text: "AI 模型与关注偏好已保存 ✓" });
      setAiSavedFlash(true);
      setTimeout(() => setAiSavedFlash(false), 2200);
      onChanged();
    } catch (err) {
      setAiMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/35 p-4 backdrop-blur-[1px]" onClick={onClose}>
      <div
        className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-zinc-200 px-6 py-4">
          <h2 className="text-base font-semibold text-zinc-900">EmailBuddy 设置</h2>
          <button onClick={onClose} className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-1 border-b border-zinc-200 bg-zinc-50/70 px-6">
          <button
            onClick={() => setTab("accounts")}
            className={`border-b-2 px-3 py-2.5 text-xs font-medium transition ${
              tab === "accounts" ? "border-zinc-900 text-zinc-900" : "border-transparent text-zinc-500 hover:text-zinc-800"
            }`}
          >
            邮箱账户（IMAP 只读）
          </button>
          <button
            onClick={() => setTab("ai")}
            className={`border-b-2 px-3 py-2.5 text-xs font-medium transition ${
              tab === "ai" ? "border-zinc-900 text-zinc-900" : "border-transparent text-zinc-500 hover:text-zinc-800"
            }`}
          >
            AI 模型与关注偏好
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {tab === "accounts" ? (
            <div className="space-y-5">
              {accountMsg && (
                <div
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                    accountMsg.ok
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-red-200 bg-red-50 text-red-700"
                  }`}
                >
                  {accountMsg.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
                  <span>{accountMsg.text}</span>
                </div>
              )}

              {/* Connected Accounts */}
              {accounts.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-medium text-zinc-500">已连接邮箱 ({accounts.length})</div>
                  {accounts.map((acc) => (
                    <div
                      key={acc.id}
                      className="flex items-center justify-between rounded-xl border border-zinc-200 px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-zinc-900">{acc.name}</div>
                        <div className="truncate text-xs text-zinc-500">
                          {acc.email} · {acc.imap_host}:{acc.imap_port}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          onClick={() => handleTestSaved(acc.id)}
                          disabled={busy}
                          className="rounded-md border border-zinc-200 px-2.5 py-1 text-xs text-zinc-700 hover:bg-zinc-50"
                        >
                          测试连接
                        </button>
                        <button
                          onClick={() => handleDeleteAccount(acc.id)}
                          disabled={busy}
                          className="rounded-md p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                          title="删除邮箱"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Add Account Form */}
              <form onSubmit={handleAddAccount} className="space-y-3 rounded-xl border border-zinc-200 bg-zinc-50/50 p-4">
                <div className="text-sm font-semibold text-zinc-900">添加新邮箱（严格只读）</div>

                <div className="flex flex-wrap gap-1.5">
                  {presets.map((p) => (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() => handlePresetChange(p.id)}
                      className={`rounded-md px-2.5 py-1 text-xs transition ${
                        selectedPreset === p.id
                          ? "bg-zinc-900 font-medium text-white"
                          : "border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100"
                      }`}
                    >
                      {p.label}
                    </button>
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
                        <input type="checkbox" checked={useSsl} onChange={(e) => setUseSsl(e.target.checked)} />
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
                  <button
                    type="button"
                    disabled={busy || !email || !imapHost || !password}
                    onClick={handleTestNewAccount}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-45"
                  >
                    {busy && <Loader2 className="h-3 w-3 animate-spin" />}
                    测试连接
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-45"
                  >
                    保存邮箱
                  </button>
                </div>
              </form>
            </div>
          ) : (
            <form onSubmit={handleSaveAi} className="space-y-4">
              {aiMsg && (
                <div
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                    aiMsg.ok
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-red-200 bg-red-50 text-red-700"
                  }`}
                >
                  {aiMsg.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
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
                      <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                        <CheckCircle2 className="h-3 w-3" />
                        已加密保存
                      </span>
                    )}
                  </label>
                  <input
                    type="password"
                    value={aiApiKey}
                    onChange={(e) => setAiApiKey(e.target.value)}
                    placeholder={settings?.has_api_key ? "••••••••••••••••（留空则保持当前 Key）" : "sk-...（本地 Ollama 可留空）"}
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

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-600">
                  我的自然语言关注偏好（直接决定 AI 如何四分类）
                </label>
                <textarea
                  rows={4}
                  value={preference}
                  onChange={(e) => setPreference(e.target.value)}
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs leading-relaxed outline-none focus:border-zinc-900"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  disabled={busy || !aiBaseUrl || !aiModel}
                  onClick={handleTestAi}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-45"
                >
                  {busy && <Loader2 className="h-3 w-3 animate-spin" />}
                  测试模型连通
                </button>
                <div className="flex items-center gap-2.5">
                  {aiSavedFlash && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      已保存
                    </span>
                  )}
                  <button
                    type="submit"
                    disabled={busy}
                    className={`rounded-lg px-4 py-1.5 text-xs font-medium text-white transition disabled:opacity-45 ${
                      aiSavedFlash ? "bg-emerald-600 hover:bg-emerald-700" : "bg-zinc-900 hover:bg-zinc-800"
                    }`}
                  >
                    {aiSavedFlash ? "✓ 已保存配置" : "保存配置"}
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
