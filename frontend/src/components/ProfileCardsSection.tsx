import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Compass,
  Filter,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { api } from "../api/client";
import type { ProfileCard, ProfileCardType, ProfileCardsResponse } from "../types";
import { Button } from "./ui/button";

interface Props {
  onUpdated?: () => void;
}

const CARD_TYPE_META: Record<
  ProfileCardType,
  { label: string; shortLabel: string; dotClass: string; icon: typeof Compass }
> = {
  identity_focus: {
    label: "身份与关注领域",
    shortLabel: "身份关注",
    dotClass: "bg-[#0071E3]",
    icon: Compass,
  },
  important_circles: {
    label: "重要机构与联系圈",
    shortLabel: "重要圈层",
    dotClass: "bg-[#3B6E8C]",
    icon: Users,
  },
  priority_signals: {
    label: "高价值事项信号",
    shortLabel: "高优信号",
    dotClass: "bg-[#C26B0A]",
    icon: Filter,
  },
  noise_patterns: {
    label: "低价值噪音特征",
    shortLabel: "噪音过滤",
    dotClass: "bg-[#98989F]",
    icon: ShieldAlert,
  },
};

const CARD_TYPE_OPTIONS: ProfileCardType[] = [
  "identity_focus",
  "important_circles",
  "priority_signals",
  "noise_patterns",
];

