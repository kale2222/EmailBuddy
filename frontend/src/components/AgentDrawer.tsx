import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  History,
  Mail,
  MessageSquareText,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import { api, streamAgentChat } from "../api/client";
import type {
  AgentCitation,
  AgentMessage,
  AgentSession,
  DraftTone,
  EmailItem,
  ReplyDraft,
} from "../types";
import { DraftCard } from "./DraftCard";
import { Button } from "./ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "./ui/sheet";

interface AgentDrawerProps {
  open: boolean;
  contextEmail: EmailItem | null;
  pendingPrompt: string | null;
  onConsumePendingPrompt: () => void;
  onClearContextEmail: () => void;
  onClose: () => void;
  onOpenEmailId: (emailId: number) => void;
}

const GLOBAL_SUGGESTIONS = [
  "帮我看一下这周学校有什么好玩的活动？",
  "我最近的实习、面试和投递进展怎么样？",
  "明后天有哪些需要注意的截止时间或校园通知？",
  "这周有没有和计算机 / AI 相关的讲座？",
];

const EMAIL_SUGGESTIONS = [
  "这封邮件的核心要点和需要我做的事是什么？",
  "帮我拟一封正式礼貌的回复草稿",
  "查一下这周我有没有和它时间冲突的活动或面试",
  "帮我查一下以前和对方有没有相关往返邮件",
];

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
      <strong key={idx} className="font-semibold text-[#1D1D1F]">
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
    <div className="space-y-1.5 text-[13.5px] leading-[1.75] text-[#1D1D1F]">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={idx} className="h-1" />;
        if (/^#{1,3}\s+/.test(trimmed)) {
          return (
            <div key={idx} className="pt-1 font-semibold text-[#1D1D1F]">
              {renderInlineBold(trimmed.replace(/^#{1,3}\s+/, ""))}
            </div>
          );
        }
        if (/^[-•*]\s+/.test(trimmed)) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#0071E3]/60" aria-hidden="true" />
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

export function AgentDrawer({
  open,
  contextEmail,
  pendingPrompt,
  onConsumePendingPrompt,
  onClearContextEmail,
  onClose,
  onOpenEmailId,
}: AgentDrawerProps) {
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [activeSession, setActiveSession] = useState<AgentSession | null>(null);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);

  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [statusText, setStatusText] = useState<string>("");
  const [streamContent, setStreamContent] = useState("");
  const [streamDraft, setStreamDraft] = useState<ReplyDraft | null>(null);
  const [streamCitations, setStreamCitations] = useState<AgentCitation[]>([]);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const refreshSessions = useCallback(async () => {
    try {
      const res = await api.listAgentSessions(true);
      setSessions(res.sessions);
    } catch {
      // Ignore silent list failures
    }
  }, []);

  // Load appropriate session whenever drawer opens or contextEmail changes
  useEffect(() => {
    if (!open) return;
    let cancelled = false;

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
        // Global mode: restore latest global session if we aren't already viewing one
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
    const timer = setTimeout(() => inputRef.current?.focus(), 160);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, contextEmail?.id, refreshSessions]);

  // Auto-scroll to bottom on new messages or streaming text
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length, streamContent, statusText, streamDraft]);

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
            onCitations: (items) => setStreamCitations(items),
            onDone: (done) => {
              const assistantMsg: AgentMessage = {
                id: done.message_id,
                session_id: done.session_id,
                role: "assistant",
                content: done.content,
                citations: done.citations || [],
                draft: done.draft || null,
                latency_ms: done.latency_ms,
                created_at: new Date().toISOString(),
              };
              setMessages((prev) => [...prev, assistantMsg]);
              setStreamContent("");
              setStreamDraft(null);
              setStreamCitations([]);
              setStatusText("");
              refreshSessions();
            },
            onError: (msg) => {
              setMessages((prev) => prev.filter((m) => m.id !== tempId));
              setErrorText(msg);
              setLastFailedPrompt(text);
              setStatusText("");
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
      } finally {
        setStreaming(false);
        setStatusText("");
        abortRef.current = null;
      }
    },
    [streaming, activeSession, contextEmail, refreshSessions]
  );

  // Trigger pending quick prompt if user clicked "帮我拟回复" from EmailDrawer
  useEffect(() => {
    if (!open || !pendingPrompt || streaming) return;
    const promptToSend = pendingPrompt;
    onConsumePendingPrompt();
    // Wait briefly so session load settles first
    const timer = setTimeout(() => {
      sendMessage(promptToSend);
    }, 180);
    return () => clearTimeout(timer);
  }, [open, pendingPrompt, streaming, onConsumePendingPrompt, sendMessage]);

  async function handleNewGlobalChat() {
    abortRef.current?.abort();
    onClearContextEmail();
    setHistoryOpen(false);
    setErrorText(null);
    setStreamContent("");
    setStreamDraft(null);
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

  const isEmailBound = Boolean(contextEmail || activeSession?.email_id);
  const suggestions = isEmailBound ? EMAIL_SUGGESTIONS : GLOBAL_SUGGESTIONS;

  return (
    <Sheet open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <SheetContent className="max-w-[520px] bg-[#FFFFFF]">
        {/* Header */}
        <div className="relative flex items-center justify-between border-b border-black/[0.07] bg-[#F5F6F8] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#EEF5FF] text-[#0071E3]">
              <MessageSquareText className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <SheetTitle className="truncate text-[14px] font-semibold tracking-[-0.015em] text-[#1D1D1F]">
                邮件伙伴
              </SheetTitle>
              <SheetDescription className="sr-only">
                跨邮箱只读问答与回复草稿助手
              </SheetDescription>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                setHistoryOpen((v) => !v);
                if (!historyOpen) refreshSessions();
              }}
              aria-label="历史对话"
              title="历史对话"
              className={historyOpen ? "bg-[#EDEEF1] text-[#1D1D1F]" : ""}
            >
              <History className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={handleNewGlobalChat}
              aria-label="新建对话"
              title="新建全局对话"
            >
              <SquarePen className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭邮件伙伴">
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>

          {/* History Dropdown */}
          {historyOpen && (
            <div className="absolute top-full right-4 left-4 z-20 mt-1.5 max-h-72 overflow-y-auto rounded-xl border border-black/[0.08] bg-white p-1.5 shadow-[0_14px_36px_rgba(0,0,0,0.12)]">
              <div className="flex items-center justify-between px-2.5 py-1.5 text-[11px] font-medium text-[#86868B]">
                <span>近期对话记录</span>
                <span className="tabular-nums">{sessions.length} 条</span>
              </div>
              {sessions.length === 0 ? (
                <div className="px-3 py-5 text-center text-xs text-[#86868B]">暂无历史对话</div>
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
                            ? "bg-[#EDEEF1] font-medium text-[#1D1D1F]"
                            : "text-[#3A3A3C] hover:bg-[#F2F3F6]"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          {s.email_id ? (
                            <Mail className="h-3.5 w-3.5 shrink-0 text-[#0071E3]" aria-hidden="true" />
                          ) : (
                            <MessageSquareText
                              className="h-3.5 w-3.5 shrink-0 text-[#86868B]"
                              aria-hidden="true"
                            />
                          )}
                          <span className="truncate">{s.title}</span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => handleDeleteSession(e, s.id)}
                          aria-label="删除对话"
                          className="shrink-0 cursor-pointer rounded p-1 text-[#86868B] opacity-0 transition-opacity hover:bg-black/[0.06] hover:text-[#D93025] group-hover:opacity-100 focus-visible:opacity-100"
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
          <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] bg-[#F5F6F8]/80 px-5 py-2 text-[11.5px] text-[#515154]">
            <div className="flex min-w-0 items-center gap-1.5">
              <Mail className="h-3.5 w-3.5 shrink-0 text-[#0071E3]" aria-hidden="true" />
              <span className="shrink-0 text-[#86868B]">当前邮件：</span>
              <span className="truncate font-medium text-[#1D1D1F]">{contextEmail.subject}</span>
            </div>
            <button
              type="button"
              onClick={handleNewGlobalChat}
              className="shrink-0 cursor-pointer text-[11px] font-medium text-[#0071E3] hover:underline"
            >
              切回全局
            </button>
          </div>
        )}

        {/* Messages Stream */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 py-5">
          {messages.length === 0 && !streaming ? (
            <div className="pt-4">
              <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-[#1D1D1F]">
                {isEmailBound ? "关于这封邮件，需要我帮你做什么？" : "有什么想找、想理清的邮件？"}
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[#6E6E73]">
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
                    className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-black/[0.08] bg-white px-3.5 py-2.5 text-left text-[12.5px] text-[#1D1D1F] transition-colors duration-150 hover:border-black/[0.15] hover:bg-[#F5F6F8] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/35"
                  >
                    <span>{q}</span>
                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[#86868B]" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {messages.map((m) => (
                <div key={m.id} className={m.role === "user" ? "flex justify-end" : ""}>
                  {m.role === "user" ? (
                    <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-[#EDEEF1] px-3.5 py-2.5 text-[13.5px] leading-relaxed text-[#1D1D1F]">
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
                      {m.citations && m.citations.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {m.citations.map((c) => (
                            <button
                              key={c.email_id}
                              type="button"
                              onClick={() => onOpenEmailId(c.email_id)}
                              className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-lg border border-black/[0.08] bg-[#F5F6F8]/80 px-2.5 py-1 text-[11px] text-[#515154] transition-colors hover:border-[#0071E3]/40 hover:bg-[#EEF5FF] hover:text-[#0071E3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/35"
                            >
                              <span className="shrink-0 font-medium text-[#1D1D1F]">
                                {c.account_name}
                              </span>
                              <span className="text-[#86868B]">·</span>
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
                    <div className="flex items-center gap-2 text-xs text-[#6E6E73]">
                      <span
                        className="h-2 w-2 animate-pulse rounded-full bg-[#0071E3]"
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
                  {streamCitations.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {streamCitations.map((c) => (
                        <button
                          key={c.email_id}
                          type="button"
                          onClick={() => onOpenEmailId(c.email_id)}
                          className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-lg border border-black/[0.08] bg-[#F5F6F8]/80 px-2.5 py-1 text-[11px] text-[#515154]"
                        >
                          <span className="shrink-0 font-medium text-[#1D1D1F]">{c.account_name}</span>
                          <span className="text-[#86868B]">·</span>
                          <span className="truncate max-w-[200px]">{c.subject}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {errorText && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-[#F2C9C4] bg-[#FFF2F1] px-3.5 py-2.5 text-xs text-[#B42318]">
                  <span>{errorText}</span>
                  {lastFailedPrompt && (
                    <button
                      type="button"
                      onClick={() => sendMessage(lastFailedPrompt)}
                      className="shrink-0 cursor-pointer rounded-md border border-[#E6B3AC] bg-white px-2.5 py-1 text-[11px] font-medium text-[#B42318] transition-colors hover:bg-[#FCE8E5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/35"
                    >
                      重试
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Input Composer */}
        <div className="border-t border-black/[0.07] bg-[#F5F6F8] px-4 py-3">
          <div className="flex items-end gap-2 rounded-xl border border-black/[0.08] bg-white px-3 py-2 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors focus-within:border-[#0071E3] focus-within:ring-2 focus-within:ring-[#0071E3]/20">
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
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
              className="max-h-28 flex-1 resize-none bg-transparent text-[13px] leading-relaxed text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none"
            />
            <button
              type="button"
              disabled={streaming || !input.trim()}
              onClick={() => sendMessage(input)}
              aria-label="发送消息"
              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-[#0071E3] text-white transition-colors duration-150 hover:bg-[#0062C4] active:scale-[0.96] disabled:cursor-not-allowed disabled:bg-black/[0.07] disabled:text-[#86868B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/40"
            >
              <ArrowUp className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="mt-1.5 flex items-center justify-between px-1 text-[11px] text-[#86868B]">
            <span>仅本地只读查阅 · 草稿需您亲自确认发送</span>
            <span>Enter 发送 · Shift+Enter 换行</span>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
