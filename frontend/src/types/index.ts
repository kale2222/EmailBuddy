export type EmailCategory = "action_required" | "event_opportunity" | "fyi" | "noise";
export type NoiseType = "otp" | "promo" | "subscription" | "system";
export type EventSubtype = "student_activity" | "career_competition" | "academic_lecture";
export type RuleType = "vip" | "block";
export type BriefingScope = "today" | "week";
export type TimeWindow = 1 | 7 | null;

export interface EmailAnalysis {
  category: EmailCategory;
  summary: string;
  reason: string;
  event_time: string | null;
  event_end_at: string | null;
  event_location: string | null;
  triage_source?: string;
  noise_type?: NoiseType | null;
  event_subtype?: EventSubtype | null;
  relevance_score?: number;
  tags: string[];
  model_used: string;
}

export interface RuleItem {
  id: number;
  rule_type: RuleType;
  match_value: string;
  note: string;
  created_at: string;
}

export interface TriageStats {
  total_analyzed: number;
  llm_count: number;
  rule_intercepted_count: number;
  manual_count: number;
  interception_rate_pct: number;
  rule_breakdown: Record<string, number>;
  noise_clusters: Record<string, number>;
  total_llm_tokens: number;
  avg_tokens_per_llm_email: number;
  estimated_saved_tokens: number;
  estimated_cost_rmb: number;
  estimated_saved_rmb: number;
}

export interface ThreadHistoryItem {
  id: number;
  subject: string;
  sender_name: string;
  sender_email: string;
  received_at: string;
  snippet: string;
  body_text: string;
  body_html?: string;
}

export interface EmailItem {
  id: number;
  account_id: number;
  account_name: string;
  account_email: string;
  subject: string;
  sender_name: string;
  sender_email: string;
  received_at: string;
  snippet: string;
  is_handled: boolean;
  is_starred: boolean;
  snoozed_until?: string | null;
  has_attachments?: boolean;
  thread_key?: string;
  thread_count?: number;
  thread_history?: ThreadHistoryItem[];
  analysis_status: "pending" | "done" | "failed";
  analysis_error: string | null;
  analysis: EmailAnalysis | null;
  body_text?: string;
  body_html?: string;
}

export interface Account {
  id: number;
  name: string;
  email: string;
  provider_type: string;
  imap_host: string;
  imap_port: number;
  use_ssl: boolean;
  enabled: boolean;
  email_count?: number;
  last_sync_at: string | null;
  created_at: string;
}

export interface ImapPreset {
  id: string;
  label: string;
  imap_host: string;
  imap_port: number;
  use_ssl: boolean;
  portal_url?: string;
  hint: string;
  steps?: string[];
  troubleshoot?: string;
}

export interface PendingNotificationItem {
  id: number;
  subject: string;
  sender_name: string;
  received_at: string;
  account_name: string;
  summary: string;
  event_time: string | null;
}

export interface AppSettings {
  ai_base_url: string;
  ai_model: string;
  has_api_key: boolean;
  embedding_base_url?: string;
  embedding_model?: string;
  has_embedding_api_key?: boolean;
  embedding_use_local?: boolean;
  user_preference_prompt: string;
  sync_days: number;
  auto_sync_interval_minutes: number;
  fold_lectures?: boolean;
  user_profile_name?: string;
  user_profile_affiliation?: string;
  user_profile_signature?: string;
}

export type DraftTone = "formal" | "concise" | "english";

export interface ReplyDraft {
  to_email: string;
  to_name: string;
  subject: string;
  body: string;
  tone: DraftTone;
  reply_to_email_id?: number | null;
}

export interface AgentCitation {
  email_id: number;
  account_name: string;
  subject: string;
  sender_name?: string;
  received_at?: string;
}

export interface AgentSession {
  id: number;
  title: string;
  email_id: number | null;
  rolling_summary?: string;
  message_count?: number;
  created_at: string;
  updated_at: string;
}

export type ActionProposalType =
  | "add_vip_rule"
  | "add_block_rule"
  | "create_focus_radar"
  | "add_profile_card";

export type ActionProposalStatus = "pending" | "applied" | "dismissed";

export interface LocalActionProposal {
  action_type: ActionProposalType;
  title: string;
  description: string;
  payload: Record<string, unknown>;
  status: ActionProposalStatus;
}

export interface AgentMessage {
  id: number;
  session_id: number;
  role: "user" | "assistant";
  content: string;
  citations: AgentCitation[];
  draft: ReplyDraft | null;
  action_proposal?: LocalActionProposal | null;
  latency_ms?: number;
  created_at: string;
}

export interface RuleSuggestion {
  rule_type: RuleType;
  match_value: string;
  count: number;
  reason: string;
}

