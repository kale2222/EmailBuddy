import type {
  Account,
  AgentCitation,
  AgentMessage,
  AgentSession,
  AppSettings,
  Briefing,
  BriefingScope,
  EmailCategory,
  EmailItem,
  FeedbackSummary,
  FocusRadar,
  ImapPreset,
  LocalActionProposal,
  MaterialCategory,
  PendingNotificationItem,
  PersonalMaterial,
  PrepCard,
  ProfileBootstrapResult,
  ProfileCard,
  ProfileCardStatus,
  ProfileCardType,
  ProfileCardsResponse,
  ReplyDraft,
  RuleItem,
  RuleSuggestion,
  RuleType,
  StyleDNA,
  StyleProfileResponse,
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
    user_profile_name?: string;
    user_profile_affiliation?: string;
    user_profile_signature?: string;
    embedding_base_url?: string;
    embedding_api_key?: string;
    embedding_model?: string;
    embedding_use_local?: boolean;
  }) => request<AppSettings>("/api/settings", { method: "PUT", body: JSON.stringify(payload) }),
  testEmbedding: (payload: {
    embedding_base_url: string;
    embedding_api_key?: string;
    embedding_model: string;
  }) =>
    request<{ ok: boolean; message: string }>("/api/settings/test-embedding", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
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
    only_snoozed?: boolean;
  }) => {
    const q = new URLSearchParams();
    if (params?.account_id) q.set("account_id", String(params.account_id));
    if (params?.days) q.set("days", String(params.days));
    if (params?.q && params.q.trim()) q.set("q", params.q.trim());
    if (params?.group_threads === false) q.set("group_threads", "false");
    if (params?.hide_handled) q.set("hide_handled", "true");
    if (params?.only_starred) q.set("only_starred", "true");
    if (params?.only_snoozed) q.set("only_snoozed", "true");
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
  getEmailCalendarUrl: (id: number) => `/api/emails/${id}/calendar.ics`,
  updateEmailState: (
    id: number,
    payload: {
      is_handled?: boolean;
      is_starred?: boolean;
      snoozed_until?: string | null;
      clear_snooze?: boolean;
    }
  ) =>
    request<{
      ok: boolean;
      is_handled: boolean;
      is_starred: boolean;
      snoozed_until?: string | null;
    }>(`/api/emails/${id}/state`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  batchUpdateEmailState: (emailIds: number[], isHandled: boolean) =>
    request<{ ok: boolean; updated: number }>("/api/emails/batch-state", {
      method: "POST",
      body: JSON.stringify({ email_ids: emailIds, is_handled: isHandled }),
    }),
  correctCategory: (id: number, category: EmailCategory, note: string = "") =>
    request<{
      ok: boolean;
      category: EmailCategory;
      original_category: string | null;
      feedback_id: number | null;
      rule_suggestion?: RuleSuggestion | null;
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

  // v2.0 Conversational Email Agent
  listAgentSessions: (includeEmailBound = true) =>
    request<{ sessions: AgentSession[] }>(
      `/api/agent/sessions?include_email_bound=${includeEmailBound ? "true" : "false"}`
    ),
  createAgentSession: (payload?: { title?: string; email_id?: number | null }) =>
    request<{ session: AgentSession; messages: AgentMessage[] }>("/api/agent/sessions", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  getAgentSession: (sessionId: number) =>
    request<{ session: AgentSession; messages: AgentMessage[] }>(`/api/agent/sessions/${sessionId}`),
  getEmailAgentSession: (emailId: number) =>
    request<{ session: AgentSession; messages: AgentMessage[] }>(
      `/api/agent/sessions/by-email/${emailId}`
    ),
  deleteAgentSession: (sessionId: number) =>
    request<{ ok: boolean }>(`/api/agent/sessions/${sessionId}`, { method: "DELETE" }),
  confirmAgentAction: (messageId: number) =>
    request<{
      ok: boolean;
      status: "applied";
      summary: string;
      action_proposal: LocalActionProposal;
    }>(`/api/agent/actions/${messageId}/confirm`, { method: "POST" }),
  dismissAgentAction: (messageId: number) =>
    request<{
      ok: boolean;
      status: "dismissed";
      action_proposal: LocalActionProposal;
    }>(`/api/agent/actions/${messageId}/dismiss`, { method: "POST" }),

  // v2.2 Ghostwriter Style Learning
  getStyleProfile: () => request<StyleProfileResponse>("/api/style"),
  syncStyleProfile: (limit = 80) =>
    request<{ synced_count: number; sent_count: number; style_dna: StyleDNA | null }>(
      "/api/style/sync",
      {
        method: "POST",
        body: JSON.stringify({ limit }),
      }
    ),
  updateStyleDNA: (payload: {
    zh_tone?: string;
    en_tone?: string;
    greetings?: string[];
    sign_offs?: string[];
    habits?: string[];
  }) =>
    request<{ style_dna: StyleDNA }>("/api/style", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  // v3.0a Pre-Meeting / Pre-Event Prep Cards
  listPrepCards: (windowHours = 48, refresh = false) =>
    request<{ cards: PrepCard[] }>(
      `/api/prep-cards?window_hours=${windowHours}&refresh=${refresh ? "true" : "false"}`
    ),
  dismissPrepCard: (emailId: number) =>
    request<{ ok: boolean }>(`/api/prep-cards/${emailId}/dismiss`, { method: "POST" }),

  // v2.1 Cora-inspired Email Profile Bootstrap
  listProfileCards: () => request<ProfileCardsResponse>("/api/profile/cards"),
  bootstrapProfile: (maxEmails = 200, includeRemoteHistory = true) =>
    request<ProfileBootstrapResult>("/api/profile/bootstrap", {
      method: "POST",
      body: JSON.stringify({
        max_emails: maxEmails,
        include_remote_history: includeRemoteHistory,
      }),
    }),
  createProfileCard: (payload: {
    card_type: ProfileCardType;
    title: string;
    description: string;
    triage_directive: string;
    evidence_domains?: string[];
  }) =>
    request<{ card: ProfileCard; readiness: ProfileCardsResponse["readiness"] }>(
      "/api/profile/cards",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  updateProfileCard: (
    cardId: number,
    payload: {
      card_type?: ProfileCardType;
      title?: string;
      description?: string;
      triage_directive?: string;
      evidence_domains?: string[];
      status?: ProfileCardStatus;
      apply_block_rules?: boolean;
    }
  ) =>
    request<{
      card: ProfileCard;
      added_block_rules: RuleItem[];
      readiness: ProfileCardsResponse["readiness"];
    }>(`/api/profile/cards/${cardId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteProfileCard: (cardId: number) =>
    request<{ deleted: boolean; readiness: ProfileCardsResponse["readiness"] }>(
      `/api/profile/cards/${cardId}`,
      { method: "DELETE" }
    ),

  // v2.1 Focus Radars
  listRadars: (includeArchived = true) =>
    request<{ radars: FocusRadar[] }>(`/api/radars?include_archived=${includeArchived ? "true" : "false"}`),
  createRadar: (payload: {
    name: string;
    description?: string;
    keywords: string[];
    duration_days?: number;
  }) =>
    request<{ radar: FocusRadar }>("/api/radars", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  renewRadar: (radarId: number, extraDays = 30) =>
    request<{ radar: FocusRadar }>(`/api/radars/${radarId}/renew`, {
      method: "POST",
      body: JSON.stringify({ extra_days: extraDays }),
    }),
  archiveRadar: (radarId: number) =>
    request<{ radar: FocusRadar }>(`/api/radars/${radarId}/archive`, {
      method: "POST",
    }),
  deleteRadar: (radarId: number) =>
    request<{ ok: boolean }>(`/api/radars/${radarId}`, { method: "DELETE" }),
  getRadarTimeline: (radarId: number, days?: number | null) => {
    const q = days ? `?days=${days}` : "";
    return request<{ radar: FocusRadar; emails: EmailItem[]; total: number }>(
      `/api/radars/${radarId}/timeline${q}`
    );
  },

  // v2.1 Personal Text Materials
  listMaterials: (category?: MaterialCategory) => {
    const q = category ? `?category=${encodeURIComponent(category)}` : "";
    return request<{ materials: PersonalMaterial[] }>(`/api/materials${q}`);
  },
  createMaterial: (payload: { category: MaterialCategory; title: string; content: string }) =>
    request<{ material: PersonalMaterial }>("/api/materials", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateMaterial: (
    materialId: number,
    payload: { category?: MaterialCategory; title?: string; content?: string }
  ) =>
    request<{ material: PersonalMaterial }>(`/api/materials/${materialId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteMaterial: (materialId: number) =>
    request<{ ok: boolean }>(`/api/materials/${materialId}`, { method: "DELETE" }),
};

export interface AgentStreamCallbacks {
  onSession?: (data: { session_id: number; title: string; email_id: number | null }) => void;
  onStatus?: (text: string) => void;
  onDelta?: (text: string) => void;
  onDraft?: (draft: ReplyDraft) => void;
  onActionProposal?: (proposal: LocalActionProposal) => void;
  onCitations?: (items: AgentCitation[]) => void;
  onDone?: (data: {
    message_id: number;
    session_id: number;
    content: string;
    citations: AgentCitation[];
    draft: ReplyDraft | null;
    action_proposal?: LocalActionProposal | null;
    latency_ms: number;
  }) => void;
  onError?: (message: string) => void;
}

export async function streamAgentChat(
  payload: { message: string; session_id?: number | null; email_id?: number | null },
  callbacks: AgentStreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch("/api/agent/chat/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok || !res.body) {
    const errBody = await res.json().catch(() => ({}));
    callbacks.onError?.(errBody.detail || `对话请求失败 (${res.status})`);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const dispatch = (eventName: string, rawData: string) => {
    if (!rawData) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return;
    }
    if (eventName === "session") {
      callbacks.onSession?.(parsed as { session_id: number; title: string; email_id: number | null });
    } else if (eventName === "status") {
      callbacks.onStatus?.(String(parsed.text || ""));
    } else if (eventName === "delta") {
      callbacks.onDelta?.(String(parsed.text || ""));
    } else if (eventName === "draft") {
      callbacks.onDraft?.(parsed as unknown as ReplyDraft);
    } else if (eventName === "action_proposal") {
      callbacks.onActionProposal?.(parsed as unknown as LocalActionProposal);
    } else if (eventName === "citations") {
      callbacks.onCitations?.((parsed.items as AgentCitation[]) || []);
    } else if (eventName === "done") {
      callbacks.onDone?.(
        parsed as {
          message_id: number;
          session_id: number;
          content: string;
          citations: AgentCitation[];
          draft: ReplyDraft | null;
          action_proposal?: LocalActionProposal | null;
          latency_ms: number;
        }
      );
    } else if (eventName === "error") {
      callbacks.onError?.(String(parsed.message || "发生未知错误"));
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx: number;
    while ((sepIdx = buffer.indexOf("\n\n")) !== -1) {
      const chunk = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);
      let eventName = "message";
      const dataLines: string[] = [];
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length > 0) {
        dispatch(eventName, dataLines.join("\n"));
      }
    }
  }
}
