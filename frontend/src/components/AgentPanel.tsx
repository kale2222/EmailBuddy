import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowUp,
  ArrowUpRight,
  History,
  Mail,
  MessageSquareText,
  SquarePen,
  Trash2,
} from "lucide-react";
import { api, streamAgentChat } from "../api/client";
import type {
  AgentCitation,
  AgentMessage,
  AgentSession,
  DraftTone,
  EmailItem,
  LocalActionProposal,
  ReplyDraft,
} from "../types";
import { ActionProposalCard } from "./ActionProposalCard";
import { DraftCard } from "./DraftCard";

export interface AgentPanelProps {
  active: boolean;
  contextEmail: EmailItem | null;
  pendingPrompt: string | null;
  onConsumePendingPrompt: () => void;
  onClearContextEmail: () => void;
  onOpenEmailId: (emailId: number) => void;
}

const GLOBAL_SUGGESTIONS = [
  "这周有哪些重要的待办、会议或截止时间？",
  "帮我查一下最近和某位联系人或某个主题的往返邮件",
  "把常发推广邮件的发件人屏蔽掉，或帮我开启一个专题追踪",
  "结合我平时的写作风格，帮我起草一封跟进邮件",
];

const EMAIL_SUGGESTIONS = [
  "这封邮件的核心要点和需要我做的事是什么？",
  "帮我拟一封正式礼貌的回复草稿",
  "查一下这周我有没有和它时间冲突的安排",
  "帮我查一下以前和对方有没有相关往返邮件",
];

const EMAIL_ATTACHMENT_SUGGESTION = "帮我提炼这封邮件和附件里的核心信息";

const TONE_LABEL: Record<DraftTone, string> = {
  formal: "正式礼貌",
  concise: "简短直接",
  english: "英文",
};

function stripInlineCitationTag(text: string): string {
  return text.replace(/\s*\[#\d*\]?/g, "");
}

function renderInlineBold(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
      <strong key={idx} className="font-semibold text-ink-secondary">
        {part.slice(2, -2)}
      </strong>
    ) : (
      <span key={idx}>{part}</span>
    )
  );
}

function FormattedProse({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <div className="space-y-1.5 text-[13.5px] leading-[1.75] text-ink-secondary">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={idx} className="h-1" />;
        if (/^#{1,3}\s+/.test(trimmed)) {
          return (
            <div key={idx} className="pt-1 font-semibold text-ink-secondary">
              {renderInlineBold(trimmed.replace(/^#{1,3}\s+/, ""))}
            </div>
          );
        }
        if (/^[-•*]\s+/.test(trimmed)) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent/60" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                {renderInlineBold(trimmed.replace(/^[-•*]\s+/, ""))}
              </div>
            </div>
          );
        }
        return <p key={idx}>{renderInlineBold(trimmed)}</p>;
      })}
    </div>
  );
}

