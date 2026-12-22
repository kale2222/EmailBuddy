import { Archive, Radio, RotateCw, X } from "lucide-react";
import type { FocusRadar } from "../types";

interface FocusRadarBarProps {
  radars: FocusRadar[];
  selectedRadarId: number | null;
  onSelectRadar: (radarId: number | null) => void;
  onRenewRadar: (radarId: number) => void;
  onArchiveRadar: (radarId: number) => void;
}

export function FocusRadarBar({
  radars,
  selectedRadarId,
  onSelectRadar,
  onRenewRadar,
  onArchiveRadar,
}: FocusRadarBarProps) {
  const activeRadars = radars.filter((r) => r.status === "active");
  if (activeRadars.length === 0) return null;

  return (
    <div
      className="flex flex-wrap items-center gap-2 border-b border-hairline-soft bg-canvas px-4 py-2"
      role="region"
      aria-label="专项雷达"
    >
      <span className="flex items-center gap-1 text-[11px] font-medium text-ink-faint">
        <Radio className="h-3 w-3 text-ink-muted" aria-hidden="true" />
        专项雷达
      </span>

      {activeRadars.map((radar) => {
        const selected = selectedRadarId === radar.id;
        return (
          <div key={radar.id} className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onSelectRadar(selected ? null : radar.id)}
              aria-pressed={selected}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                selected
                  ? "border-accent/30 bg-selected font-medium text-accent"
                  : "border-transparent bg-sidebar text-ink-secondary hover:bg-hover"
              }`}
            >
              <span>{radar.name}</span>
              <span className="text-[11px] text-ink-muted tabular-nums">
                {radar.matched_count} 封
              </span>
              <span
                className={`text-[10.5px] tabular-nums ${
                  radar.is_expiring_soon ? "text-event" : "text-ink-faint"
                }`}
              >
                {radar.is_expired ? "已到期" : `剩${radar.days_remaining}天`}
              </span>
              {selected && <X className="h-3 w-3 text-accent" aria-hidden="true" />}
            </button>

            {radar.is_expiring_soon && (
              <div className="flex items-center gap-1 text-[11px]">
                <button
                  type="button"
                  onClick={() => onRenewRadar(radar.id)}
                  title="续期 30 天"
                  className="inline-flex cursor-pointer items-center gap-0.5 rounded-md border border-hairline bg-canvas px-1.5 py-0.5 text-ink-muted hover:text-accent"
                >
                  <RotateCw className="h-2.5 w-2.5" aria-hidden="true" />
                  续期
                </button>
                <button
                  type="button"
                  onClick={() => onArchiveRadar(radar.id)}
                  title="归档雷达"
                  className="inline-flex cursor-pointer items-center gap-0.5 rounded-md border border-hairline bg-canvas px-1.5 py-0.5 text-ink-muted hover:text-ink-secondary"
                >
                  <Archive className="h-2.5 w-2.5" aria-hidden="true" />
                  归档
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
