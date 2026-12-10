import type { Account, AppSettings, EmailItem, ImapPreset, SyncJob, SyncReport } from "../types";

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

  // Settings
  getSettings: () => request<AppSettings>("/api/settings"),
  updateSettings: (payload: {
    ai_base_url?: string;
    ai_api_key?: string;
    ai_model?: string;
    user_preference_prompt?: string;
  }) => request<AppSettings>("/api/settings", { method: "PUT", body: JSON.stringify(payload) }),
  testAi: (payload: { ai_base_url: string; ai_api_key?: string; ai_model: string }) =>
    request<{ ok: boolean; message: string }>("/api/settings/test-ai", { method: "POST", body: JSON.stringify(payload) }),

  // Emails
  listEmails: (params?: { account_id?: number | null; hide_handled?: boolean; only_starred?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.account_id) q.set("account_id", String(params.account_id));
    if (params?.hide_handled) q.set("hide_handled", "true");
    if (params?.only_starred) q.set("only_starred", "true");
    const qs = q.toString();
    return request<{ emails: EmailItem[] }>(`/api/emails${qs ? `?${qs}` : ""}`);
  },
  getEmail: (id: number) => request<{ email: EmailItem }>(`/api/emails/${id}`),
  updateEmailState: (id: number, payload: { is_handled?: boolean; is_starred?: boolean }) =>
    request<{ ok: boolean; is_handled: boolean; is_starred: boolean }>(`/api/emails/${id}/state`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  // Async background sync jobs & progress
  startSyncAsync: (payload?: { account_id?: number | null; days?: number; retry_failed?: boolean }) =>
    request<{ job: SyncJob; created: boolean }>("/api/emails/sync/async", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  startReanalyzeAsync: (forceAll: boolean = false) =>
    request<{ job: SyncJob; created: boolean }>(
      `/api/emails/reanalyze/async${forceAll ? "?force_all=true" : ""}`,
      { method: "POST" }
    ),
  getJob: (jobId: string) => request<{ job: SyncJob }>(`/api/emails/jobs/${jobId}`),
  getLatestJob: () => request<{ job: SyncJob | null }>("/api/emails/jobs/latest"),

  // Legacy blocking endpoints
  syncAndAnalyze: (payload?: { account_id?: number | null; days?: number; retry_failed?: boolean }) =>
    request<SyncReport>("/api/emails/sync", { method: "POST", body: JSON.stringify(payload || {}) }),
};
