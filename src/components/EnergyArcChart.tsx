import { useMemo, useState } from "react";
import { Activity, SlidersHorizontal } from "lucide-react";
import type { FlowTrack } from "../types";
import { getHarmonicMatch, parseCamelotKey, type HarmonicRelation } from "../utils/camelot";
import { estimateTrackEnergy } from "../utils/recommendations";
import { useI18n } from "../utils/i18n";

export interface ArcPoint {
  track: FlowTrack;
  phase?: string | null;
}

interface EnergyArcChartProps {
  items: ArcPoint[];
  activeTrackId?: string | null;
  onSelectTrack: (track: FlowTrack) => void;
  onEditTransition?: (index: number) => void;
}

function getLinkColor(relation: HarmonicRelation | null | undefined): string {
  if (
    relation === "exact" ||
    relation === "relative" ||
    relation === "adjacent-up" ||
    relation === "adjacent-down"
  ) {
    return "#10b981"; // smooth harmonic
  }
  if (relation === "energy") {
    return "#f59e0b"; // energy shift
  }
  if (relation === "clash") {
    return "#f43f5e"; // non-adjacent
  }
  return "rgba(255,255,255,0.28)";
}

/** Build a smooth horizontal-tangent cubic Bezier segment between two points. */
function smoothSegmentPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = (x2 - x1) * 0.45;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} C ${(x1 + dx).toFixed(2)} ${y1.toFixed(2)}, ${(x2 - dx).toFixed(2)} ${y2.toFixed(2)}, ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

function smoothAreaPath(pts: Array<{ x: number; y: number }>, baseY: number): string {
  if (pts.length < 2) return "";
  let d = `M ${pts[0].x.toFixed(2)} ${baseY.toFixed(2)} L ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 1; i < pts.length; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const dx = (p1.x - p0.x) * 0.45;
    d += ` C ${(p0.x + dx).toFixed(2)} ${p0.y.toFixed(2)}, ${(p1.x - dx).toFixed(2)} ${p1.y.toFixed(2)}, ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
  }
  d += ` L ${pts[pts.length - 1].x.toFixed(2)} ${baseY.toFixed(2)} Z`;
  return d;
}

