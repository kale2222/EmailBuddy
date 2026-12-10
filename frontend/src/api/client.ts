import type {
  Account,
  AppSettings,
  Briefing,
  BriefingScope,
  EmailCategory,
  EmailItem,
  FeedbackSummary,
  ImapPreset,
  PendingNotificationItem,
  RuleItem,
  RuleType,
  SyncJob,
  TriageStats,
} from "../types";

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options?.headers || {}) },
    ...options,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail || `请求失败 (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  // Accounts
  getPresets: () => request<{ presets: ImapPreset[] }>("/api/accounts/presets"),
  listAccounts: () => request<{ accounts: Account[] }>("/api/accounts"),
  createAccount: (payload: {
    name: string;
    email: string;
    imap_host: string;
    imap_port: number;
    use_ssl: boolean;
    password: string;
  }) => request<{ account: Account }>("/api/accounts", { method: "POST", body: JSON.stringify(payload) }),
  deleteAccount: (id: number) => request<{ ok: boolean }>(`/api/accounts/${id}`, { method: "DELETE" }),
  testAccount: (payload: {
    email: string;
    imap_host: string;
    imap_port: number;
    use_ssl: boolean;
    password: string;
  }) => request<{ ok: boolean; message: string }>("/api/accounts/test", { method: "POST", body: JSON.stringify(payload) }),
  testSavedAccount: (id: number) =>
    request<{ ok: boolean; message: string }>(`/api/accounts/${id}/test`, { method: "POST" }),
  getGmailOAuthConfig: () =>
    request<{
      client_id: string;
      has_client_secret: boolean;
      configured: boolean;
      redirect_uri: string;
    }>("/api/accounts/gmail/config"),
  saveGmailOAuthConfig: (payload: { client_id: string; client_secret?: string }) =>
    request<{
      client_id: string;
      has_client_secret: boolean;
      configured: boolean;
      redirect_uri: string;
    }>("/api/accounts/gmail/config", { method: "PUT", body: JSON.stringify(payload) }),
  startGmailOAuth: (accountName: string = "Gmail") =>
    request<{ auth_url: string }>(
      `/api/accounts/gmail/oauth/start?account_name=${encodeURIComponent(accountName)}`,
      { method: "POST" }
    ),

  // Settings
  getSettings: () => request<AppSettings>("/api/settings"),
  updateSettings: (payload: {
    ai_base_url?: string;
    ai_api_key?: string;
    ai_model?: string;
    user_preference_prompt?: string;
    sync_days?: number;
    auto_sync_interval_minutes?: number;
    fold_lectures?: boolean;
  }) => request<AppSettings>("/api/settings", { method: "PUT", body: JSON.stringify(payload) }),
  testAi: (payload: { ai_base_url: string; ai_api_key?: string; ai_model: string }) =>
    request<{ ok: boolean; message: string }>("/api/settings/test-ai", { method: "POST", body: JSON.stringify(payload) }),

  // Emails
  listEmails: (params?: {
    account_id?: number | null;
    days?: number | null;
    q?: string;
    group_threads?: boolean;
    hide_handled?: boolean;
    only_starred?: boolean;
  }) => {
    const q = new URLSearchParams();
    if (params?.account_id) q.set("account_id", String(params.account_id));
    if (params?.days) q.set("days", String(params.days));
    if (params?.q && params.q.trim()) q.set("q", params.q.trim());
    if (params?.group_threads === false) q.set("group_threads", "false");
    if (params?.hide_handled) q.set("hide_handled", "true");
    if (params?.only_starred) q.set("only_starred", "true");
    const qs = q.toString();
    return request<{ emails: EmailItem[] }>(`/api/emails${qs ? `?${qs}` : ""}`);
  },
  getPendingNotifications: () =>
    request<{ items: PendingNotificationItem[] }>("/api/emails/notifications/pending"),
  ackNotifications: (emailIds: number[]) =>
    request<{ ok: boolean; marked: number }>("/api/emails/notifications/ack", {
      method: "POST",
      body: JSON.stringify({ email_ids: emailIds }),
    }),
  exportConfigBackup: () => request<Record<string, unknown>>("/api/settings/export"),
  importConfigBackup: (payload: Record<string, unknown>) =>
    request<{ ok: boolean; imported_rules: number; settings: AppSettings }>("/api/settings/import", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getEmail: (id: number) => request<{ email: EmailItem }>(`/api/emails/${id}`),
  updateEmailState: (id: number, payload: { is_handled?: boolean; is_starred?: boolean }) =>
    request<{ ok: boolean; is_handled: boolean; is_starred: boolean }>(`/api/emails/${id}/state`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  correctCategory: (id: number, category: EmailCategory, note: string = "") =>
    request<{
      ok: boolean;
      category: EmailCategory;
      original_category: string | null;
      feedback_id: number | null;
    }>(`/api/emails/${id}/category`, {
      method: "PATCH",
      body: JSON.stringify({ category, note }),
    }),
  getFeedbackSummary: () => request<FeedbackSummary>("/api/emails/feedback/summary"),
  getTriageStats: () => request<TriageStats>("/api/emails/stats/triage"),

  // Rules (VIP / Block)
  listRules: () => request<{ rules: RuleItem[] }>("/api/rules"),
  createRule: (payload: { rule_type: RuleType; match_value: string; note?: string; apply_existing?: boolean }) =>
    request<{ rule: RuleItem; updated_emails: number }>("/api/rules", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteRule: (id: number) => request<{ ok: boolean }>(`/api/rules/${id}`, { method: "DELETE" }),

  // Briefings
  getBriefing: (scope: BriefingScope, accountId: number | null) => {
    const q = new URLSearchParams({ scope });
    if (accountId !== null) q.set("account_id", String(accountId));
    return request<{ briefing: Briefing | null }>(`/api/briefings?${q.toString()}`);
  },
  generateBriefing: (scope: BriefingScope, accountId: number | null) =>
    request<{ briefing: Briefing }>("/api/briefings/generate", {
      method: "POST",
      body: JSON.stringify({ scope, account_id: accountId }),
    }),

  // Async background sync jobs & progress
  startSyncAsync: (payload?: { account_id?: number | null; days?: number; retry_failed?: boolean }) =>
    request<{ job: SyncJob; created: boolean }>("/api/emails/sync/async", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  startReanalyzeAsync: (opts?: { forceAll?: boolean; days?: number | null }) => {
    const q = new URLSearchParams();
    if (opts?.forceAll) q.set("force_all", "true");
    if (opts?.days) q.set("days", String(opts.days));
    const qs = q.toString();
    return request<{ job: SyncJob; created: boolean }>(
      `/api/emails/reanalyze/async${qs ? `?${qs}` : ""}`,
      { method: "POST" }
    );
  },
  getJob: (jobId: string) => request<{ job: SyncJob }>(`/api/emails/jobs/${jobId}`),
  getLatestJob: () => request<{ job: SyncJob | null }>("/api/emails/jobs/latest"),
};