export function AgentPanel({
  active,
  contextEmail,
  pendingPrompt,
  onConsumePendingPrompt,
  onClearContextEmail,
  onOpenEmailId,
}: AgentPanelProps) {
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [activeSession, setActiveSession] = useState<AgentSession | null>(null);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);

  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [statusText, setStatusText] = useState<string>("");
  const [streamContent, setStreamContent] = useState("");
  const [streamDraft, setStreamDraft] = useState<ReplyDraft | null>(null);
  const [streamProposal, setStreamProposal] = useState<LocalActionProposal | null>(null);
  const [streamCitations, setStreamCitations] = useState<AgentCitation[]>([]);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);

  const queryClient = useQueryClient();

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const historyBtnRef = useRef<HTMLButtonElement | null>(null);
  const historyMenuRef = useRef<HTMLDivElement | null>(null);
  const loadedContextKeyRef = useRef<string | null>(null);
  const skipNextLoadRef = useRef(false);
  const pendingTimerRef = useRef<number | null>(null);

  // Abort any in-flight stream & clear pending timer on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
      }
    };
  }, []);

  // Close history dropdown on click-outside or Escape
  useEffect(() => {
    if (!historyOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      const t = ev.target as Node;
      if (historyMenuRef.current?.contains(t) || historyBtnRef.current?.contains(t)) return;
      setHistoryOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        setHistoryOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [historyOpen]);

  const refreshSessions = useCallback(async () => {
    try {
      const res = await api.listAgentSessions(true);
      setSessions(res.sessions);
    } catch {
      // Ignore silent list failures
    }
  }, []);

  // Load appropriate session only when context actually changes (preserves active stream & unsent input across tab switches)
  useEffect(() => {
    if (!active) return;
    const contextKey = contextEmail ? `email:${contextEmail.id}` : "global";
    const timer = window.setTimeout(() => inputRef.current?.focus(), 140);

    if (skipNextLoadRef.current) {
      skipNextLoadRef.current = false;
      loadedContextKeyRef.current = contextKey;
      return () => window.clearTimeout(timer);
    }

    if (loadedContextKeyRef.current === contextKey) {
      return () => window.clearTimeout(timer);
    }

    let cancelled = false;
    loadedContextKeyRef.current = contextKey;

    async function load() {
      setErrorText(null);
      setHistoryOpen(false);
      await refreshSessions();

      if (contextEmail) {
        try {
          const res = await api.getEmailAgentSession(contextEmail.id);
          if (!cancelled) {
            setActiveSession(res.session);
            setMessages(res.messages);
          }
        } catch {
          if (!cancelled) {
            setActiveSession(null);
            setMessages([]);
          }
        }
      } else {
        try {
          const res = await api.listAgentSessions(false);
          if (cancelled) return;
          const latest = res.sessions[0];
          if (latest) {
            const detail = await api.getAgentSession(latest.id);
            if (!cancelled) {
              setActiveSession(detail.session);
              setMessages(detail.messages);
            }
          } else {
            setActiveSession(null);
            setMessages([]);
          }
        } catch {
          if (!cancelled) {
            setActiveSession(null);
            setMessages([]);
          }
        }
      }
    }

    load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [active, contextEmail?.id, refreshSessions]);

  // Auto-scroll to bottom on new messages or streaming text
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length, streamContent, statusText, streamDraft, streamProposal]);

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || streaming) return;

      setInput("");
      setErrorText(null);
      setLastFailedPrompt(null);
      setStreaming(true);
      setStatusText("正在思考…");
      setStreamContent("");
      setStreamDraft(null);
      setStreamProposal(null);
      setStreamCitations([]);

      const tempId = -Date.now();
      const tempUserMsg: AgentMessage = {
        id: tempId,
        session_id: activeSession?.id ?? 0,
        role: "user",
        content: text,
        citations: [],
        draft: null,
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, tempUserMsg]);

      const controller = new AbortController();
      abortRef.current = controller;

      let resolvedSessionId = activeSession?.id ?? null;

      try {
        await streamAgentChat(
          {
            message: text,
            session_id: resolvedSessionId,
            email_id: contextEmail?.id ?? activeSession?.email_id ?? null,
          },
          {
            onSession: (s) => {
              resolvedSessionId = s.session_id;
              setActiveSession((prev) =>
                prev && prev.id === s.session_id
                  ? { ...prev, title: s.title }
                  : {
                      id: s.session_id,
                      title: s.title,
                      email_id: s.email_id,
                      created_at: new Date().toISOString(),
                      updated_at: new Date().toISOString(),
                    }
              );
            },
            onStatus: (st) => setStatusText(st),
            onDelta: (chunk) => {
              setStatusText("");
              setStreamContent((prev) => prev + chunk);
            },
            onDraft: (d) => setStreamDraft(d),
            onActionProposal: (p) => setStreamProposal(p),
            onCitations: (items) => setStreamCitations(items),
            onDone: (done) => {
              const assistantMsg: AgentMessage = {
                id: done.message_id,
                session_id: done.session_id,
                role: "assistant",
                content: done.content,
                citations: done.citations || [],
                draft: done.draft || null,
                action_proposal: done.action_proposal || null,
                latency_ms: done.latency_ms,
                created_at: new Date().toISOString(),
              };
              setMessages((prev) => [...prev, assistantMsg]);
              setStreamContent("");
              setStreamDraft(null);
              setStreamProposal(null);
              setStreamCitations([]);
              setStatusText("");
              refreshSessions();
            },
            onError: (msg) => {
              setMessages((prev) => prev.filter((m) => m.id !== tempId));
              setErrorText(msg);
              setLastFailedPrompt(text);
              setStatusText("");
              setStreamProposal(null);
            },
          },
          controller.signal
        );
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setMessages((prev) => prev.filter((m) => m.id !== tempId));
          setErrorText((err as Error).message || "网络连接中断，请重试");
          setLastFailedPrompt(text);
        }
        setStreamProposal(null);
      } finally {
        setStreaming(false);
        setStatusText("");
        abortRef.current = null;
      }
    },
    [streaming, activeSession, contextEmail, refreshSessions]
  );

  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;

  // Trigger pending quick prompt without cancelling timer when parent clears pendingPrompt
  useEffect(() => {
    if (!active || !pendingPrompt || streaming) return;
    const promptToSend = pendingPrompt;
    onConsumePendingPrompt();
    if (pendingTimerRef.current !== null) {
      window.clearTimeout(pendingTimerRef.current);
    }
    pendingTimerRef.current = window.setTimeout(() => {
      pendingTimerRef.current = null;
      sendMessageRef.current(promptToSend);
    }, 200);
  }, [active, pendingPrompt, streaming, onConsumePendingPrompt]);

  async function handleNewGlobalChat() {
    abortRef.current?.abort();
    skipNextLoadRef.current = true;
    loadedContextKeyRef.current = "global";
    onClearContextEmail();
    setHistoryOpen(false);
    setErrorText(null);
    setStreamContent("");
    setStreamDraft(null);
    setStreamProposal(null);
    setStreamCitations([]);
    try {
      const res = await api.createAgentSession({ title: "新对话", email_id: null });
      setActiveSession(res.session);
      setMessages([]);
      await refreshSessions();
    } catch {
      setActiveSession(null);
      setMessages([]);
    }
    inputRef.current?.focus();
  }

  async function handleSelectHistorySession(session: AgentSession) {
    abortRef.current?.abort();
    setHistoryOpen(false);
    setErrorText(null);
    if (!session.email_id) {
      skipNextLoadRef.current = true;
      loadedContextKeyRef.current = "global";
      onClearContextEmail();
    }
    try {
      const detail = await api.getAgentSession(session.id);
      setActiveSession(detail.session);
      setMessages(detail.messages);
    } catch (err) {
      setErrorText((err as Error).message);
    }
  }

  async function handleDeleteSession(e: React.MouseEvent, sessionId: number) {
    e.stopPropagation();
    try {
      await api.deleteAgentSession(sessionId);
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      if (activeSession?.id === sessionId) {
        setActiveSession(null);
        setMessages([]);
      }
    } catch {
      // Ignore
    }
  }

  function handleChangeDraftTone(tone: DraftTone) {
    sendMessage(`请把刚才那封草稿调整为「${TONE_LABEL[tone]}」语气，保持核心意思不变。`);
  }

  const handleConfirmAction = useCallback(
    async (messageId: number) => {
      const res = await api.confirmAgentAction(messageId);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId ? { ...m, action_proposal: res.action_proposal } : m
        )
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["emails"] }),
        queryClient.invalidateQueries({ queryKey: ["rules"] }),
        queryClient.invalidateQueries({ queryKey: ["radars"] }),
        queryClient.invalidateQueries({ queryKey: ["briefing"] }),
        queryClient.invalidateQueries({ queryKey: ["prepCards"] }),
      ]);
    },
    [queryClient]
  );

  const handleDismissAction = useCallback(async (messageId: number) => {
    const res = await api.dismissAgentAction(messageId);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId ? { ...m, action_proposal: res.action_proposal } : m
      )
    );
  }, []);

  const isEmailBound = Boolean(contextEmail || activeSession?.email_id);
  const suggestions = isEmailBound
    ? contextEmail?.has_attachments
      ? [EMAIL_ATTACHMENT_SUGGESTION, ...EMAIL_SUGGESTIONS]
      : EMAIL_SUGGESTIONS
    : GLOBAL_SUGGESTIONS;

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
        {/* Compact Sub-header */}
        <div className="relative flex items-center justify-between border-b border-hairline-soft bg-canvas px-4 py-2">
          <div className="flex min-w-0 items-center gap-2 text-[12px] font-medium text-ink-muted">
            <MessageSquareText className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span className="truncate">{activeSession?.title || "问伙伴"}</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              ref={historyBtnRef}
              type="button"
              onClick={() => {
                setHistoryOpen((v) => !v);
                if (!historyOpen) refreshSessions();
              }}
              aria-label="历史对话"
              aria-expanded={historyOpen}
              aria-haspopup="menu"
              title="历史对话"
              className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[12px] text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 ${historyOpen ? "bg-hover text-ink" : ""}`}
            >
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              历史
            </button>
            <button
              type="button"
              onClick={handleNewGlobalChat}
              aria-label="新建对话"
              title="新建全局对话"
              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[12px] text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
            >
              <SquarePen className="h-3.5 w-3.5" aria-hidden="true" />
              新建对话
            </button>
          </div>

          {/* History Dropdown */}
          {historyOpen && (
            <div
              ref={historyMenuRef}
              className="absolute top-full right-4 left-4 z-20 mt-1 max-h-72 overflow-y-auto rounded-lg border border-hairline bg-canvas p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.09)]"
            >
              <div className="flex items-center justify-between px-2.5 py-1.5 text-[11px] font-medium text-ink-faint">
                <span>近期对话记录</span>
                <span className="tabular-nums">{sessions.length} 条</span>
              </div>
              {sessions.length === 0 ? (
                <div className="px-3 py-5 text-center text-xs text-ink-faint">暂无历史对话</div>
              ) : (
                <div className="space-y-0.5">
                  {sessions.map((s) => {
                    const isCurrent = activeSession?.id === s.id;
                    return (
                      <div
                        key={s.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => handleSelectHistorySession(s)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            handleSelectHistorySession(s);
                          }
                        }}
                        className={`group flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors ${
                          isCurrent
                            ? "bg-hover font-medium text-ink-secondary"
                            : "text-ink-secondary hover:bg-sidebar"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          {s.email_id ? (
                            <Mail className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                          ) : (
                            <MessageSquareText
                              className="h-3.5 w-3.5 shrink-0 text-ink-faint"
                              aria-hidden="true"
                            />
                          )}
                          <span className="truncate">{s.title}</span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => handleDeleteSession(e, s.id)}
                          aria-label="删除对话"
                          className="shrink-0 cursor-pointer rounded p-1 text-ink-faint opacity-0 transition-opacity hover:bg-hover hover:text-urgent group-hover:opacity-100 focus-visible:opacity-100"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Focused Email Context Strip */}
        {contextEmail && (
          <div className="flex items-center justify-between gap-2 border-b border-hairline-soft bg-sidebar px-4 py-2 text-[11.5px] text-ink-muted">
            <div className="flex min-w-0 items-center gap-1.5">
              <Mail className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
              <span className="shrink-0 text-ink-faint">当前邮件：</span>
              <span className="truncate font-medium text-ink-secondary">{contextEmail.subject}</span>
            </div>
            <button
              type="button"
              onClick={handleNewGlobalChat}
              className="shrink-0 cursor-pointer text-[11px] font-medium text-accent hover:underline"
            >
              切回全局
            </button>
          </div>
        )}

        {/* Messages Stream */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-6">
          <div className="mx-auto w-full max-w-[680px]">
          {messages.length === 0 && !streaming ? (
            <div className="pt-4">
              <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-ink-secondary">
                {isEmailBound ? "关于这封邮件，需要我帮你做什么？" : "有什么想找、想理清的邮件？"}
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                {isEmailBound
                  ? "我会结合这封邮件的正文、历史往返和你的日程，帮你提炼重点或拟好体面回复。"
                  : "我会跨所有已接入邮箱查阅真实邮件，帮你找活动、理进度，绝不凭空编造。"}
              </p>

              <div className="mt-5 space-y-2">
                {suggestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => sendMessage(q)}
                    className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-left text-[12.5px] text-ink-secondary transition-colors duration-150 hover:border-ink-faint hover:bg-sidebar active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
                  >
                    <span>{q}</span>
                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-ink-faint" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {messages.map((m) => (
                <div key={m.id} className={m.role === "user" ? "flex justify-end" : ""}>
                  {m.role === "user" ? (
                    <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-hover px-3.5 py-2.5 text-[13.5px] leading-relaxed text-ink-secondary">
                      {m.content}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {m.content && <FormattedProse text={m.content} />}
                      {m.draft && (
                        <DraftCard
                          draft={m.draft}
                          disabled={streaming}
                          onChangeTone={handleChangeDraftTone}
                        />
                      )}
                      {m.action_proposal && (
                        <ActionProposalCard
                          proposal={m.action_proposal}
                          messageId={m.id}
                          onConfirm={handleConfirmAction}
                          onDismiss={handleDismissAction}
                        />
                      )}
                      {m.citations && m.citations.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {m.citations.map((c) => (
                            <button
                              key={c.email_id}
                              type="button"
                              onClick={() => onOpenEmailId(c.email_id)}
                              className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-lg border border-hairline bg-sidebar/80 px-2.5 py-1 text-[11px] text-ink-muted transition-colors hover:border-accent/40 hover:bg-selected hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
                            >
                              <span className="shrink-0 font-medium text-ink-secondary">
                                {c.account_name}
                              </span>
                              <span className="text-ink-faint">·</span>
                              <span className="truncate max-w-[200px]">{c.subject}</span>
                              <ArrowUpRight className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}

              {/* Active Streaming Turn */}
              {streaming && (
                <div className="space-y-2" aria-live="polite">
                  {statusText && (
                    <div className="flex items-center gap-2 text-xs text-ink-muted">
                      <span
                        className="h-2 w-2 animate-pulse rounded-full bg-accent"
                        aria-hidden="true"
                      />
                      <span>{statusText}</span>
                    </div>
                  )}
                  {streamContent && <FormattedProse text={stripInlineCitationTag(streamContent)} />}
                  {streamDraft && (
                    <DraftCard
                      draft={streamDraft}
                      disabled
                      onChangeTone={handleChangeDraftTone}
                    />
                  )}
                  {streamProposal && (
                    <ActionProposalCard
                      proposal={streamProposal}
                      onConfirm={handleConfirmAction}
                      onDismiss={handleDismissAction}
                    />
                  )}
                  {streamCitations.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {streamCitations.map((c) => (
                        <button
                          key={c.email_id}
                          type="button"
                          onClick={() => onOpenEmailId(c.email_id)}
                          className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-lg border border-hairline bg-sidebar/80 px-2.5 py-1 text-[11px] text-ink-muted"
                        >
                          <span className="shrink-0 font-medium text-ink-secondary">{c.account_name}</span>
                          <span className="text-ink-faint">·</span>
                          <span className="truncate max-w-[200px]">{c.subject}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {errorText && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-urgent/30 bg-urgent-soft px-3.5 py-2.5 text-xs text-urgent">
                  <span>{errorText}</span>
                  {lastFailedPrompt && (
                    <button
                      type="button"
                      onClick={() => sendMessage(lastFailedPrompt)}
                      className="shrink-0 cursor-pointer rounded-md border border-urgent/30 bg-canvas px-2.5 py-1 text-[11px] font-medium text-urgent transition-colors hover:bg-urgent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
                    >
                      重试
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          </div>
        </div>

        {/* Input Composer */}
        <div className="border-t border-hairline-soft bg-canvas px-4 py-3">
          <div className="mx-auto w-full max-w-[680px]">
          <div className="flex items-end gap-2 rounded-xl border border-hairline bg-canvas px-3 py-2 transition-colors focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20">
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  sendMessage(input);
                }
              }}
              placeholder={
                isEmailBound
                  ? "问这封邮件的细节，或让我拟一封回复…"
                  : "问我任何关于你邮箱的事，比如“这周有什么好玩的活动？”…"
              }
              className="max-h-28 flex-1 resize-none bg-transparent text-[13px] leading-relaxed text-ink-secondary placeholder:text-ink-faint focus:outline-none"
            />
            <button
              type="button"
              disabled={streaming || !input.trim()}
              onClick={() => sendMessage(input)}
              aria-label="发送消息"
              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-accent text-canvas transition-colors duration-150 hover:bg-accent-hover active:scale-[0.96] disabled:cursor-not-allowed disabled:bg-hover disabled:text-ink-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
            >
              <ArrowUp className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="mt-1.5 flex items-center justify-between px-1 text-[11px] text-ink-faint">
            <span>仅本地只读查阅 · 草稿需您亲自确认发送</span>
            <span>Enter 发送 · Shift+Enter 换行</span>
          </div>
          </div>
        </div>
    </div>
  );
}
