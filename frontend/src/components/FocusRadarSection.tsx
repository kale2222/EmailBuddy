import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, Plus, Radio, RotateCw, Trash2 } from "lucide-react";
import { api } from "../api/client";
import { useRadars } from "../hooks/useEmailBuddy";
import { Button } from "./ui/button";

const RADAR_PRESETS = [
  {
    name: "求职 / 实习季",
    description: "聚焦面试、笔试、测评、简历筛选与 Offer 进展，绝不漏看",
    keywords: ["面试", "笔试", "测评", "Offer", "录用", "校招", "实习", "简历"],
  },
  {
    name: "升学 / 套磁季",
    description: "聚焦导师回复、夏令营、推免、推荐信与研究生申请进展",
    keywords: ["套磁", "夏令营", "推免", "推荐信", "导师", "录取", "面试"],
  },
  {
    name: "论文返修期",
    description: "聚焦期刊/会议审稿意见、Rebuttal、录用通知与合作者讨论",
    keywords: ["paper", "review", "rebuttal", "论文", "审稿", "返修", "arxiv"],
  },
];

export function FocusRadarSection() {
  const qc = useQueryClient();
  const { data: radars = [] } = useRadars(true);
  const activeCount = radars.filter((r) => r.status === "active").length;

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [keywordsText, setKeywordsText] = useState("");
  const [durationDays, setDurationDays] = useState(30);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    await qc.invalidateQueries({ queryKey: ["radars"] });
    await qc.invalidateQueries({ queryKey: ["radarTimeline"] });
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      const kws = keywordsText
        .split(/[,，、\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await api.createRadar({
        name: name.trim(),
        description: description.trim(),
        keywords: kws.length > 0 ? kws : [name.trim()],
        duration_days: durationDays,
      });
      setName("");
      setDescription("");
      setKeywordsText("");
      await refresh();
      setMsg("专项雷达已开启，命中邮件将受保护并在顶部聚合。");
    } catch (err) {
      setMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function applyPreset(preset: (typeof RADAR_PRESETS)[number]) {
    setName(preset.name);
    setDescription(preset.description);
    setKeywordsText(preset.keywords.join("，"));
    setMsg(null);
  }

  return (
    <div className="space-y-3 rounded-xl border border-hairline bg-sidebar/70 p-3.5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-medium text-ink">
            <Radio className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            专项雷达（最多同时开启 2 个）
          </div>
          <div className="mt-0.5 text-[11px] text-ink-muted">
            针对阶段性大事开启临时雷达：命中邮件绝不进入噪音队列，并在主列表顶部一键按时间线聚合。
          </div>
        </div>
        <span className="shrink-0 text-[11px] text-ink-muted tabular-nums">
          进行中 {activeCount}/2
        </span>
      </div>

      {/* Existing radars */}
      {radars.length > 0 && (
        <div className="divide-y divide-hairline-soft rounded-lg border border-hairline bg-canvas">
          {radars.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-ink">{r.name}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] ${
                      r.status === "active"
                        ? "bg-selected text-accent"
                        : "bg-sidebar text-ink-muted"
                    }`}
                  >
                    {r.status === "active"
                      ? r.is_expired
                        ? "已到期"
                        : `剩 ${r.days_remaining} 天`
                      : "已归档"}
                  </span>
                  <span className="text-[11px] text-ink-faint tabular-nums">
                    命中 {r.matched_count} 封
                  </span>
                </div>
                <div className="mt-0.5 truncate text-[11px] text-ink-muted">
                  关键词：{r.keywords.join(" · ")}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={async () => {
                    await api.renewRadar(r.id, 30);
                    await refresh();
                  }}
                  title="续期 30 天"
                  className="cursor-pointer rounded p-1 text-ink-muted transition-colors hover:bg-hover hover:text-accent"
                >
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                {r.status === "active" && (
                  <button
                    type="button"
                    onClick={async () => {
                      await api.archiveRadar(r.id);
                      await refresh();
                    }}
                    title="归档"
                    className="cursor-pointer rounded p-1 text-ink-muted transition-colors hover:bg-hover hover:text-ink"
                  >
                    <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    await api.deleteRadar(r.id);
                    await refresh();
                  }}
                  title="删除"
                  className="cursor-pointer rounded p-1 text-ink-faint transition-colors hover:bg-urgent-soft hover:text-urgent"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Quick Presets */}
      {activeCount < 2 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-ink-muted">一键模板：</span>
            {RADAR_PRESETS.map((p) => (
              <button
                key={p.name}
                type="button"
                onClick={() => applyPreset(p)}
                className="cursor-pointer rounded-md border border-hairline bg-canvas px-2 py-0.5 text-ink-secondary transition-colors hover:border-accent/40 hover:text-accent"
              >
                {p.name}
              </button>
            ))}
          </div>

          <form onSubmit={handleCreate} className="space-y-2">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="雷达名称（如：2026 求职季）"
                className="rounded-md border border-hairline bg-canvas px-2.5 py-1.5 text-xs text-ink-secondary placeholder:text-ink-faint focus:border-accent focus:outline-none"
              />
              <input
                value={keywordsText}
                onChange={(e) => setKeywordsText(e.target.value)}
                placeholder="关键词（逗号分隔：面试,Offer,测评）"
                className="rounded-md border border-hairline bg-canvas px-2.5 py-1.5 text-xs text-ink-secondary placeholder:text-ink-faint focus:border-accent focus:outline-none"
              />
              <div className="flex gap-1.5">
                <select
                  value={durationDays}
                  onChange={(e) => setDurationDays(Number(e.target.value))}
                  className="flex-1 rounded-md border border-hairline bg-canvas px-2 py-1.5 text-xs text-ink-secondary focus:border-accent focus:outline-none"
                >
                  <option value={14}>14 天</option>
                  <option value={30}>30 天</option>
                  <option value={60}>60 天</option>
                </select>
                <Button type="submit" size="sm" variant="accent" disabled={busy || !name.trim()}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  开启
                </Button>
              </div>
            </div>
          </form>
        </div>
      )}

      {msg && <div className="text-[11px] text-ink-muted">{msg}</div>}
    </div>
  );
}