export interface StyleDNA {
  zh_tone: string;
  en_tone: string;
  greetings: string[];
  sign_offs: string[];
  habits: string[];
  sample_count: number;
  updated_at?: string;
}

export interface SentStyleSample {
  id: number;
  to_emails: string;
  subject: string;
  body_clean: string;
  language: string;
  sent_at: string;
}

export interface StyleProfileResponse {
  style_dna: StyleDNA | null;
  sent_count: number;
  recent_samples: SentStyleSample[];
}

export interface PrepCard {
  email_id: number;
  account_name: string;
  sender_name: string;
  subject: string;
  event_title: string;
  event_time: string | null;
  event_end_at: string | null;
  location: string | null;
  meeting_url: string | null;
  meeting_platform: string | null;
  meeting_code: string | null;
  checklist: string[];
  context_summary: string;
  related_count: number;
  has_attachments: boolean;
  generated_at: string;
}

export interface BriefingHighlight {
  email_id: number;
  text: string;
  account_name: string;
  subject?: string;
}

export interface BriefingEvent {
  email_id: number;
  title: string;
  time: string;
  location: string | null;
  account_name: string;
  subject?: string;
}

export interface BriefingDeadline {
  email_id: number;
  title: string;
  deadline: string;
  account_name: string;
  subject?: string;
}

export interface Briefing {
  id: number;
  scope: BriefingScope;
  account_scope: string;
  headline: string;
  highlights: BriefingHighlight[];
  upcoming_events: BriefingEvent[];
  upcoming_deadlines: BriefingDeadline[];
  source_email_count: number;
  model_used: string;
  generated_at: string;
}

export interface FeedbackSummary {
  total_corrections: number;
  confusion_pairs: Array<{ from_cat: string; to_cat: string; cnt: number }>;
  recent: Array<{
    id: number;
    email_id: number;
    original_category: string | null;
    corrected_category: string;
    prompt_version: string;
    created_at: string;
    subject: string;
    account_name: string;
  }>;
}

export interface SyncReport {
  accounts?: Array<{
    account_id: number;
    account_name: string;
    fetched: number;
    inserted: number;
    error: string | null;
  }>;
  total_inserted?: number;
  analyzed_ok: number;
  analyzed_failed: number;
  ai_skipped_reason: string | null;
}

export interface SyncJob {
  id: string;
  job_type: "sync" | "reanalyze";
  status: "queued" | "running" | "completed" | "failed";
  phase: "starting" | "syncing" | "analyzing" | "done" | "failed";
  account_id: number | null;
  total_accounts: number;
  completed_accounts: number;
  current_account_name: string;
  total_inserted: number;
  total_to_analyze: number;
  analyzed_ok: number;
  analyzed_failed: number;
  ai_skipped_reason: string | null;
  result: SyncReport | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

export type ProfileCardType =
  | "identity_focus"
  | "important_circles"
  | "priority_signals"
  | "noise_patterns";

export type ProfileCardStatus = "pending" | "confirmed" | "rejected";

export interface ProfileCard {
  id: number;
  card_type: ProfileCardType;
  title: string;
  description: string;
  evidence_domains: string[];
  triage_directive: string;
  status: ProfileCardStatus;
  source: "inferred" | "manual" | "feedback";
  created_at: string;
  updated_at: string;
}

export interface ProfileBootstrapReadiness {
  total_emails: number;
  min_emails_required: number;
  can_bootstrap: boolean;
  pending_count: number;
  confirmed_count: number;
  rejected_count: number;
  last_bootstrap_at: string | null;
  new_emails_since_bootstrap: number;
  new_feedback_since_bootstrap: number;
  suggest_refresh: boolean;
}

export interface ProfileCardsResponse {
  pending: ProfileCard[];
  confirmed: ProfileCard[];
  rejected: ProfileCard[];
  readiness: ProfileBootstrapReadiness;
  compiled_preference: string;
}

export interface ProfileBootstrapResult {
  created_cards: ProfileCard[];
  sampled_emails: number;
  remote_fetched?: number;
  date_span?: string;
  total_emails: number;
  skipped_reason: string | null;
  usage: Record<string, number>;
  latency_ms: number;
  readiness: ProfileBootstrapReadiness;
}

export interface FocusRadar {
  id: number;
  name: string;
  description: string;
  keywords: string[];
  status: "active" | "archived";
  expires_at: string;
  days_remaining: number;
  is_expired: boolean;
  is_expiring_soon: boolean;
  matched_count: number;
  created_at: string;
  updated_at: string;
}

export type MaterialCategory = "bio" | "highlight" | "resume" | "template";

export interface PersonalMaterial {
  id: number;
  category: MaterialCategory;
  title: string;
  content: string;
  created_at: string;
  updated_at: string;
}
