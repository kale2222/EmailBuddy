import { useState } from "react";
import {
  Ban,
  CheckCircle2,
  Compass,
  Loader2,
  ShieldPlus,
  SlidersHorizontal,
} from "lucide-react";
import type { ActionProposalType, LocalActionProposal } from "../types";

export interface ActionProposalCardProps {
  proposal: LocalActionProposal;
  messageId?: number | null; // undefined while still streaming
  onConfirm: (messageId: number) => Promise<void>;
  onDismiss: (messageId: number) => Promise<void>;
}

const ACTION_META: Record<
  ActionProposalType,
  { label: string; Icon: typeof ShieldPlus }
> = {
  add_vip_rule: { label: "设为重要发件人", Icon: ShieldPlus },
  add_block_rule: { label: "屏蔽发件人", Icon: Ban },
  create_focus_radar: { label: "新建焦点追踪", Icon: Compass },
  add_profile_card: { label: "新增偏好规则", Icon: SlidersHorizontal },
};

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asKeywords(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((k) => asText(k)).filter(Boolean);
}

function PayloadDetails({ proposal }: { proposal: LocalActionProposal }) {
  const { action_type: actionType, payload } = proposal;

  if (actionType === "add_vip_rule" || actionType === "add_block_rule") {
    const matchValue = asText(payload.match_value);
    const note = asText(payload.note);
    if (!matchValue) return null;
    return (
      <div className="space-y-1">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="shrink-0 text-[11px] text-ink-faint">发件人或域名</span>
          <span className="truncate font-mono text-[12px] text-ink-secondary">
            {matchValue}
          </span>
        </div>
        {note && (
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="shrink-0 text-[11px] text-ink-faint">备注</span>
            <span className="truncate text-[12px] text-ink-secondary">{note}</span>
          </div>
        )}
      </div>
    );
  }

  if (actionType === "create_focus_radar") {
    const keywords = asKeywords(payload.keywords);
    const duration = Number(payload.duration_days);
    return (
      <div className="space-y-1.5">
        {keywords.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {keywords.map((k) => (
              <span
                key={k}
                className="rounded-md border border-hairline-soft bg-canvas px-1.5 py-0.5 text-[11px] text-ink-muted"
              >
                {k}
              </span>
            ))}
          </div>
        )}
        {Number.isFinite(duration) && duration > 0 && (
          <div className="text-[11px] text-ink-faint">
            持续追踪 <span className="tabular-nums text-ink-muted">{duration}</span> 天
          </div>
        )}
      </div>
    );
  }

  const directive = asText(payload.triage_directive);
  if (!directive) return null;
  return (
    <div className="flex min-w-0 items-baseline gap-2">
      <span className="shrink-0 text-[11px] text-ink-faint">处理方式</span>
      <span className="line-clamp-2 text-[12px] text-ink-secondary">{directive}</span>
    </div>
  );
}

export function ActionProposalCard({
  proposal,
  messageId,
  onConfirm,
  onDismiss,
}: ActionProposalCardProps) {
  const [busy, setBusy] = useState<"confirm" | "dismiss" | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const meta = ACTION_META[proposal.action_type] ?? ACTION_META.add_profile_card;
  const { Icon } = meta;
  const canAct = proposal.status === "pending" && typeof messageId === "number";

  async function run(kind: "confirm" | "dismiss") {
    if (typeof messageId !== "number" || busy) return;
    setBusy(kind);
    setErrorText(null);
    try {
      await (kind === "confirm" ? onConfirm(messageId) : onDismiss(messageId));
    } catch (err) {
      setErrorText((err as Error).message || "操作没有成功，请稍后重试");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mt-2.5 rounded-lg border border-hairline bg-sidebar/70 p-3.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink-muted">
        <Icon className="h-3.5 w-3.5 shrink-0 text-ink-faint" aria-hidden="true" />
        <span>{meta.label}</span>
      </div>

      <div className="mt-1.5 text-[13px] font-semibold text-ink">{proposal.title}</div>
      <p className="mt-0.5 line-clamp-1 text-[12px] text-ink-muted">
        {proposal.description}
      </p>

      <div className="mt-2.5 border-t border-hairline-soft pt-2.5">
        <PayloadDetails proposal={proposal} />
      </div>

      {proposal.status === "pending" && canAct && (
        <div className="mt-3 flex items-center justify-end gap-1.5">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => run("dismiss")}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-hairline bg-canvas px-2.5 py-1 text-[11.5px] font-medium text-ink-muted transition-colors duration-150 hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
          >
            {busy === "dismiss" && (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            )}
            取消
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => run("confirm")}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-ink px-2.5 py-1 text-[11.5px] font-medium text-white transition-colors duration-150 hover:bg-ink/90 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
          >
            {busy === "confirm" && (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            )}
            确认生效
          </button>
        </div>
      )}

      {proposal.status === "pending" && !canAct && (
        <div className="mt-3 text-[11px] text-ink-faint">等待回复完成后可确认…</div>
      )}

      {proposal.status === "applied" && (
        <div className="mt-3 flex items-center gap-1.5 text-[11.5px] text-success">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>已在本地生效 · 不改动原邮箱</span>
        </div>
      )}

      {proposal.status === "dismissed" && (
        <div className="mt-3 text-[11.5px] text-ink-faint">已取消</div>
      )}

      {errorText && (
        <div className="mt-2.5 rounded-lg border border-urgent/30 bg-urgent-soft px-2.5 py-1.5 text-[11.5px] text-urgent">
          {errorText}
        </div>
      )}
    </div>
  );
}
