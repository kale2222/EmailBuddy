import { useState } from "react";
import { Check, Copy, ExternalLink, Mail } from "lucide-react";
import type { DraftTone, ReplyDraft } from "../types";

interface DraftCardProps {
  draft: ReplyDraft;
  disabled?: boolean;
  onChangeTone: (tone: DraftTone) => void;
}

const TONE_OPTIONS: Array<{ key: DraftTone; label: string }> = [
  { key: "formal", label: "正式礼貌" },
  { key: "concise", label: "简短直接" },
  { key: "english", label: "英文" },
];

export function DraftCard({ draft, disabled, onChangeTone }: DraftCardProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    const text = draft.body;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback for non-HTTPS clipboard restrictions
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  }

  const mailtoHref = `mailto:${encodeURIComponent(draft.to_email || "")}?subject=${encodeURIComponent(
    draft.subject || ""
  )}&body=${encodeURIComponent(draft.body || "")}`;

  return (
    <div className="mt-2.5 overflow-hidden rounded-xl border border-hairline bg-canvas ">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline-soft bg-sidebar px-3.5 py-2.5">
        <div className="flex items-center gap-1.5 text-xs font-medium text-ink-secondary">
          <Mail className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          <span>回复草稿</span>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-hairline-soft bg-sidebar p-0.5 text-[11px]">
          {TONE_OPTIONS.map((t) => {
            const active = draft.tone === t.key;
            return (
              <button
                key={t.key}
                type="button"
                disabled={disabled || active}
                onClick={() => onChangeTone(t.key)}
                className={`cursor-pointer rounded-md px-2 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 disabled:cursor-default ${
                  active
                    ? "bg-canvas font-medium text-ink-secondary "
                    : "text-ink-muted hover:text-ink-secondary"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Meta */}
      <div className="space-y-1 border-b border-hairline-soft px-3.5 py-2 text-[11.5px] text-ink-muted">
        {(draft.to_name || draft.to_email) && (
          <div className="truncate">
            收件人：
            <span className="text-ink-secondary">
              {draft.to_name ? `${draft.to_name} ` : ""}
              {draft.to_email ? `<${draft.to_email}>` : ""}
            </span>
          </div>
        )}
        <div className="truncate">
          主题：<span className="font-medium text-ink-secondary">{draft.subject}</span>
        </div>
      </div>

      {/* Body */}
      <div className="px-3.5 py-3">
        <pre className="whitespace-pre-wrap font-sans text-[13px] leading-[1.7] text-ink-secondary">
          {draft.body}
        </pre>
      </div>

      {/* Footer Actions */}
      <div className="flex items-center justify-between gap-2 border-t border-hairline-soft bg-canvas px-3.5 py-2">
        <span className="text-[11px] text-ink-faint">仅生成草稿，不会自动发送</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-hairline bg-canvas px-2.5 py-1 text-[11.5px] font-medium text-ink-secondary transition-colors duration-150 hover:bg-sidebar active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-accent" aria-hidden="true" />
                <span className="text-accent">已复制</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3 text-ink-muted" aria-hidden="true" />
                <span>复制正文</span>
              </>
            )}
          </button>
          <a
            href={mailtoHref}
            className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[11.5px] font-medium text-canvas transition-colors duration-150 hover:bg-accent-hover active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
          >
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
            <span>打开邮件客户端</span>
          </a>
        </div>
      </div>
    </div>
  );
}
