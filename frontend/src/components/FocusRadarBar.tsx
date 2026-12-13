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
      className="mb-3 flex flex-wrap items-center gap-2"
      role="region"
      aria-label="专项雷达"
    >
      <span className="flex items-center gap-1 text-[11px] font-medium text-[#A39E98]">
        <Radio className="h-3 w-3 text-[#615D59]" aria-hidden="true" />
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
                  ? "border-[#0075DE]/35 bg-[#EEF6FF] font-medium text-[#0075DE]"
                  : "border-[#E6E6E6] bg-[#F6F5F4] text-[#31302E] hover:bg-[#F0EFEE]"
              }`}
            >
              <span>{radar.name}</span>
              <span className="text-[11px] text-[#615D59] tabular-nums">
                {radar.matched_count} 封
              </span>
              <span
                className={`text-[10.5px] tabular-nums ${
                  radar.is_expiring_soon ? "text-[#DD5B00]" : "text-[#A39E98]"
                }`}
              >
                {radar.is_expired ? "已到期" : `剩${radar.days_remaining}天`}
              </span>
              {selected && <X className="h-3 w-3 text-[#0075DE]" aria-hidden="true" />}
            </button>

            {radar.is_expiring_soon && (
              <div className="flex items-center gap-1 text-[11px]">
                <button
                  type="button"
                  onClick={() => onRenewRadar(radar.id)}
                  title="续期 30 天"
                  className="inline-flex cursor-pointer items-center gap-0.5 rounded-md border border-[#E6E6E6] bg-white px-1.5 py-0.5 text-[#615D59] hover:text-[#0075DE]"
                >
                  <RotateCw className="h-2.5 w-2.5" aria-hidden="true" />
                  续期
                </button>
                <button
                  type="button"
                  onClick={() => onArchiveRadar(radar.id)}
                  title="归档雷达"
                  className="inline-flex cursor-pointer items-center gap-0.5 rounded-md border border-[#E6E6E6] bg-white px-1.5 py-0.5 text-[#615D59] hover:text-[#31302E]"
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