export function EnergyArcChart({
  items,
  activeTrackId,
  onSelectTrack,
  onEditTransition,
}: EnergyArcChartProps) {
  const { lang } = useI18n();
  const isEs = lang === "es";

  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [curveMode, setCurveMode] = useState<"smooth" | "linear">("smooth");
  const [showBpmOverlay, setShowBpmOverlay] = useState(true);

  const width = 820;
  const height = 210;
  const padL = 38;
  const padR = 40;
  const padT = 26;
  const padB = 38;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const baseY = padT + innerH;

  const { points, stats, bpmRange } = useMemo(() => {
    const bpmValues = items
      .map((i) => i.track.bpm)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
    const minBpm = bpmValues.length > 0 ? Math.min(...bpmValues) : 120;
    const maxBpm = bpmValues.length > 0 ? Math.max(...bpmValues) : 130;
    const spanBpm = Math.max(4, maxBpm - minBpm);

    const pts = items.map((item, i) => {
      const x = items.length === 1 ? padL + innerW * 0.5 : padL + (i / (items.length - 1)) * innerW;
      const energy = estimateTrackEnergy(item.track, item.phase);
      const y = padT + (1 - energy / 100) * innerH;
      const prev = i > 0 ? items[i - 1] : null;
      const prevEnergy = prev ? estimateTrackEnergy(prev.track, prev.phase) : energy;
      const deltaEnergy = i > 0 ? Math.round(energy - prevEnergy) : 0;
      const deltaBpm =
        i > 0 && item.track.bpm && prev?.track.bpm
          ? Math.round((item.track.bpm - prev.track.bpm) * 10) / 10
          : null;
      const match = i > 0 ? getHarmonicMatch(prev?.track.musicalKey, item.track.musicalKey) : null;
      const camelot = parseCamelotKey(item.track.musicalKey);
      const prevCamelot = prev ? parseCamelotKey(prev.track.musicalKey) : null;
      const bpmY =
        item.track.bpm && bpmValues.length > 0
          ? padT + (1 - (item.track.bpm - minBpm + (spanBpm - (maxBpm - minBpm)) * 0.5) / spanBpm) * innerH
          : null;

      return {
        idx: i,
        x,
        y,
        bpmY,
        energy: Math.round(energy),
        deltaEnergy,
        deltaBpm,
        track: item.track,
        phase: item.phase,
        match,
        camelot,
        prevCamelot,
      };
    });

    const avgEnergy =
      pts.length > 0 ? Math.round(pts.reduce((s, p) => s + p.energy, 0) / pts.length) : 0;
    const peakEnergy = pts.length > 0 ? Math.max(...pts.map((p) => p.energy)) : 0;
    const evaluatedLinks = pts.slice(1).filter((p) => p.match);
    const smoothLinks = evaluatedLinks.filter(
      (p) =>
        p.match?.relation === "exact" ||
        p.match?.relation === "relative" ||
        p.match?.relation === "adjacent-up" ||
        p.match?.relation === "adjacent-down"
    ).length;
    const harmonicPct =
      evaluatedLinks.length > 0 ? Math.round((smoothLinks / evaluatedLinks.length) * 100) : null;

    return {
      points: pts,
      stats: {
        avgEnergy,
        peakEnergy,
        harmonicPct,
        hasBpm: bpmValues.length > 0,
        bpmLabel:
          bpmValues.length > 0
            ? minBpm === maxBpm
              ? `${minBpm}`
              : `${minBpm}–${maxBpm}`
            : "—",
      },
      bpmRange: { minBpm, maxBpm },
    };
  }, [items, innerW, innerH]);

  if (items.length === 0) return null;

  const hovered = hoverIdx !== null ? points[hoverIdx] : null;
  const barWidth = Math.max(4, Math.min(18, (innerW / Math.max(1, points.length)) * 0.42));

  const areaPath =
    curveMode === "smooth"
      ? smoothAreaPath(points, baseY)
      : points.length > 1
        ? `M ${points[0].x} ${baseY} ` +
          points.map((p) => `L ${p.x} ${p.y}`).join(" ") +
          ` L ${points[points.length - 1].x} ${baseY} Z`
        : "";

  const bpmPts = points.filter((p) => p.bpmY !== null) as Array<
    (typeof points)[number] & { bpmY: number }
  >;
  const bpmPath =
    bpmPts.length > 1
      ? bpmPts
          .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(2)} ${p.bpmY.toFixed(2)}`)
          .join(" ")
      : "";

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#131317] p-5 space-y-4">
      {/* Header + Stats + Toggles */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-amber-400 shrink-0" />
            <h3 className="text-sm font-semibold text-zinc-100">
              {isEs ? "Curva Dinámica de Energía & Transiciones" : "Dynamic Energy & Transition Curve"}
            </h3>
          </div>
          <p className="text-xs text-zinc-400 truncate">
            {hovered ? (
              <>
                <span className="font-mono text-zinc-200">
                  {String(hovered.idx + 1).padStart(2, "0")}.
                </span>{" "}
                <span className="text-zinc-100 font-medium">{hovered.track.title}</span>
                {" · "}
                <span className="font-mono text-amber-300">E{hovered.energy}</span>
                {hovered.idx > 0 && (
                  <span
                    className={`font-mono ml-1 ${
                      hovered.deltaEnergy > 0
                        ? "text-emerald-400"
                        : hovered.deltaEnergy < 0
                          ? "text-sky-400"
                          : "text-zinc-500"
                    }`}
                  >
                    ({hovered.deltaEnergy > 0 ? `+${hovered.deltaEnergy}` : hovered.deltaEnergy})
                  </span>
                )}
                {hovered.track.bpm ? ` · ${hovered.track.bpm} BPM` : ""}
                {hovered.deltaBpm !== null && hovered.deltaBpm !== 0
                  ? ` (${hovered.deltaBpm > 0 ? `+${hovered.deltaBpm}` : hovered.deltaBpm})`
                  : ""}
                {hovered.camelot
                  ? ` · ${hovered.prevCamelot ? `${hovered.prevCamelot.code}→` : ""}${hovered.camelot.code}`
                  : ""}
                {hovered.match ? ` (${hovered.match.shortLabel})` : ""}
                {hovered.phase ? ` · ${hovered.phase}` : ""}
              </>
            ) : isEs ? (
              "Pasa el cursor para ver saltos de energía/BPM. Haz clic en cualquier punto para reproducir."
            ) : (
              "Hover any point to inspect energy/BPM deltas across transitions. Click a node to play."
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center p-0.5 rounded-lg bg-[#0b0b0d] border border-white/10 text-[11px]">
            <button
              type="button"
              onClick={() => setCurveMode("smooth")}
              className={`px-2 py-1 rounded-md transition-colors ${
                curveMode === "smooth"
                  ? "bg-zinc-100 text-zinc-950 font-medium"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {isEs ? "Curva" : "Curve"}
            </button>
            <button
              type="button"
              onClick={() => setCurveMode("linear")}
              className={`px-2 py-1 rounded-md transition-colors ${
                curveMode === "linear"
                  ? "bg-zinc-100 text-zinc-950 font-medium"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {isEs ? "Lineal" : "Linear"}
            </button>
          </div>

          {stats.hasBpm && (
            <button
              type="button"
              onClick={() => setShowBpmOverlay((v) => !v)}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap ${
                showBpmOverlay
                  ? "border-sky-500/40 bg-sky-500/10 text-sky-300"
                  : "border-white/10 bg-[#0b0b0d] text-zinc-400 hover:text-zinc-200"
              }`}
            >
              BPM
            </button>
          )}
        </div>
      </div>

      {/* Summary Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="rounded-lg border border-white/[0.06] bg-[#0b0b0d] px-3 py-2">
          <div className="text-[10px] text-zinc-500">{isEs ? "Energía prom." : "Avg Energy"}</div>
          <div className="text-sm font-mono font-semibold text-zinc-100">{stats.avgEnergy}</div>
        </div>
        <div className="rounded-lg border border-white/[0.06] bg-[#0b0b0d] px-3 py-2">
          <div className="text-[10px] text-zinc-500">{isEs ? "Pico" : "Peak Energy"}</div>
          <div className="text-sm font-mono font-semibold text-amber-300">{stats.peakEnergy}</div>
        </div>
        <div className="rounded-lg border border-white/[0.06] bg-[#0b0b0d] px-3 py-2">
          <div className="text-[10px] text-zinc-500">{isEs ? "Rango BPM" : "BPM Range"}</div>
          <div className="text-sm font-mono font-semibold text-sky-300">{stats.bpmLabel}</div>
        </div>
        <div className="rounded-lg border border-white/[0.06] bg-[#0b0b0d] px-3 py-2">
          <div className="text-[10px] text-zinc-500">
            {isEs ? "Flujo armónico" : "Harmonic Flow"}
          </div>
          <div className="text-sm font-mono font-semibold text-emerald-300">
            {stats.harmonicPct !== null ? `${stats.harmonicPct}%` : "—"}
          </div>
        </div>
      </div>

      {/* SVG Chart */}
      <div className="relative">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-52 block overflow-visible"
          role="img"
          aria-label="Dynamic set energy curve and harmonic transitions"
        >
          <defs>
            <linearGradient id="dynamicEnergyFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgba(245, 158, 11, 0.24)" />
              <stop offset="65%" stopColor="rgba(16, 185, 129, 0.08)" />
              <stop offset="100%" stopColor="rgba(16, 185, 129, 0.0)" />
            </linearGradient>
          </defs>

          {/* Horizontal energy zone bands & guidelines */}
          {[25, 50, 75, 100].map((val) => {
            const gy = padT + (1 - val / 100) * innerH;
            return (
              <g key={val}>
                <line
                  x1={padL}
                  y1={gy}
                  x2={width - padR}
                  y2={gy}
                  stroke={val === 50 ? "rgba(255,255,255,0.09)" : "rgba(255,255,255,0.05)"}
                  strokeDasharray={val === 50 ? "3 3" : undefined}
                  strokeWidth="1"
                />
                <text
                  x={padL - 8}
                  y={gy + 3}
                  textAnchor="end"
                  className="fill-zinc-500 text-[9px] font-mono"
                >
                  {val}
                </text>
              </g>
            );
          })}

          {/* Right axis labels for BPM overlay */}
          {showBpmOverlay && stats.hasBpm && (
            <>
              <text
                x={width - padR + 8}
                y={padT + 4}
                textAnchor="start"
                className="fill-sky-400/70 text-[9px] font-mono"
              >
                {bpmRange.maxBpm}
              </text>
              <text
                x={width - padR + 8}
                y={baseY + 2}
                textAnchor="start"
                className="fill-sky-400/70 text-[9px] font-mono"
              >
                {bpmRange.minBpm}
              </text>
            </>
          )}

          {/* Subtle per-track energy bars */}
          {points.map((p) => {
            const isActive = activeTrackId === p.track.id;
            const isHover = hoverIdx === p.idx;
            return (
              <rect
                key={`bar-${p.track.id}-${p.idx}`}
                x={p.x - barWidth / 2}
                y={p.y}
                width={barWidth}
                height={Math.max(2, baseY - p.y)}
                rx={2}
                fill={
                  isActive
                    ? "rgba(245, 158, 11, 0.24)"
                    : isHover
                      ? "rgba(255, 255, 255, 0.14)"
                      : "rgba(255, 255, 255, 0.04)"
                }
              />
            );
          })}

          {/* Area fill */}
          {areaPath && <path d={areaPath} fill="url(#dynamicEnergyFill)" />}

          {/* BPM dashed overlay */}
          {showBpmOverlay && bpmPath && (
            <path
              d={bpmPath}
              fill="none"
              stroke="rgba(56, 189, 248, 0.6)"
              strokeWidth="1.5"
              strokeDasharray="4 4"
            />
          )}

          {/* Vertical hover crosshair */}
          {hovered && (
            <line
              x1={hovered.x}
              y1={padT}
              x2={hovered.x}
              y2={baseY}
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="1"
              strokeDasharray="2 3"
            />
          )}

          {/* Transition segments colored by harmonic continuity */}
          {points.slice(1).map((p, idx) => {
            const prev = points[idx];
            const d =
              curveMode === "smooth"
                ? smoothSegmentPath(prev.x, prev.y, p.x, p.y)
                : `M ${prev.x.toFixed(2)} ${prev.y.toFixed(2)} L ${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
            const midX = (prev.x + p.x) / 2;
            const midY = (prev.y + p.y) / 2;
            const isHighlighted = hoverIdx === p.idx || hoverIdx === prev.idx;

            return (
              <g key={`seg-${p.track.id}-${idx}`}>
                <path
                  d={d}
                  fill="none"
                  stroke={getLinkColor(p.match?.relation)}
                  strokeWidth={isHighlighted ? 3.5 : 2.5}
                  strokeLinecap="round"
                  opacity={hoverIdx === null || isHighlighted ? 1 : 0.45}
                />
                {isHighlighted && Math.abs(p.deltaEnergy) > 0 && (
                  <g transform={`translate(${midX}, ${Math.max(padT + 8, midY - 12)})`}>
                    <rect
                      x="-18"
                      y="-9"
                      width="36"
                      height="16"
                      rx="4"
                      fill="#0b0b0d"
                      stroke={getLinkColor(p.match?.relation)}
                      strokeWidth="1"
                    />
                    <text
                      textAnchor="middle"
                      y="2.5"
                      className="fill-zinc-100 text-[8.5px] font-mono font-semibold"
                    >
                      {p.deltaEnergy > 0 ? `+${p.deltaEnergy}` : `${p.deltaEnergy}`}
                    </text>
                  </g>
                )}
              </g>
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
                <circle cx={p.x} cy={p.y} r="16" fill="transparent" />
                {(isActive || isHover) && (
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r="9.5"
                    fill={isActive ? "rgba(245,158,11,0.22)" : "rgba(255,255,255,0.14)"}
                  />
                )}
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={isActive || isHover ? 5.5 : 4}
                  fill={isActive ? "#f59e0b" : "#0b0b0d"}
                  stroke={isActive || isHover ? "#fafafa" : getLinkColor(p.match?.relation)}
                  strokeWidth="2"
                />
                {points.length <= 24 && (
                  <text
                    x={p.x}
                    y={height - 18}
                    textAnchor="middle"
                    className={`text-[9px] font-mono ${isActive || isHover ? "fill-zinc-100 font-semibold" : "fill-zinc-500"}`}
                  >
                    {String(p.idx + 1).padStart(2, "0")}
                  </text>
                )}
                {p.camelot && points.length <= 18 && (
                  <text
                    x={p.x}
                    y={height - 7}
                    textAnchor="middle"
                    className="fill-zinc-600 text-[8px] font-mono"
                  >
                    {p.camelot.code}
                  </text>
                )}
                {(isHover || (points.length <= 16 && p.energy)) && (
                  <text
                    x={p.x}
                    y={Math.max(10, p.y - 10)}
                    textAnchor="middle"
                    className={`text-[8.5px] font-mono ${isHover ? "fill-amber-300 font-semibold" : "fill-zinc-400"}`}
                  >
                    {p.energy}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Footer Legend + Quick Edit Transition action */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-white/[0.06]">
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-emerald-400 inline-block" />
            {isEs ? "Clave fluida" : "Smooth key"}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-amber-400 inline-block" />
            {isEs ? "Salto energía (±2)" : "Energy jump (±2)"}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-rose-400 inline-block" />
            {isEs ? "Choque tonal" : "Clash"}
          </span>
          {showBpmOverlay && stats.hasBpm && (
            <span className="flex items-center gap-1.5">
              <span className="w-3 border-t border-dashed border-sky-400 inline-block" />
              BPM
            </span>
          )}
        </div>

        {onEditTransition && hovered && hovered.idx > 0 && (
          <button
            type="button"
            onClick={() => onEditTransition(hovered.idx - 1)}
            className="px-2.5 py-1 rounded-md border border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 text-[11px] font-medium flex items-center gap-1.5 transition-colors"
          >
            <SlidersHorizontal className="w-3 h-3" />
            {isEs
              ? `Editar transición ${String(hovered.idx).padStart(2, "0")}→${String(hovered.idx + 1).padStart(2, "0")}`
              : `Edit transition ${String(hovered.idx).padStart(2, "0")}→${String(hovered.idx + 1).padStart(2, "0")}`}
          </button>
        )}
      </div>
    </div>
  );
}
