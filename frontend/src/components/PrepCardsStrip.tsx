import { useState } from "react";
import {
  CalendarPlus,
  Check,
  Clock,
  Copy,
  MapPin,
  MessageCircle,
  Video,
  X,
} from "lucide-react";
import { api } from "../api/client";
import type { PrepCard } from "../types";
import { Button } from "./ui/button";

export interface PrepCardsStripProps {
  cards: PrepCard[];
  onOpenEmail: (emailId: number) => void;
  onAskAgent: (emailId: number, prompt?: string) => void;
  onDismiss: (emailId: number) => void;
}

const ASK_PREP_PROMPT =
  "帮我整理一下这场活动/会议的关键背景、需要注意的细节和可能要准备的问题";

const LINK_PRIMARY =
  "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[6px] bg-accent px-2.5 text-xs font-medium text-white transition-colors duration-150 hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30";

const LINK_OUTLINE =
  "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[6px] border border-hairline bg-canvas px-2.5 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:border-ink-faint/50 hover:bg-sidebar focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30";

export function PrepCardsStrip({
  cards,
  onOpenEmail,
  onAskAgent,
  onDismiss,
}: PrepCardsStripProps) {
  const [copiedId, setCopiedId] = useState<number | null>(null);

  if (cards.length === 0) return null;

  async function handleCopyCode(card: PrepCard) {
    if (!card.meeting_code) return;
    try {
      await navigator.clipboard.writeText(card.meeting_code);
      setCopiedId(card.email_id);
      setTimeout(
        () => setCopiedId((v) => (v === card.email_id ? null : v)),
        1600
      );
    } catch {
      // 剪贴板不可用时静默忽略
    }
  }

  return (
    <section
      aria-label="临前准备"
      className="mb-8 animate-fade-in border-b border-hairline pb-6"
    >
      <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium tabular-nums text-ink-faint">
        <span className="text-ink-muted">临前准备 · 未来 48 小时</span>
        <span aria-hidden="true">·</span>
        <span>{cards.length} 场</span>
      </div>

      <div className="mt-1 divide-y divide-hairline-soft">
        {cards.map((card) => (
          <article key={card.email_id} className="relative py-3.5 pr-8">
            <button
              type="button"
              onClick={() => onDismiss(card.email_id)}
              title="不再提醒"
              aria-label="不再提醒"
              className="absolute right-0 top-3.5 cursor-pointer rounded p-1 text-ink-faint transition-colors duration-150 hover:bg-hover hover:text-ink"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            {/* 标题 + 时间徽章 */}
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h3 className="text-[14px] font-semibold leading-snug text-ink">
                {card.event_title}
              </h3>
              {card.event_time && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-event-soft px-2 py-0.5 text-[11px] font-medium tabular-nums text-event">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  {card.event_time}
                </span>
              )}
            </div>

            {/* 发件人 · 账户 · 地点 */}
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-ink-muted">
              <span className="truncate">
                {card.sender_name} · {card.account_name}
              </span>
              {card.location && (
                <span className="inline-flex items-center gap-1 text-ink-faint">
                  <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                  {card.location}
                </span>
              )}
            </div>

            {/* 会议平台 + 会议号（可复制） */}
            {(card.meeting_platform || card.meeting_code) && (
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-muted">
                {card.meeting_platform && <span>{card.meeting_platform}</span>}
                {card.meeting_code && (
                  <>
                    <span className="font-mono tabular-nums text-[11.5px] text-ink-secondary">
                      {card.meeting_code}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyCode(card)}
                      title={copiedId === card.email_id ? "已复制" : "复制会议号"}
                      aria-label={
                        copiedId === card.email_id ? "已复制会议号" : "复制会议号"
                      }
                      className="cursor-pointer rounded p-0.5 text-ink-faint transition-colors duration-150 hover:bg-hover hover:text-ink"
                    >
                      {copiedId === card.email_id ? (
                        <Check className="h-3 w-3 text-success" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3 w-3" aria-hidden="true" />
                      )}
                    </button>
                  </>
                )}
              </div>
            )}

            {/* 一句话背景 */}
            {card.context_summary && (
              <p className="mt-1.5 line-clamp-1 text-[13px] leading-relaxed text-ink-secondary">
                {card.context_summary}
              </p>
            )}

            {/* 准备清单（2~4 条） */}
            {card.checklist.length > 0 && (
              <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-ink-secondary">
                {card.checklist.slice(0, 4).map((item, idx) => (
                  <li key={idx} className="flex items-center gap-1.5">
                    <span
                      className="h-1 w-1 shrink-0 rounded-full bg-ink-faint"
                      aria-hidden="true"
                    />
                    {item}
                  </li>
                ))}
              </ul>
            )}

            {/* 操作行 */}
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {card.meeting_url && (
                <a
                  href={card.meeting_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={LINK_PRIMARY}
                >
                  <Video className="h-3.5 w-3.5" aria-hidden="true" />
                  加入会议
                </a>
              )}
              {card.event_end_at && (
                <a
                  href={api.getEmailCalendarUrl(card.email_id)}
                  download
                  className={LINK_OUTLINE}
                >
                  <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  加入日历
                </a>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => onOpenEmail(card.email_id)}
              >
                查看原文
                {card.related_count > 1 && (
                  <span className="tabular-nums text-ink-faint">
                    · {card.related_count} 封往返
                  </span>
                )}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onAskAgent(card.email_id, ASK_PREP_PROMPT)}
              >
                <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                问伙伴备料
              </Button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}