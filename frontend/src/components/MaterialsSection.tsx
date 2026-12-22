import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileText, Plus, Trash2 } from "lucide-react";
import { api } from "../api/client";
import { useMaterials } from "../hooks/useEmailBuddy";
import type { MaterialCategory } from "../types";
import { Button } from "./ui/button";

const CATEGORY_LABELS: Record<MaterialCategory, string> = {
  bio: "自我介绍",
  highlight: "经历亮点",
  resume: "简历要点",
  template: "常用模板",
};

export function MaterialsSection() {
  const qc = useQueryClient();
  const { data: materials = [] } = useMaterials(true);

  const [category, setCategory] = useState<MaterialCategory>("bio");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function refresh() {
    await qc.invalidateQueries({ queryKey: ["materials"] });
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      await api.createMaterial({
        category,
        title: title.trim(),
        content: content.trim(),
      });
      setTitle("");
      setContent("");
      await refresh();
      setMsg("素材已保存在本地，拟回复时将按需查阅引用。");
    } catch (err) {
      setMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-hairline bg-sidebar/70 p-3.5">
      <div>
        <div className="flex items-center gap-1.5 text-xs font-medium text-ink">
          <FileText className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          个人文字素材库（拟回复按需引用）
        </div>
        <div className="mt-0.5 text-[11px] text-ink-muted">
          仅存本地，邮件伙伴仅在帮你起草自我介绍、求职或申请回复时按需查阅，绝不自动外发。
        </div>
      </div>

      {materials.length > 0 && (
        <div className="divide-y divide-hairline-soft rounded-lg border border-hairline bg-canvas">
          {materials.map((m) => (
            <div key={m.id} className="flex items-start justify-between gap-2 px-3 py-2 text-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="rounded bg-sidebar px-1.5 py-0.5 text-[10px] text-ink-muted">
                    {CATEGORY_LABELS[m.category] || m.category}
                  </span>
                  <span className="font-medium text-ink">{m.title}</span>
                </div>
                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-ink-muted">
                  {m.content}
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await api.deleteMaterial(m.id);
                  await refresh();
                }}
                title="删除素材"
                className="shrink-0 cursor-pointer rounded p-1 text-ink-faint transition-colors hover:bg-urgent-soft hover:text-urgent"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}

      <form onSubmit={handleCreate} className="space-y-2">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as MaterialCategory)}
            className="rounded-md border border-hairline bg-canvas px-2.5 py-1.5 text-xs text-ink-secondary focus:border-accent focus:outline-none"
          >
            <option value="bio">自我介绍</option>
            <option value="highlight">经历亮点</option>
            <option value="resume">简历要点</option>
            <option value="template">常用模板</option>
          </select>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="标题（如：AI PM 求职版简介）"
            className="rounded-md border border-hairline bg-canvas px-2.5 py-1.5 text-xs text-ink-secondary placeholder:text-ink-faint focus:border-accent focus:outline-none sm:col-span-2"
          />
        </div>
        <textarea
          rows={2}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="粘贴你的自我介绍、核心项目量化成果或常用回复模板…"
          className="w-full rounded-md border border-hairline bg-canvas px-2.5 py-1.5 text-xs text-ink-secondary placeholder:text-ink-faint focus:border-accent focus:outline-none"
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-ink-muted">{msg || ""}</span>
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={busy || !title.trim() || !content.trim()}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            添加素材
          </Button>
        </div>
      </form>
    </div>
  );
}
