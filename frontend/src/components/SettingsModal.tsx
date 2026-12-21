import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Download, ExternalLink, Loader2, RotateCcw, Trash2, Upload } from "lucide-react";
import { api } from "../api/client";
import {
  queryKeys,
  useCreateRule,
  useDeleteRule,
  useFeedbackSummary,
  useGmailOAuthConfig,
  useImapPresets,
  useRules,
  useTriageStats,
} from "../hooks/useEmailBuddy";
import type { Account, AppSettings, RuleType } from "../types";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { FocusRadarSection } from "./FocusRadarSection";
import { MaterialsSection } from "./MaterialsSection";
import { ProfileCardsSection } from "./ProfileCardsSection";

interface SettingsModalProps {
  open: boolean;
  initialTab: "accounts" | "ai" | "rules";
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
  const { data: gmailCfg } = useGmailOAuthConfig(open);
  const { data: feedback } = useFeedbackSummary(open);
  const { data: rules = [] } = useRules(open);
  const { data: triageStats } = useTriageStats(open);
  const createRuleMut = useCreateRule();
  const deleteRuleMut = useDeleteRule();

  const [tab, setTab] = useState<"accounts" | "ai" | "rules">(initialTab);
  const [selectedPreset, setSelectedPreset] = useState("qq");
  const [gmailClientId, setGmailClientId] = useState("");
  const [gmailClientSecret, setGmailClientSecret] = useState("");
  const [gmailAccountName, setGmailAccountName] = useState("Gmail");
  const [gmailOAuthOpen, setGmailOAuthOpen] = useState(false);
  const [ruleType, setRuleType] = useState<RuleType>("vip");
  const [ruleValue, setRuleValue] = useState("");
  const [ruleNote, setRuleNote] = useState("");
  const [ruleMsg, setRuleMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
  const [embedBaseUrl, setEmbedBaseUrl] = useState(
    "https://dashscope.aliyuncs.com/compatible-mode/v1"
  );
  const [embedApiKey, setEmbedApiKey] = useState("");
  const [embedModel, setEmbedModel] = useState("text-embedding-v4");
  const [embedUseLocal, setEmbedUseLocal] = useState(false);
  const [embedMsg, setEmbedMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [preference, setPreference] = useState("");
  const [syncDays, setSyncDays] = useState(7);
  const [autoSyncMin, setAutoSyncMin] = useState(15);
  const [foldLectures, setFoldLectures] = useState(true);
  const [profileName, setProfileName] = useState("");
  const [profileAffiliation, setProfileAffiliation] = useState("");
  const [profileSignature, setProfileSignature] = useState("");
  const [aiMsg, setAiMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [aiSavedFlash, setAiSavedFlash] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, open]);

  useEffect(() => {
    if (gmailCfg && open) {
      setGmailClientId(gmailCfg.client_id || "");
      setGmailClientSecret("");
    }
  }, [gmailCfg, open]);

  useEffect(() => {
    if (settings && open) {
      setAiBaseUrl(settings.ai_base_url);
      setAiModel(settings.ai_model);
      setEmbedBaseUrl(
        settings.embedding_base_url || "https://dashscope.aliyuncs.com/compatible-mode/v1"
      );
      setEmbedModel(settings.embedding_model || "text-embedding-v4");
      setEmbedUseLocal(Boolean(settings.embedding_use_local));
      setEmbedApiKey("");
      setEmbedMsg(null);
      setPreference(settings.user_preference_prompt);
      setSyncDays(settings.sync_days || 7);
      setAutoSyncMin(settings.auto_sync_interval_minutes ?? 15);
      setFoldLectures(settings.fold_lectures ?? true);
      setProfileName(settings.user_profile_name || "");
      setProfileAffiliation(settings.user_profile_affiliation || "");
      setProfileSignature(settings.user_profile_signature || "");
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
        fold_lectures: foldLectures,
        user_profile_name: profileName,
        user_profile_affiliation: profileAffiliation,
        user_profile_signature: profileSignature,
        embedding_base_url: embedBaseUrl,
        embedding_api_key: embedApiKey || undefined,
        embedding_model: embedModel,
        embedding_use_local: embedUseLocal,
      });
      setAiApiKey("");
      setEmbedApiKey("");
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
        <div className="border-b border-black/[0.08] px-6 py-4">
          <DialogTitle>EmailBuddy 设置</DialogTitle>
          <DialogDescription className="sr-only">管理 IMAP 邮箱账户、同步策略与 AI 模型配置</DialogDescription>
        </div>

        <Tabs
          value={tab}
          onValueChange={(val) => setTab(val as "accounts" | "ai" | "rules")}
          className="flex min-h-0 flex-1 flex-col"
        >
          <TabsList>
            <TabsTrigger value="accounts">邮箱账户（IMAP 只读）</TabsTrigger>
            <TabsTrigger value="ai">AI 模型、同步与偏好</TabsTrigger>
            <TabsTrigger value="rules">VIP / 屏蔽名单与成本</TabsTrigger>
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
                  <div className="text-xs font-medium text-[#615D59]">已连接邮箱 ({accounts.length})</div>
                  {accounts.map((acc) => (
                    <div
                      key={acc.id}
                      className="flex items-center justify-between rounded-xl border border-black/[0.08] px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-medium text-[#31302E]">
                          <span>{acc.name}</span>
                          <Badge variant="outline">
                            {acc.provider_type === "gmail_oauth" ? "Gmail OAuth2" : "IMAP"}
                          </Badge>
                          <Badge variant="secondary">{acc.email_count ?? 0} 封</Badge>
                        </div>
                        <div className="truncate text-xs text-[#615D59]">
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

              <form onSubmit={handleAddAccount} className="space-y-3 rounded-xl border border-black/[0.08] bg-[#F6F5F4]/60 p-4">
                <div className="text-sm font-semibold text-[#31302E]">添加新邮箱（严格只读）</div>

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

                {activePresetObj && (
                  <div className="rounded-lg border border-black/[0.08]/80 bg-white p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-[#31302E]">{activePresetObj.hint}</span>
                      {activePresetObj.portal_url && (
                        <a
                          href={activePresetObj.portal_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-blue-600 hover:underline"
                        >
                          打开网页版获取授权码
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    {activePresetObj.steps && activePresetObj.steps.length > 0 && (
                      <ol className="mt-2 list-inside list-decimal space-y-1 text-[#515154]">
                        {activePresetObj.steps.map((step, idx) => (
                          <li key={idx}>{step}</li>
                        ))}
                      </ol>
                    )}
                    {activePresetObj.troubleshoot && (
                      <p className="mt-2 text-[11px] text-[#A39E98]">
                        排查提示：{activePresetObj.troubleshoot}
                      </p>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#515154]">邮箱显示名</label>
                    <input
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="例如：工作邮箱 / 校园邮箱"
                      className="w-full rounded-lg border border-black/[0.08] bg-white px-3 py-2 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#515154]">邮箱地址</label>
                    <input
                      required
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@mail.sustech.edu.cn"
                      className="w-full rounded-lg border border-black/[0.08] bg-white px-3 py-2 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#515154]">IMAP 服务器地址</label>
                    <input
                      required
                      value={imapHost}
                      onChange={(e) => setImapHost(e.target.value)}
                      placeholder="imap.exmail.qq.com"
                      className="w-full rounded-lg border border-black/[0.08] bg-white px-3 py-2 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#515154]">端口</label>
                      <input
                        required
                        type="number"
                        value={imapPort}
                        onChange={(e) => setImapPort(Number(e.target.value))}
                        className="w-full rounded-lg border border-black/[0.08] bg-white px-3 py-2 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                      />
                    </div>
                    <div className="flex items-end pb-2">
                      <label className="flex items-center gap-2 text-xs text-[#3A3A3C]">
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
                  <label className="mb-1 block text-xs font-medium text-[#515154]">
                    IMAP 授权码 / 客户端专用密码（本地加密保存）
                  </label>
                  <input
                    required
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="输入授权码"
                    className="w-full rounded-lg border border-black/[0.08] bg-white px-3 py-2 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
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

              {/* Official Gmail OAuth2 Read-Only Connect */}
              <div className="rounded-xl border border-black/[0.08] bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#31302E]">
                      <span>官方 Gmail OAuth2 授权登录（只读）</span>
                      {gmailCfg?.configured && <Badge variant="success">凭据已配置</Badge>}
                    </div>
                    <p className="mt-0.5 text-xs text-[#615D59]">
                      仅申请 <code>gmail.readonly</code> 只读权限，走 HTTPS API（支持系统代理），也可直接用上方「Gmail 应用专用密码」1 分钟免配置接入。
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setGmailOAuthOpen((v) => !v)}
                  >
                    {gmailOAuthOpen ? "收起配置" : "配置 / 授权 Gmail"}
                  </Button>
                </div>

                {gmailOAuthOpen && (
                  <div className="mt-3.5 space-y-3 border-t border-black/[0.05] pt-3.5">
                    <div className="rounded-lg bg-[#F6F5F4]/65 p-3 text-xs text-[#515154]">
                      <div className="font-medium text-[#31302E]">一次性 Google Cloud OAuth 凭据指引：</div>
                      <ol className="mt-1.5 list-inside list-decimal space-y-1">
                        <li>
                          打开{" "}
                          <a
                            href="https://console.cloud.google.com/apis/credentials"
                            target="_blank"
                            rel="noreferrer"
                            className="font-medium text-blue-600 hover:underline"
                          >
                            Google Cloud Console 凭据页
                          </a>
                          ，启用 <strong>Gmail API</strong>，创建「OAuth 客户端 ID（Web 应用）」。
                        </li>
                        <li>
                          在「已获授权的重定向 URI」中填入：
                          <code className="ml-1 rounded bg-white px-1.5 py-0.5 text-[11px] text-[#31302E] ring-1 ring-black/[0.08]/90">
                            {gmailCfg?.redirect_uri || "http://127.0.0.1:8000/api/accounts/gmail/oauth/callback"}
                          </code>
                        </li>
                        <li>将 Client ID 和 Client Secret 粘贴到下方保存，点击「使用 Google 账号授权登录」。</li>
                      </ol>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#515154]">邮箱显示名</label>
                        <input
                          value={gmailAccountName}
                          onChange={(e) => setGmailAccountName(e.target.value)}
                          placeholder="我的 Gmail"
                          className="w-full rounded-lg border border-black/[0.08] px-3 py-2 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#515154]">OAuth Client ID</label>
                        <input
                          value={gmailClientId}
                          onChange={(e) => setGmailClientId(e.target.value)}
                          placeholder="xxxx.apps.googleusercontent.com"
                          className="w-full rounded-lg border border-black/[0.08] px-3 py-2 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                        />
                      </div>
                      <div>
                        <label className="mb-1 flex items-center justify-between text-xs font-medium text-[#515154]">
                          <span>Client Secret</span>
                          {gmailCfg?.has_client_secret && (
                            <span className="text-[11px] text-emerald-600">已加密保存</span>
                          )}
                        </label>
                        <input
                          type="password"
                          value={gmailClientSecret}
                          onChange={(e) => setGmailClientSecret(e.target.value)}
                          placeholder={gmailCfg?.has_client_secret ? "••••••（留空保持不变）" : "GOCSPX-..."}
                          className="w-full rounded-lg border border-black/[0.08] px-3 py-2 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        variant="outline"
                        disabled={busy || !gmailClientId.trim()}
                        onClick={async () => {
                          setBusy(true);
                          setAccountMsg(null);
                          try {
                            await api.saveGmailOAuthConfig({
                              client_id: gmailClientId,
                              client_secret: gmailClientSecret || undefined,
                            });
                            setGmailClientSecret("");
                            qc.invalidateQueries({ queryKey: queryKeys.gmailConfig });
                            setAccountMsg({ ok: true, text: "Gmail OAuth 凭据已加密保存 ✓" });
                          } catch (err) {
                            setAccountMsg({ ok: false, text: (err as Error).message });
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        保存 OAuth 凭据
                      </Button>
                      <Button
                        disabled={busy || (!gmailCfg?.configured && (!gmailClientId.trim() || !gmailClientSecret.trim()))}
                        onClick={async () => {
                          setBusy(true);
                          setAccountMsg(null);
                          try {
                            if (gmailClientId.trim() && (gmailClientSecret.trim() || !gmailCfg?.configured)) {
                              await api.saveGmailOAuthConfig({
                                client_id: gmailClientId,
                                client_secret: gmailClientSecret || undefined,
                              });
                            }
                            const res = await api.startGmailOAuth(gmailAccountName || "Gmail");
                            window.location.href = res.auth_url;
                          } catch (err) {
                            setAccountMsg({ ok: false, text: (err as Error).message });
                            setBusy(false);
                          }
                        }}
                      >
                        使用 Google 账号授权登录
                      </Button>
                    </div>
                  </div>
                )}
              </div>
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
                <label className="mb-1 block text-xs font-medium text-[#515154]">
                  API Base URL（支持 DeepSeek / 通义千问 / OpenAI / 本地 Ollama）
                </label>
                <input
                  required
                  value={aiBaseUrl}
                  onChange={(e) => setAiBaseUrl(e.target.value)}
                  placeholder="https://api.deepseek.com/v1"
                  className="w-full rounded-lg border border-black/[0.08] px-3 py-2 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 flex items-center justify-between text-xs font-medium text-[#515154]">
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
                    className="w-full rounded-lg border border-black/[0.08] px-3 py-2 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#515154]">模型名称</label>
                  <input
                    required
                    value={aiModel}
                    onChange={(e) => setAiModel(e.target.value)}
                    placeholder="deepseek-chat"
                    className="w-full rounded-lg border border-black/[0.08] px-3 py-2 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                  />
                </div>
              </div>

              {/* Cloud / Local Embedding Model for Cross-Lingual Hybrid Search */}
              <div className="space-y-2.5 rounded-xl border border-black/[0.08] bg-[#F6F5F4]/60 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium text-[#31302E]">
                      跨语言语义检索 · 向量模型（推荐阿里百炼，0 本地内存占用）
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#615D59]">
                      配合 FTS5 实现中英跨语言混合检索（Recall@5 100%）。填云端 Key 后完全不占本地内存。
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEmbedBaseUrl("https://dashscope.aliyuncs.com/compatible-mode/v1");
                      setEmbedModel("text-embedding-v4");
                      setEmbedMsg(null);
                    }}
                    className="cursor-pointer rounded-md border border-black/[0.08] bg-white px-2 py-0.5 text-[11px] text-[#0075DE] hover:border-[#0075DE]/40"
                  >
                    填入阿里百炼默认
                  </button>
                </div>

                {embedMsg && (
                  <div
                    className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                      embedMsg.ok
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : "border-red-200 bg-red-50 text-red-700"
                    }`}
                  >
                    {embedMsg.text}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    value={embedBaseUrl}
                    onChange={(e) => setEmbedBaseUrl(e.target.value)}
                    placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1"
                    className="sm:col-span-2 rounded-lg border border-black/[0.08] bg-white px-2.5 py-1.5 text-xs focus:border-[#0075DE] focus:outline-none"
                  />
                  <input
                    value={embedModel}
                    onChange={(e) => setEmbedModel(e.target.value)}
                    placeholder="text-embedding-v4"
                    className="rounded-lg border border-black/[0.08] bg-white px-2.5 py-1.5 text-xs focus:border-[#0075DE] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="password"
                    value={embedApiKey}
                    onChange={(e) => setEmbedApiKey(e.target.value)}
                    placeholder={
                      settings?.has_embedding_api_key
                        ? "••••••••••••••••（向量 Key 已加密保存）"
                        : "粘贴阿里百炼 / OpenAI Embedding API Key（sk-...）"
                    }
                    className="flex-1 rounded-lg border border-black/[0.08] bg-white px-2.5 py-1.5 text-xs focus:border-[#0075DE] focus:outline-none"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy || !embedBaseUrl || !embedModel}
                    onClick={async () => {
                      setBusy(true);
                      setEmbedMsg(null);
                      try {
                        const res = await api.testEmbedding({
                          embedding_base_url: embedBaseUrl,
                          embedding_api_key: embedApiKey || undefined,
                          embedding_model: embedModel,
                        });
                        setEmbedMsg({ ok: res.ok, text: res.message });
                      } catch (err) {
                        setEmbedMsg({ ok: false, text: (err as Error).message });
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    测试向量连接
                  </Button>
                </div>

                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[#615D59]">
                  <input
                    type="checkbox"
                    checked={embedUseLocal}
                    onChange={(e) => setEmbedUseLocal(e.target.checked)}
                    className="rounded border-black/[0.18]"
                  />
                  <span>未配置云端 Key 时启用本地离线向量模型（会额外占用约 760MB 内存，默认关闭）</span>
                </label>
              </div>

              {/* Sync window & periodic polling */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#515154]">
                    同步拉取窗口（调大时自动回溯补拉）
                  </label>
                  <select
                    value={syncDays}
                    onChange={(e) => setSyncDays(Number(e.target.value))}
                    className="w-full rounded-lg border border-black/[0.08] bg-white px-3 py-2 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                  >
                    <option value={7}>最近 7 天（推荐）</option>
                    <option value={14}>最近 14 天</option>
                    <option value={30}>最近 30 天</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#515154]">
                    后端静默同步间隔（无需打开页面，后台自动保持最新）
                  </label>
                  <select
                    value={autoSyncMin}
                    onChange={(e) => setAutoSyncMin(Number(e.target.value))}
                    className="w-full rounded-lg border border-black/[0.08] bg-white px-3 py-2 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                  >
                    <option value={3}>每 3 分钟（推荐 · 静默实时）</option>
                    <option value={5}>每 5 分钟</option>
                    <option value={15}>每 15 分钟</option>
                    <option value={30}>每 30 分钟</option>
                    <option value={0}>关闭自动同步（仅手动）</option>
                  </select>
                </div>
              </div>

              <div className="rounded-xl border border-black/[0.08] bg-[#F6F5F4] px-3.5 py-2.5">
                <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#3A3A3C]">
                  <input
                    type="checkbox"
                    checked={foldLectures}
                    onChange={(e) => setFoldLectures(e.target.checked)}
                    className="mt-0.5 rounded border-black/[0.18]"
                  />
                  <div>
                    <div className="font-medium text-[#31302E]">
                      默认折叠「学术讲座」（展开时计算机 / AI 行业相关排在最前）
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#615D59]">
                      开启后，「活动与机会」优先展示学生活动、竞赛与实习机会；各院系学术讲座统一收纳进折叠抽屉，也不会塞进顶部简报。
                    </div>
                  </div>
                </label>
              </div>

              {/* Personal Profile Card for Reply Drafting */}
              <div className="space-y-2.5 rounded-xl border border-black/[0.08] bg-[#F6F5F4]/60 p-3.5">
                <div>
                  <div className="text-xs font-medium text-[#31302E]">
                    我的个人名片（邮件伙伴拟回复时自动填写真实落款）
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#615D59]">
                    仅存本地 SQLite，填写后拟回复草稿将自动带上你的身份与落款，不再出现占位符。
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#515154]">
                      我的姓名
                    </label>
                    <input
                      value={profileName}
                      onChange={(e) => setProfileName(e.target.value)}
                      placeholder="例如：张三"
                      className="w-full rounded-lg border border-black/[0.08] bg-white px-3 py-1.5 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#515154]">
                      学校 / 专业或身份
                    </label>
                    <input
                      value={profileAffiliation}
                      onChange={(e) => setProfileAffiliation(e.target.value)}
                      placeholder="例如：XX 大学 · 计算机方向 / XX 公司"
                      className="w-full rounded-lg border border-black/[0.08] bg-white px-3 py-1.5 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#515154]">
                    常用邮件落款（可选）
                  </label>
                  <textarea
                    rows={2}
                    value={profileSignature}
                    onChange={(e) => setProfileSignature(e.target.value)}
                    placeholder={"例如：\n此致\n敬礼！\n张三"}
                    className="w-full rounded-lg border border-black/[0.08] bg-white px-3 py-1.5 text-xs leading-relaxed focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                  />
                </div>
              </div>

              {/* Cora-inspired Email Profile Bootstrap & Memory Cards */}
              <ProfileCardsSection
                onUpdated={() => {
                  void qc.invalidateQueries({ queryKey: queryKeys.rules });
                }}
              />

              {/* v2.1 Focus Radars */}
              <FocusRadarSection />

              {/* v2.1 Lightweight Personal Text Materials */}
              <MaterialsSection />

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-medium text-[#515154]">
                    补充自然语言偏好（会与上方已确认的画像卡片合并生效）
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setPreference(
                          "我是一名计算机/AI方向的高校学生，重点关注：学生活动与社团招募、竞赛/黑客松、实习与求职宣讲、导师邮件、课程作业与截止日期（DDL）、影响日常生活的紧急校园通知（如封楼/教务/奖学金/补助）；对常规学术讲座兴趣较低（其中仅计算机/AI/科技行业相关讲座相对值得关注，其他院系如生物/医药/材料类讲座请给低相关度）；请将已撤回邮件、验证码、营销广告、固定登录/授权/订单回执归入「已过滤噪音」。"
                        )
                      }
                      className="cursor-pointer text-[11px] font-medium text-blue-600 hover:underline"
                    >
                      填入推荐学生偏好
                    </button>
                    {feedback && feedback.total_corrections > 0 && (
                      <Badge variant="outline">已沉淀 {feedback.total_corrections} 条纠偏样本</Badge>
                    )}
                  </div>
                </div>
                <textarea
                  rows={4}
                  value={preference}
                  onChange={(e) => setPreference(e.target.value)}
                  className="w-full rounded-lg border border-black/[0.08] px-3 py-2 text-xs leading-relaxed focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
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

          <TabsContent value="rules">
            <div className="space-y-5">
              {/* Cost & Token Savings Summary */}
              {triageStats && (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-xl border border-black/[0.08] bg-[#F6F5F4]/70 p-3">
                    <div className="text-[11px] text-[#615D59]">已分析邮件</div>
                    <div className="mt-0.5 text-lg font-semibold tabular-nums text-[#31302E]">
                      {triageStats.total_analyzed}
                    </div>
                  </div>
                  <div className="rounded-xl border border-black/[0.08] bg-[#F6F5F4]/70 p-3">
                    <div className="text-[11px] text-[#615D59]">0 Token 规则拦截</div>
                    <div className="mt-0.5 text-lg font-semibold tabular-nums text-emerald-700">
                      {triageStats.rule_intercepted_count} 封
                      <span className="ml-1 text-xs font-normal text-[#615D59]">
                        ({triageStats.interception_rate_pct}%)
                      </span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-black/[0.08] bg-[#F6F5F4]/70 p-3">
                    <div className="text-[11px] text-[#615D59]">累计消耗 / 省下 Token</div>
                    <div className="mt-0.5 text-sm font-semibold tabular-nums text-[#31302E]">
                      {(triageStats.total_llm_tokens / 1000).toFixed(1)}k
                      <span className="ml-1 text-xs font-medium text-emerald-600">
                        / 省 {(triageStats.estimated_saved_tokens / 1000).toFixed(1)}k
                      </span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-black/[0.08] bg-[#F6F5F4]/70 p-3">
                    <div className="text-[11px] text-[#615D59]">估算花费（参考）</div>
                    <div className="mt-0.5 text-sm font-semibold tabular-nums text-[#31302E]">
                      ¥{triageStats.estimated_cost_rmb.toFixed(3)}
                      <span className="ml-1 text-xs font-normal text-[#615D59]">
                        (均 {triageStats.avg_tokens_per_llm_email} tok/封)
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Add VIP / Block Rule */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!ruleValue.trim()) return;
                  createRuleMut.mutate(
                    { rule_type: ruleType, match_value: ruleValue.trim(), note: ruleNote.trim() },
                    {
                      onSuccess: (res) => {
                        setRuleValue("");
                        setRuleNote("");
                        setRuleMsg(
                          `已添加${ruleType === "vip" ? " VIP " : "屏蔽"}规则（同步更新了 ${res.updated_emails} 封已有邮件）`
                        );
                      },
                    }
                  );
                }}
                className="space-y-3 rounded-xl border border-black/[0.08] bg-[#F6F5F4]/60 p-4"
              >
                <div className="text-sm font-semibold text-[#31302E]">添加发件人规则（0 Token 即时生效）</div>
                <p className="text-xs text-[#615D59]">
                  输入完整邮箱（如 <code>advisor@sustech.edu.cn</code>）或域名后缀（如 <code>@promo.com</code>）。系统内置验证码自动拦截，且绝不误杀 <code>.edu.cn</code> 高校通知。
                </p>

                {ruleMsg && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-800">
                    {ruleMsg}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <select
                    value={ruleType}
                    onChange={(e) => setRuleType(e.target.value as RuleType)}
                    className="rounded-lg border border-black/[0.08] bg-white px-3 py-2 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                  >
                    <option value="vip">VIP 发件人（直进待办）</option>
                    <option value="block">屏蔽发件人（直进噪音）</option>
                  </select>
                  <input
                    required
                    value={ruleValue}
                    onChange={(e) => setRuleValue(e.target.value)}
                    placeholder="邮箱地址或 @域名"
                    className="rounded-lg border border-black/[0.08] bg-white px-3 py-2 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                  />
                  <input
                    value={ruleNote}
                    onChange={(e) => setRuleNote(e.target.value)}
                    placeholder="备注（如：导师 / 广告）"
                    className="rounded-lg border border-black/[0.08] bg-white px-3 py-2 text-xs focus:border-[#0075DE] focus:outline-none focus:ring-2 focus:ring-[#0075DE]/20"
                  />
                </div>
                <div className="flex justify-end">
                  <Button type="submit" disabled={createRuleMut.isPending}>
                    添加规则
                  </Button>
                </div>
              </form>

              {/* Existing Rules */}
              <div className="space-y-2">
                <div className="text-xs font-medium text-[#615D59]">已配置名单 ({rules.length})</div>
                {rules.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-black/[0.08] py-6 text-center text-xs text-[#A39E98]">
                    暂无自定义 VIP 或屏蔽规则（也可以在任意邮件原文抽屉中一键添加）
                  </div>
                ) : (
                  rules.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between rounded-xl border border-black/[0.08] px-3.5 py-2"
                    >
                      <div className="flex items-center gap-2 text-xs">
                        <Badge variant={r.rule_type === "vip" ? "success" : "secondary"}>
                          {r.rule_type === "vip" ? "VIP" : "屏蔽"}
                        </Badge>
                        <span className="font-medium text-[#31302E]">{r.match_value}</span>
                        {r.note && <span className="text-[#A39E98]">· {r.note}</span>}
                      </div>
                      <Button
                        variant="destructive"
                        size="icon"
                        onClick={() => deleteRuleMut.mutate(r.id)}
                        title="删除规则"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))
                )}
              </div>

              {/* Config & Rules Backup (no plaintext secrets) */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/[0.08] bg-[#F6F5F4]/60 p-4">
                <div>
                  <div className="text-xs font-semibold text-[#31302E]">配置与规则备份（不含任何密码或 Key）</div>
                  <div className="mt-0.5 text-[11px] text-[#615D59]">
                    导出或恢复你的关注偏好、同步策略与 VIP/屏蔽名单，换电脑也能秒恢复。
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="application/json"
                    className="hidden"
                    onChange={async (ev) => {
                      const file = ev.target.files?.[0];
                      ev.target.value = "";
                      if (!file) return;
                      try {
                        const parsed = JSON.parse(await file.text()) as Record<string, unknown>;
                        const res = await api.importConfigBackup(parsed);
                        qc.invalidateQueries({ queryKey: queryKeys.settings });
                        qc.invalidateQueries({ queryKey: queryKeys.rules });
                        setRuleMsg(`配置恢复成功 ✓（已导入 ${res.imported_rules} 条规则）`);
                      } catch (err) {
                        setRuleMsg(`导入失败：${(err as Error).message}`);
                      }
                    }}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      const data = await api.exportConfigBackup();
                      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `emailbuddy-backup-${new Date().toISOString().slice(0, 10)}.json`;
                      a.click();
                      URL.revokeObjectURL(url);
                      setRuleMsg("已导出配置备份 JSON ✓");
                    }}
                  >
                    <Download className="h-3.5 w-3.5" />
                    导出备份
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    导入恢复
                  </Button>
                </div>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
