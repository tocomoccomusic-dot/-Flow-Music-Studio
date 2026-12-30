import { useState } from "react";
import type { FlowTrack } from "../types";
import { getHarmonicMatch, parseCamelotKey } from "../utils/camelot";
import { estimateTrackEnergy } from "../utils/recommendations";

export interface ArcPoint {
  track: FlowTrack;
  phase?: string | null;
}

interface EnergyArcChartProps {
  items: ArcPoint[];
  activeTrackId?: string | null;
  onSelectTrack: (track: FlowTrack) => void;
}

function getLinkColor(relation: string | null | undefined): string {
  if (relation === "exact" || relation === "relative" || relation === "adjacent-up" || relation === "adjacent-down") {
    return "#10b981"; // smooth harmonic
  }
  if (relation === "energy") {
    return "#f59e0b"; // energy shift
  }
  if (relation === "clash") {
    return "#f43f5e"; // non-adjacent
  }
  return "rgba(255,255,255,0.22)";
}

export function EnergyArcChart({ items, activeTrackId, onSelectTrack }: EnergyArcChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (items.length === 0) return null;

  const width = 760;
  const height = 170;
  const padL = 36;
  const padR = 20;
  const padT = 22;
  const padB = 34;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const points = items.map((item, i) => {
    const x = items.length === 1 ? padL + innerW * 0.5 : padL + (i / (items.length - 1)) * innerW;
    const energy = estimateTrackEnergy(item.track, item.phase);
    const y = padT + (1 - energy / 100) * innerH;
    const prevKey = i > 0 ? items[i - 1].track.musicalKey : null;
    const match = i > 0 ? getHarmonicMatch(prevKey, item.track.musicalKey) : null;
    const camelot = parseCamelotKey(item.track.musicalKey);
    return {
      idx: i,
      x,
      y,
      energy,
      track: item.track,
      phase: item.phase,
      match,
      camelot,
    };
  });

  const hovered = hoverIdx !== null ? points[hoverIdx] : null;
  const areaPath =
    points.length > 1
      ? `M ${points[0].x} ${padT + innerH} ` +
        points.map((p) => `L ${p.x} ${p.y}`).join(" ") +
        ` L ${points[points.length - 1].x} ${padT + innerH} Z`
      : "";

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#131317] p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-zinc-100">Energy, BPM &amp; Camelot Arc</h3>
          <p className="text-xs text-zinc-500">
            {hovered
              ? `${String(hovered.idx + 1).padStart(2, "0")}. ${hovered.track.title} · ${hovered.track.bpm ?? "?"} BPM${hovered.camelot ? ` · ${hovered.camelot.code}` : ""}${hovered.match ? ` (${hovered.match.shortLabel})` : ""}`
              : "Click any point to play. Line colors show harmonic continuity between tracks."}
          </p>
        </div>

        <div className="flex items-center gap-3 text-[11px] text-zinc-400">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-emerald-400 inline-block" /> Smooth key
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-amber-400 inline-block" /> Energy jump
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-rose-400 inline-block" /> Clash
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-44 block overflow-visible"
        role="img"
        aria-label="Set energy and harmonic continuity chart"
      >
        <defs>
          <linearGradient id="energyFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(245, 158, 11, 0.22)" />
            <stop offset="100%" stopColor="rgba(245, 158, 11, 0.0)" />
          </linearGradient>
        </defs>

        {/* Horizontal guidelines */}
        {[25, 50, 75, 100].map((val) => {
          const gy = padT + (1 - val / 100) * innerH;
          return (
            <g key={val}>
              <line
                x1={padL}
                y1={gy}
                x2={width - padR}
                y2={gy}
                stroke="rgba(255,255,255,0.06)"
                strokeWidth="1"
              />
              <text
                x={padL - 8}
                y={gy + 3}
                textAnchor="end"
                className="fill-zinc-600 text-[9px] font-mono"
              >
                {val}
              </text>
            </g>
          );
        })}

        {/* Area fill */}
        {areaPath && <path d={areaPath} fill="url(#energyFill)" />}

        {/* Harmonic transition segments */}
        {points.slice(1).map((p, idx) => {
          const prev = points[idx];
          return (
            <line
              key={`seg-${p.track.id}-${idx}`}
              x1={prev.x}
              y1={prev.y}
              x2={p.x}
              y2={p.y}
              stroke={getLinkColor(p.match?.relation)}
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          );
        })}

        {/* Track nodes */}
        {points.map((p) => {
          const isActive = activeTrackId === p.track.id;
          const isHover = hoverIdx === p.idx;
          return (
            <g
              key={`pt-${p.track.id}-${p.idx}`}
              className="cursor-pointer"
              onMouseEnter={() => setHoverIdx(p.idx)}
              onMouseLeave={() => setHoverIdx(null)}
              onClick={() => onSelectTrack(p.track)}
            >
              <circle cx={p.x} cy={p.y} r="14" fill="transparent" />
              <circle
                cx={p.x}
                cy={p.y}
                r={isActive || isHover ? 5.5 : 4}
                fill={isActive ? "#f59e0b" : "#0b0b0d"}
                stroke={isActive || isHover ? "#fafafa" : getLinkColor(p.match?.relation)}
                strokeWidth={isActive || isHover ? 2 : 2}
              />
              {points.length <= 24 && (
                <text
                  x={p.x}
                  y={height - 12}
                  textAnchor="middle"
                  className={`text-[9px] font-mono ${isActive || isHover ? "fill-zinc-100" : "fill-zinc-500"}`}
                >
                  {String(p.idx + 1).padStart(2, "0")}
                </text>
              )}
              {p.track.bpm && points.length <= 20 && (
                <text
                  x={p.x}
                  y={p.y - 9}
                  textAnchor="middle"
                  className="fill-zinc-500 text-[8px] font-mono"
                >
                  {p.track.bpm}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
