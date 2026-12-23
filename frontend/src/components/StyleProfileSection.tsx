import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  PenLine,
} from "lucide-react";
import { api } from "../api/client";
import type { StyleDNA } from "../types";
import { Button } from "./ui/button";

const STYLE_QUERY_KEY = ["styleProfile"];

const FIELD_CLASS =
  "w-full rounded-lg border border-hairline bg-canvas px-3 py-1.5 text-xs text-ink-secondary placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20";

interface StyleDraft {
  zhTone: string;
  enTone: string;
  greetings: string;
  signOffs: string;
  habits: string;
}

function splitList(raw: string): string[] {
  return raw
    .split(/[,，;；\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function draftFromDna(dna: StyleDNA | null): StyleDraft {
  return {
    zhTone: dna?.zh_tone ?? "",
    enTone: dna?.en_tone ?? "",
    greetings: (dna?.greetings ?? []).join(", "),
    signOffs: (dna?.sign_offs ?? []).join(", "),
    habits: (dna?.habits ?? []).join("\n"),
  };
}

export function StyleProfileSection() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: STYLE_QUERY_KEY,
    queryFn: () => api.getStyleProfile(),
    staleTime: 60_000,
  });

  const dna = data?.style_dna ?? null;

  const [draft, setDraft] = useState<StyleDraft>(() => draftFromDna(null));
  const [syncing, setSyncing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [samplesOpen, setSamplesOpen] = useState(false);

  useEffect(() => {
    setDraft(draftFromDna(data?.style_dna ?? null));
  }, [data?.style_dna]);

  const dirty =
    dna !== null &&
    (draft.zhTone.trim() !== dna.zh_tone ||
      draft.enTone.trim() !== dna.en_tone ||
      JSON.stringify(splitList(draft.greetings)) !== JSON.stringify(dna.greetings) ||
      JSON.stringify(splitList(draft.signOffs)) !== JSON.stringify(dna.sign_offs) ||
      JSON.stringify(splitList(draft.habits)) !== JSON.stringify(dna.habits));

  async function handleSync() {
    setSyncing(true);
    setMsg(null);
    try {
      await api.syncStyleProfile();
      await qc.invalidateQueries({ queryKey: STYLE_QUERY_KEY });
      setMsg({ ok: true, text: "风格学习完成，下方档案已更新" });
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setSyncing(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    setMsg(null);
    try {
      await api.updateStyleDNA({
        zh_tone: draft.zhTone.trim(),
        en_tone: draft.enTone.trim(),
        greetings: splitList(draft.greetings),
        sign_offs: splitList(draft.signOffs),
        habits: splitList(draft.habits),
      });
      await qc.invalidateQueries({ queryKey: STYLE_QUERY_KEY });
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 2200);
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  }

  const samples = (data?.recent_samples ?? []).slice(0, 3);

  return (
    <section className="space-y-3" aria-label="个人写作风格">
      <div>
        <div className="flex items-center gap-1.5 text-xs font-medium text-ink">
          <PenLine className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          个人写作风格
        </div>
        <div className="mt-0.5 text-[11px] text-ink-muted">
          从你的历史发件中学习语气、称呼与落款习惯，伙伴拟回复时更像你本人。仅只读学习，绝不改动原邮箱。
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <Button variant="outline" size="sm" onClick={handleSync} disabled={syncing}>
          {syncing && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
          {syncing ? "正在学习你的发件…" : "从已发送邮件学习我的风格"}
        </Button>
        {dna && data && (
          <span className="text-[11px] tabular-nums text-ink-muted">
            已分析 {data.sent_count} 封历史发件 · 仅只读学习
          </span>
        )}
      </div>

      {msg && (
        <div
          className={`flex items-center gap-1.5 text-[11px] ${
            msg.ok ? "text-success" : "text-urgent"
          }`}
          role="status"
        >
          {msg.ok ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : null}
          <span>{msg.text}</span>
        </div>
      )}

      {isLoading ? (
        <div className="space-y-2 py-1" aria-busy="true" aria-label="正在读取风格档案">
          <div className="h-4 w-3/5 animate-pulse rounded bg-hover" />
          <div className="h-4 w-4/5 animate-pulse rounded bg-hover" />
        </div>
      ) : dna ? (
        <>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-ink-muted">
                中文语气
              </label>
              <input
                value={draft.zhTone}
                onChange={(e) => setDraft((d) => ({ ...d, zhTone: e.target.value }))}
                placeholder="例如：礼貌克制、先谢后事、少用感叹号"
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-ink-muted">
                英文语气
              </label>
              <input
                value={draft.enTone}
                onChange={(e) => setDraft((d) => ({ ...d, enTone: e.target.value }))}
                placeholder="例如：简洁专业、直入主题"
                className={FIELD_CLASS}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-ink-muted">
                常用开头称呼（逗号或换行分隔）
              </label>
              <textarea
                rows={2}
                value={draft.greetings}
                onChange={(e) => setDraft((d) => ({ ...d, greetings: e.target.value }))}
                placeholder={"例如：老师您好，\nDear Prof. Li,"}
                className={`${FIELD_CLASS} leading-relaxed`}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-ink-muted">
                常用落款（逗号或换行分隔）
              </label>
              <textarea
                rows={2}
                value={draft.signOffs}
                onChange={(e) => setDraft((d) => ({ ...d, signOffs: e.target.value }))}
                placeholder={"例如：此致敬礼，\nBest regards,"}
                className={`${FIELD_CLASS} leading-relaxed`}
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-ink-muted">
              表达习惯（每行一条）
            </label>
            <textarea
              rows={2}
              value={draft.habits}
              onChange={(e) => setDraft((d) => ({ ...d, habits: e.target.value }))}
              placeholder={"例如：先给结论再补充背景\n附件在正文中逐一说明"}
              className={`${FIELD_CLASS} leading-relaxed`}
            />
          </div>

          <div className="flex items-center justify-end gap-2.5">
            {savedFlash && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-success">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                风格已保存
              </span>
            )}
            <Button size="sm" onClick={handleSave} disabled={!dirty || saving}>
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              {saving ? "保存中…" : "保存风格"}
            </Button>
          </div>
        </>
      ) : (
        <p className="text-[11px] text-ink-faint">
          还没有风格档案。连接邮箱并完成同步后，点击上方按钮从已发送邮件中学习。
        </p>
      )}

      {samples.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setSamplesOpen((v) => !v)}
            className="flex cursor-pointer items-center gap-1 text-[11px] font-medium text-ink-muted transition-colors duration-150 hover:text-ink"
          >
            {samplesOpen ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            查看最近 {samples.length} 封发件样例（仅本地展示）
          </button>
          {samplesOpen && (
            <div className="mt-1.5 divide-y divide-hairline-soft border-t border-hairline-soft">
              {samples.map((s) => (
                <div key={s.id} className="py-2">
                  <div className="truncate text-xs font-medium text-ink">
                    {s.subject || "（无主题）"}
                  </div>
                  <div className="mt-0.5 text-[11px] tabular-nums text-ink-faint">
                    {s.sent_at} · 发给 {s.to_emails}
                  </div>
                  <p className="mt-1 line-clamp-3 whitespace-pre-line text-[11.5px] leading-relaxed text-ink-muted">
                    {s.body_clean}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}