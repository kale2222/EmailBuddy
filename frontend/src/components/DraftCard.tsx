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
    <div className="mt-2.5 overflow-hidden rounded-xl border border-black/[0.08] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.07] bg-[#F5F6F8] px-3.5 py-2.5">
        <div className="flex items-center gap-1.5 text-xs font-medium text-[#1D1D1F]">
          <Mail className="h-3.5 w-3.5 text-[#0071E3]" aria-hidden="true" />
          <span>回复草稿</span>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-black/[0.07] bg-[#F5F6F8] p-0.5 text-[11px]">
          {TONE_OPTIONS.map((t) => {
            const active = draft.tone === t.key;
            return (
              <button
                key={t.key}
                type="button"
                disabled={disabled || active}
                onClick={() => onChangeTone(t.key)}
                className={`cursor-pointer rounded-md px-2 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/35 disabled:cursor-default ${
                  active
                    ? "bg-white font-medium text-[#1D1D1F] shadow-2xs"
                    : "text-[#6E6E73] hover:text-[#1D1D1F]"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Meta */}
      <div className="space-y-1 border-b border-black/[0.05] px-3.5 py-2 text-[11.5px] text-[#6E6E73]">
        {(draft.to_name || draft.to_email) && (
          <div className="truncate">
            收件人：
            <span className="text-[#1D1D1F]">
              {draft.to_name ? `${draft.to_name} ` : ""}
              {draft.to_email ? `<${draft.to_email}>` : ""}
            </span>
          </div>
        )}
        <div className="truncate">
          主题：<span className="font-medium text-[#1D1D1F]">{draft.subject}</span>
        </div>
      </div>

      {/* Body */}
      <div className="px-3.5 py-3">
        <pre className="whitespace-pre-wrap font-sans text-[13px] leading-[1.7] text-[#1D1D1F]">
          {draft.body}
        </pre>
      </div>

      {/* Footer Actions */}
      <div className="flex items-center justify-between gap-2 border-t border-black/[0.05] bg-[#FFFFFF] px-3.5 py-2">
        <span className="text-[11px] text-[#86868B]">仅生成草稿，不会自动发送</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-black/[0.08] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#1D1D1F] transition-colors duration-150 hover:bg-[#F5F6F8] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/35"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-[#0071E3]" aria-hidden="true" />
                <span className="text-[#0071E3]">已复制</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3 text-[#6E6E73]" aria-hidden="true" />
                <span>复制正文</span>
              </>
            )}
          </button>
          <a
            href={mailtoHref}
            className="inline-flex items-center gap-1 rounded-lg bg-[#0071E3] px-2.5 py-1 text-[11.5px] font-medium text-white transition-colors duration-150 hover:bg-[#0062C4] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/35"
          >
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
            <span>打开邮件客户端</span>
          </a>
        </div>
      </div>
    </div>
  );
}
