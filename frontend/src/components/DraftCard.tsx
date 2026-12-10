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
    <div className="mt-2.5 overflow-hidden rounded-xl border border-stone-200/90 bg-white shadow-[0_1px_2px_rgba(28,25,23,0.04)]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200/75 bg-[#F8F6F1] px-3.5 py-2.5">
        <div className="flex items-center gap-1.5 text-xs font-medium text-[#1C1917]">
          <Mail className="h-3.5 w-3.5 text-[#1E5643]" aria-hidden="true" />
          <span>回复草稿</span>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-stone-200/80 bg-[#F5F3EE] p-0.5 text-[11px]">
          {TONE_OPTIONS.map((t) => {
            const active = draft.tone === t.key;
            return (
              <button
                key={t.key}
                type="button"
                disabled={disabled || active}
                onClick={() => onChangeTone(t.key)}
                className={`cursor-pointer rounded-md px-2 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5643]/35 disabled:cursor-default ${
                  active
                    ? "bg-white font-medium text-[#1C1917] shadow-2xs"
                    : "text-stone-500 hover:text-[#1C1917]"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Meta */}
      <div className="space-y-1 border-b border-stone-100 px-3.5 py-2 text-[11.5px] text-stone-500">
        {(draft.to_name || draft.to_email) && (
          <div className="truncate">
            收件人：
            <span className="text-stone-800">
              {draft.to_name ? `${draft.to_name} ` : ""}
              {draft.to_email ? `<${draft.to_email}>` : ""}
            </span>
          </div>
        )}
        <div className="truncate">
          主题：<span className="font-medium text-[#1C1917]">{draft.subject}</span>
        </div>
      </div>

      {/* Body */}
      <div className="px-3.5 py-3">
        <pre className="whitespace-pre-wrap font-sans text-[13px] leading-[1.7] text-[#292524]">
          {draft.body}
        </pre>
      </div>

      {/* Footer Actions */}
      <div className="flex items-center justify-between gap-2 border-t border-stone-100 bg-[#FCFBF9] px-3.5 py-2">
        <span className="text-[11px] text-stone-400">仅生成草稿，不会自动发送</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-stone-200/90 bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#1C1917] transition-colors duration-150 hover:bg-[#F5F3EE] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5643]/35"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-[#1E5643]" aria-hidden="true" />
                <span className="text-[#1E5643]">已复制</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3 text-stone-500" aria-hidden="true" />
                <span>复制正文</span>
              </>
            )}
          </button>
          <a
            href={mailtoHref}
            className="inline-flex items-center gap-1 rounded-lg bg-[#1E5643] px-2.5 py-1 text-[11.5px] font-medium text-white transition-colors duration-150 hover:bg-[#174435] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5643]/35"
          >
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
            <span>打开邮件客户端</span>
          </a>
        </div>
      </div>
    </div>
  );
}