export function ProfileCardsSection({ onUpdated }: Props) {
  const [data, setData] = useState<ProfileCardsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [bootstrapping, setBootstrapping] = useState(false);
  const [sampleSize, setSampleSize] = useState<200 | 500>(200);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ kind: "info" | "error"; text: string } | null>(null);

  // Per-card optional checkbox for noise_patterns -> 0-token block rules
  const [blockRulesMap, setBlockRulesMap] = useState<Record<number, boolean>>({});

  // Inline edit state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editDirective, setEditDirective] = useState("");

  // Manual create state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newType, setNewType] = useState<ProfileCardType>("priority_signals");
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newDirective, setNewDirective] = useState("");
  const [creating, setCreating] = useState(false);

  const loadCards = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listProfileCards();
      setData(res);
    } catch (e) {
      setNotice({ kind: "error", text: `加载画像失败：${String(e)}` });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCards();
  }, [loadCards]);

  const handleBootstrap = async () => {
    setBootstrapping(true);
    setNotice(null);
    try {
      const res = await api.bootstrapProfile(sampleSize, true);
      const spanText = res.date_span ? `（${res.date_span}）` : "";
      if (res.skipped_reason) {
        setNotice({ kind: "info", text: res.skipped_reason });
      } else if (res.created_cards.length === 0) {
        setNotice({
          kind: "info",
          text: `已只读扫描 ${res.sampled_emails} 封历史邮件${spanText}，暂未发现需要新增的画像条目。`,
        });
      } else {
        setNotice({
          kind: "info",
          text: `已只读扫描 ${res.sampled_emails} 封历史邮件${spanText}，提炼出 ${res.created_cards.length} 条画像建议，请逐条确认或修改。`,
        });
      }
      await loadCards();
      onUpdated?.();
    } catch (e) {
      setNotice({ kind: "error", text: String(e) });
    } finally {
      setBootstrapping(false);
    }
  };

  const startEdit = (card: ProfileCard) => {
    setEditingId(card.id);
    setEditTitle(card.title);
    setEditDesc(card.description);
    setEditDirective(card.triage_directive);
  };

  const handleConfirm = async (card: ProfileCard) => {
    setBusyId(card.id);
    setNotice(null);
    try {
      const applyBlockRules =
        card.card_type === "noise_patterns" && Boolean(blockRulesMap[card.id]);
      const res = await api.updateProfileCard(card.id, {
        status: "confirmed",
        apply_block_rules: applyBlockRules,
      });
      if (res.added_block_rules.length > 0) {
        setNotice({
          kind: "info",
          text: `已确认「${card.title}」，并顺便将 ${res.added_block_rules.length} 个域名加入 0 Token 屏蔽规则。`,
        });
      }
      await loadCards();
      onUpdated?.();
    } catch (e) {
      setNotice({ kind: "error", text: `确认失败：${String(e)}` });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveEdit = async (card: ProfileCard) => {
    if (!editTitle.trim() || !editDirective.trim()) return;
    setBusyId(card.id);
    setNotice(null);
    try {
      const applyBlockRules =
        card.card_type === "noise_patterns" && Boolean(blockRulesMap[card.id]);
      await api.updateProfileCard(card.id, {
        title: editTitle.trim(),
        description: editDesc.trim() || editDirective.trim(),
        triage_directive: editDirective.trim(),
        status: "confirmed",
        apply_block_rules: applyBlockRules,
      });
      setEditingId(null);
      await loadCards();
      onUpdated?.();
    } catch (e) {
      setNotice({ kind: "error", text: `保存失败：${String(e)}` });
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (card: ProfileCard) => {
    setBusyId(card.id);
    setNotice(null);
    try {
      if (card.status === "pending") {
        await api.updateProfileCard(card.id, { status: "rejected" });
      } else {
        await api.deleteProfileCard(card.id);
      }
      if (editingId === card.id) setEditingId(null);
      await loadCards();
      onUpdated?.();
    } catch (e) {
      setNotice({ kind: "error", text: `移除失败：${String(e)}` });
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateManual = async () => {
    if (!newTitle.trim() || !newDirective.trim()) return;
    setCreating(true);
    setNotice(null);
    try {
      await api.createProfileCard({
        card_type: newType,
        title: newTitle.trim(),
        description: newDesc.trim() || newDirective.trim(),
        triage_directive: newDirective.trim(),
      });
      setNewTitle("");
      setNewDesc("");
      setNewDirective("");
      setShowAddForm(false);
      await loadCards();
      onUpdated?.();
    } catch (e) {
      setNotice({ kind: "error", text: `新增失败：${String(e)}` });
    } finally {
      setCreating(false);
    }
  };

  const readiness = data?.readiness;
  const pending = data?.pending || [];
  const confirmed = data?.confirmed || [];

  return (
    <section className="space-y-3 rounded-xl border border-black/[0.07] bg-[#F5F6F8] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h4 className="text-sm font-semibold tracking-[-0.015em] text-[#1D1D1F]">
              EmailBuddy 对你的了解
            </h4>
            {readiness && (
              <span className="text-[11px] text-[#6E6E73] tabular-nums">
                已确认 {readiness.confirmed_count} 条
                {readiness.pending_count > 0 ? ` · 待确认 ${readiness.pending_count} 条` : ""}
              </span>
            )}
          </div>
          <p className="text-xs leading-relaxed text-[#515154]">
            跨越数月只读扫描历史邮件发件人与主题（不导入旧邮件、不消耗逐封分流额度），提炼你的关注领域、重要圈层与噪音特征。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div
            role="group"
            aria-label="历史邮件采样数量"
            className="inline-flex rounded-lg border border-black/[0.08] bg-white p-0.5 text-[11px] tabular-nums"
          >
            {([200, 500] as const).map((n) => (
              <button
                key={n}
                type="button"
                disabled={bootstrapping}
                onClick={() => setSampleSize(n)}
                className={
                  sampleSize === n
                    ? "rounded-md bg-[#1D1D1F] px-2 py-0.5 font-medium text-[#FFFFFF]"
                    : "rounded-md px-2 py-0.5 text-[#515154] hover:bg-[#F5F6F8] hover:text-[#1D1D1F]"
                }
              >
                {n} 封
              </button>
            ))}
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowAddForm((v) => !v)}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            手动添加
          </Button>
          <Button
            variant="accent"
            size="sm"
            onClick={handleBootstrap}
            disabled={bootstrapping || (readiness ? !readiness.can_bootstrap : false)}
          >
            {bootstrapping ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {bootstrapping
              ? `正在扫描 ${sampleSize} 封历史邮件…`
              : confirmed.length > 0 || pending.length > 0
              ? "重新分析历史邮件"
              : "从历史邮件了解我"}
          </Button>
        </div>
      </div>

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className={
            notice.kind === "error"
              ? "rounded-lg border border-[#D93025]/25 bg-[#FFF2F1] px-3 py-2 text-xs text-[#B42318]"
              : "rounded-lg border border-[#0071E3]/20 bg-[#0071E3]/5 px-3 py-2 text-xs text-[#0071E3]"
          }
        >
          {notice.text}
        </div>
      )}

      {showAddForm && (
        <div className="space-y-2.5 rounded-xl border border-black/[0.08] bg-white p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#1D1D1F]">新增一条个人偏好记忆</span>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              aria-label="关闭新增表单"
              className="rounded p-1 text-[#86868B] hover:bg-[#F2F3F6] hover:text-[#3A3A3C]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {CARD_TYPE_OPTIONS.map((ct) => (
              <button
                key={ct}
                type="button"
                onClick={() => setNewType(ct)}
                className={
                  newType === ct
                    ? "rounded-md bg-[#1D1D1F] px-2.5 py-1 text-[11px] font-medium text-[#FFFFFF]"
                    : "rounded-md border border-black/[0.08] bg-[#FFFFFF] px-2.5 py-1 text-[11px] text-[#515154] hover:bg-[#EDEEF1]"
                }
              >
                {CARD_TYPE_META[ct].shortLabel}
              </button>
            ))}
          </div>
          <input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="标题（例如：优先关注 AI 产品实习面试）"
            className="w-full rounded-lg border border-black/[0.08] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#0071E3] focus:outline-none focus:ring-2 focus:ring-[#0071E3]/20"
          />
          <input
            value={newDirective}
            onChange={(e) => setNewDirective(e.target.value)}
            placeholder="生效筛选标准（给 AI 看，例如：所有来自科技公司招聘团队的笔面试邮件标为待办）"
            className="w-full rounded-lg border border-black/[0.08] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#0071E3] focus:outline-none focus:ring-2 focus:ring-[#0071E3]/20"
          />
          <textarea
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            rows={2}
            placeholder="补充说明（可选）"
            className="w-full rounded-lg border border-black/[0.08] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#0071E3] focus:outline-none focus:ring-2 focus:ring-[#0071E3]/20"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setShowAddForm(false)}>
              取消
            </Button>
            <Button
              variant="accent"
              size="sm"
              disabled={creating || !newTitle.trim() || !newDirective.trim()}
              onClick={handleCreateManual}
            >
              {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
              保存并生效
            </Button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="space-y-2">
          <div className="h-24 animate-pulse rounded-xl bg-black/[0.04]" />
          <div className="h-16 animate-pulse rounded-xl bg-black/[0.07]/40" />
        </div>
      ) : (
        <>
          {/* Pending cards: Cora-style warm paper review cards */}
          {pending.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-[11px] font-medium text-[#6E6E73]">
                待你确认的画像初稿（确认后立即用于分流与对话）
              </div>
              {pending.map((card) => {
                const meta = CARD_TYPE_META[card.card_type];
                const Icon = meta.icon;
                const isEditing = editingId === card.id;
                const isBusy = busyId === card.id;
                return (
                  <div
                    key={card.id}
                    className="rounded-xl border border-black/[0.08] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
                  >
                    <div className="mb-2 flex items-center gap-2 text-[11px] text-[#6E6E73]">
                      <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} aria-hidden="true" />
                      <Icon className="h-3.5 w-3.5 text-[#86868B]" aria-hidden="true" />
                      <span>{meta.label}</span>
                    </div>

                    {isEditing ? (
                      <div className="space-y-2">
                        <input
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          className="w-full rounded-lg border border-black/[0.08] bg-[#FFFFFF] px-3 py-1.5 text-sm font-medium text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none focus:ring-2 focus:ring-[#0071E3]/20"
                        />
                        <textarea
                          value={editDesc}
                          onChange={(e) => setEditDesc(e.target.value)}
                          rows={3}
                          className="w-full rounded-lg border border-black/[0.08] bg-[#FFFFFF] px-3 py-1.5 text-xs leading-relaxed text-[#3A3A3C] focus:border-[#0071E3] focus:outline-none focus:ring-2 focus:ring-[#0071E3]/20"
                        />
                        <input
                          value={editDirective}
                          onChange={(e) => setEditDirective(e.target.value)}
                          placeholder="生效筛选指令"
                          className="w-full rounded-lg border border-black/[0.08] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none focus:ring-2 focus:ring-[#0071E3]/20"
                        />
                      </div>
                    ) : (
                      <>
                        <h5 className="text-[15px] font-semibold tracking-[-0.015em] text-[#1D1D1F]">
                          {card.title}
                        </h5>
                        <p className="mt-1.5 text-[13px] leading-[1.68] text-[#3A3A3C]">
                          {card.description}
                        </p>
                        {card.evidence_domains.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] text-[#86868B]">邮件依据：</span>
                            {card.evidence_domains.map((dom) => (
                              <span
                                key={dom}
                                className="rounded bg-[#F5F6F8] px-1.5 py-0.5 font-mono text-[11px] text-[#515154]"
                              >
                                {dom}
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="mt-2.5 rounded-lg bg-[#FFFFFF] px-2.5 py-1.5 text-[11px] text-[#515154]">
                          <span className="font-medium text-[#3A3A3C]">分流标准：</span>
                          {card.triage_directive}
                        </div>
                      </>
                    )}

                    {card.card_type === "noise_patterns" && card.evidence_domains.length > 0 && (
                      <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-[#515154]">
                        <input
                          type="checkbox"
                          checked={Boolean(blockRulesMap[card.id])}
                          onChange={(e) =>
                            setBlockRulesMap((prev) => ({ ...prev, [card.id]: e.target.checked }))
                          }
                          className="h-3.5 w-3.5 rounded border-black/[0.15] accent-[#0071E3]"
                        />
                        <span>确认时顺便将上述发件域加入 0 Token 屏蔽规则</span>
                      </label>
                    )}

                    <div className="mt-3.5 flex items-center justify-between border-t border-black/[0.06] pt-3">
                      <div className="flex items-center gap-1.5">
                        {isEditing ? (
                          <Button variant="ghost" size="sm" onClick={() => setEditingId(null)}>
                            取消编辑
                          </Button>
                        ) : (
                          <Button variant="outline" size="sm" onClick={() => startEdit(card)}>
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                            修改
                          </Button>
                        )}
                        <Button
                          variant="destructive"
                          size="icon"
                          disabled={isBusy}
                          aria-label={`删除画像建议：${card.title}`}
                          onClick={() => handleReject(card)}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </div>

                      <Button
                        variant="accent"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => (isEditing ? handleSaveEdit(card) : handleConfirm(card))}
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {isEditing ? "保存并确认" : "确认"}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Confirmed cards: hairline list */}
          {confirmed.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-[#6E6E73]">已生效的个人筛选标准</div>
              <div className="divide-y divide-black/[0.06] overflow-hidden rounded-xl border border-black/[0.07] bg-white">
                {confirmed.map((card) => {
                  const meta = CARD_TYPE_META[card.card_type];
                  const isEditing = editingId === card.id;
                  const isBusy = busyId === card.id;
                  return (
                    <div key={card.id} className="px-3.5 py-2.5">
                      {isEditing ? (
                        <div className="space-y-2">
                          <input
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            className="w-full rounded-lg border border-black/[0.08] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none"
                          />
                          <input
                            value={editDirective}
                            onChange={(e) => setEditDirective(e.target.value)}
                            className="w-full rounded-lg border border-black/[0.08] bg-[#FFFFFF] px-2.5 py-1 text-xs text-[#3A3A3C] focus:border-[#0071E3] focus:outline-none"
                          />
                          <div className="flex justify-end gap-1.5">
                            <Button variant="ghost" size="sm" onClick={() => setEditingId(null)}>
                              取消
                            </Button>
                            <Button
                              variant="accent"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => handleSaveEdit(card)}
                            >
                              保存
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dotClass}`}
                                aria-hidden="true"
                              />
                              <span className="truncate text-xs font-medium text-[#1D1D1F]">
                                {card.title}
                              </span>
                              <span className="shrink-0 text-[11px] text-[#86868B]">
                                {meta.shortLabel}
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs text-[#515154]">{card.triage_directive}</p>
                            {card.evidence_domains.length > 0 && (
                              <div className="mt-1 flex flex-wrap gap-1">
                                {card.evidence_domains.map((dom) => (
                                  <span
                                    key={dom}
                                    className="font-mono text-[10px] text-[#86868B]"
                                  >
                                    {dom}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5">
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`编辑：${card.title}`}
                              onClick={() => startEdit(card)}
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                            <Button
                              variant="destructive"
                              size="icon"
                              disabled={isBusy}
                              aria-label={`移除：${card.title}`}
                              onClick={() => handleReject(card)}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Empty state */}
          {pending.length === 0 && confirmed.length === 0 && (
            <div className="rounded-xl border border-dashed border-black/[0.15]/80 bg-white/70 px-4 py-4 text-xs text-[#515154]">
              {readiness && !readiness.can_bootstrap ? (
                <span>
                  当前本地共有{" "}
                  <strong className="font-semibold text-[#1D1D1F] tabular-nums">
                    {readiness.total_emails}
                  </strong>{" "}
                  封邮件（满 {readiness.min_emails_required} 封即可一键自动生成专属画像）。你也可以先点击右上角「手动添加」。
                </span>
              ) : (
                <span>
                  尚未生成个人邮件画像。点击右上角「<strong>从历史邮件了解我</strong>」，EmailBuddy 会快速翻阅最近邮件并给出 3~5 条可逐条确认/修改的筛选认知卡。
                </span>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
