import { useMemo, useRef, useState } from "react";
import { Clock, SlidersHorizontal, ZoomIn, ZoomOut } from "lucide-react";
import type { FlowTrack } from "../types";
import { getHarmonicMatch, parseCamelotKey, type HarmonicRelation } from "../utils/camelot";
import {
  transitionPairKey,
  type TrackMixPoints,
  type TransitionCurveType,
  type TransitionOverride,
} from "../utils/djStorage";
import { estimateTrackEnergy } from "../utils/recommendations";
import { useI18n } from "../utils/i18n";

export interface TimelineEntry {
  track: FlowTrack;
  phase?: string | null;
}

interface SetTimelineChartProps {
  items: TimelineEntry[];
  mixPointsMap?: Record<string, TrackMixPoints>;
  transitionOverrides?: Record<string, TransitionOverride>;
  activeTrackId?: string | null;
  onSelectTrack: (track: FlowTrack) => void;
  onEditTransition?: (transitionIndex: number) => void;
}

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
}

function relationStroke(rel: HarmonicRelation | null | undefined): string {
  if (
    rel === "exact" ||
    rel === "relative" ||
    rel === "adjacent-up" ||
    rel === "adjacent-down"
  ) {
    return "#10b981";
  }
  if (rel === "energy") return "#f59e0b";
  if (rel === "clash") return "#f43f5e";
  return "#a1a1aa";
}

function curveLabel(curve: TransitionCurveType, isEs: boolean): string {
  switch (curve) {
    case "troxler":
      return isEs ? "Seth Troxler Rotativo" : "Seth Troxler Rotary";
    case "bass-swap":
      return isEs ? "Corte bajos" : "Bass Swap";
    case "smooth":
      return isEs ? "Suave" : "Smooth";
    case "filter-cut":
      return isEs ? "Filtro HPF" : "Filter Cut";
    case "drop":
      return isEs ? "Drop directo" : "Hard Drop";
  }
}

export function SetTimelineChart({
  items,
  mixPointsMap = {},
  transitionOverrides = {},
  activeTrackId,
  onSelectTrack,
  onEditTransition,
}: SetTimelineChartProps) {
  const { lang } = useI18n();
  const isEs = lang === "es";

  const [zoom, setZoom] = useState<1 | 2 | 3>(1);
  const [hoverSec, setHoverSec] = useState<number | null>(null);
  const [hoveredTransIdx, setHoveredTransIdx] = useState<number | null>(null);
  const chartAreaRef = useRef<HTMLDivElement | null>(null);

  const timeline = useMemo(() => {
    const blocks: Array<{
      idx: number;
      track: FlowTrack;
      phase?: string | null;
      lane: 0 | 1; // 0 = top (Deck A), 1 = bottom (Deck B)
      startSec: number;
      endSec: number;
      playDurSec: number;
      energy: number;
      camelot: string | null;
      hasCustomMix: boolean;
    }> = [];

    const transitions: Array<{
      idx: number; // index of outgoing track
      startSec: number;
      endSec: number;
      midSec: number;
      overlapSec: number;
      beats: number;
      curve: TransitionCurveType;
      relation: HarmonicRelation | null;
      shortLabel: string;
      fromTitle: string;
      toTitle: string;
      fromKey: string | null;
      toKey: string | null;
      deltaEnergy: number;
      isCustom: boolean;
    }> = [];

    let cursor = 0;

    for (let i = 0; i < items.length; i++) {
      const { track, phase } = items[i];
      const rawDur = track.durationSec > 0 ? track.durationSec : 210;
      const customMix = mixPointsMap[track.id];
      const mixIn =
        typeof customMix?.mixInSec === "number" && customMix.mixInSec >= 0
          ? Math.min(rawDur - 10, customMix.mixInSec)
          : 0;
      const mixOut =
        typeof customMix?.mixOutSec === "number" && customMix.mixOutSec > mixIn + 8
          ? Math.min(rawDur, customMix.mixOutSec)
          : rawDur;
      const playDurSec = Math.max(12, mixOut - mixIn);

      let startSec = cursor;
      if (i > 0) {
        const prevBlock = blocks[i - 1];
        const pairKey = transitionPairKey(prevBlock.track.id, track.id);
        const ov = transitionOverrides[pairKey];
        const curve: TransitionCurveType = ov?.curve ?? "troxler";
        const bpm = prevBlock.track.bpm ?? track.bpm ?? 126;
        const beats = curve === "drop" ? 1 : ov?.beats ?? 64;
        const rawOverlap = curve === "drop" ? 0.5 : (beats * 60) / Math.max(60, bpm);
        const maxSafe = Math.min(prevBlock.playDurSec, playDurSec) * 0.45;
        const overlapSec = Math.max(0.5, Math.min(maxSafe, rawOverlap));

        startSec = Math.max(0, prevBlock.endSec - overlapSec);
        const transStart = startSec;
        const transEnd = prevBlock.endSec;
        const match = getHarmonicMatch(prevBlock.track.musicalKey, track.musicalKey);
        const energyCur = Math.round(estimateTrackEnergy(track, phase));

        transitions.push({
          idx: i - 1,
          startSec: transStart,
          endSec: transEnd,
          midSec: (transStart + transEnd) / 2,
          overlapSec,
          beats,
          curve,
          relation: match?.relation ?? null,
          shortLabel: match?.shortLabel ?? "—",
          fromTitle: prevBlock.track.title,
          toTitle: track.title,
          fromKey: parseCamelotKey(prevBlock.track.musicalKey)?.code ?? null,
          toKey: parseCamelotKey(track.musicalKey)?.code ?? null,
          deltaEnergy: energyCur - prevBlock.energy,
          isCustom: Boolean(ov),
        });
      }

      const endSec = startSec + playDurSec;
      blocks.push({
        idx: i,
        track,
        phase,
        lane: (i % 2) as 0 | 1,
        startSec,
        endSec,
        playDurSec,
        energy: Math.round(estimateTrackEnergy(track, phase)),
        camelot: parseCamelotKey(track.musicalKey)?.code ?? null,
        hasCustomMix: Boolean(customMix?.mixInSec !== undefined || customMix?.mixOutSec !== undefined),
      });

      cursor = endSec;
    }

    const totalSec = Math.max(1, cursor);

    // Choose clean time ruler tick spacing
    const targetTicks = 7 * zoom;
    const rawStep = totalSec / targetTicks;
    const niceSteps = [30, 60, 120, 180, 300, 600, 900, 1200, 1800];
    const tickStep = niceSteps.find((s) => s >= rawStep) ?? 1800;
    const ticks: number[] = [];
    for (let t = 0; t <= totalSec; t += tickStep) {
      ticks.push(t);
    }

    return { blocks, transitions, totalSec, ticks };
  }, [items, mixPointsMap, transitionOverrides, zoom]);

  if (items.length === 0) return null;

  const { blocks, transitions, totalSec, ticks } = timeline;
  const pct = (sec: number) => `${Math.max(0, Math.min(100, (sec / totalSec) * 100))}%`;

  // SVG continuous energy flow polyline across real time (0..1000 x 0..84)
  const envPoints = blocks.map((b) => ({
    x: ((b.startSec + b.endSec) / 2 / totalSec) * 1000,
    y: 12 + (1 - b.energy / 100) * 60,
    energy: b.energy,
    startX: (b.startSec / totalSec) * 1000,
    endX: (b.endSec / totalSec) * 1000,
  }));

  const fullEnvelopePath = (() => {
    if (envPoints.length === 0) return "";
    const first = envPoints[0];
    const last = envPoints[envPoints.length - 1];
    let d = `M 0 ${first.y.toFixed(1)} L ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
    for (let i = 1; i < envPoints.length; i++) {
      const p0 = envPoints[i - 1];
      const p1 = envPoints[i];
      const dx = (p1.x - p0.x) * 0.45;
      d += ` C ${(p0.x + dx).toFixed(1)} ${p0.y.toFixed(1)}, ${(p1.x - dx).toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
    }
    d += ` L 1000 ${last.y.toFixed(1)}`;
    return d;
  })();

  const fullAreaPath = fullEnvelopePath
    ? `${fullEnvelopePath} L 1000 84 L 0 84 Z`
    : "";

  const activeHoverTrans =
    hoveredTransIdx !== null ? transitions[hoveredTransIdx] ?? null : null;

  const hoverInfo = (() => {
    if (activeHoverTrans) return null;
    if (hoverSec === null) return null;
    const active = blocks.filter((b) => hoverSec >= b.startSec && hoverSec <= b.endSec);
    return {
      time: hoverSec,
      tracks: active,
      nearTrans:
        transitions.find(
          (tr) => Math.abs(hoverSec - tr.midSec) <= Math.max(8, totalSec * 0.014)
        ) ?? null,
    };
  })();

  const customCount = transitions.filter((tr) => tr.isCustom).length;

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#131317] p-5 space-y-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-sky-400 shrink-0" />
            <h3 className="text-sm font-semibold text-zinc-100">
              {isEs ? "Línea de Tiempo del Set & Puntos de Mezcla" : "Interactive Set Timeline & Mix Points"}
            </h3>
            <span className="text-[11px] font-mono text-zinc-500">
              {formatClock(totalSec)} · {transitions.length}{" "}
              {isEs ? "transiciones" : "mix points"}
              {customCount > 0 ? ` (${customCount} ${isEs ? "edit." : "custom"})` : ""}
            </span>
          </div>

          <p className="text-xs text-zinc-400 truncate">
            {activeHoverTrans ? (
              <>
                <span className="font-mono text-zinc-200">
                  {formatClock(activeHoverTrans.midSec)}
                </span>
                {" · "}
                <span className="text-zinc-100 font-medium">
                  {activeHoverTrans.fromTitle} → {activeHoverTrans.toTitle}
                </span>
                {" · "}
                <span className="font-mono text-amber-300">
                  {activeHoverTrans.curve === "drop"
                    ? curveLabel("drop", isEs)
                    : `${activeHoverTrans.beats}b ${curveLabel(activeHoverTrans.curve, isEs)}`}
                </span>
                {activeHoverTrans.fromKey && activeHoverTrans.toKey && (
                  <span className="font-mono text-zinc-300">
                    {" · "}
                    {activeHoverTrans.fromKey}→{activeHoverTrans.toKey} ({activeHoverTrans.shortLabel})
                  </span>
                )}
              </>
            ) : hoverInfo ? (
              <>
                <span className="font-mono text-zinc-200">{formatClock(hoverInfo.time)}</span>
                {hoverInfo.tracks.length > 0 && (
                  <>
                    {" · "}
                    <span className="text-zinc-100">
                      {hoverInfo.tracks.map((t) => `${String(t.idx + 1).padStart(2, "0")}. ${t.track.title}`).join(" + ")}
                    </span>
                    {" · "}
                    <span className="font-mono text-amber-300">
                      E{hoverInfo.tracks[hoverInfo.tracks.length - 1].energy}
                    </span>
                  </>
                )}
                {hoverInfo.nearTrans && (
                  <span className="text-emerald-300 ml-1.5">
                    · {isEs ? "Clic para editar mezcla" : "Click diamond to edit mix"}
                  </span>
                )}
              </>
            ) : isEs ? (
              "Bloques a escala real en Deck A/B. Haz clic en un bloque para reproducir o en un marcador de mezcla para editar."
            ) : (
              "Time-scaled Deck A/B mix arrangement. Click any block to play, or click a mix marker to edit transition curves."
            )}
          </p>
        </div>

        {/* Zoom Controls */}
        <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#0b0b0d] p-0.5 shrink-0">
          <button
            type="button"
            disabled={zoom === 1}
            onClick={() => setZoom((z) => (z === 3 ? 2 : 1))}
            aria-label="Zoom out timeline"
            className="p-1 text-zinc-400 hover:text-zinc-100 disabled:opacity-35 transition-colors"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="px-1.5 text-[11px] font-mono text-zinc-300 tabular-nums">{zoom}×</span>
          <button
            type="button"
            disabled={zoom === 3}
            onClick={() => setZoom((z) => (z === 1 ? 2 : 3))}
            aria-label="Zoom in timeline"
            className="p-1 text-zinc-400 hover:text-zinc-100 disabled:opacity-35 transition-colors"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Horizontally Scrollable Proportional Timeline */}
      <div className="overflow-x-auto pb-1">
        <div
          ref={chartAreaRef}
          style={{ width: `${zoom * 100}%`, minWidth: "100%" }}
          className="relative select-none"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            setHoverSec(ratio * totalSec);
          }}
          onMouseLeave={() => {
            setHoverSec(null);
            setHoveredTransIdx(null);
          }}
        >
          {/* Time Ruler */}
          <div className="relative h-5 border-b border-white/[0.08] mb-2">
            {ticks.map((t) => (
              <div
                key={t}
                style={{ left: pct(t) }}
                className="absolute bottom-0 flex flex-col items-start -translate-x-0.5 pointer-events-none"
              >
                <span className="text-[9px] font-mono text-zinc-500 leading-none mb-1 whitespace-nowrap">
                  {formatClock(t)}
                </span>
                <span className="w-px h-1.5 bg-white/15" />
              </div>
            ))}
          </div>

          {/* Lane 1: Energy Flow Curve + Mix Transition Markers */}
          <div className="relative h-20 rounded-t-lg border border-b-0 border-white/[0.07] bg-[#0b0b0d]/90 overflow-hidden">
            <svg
              viewBox="0 0 1000 84"
              preserveAspectRatio="none"
              className="absolute inset-0 w-full h-full pointer-events-none"
            >
              <defs>
                <linearGradient id="timelineEnergyGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="rgba(56, 189, 248, 0.24)" />
                  <stop offset="55%" stopColor="rgba(16, 185, 129, 0.12)" />
                  <stop offset="100%" stopColor="rgba(16, 185, 129, 0)" />
                </linearGradient>
              </defs>
              <line x1="0" y1="42" x2="1000" y2="42" stroke="rgba(255,255,255,0.06)" strokeDasharray="4 4" />
              {fullAreaPath && <path d={fullAreaPath} fill="url(#timelineEnergyGrad)" />}
              {fullEnvelopePath && (
                <path
                  d={fullEnvelopePath}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>

            {/* Transition vertical hairlines + clickable diamond markers */}
            {transitions.map((tr) => {
              const color = relationStroke(tr.relation);
              const isHov = hoveredTransIdx === tr.idx;
              return (
                <div
                  key={`tm-${tr.idx}`}
                  style={{ left: pct(tr.midSec) }}
                  className="absolute inset-y-0 -translate-x-1/2 z-10 flex flex-col items-center"
                >
                  <div
                    style={{ backgroundColor: color }}
                    className={`w-px h-full transition-opacity ${isHov ? "opacity-90" : "opacity-35"}`}
                  />
                  <button
                    type="button"
                    onMouseEnter={() => setHoveredTransIdx(tr.idx)}
                    onMouseLeave={() => setHoveredTransIdx(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditTransition?.(tr.idx);
                    }}
                    title={`${tr.fromTitle} → ${tr.toTitle} (${tr.beats}b ${tr.curve})`}
                    style={{
                      borderColor: color,
                      backgroundColor: isHov || tr.isCustom ? color : "#0b0b0d",
                    }}
                    className={`absolute top-2 w-3 h-3 rotate-45 border-2 transition-transform cursor-pointer ${
                      isHov ? "scale-125" : "hover:scale-125"
                    }`}
                    aria-label={`Edit transition ${tr.idx + 1}`}
                  />
                </div>
              );
            })}
          </div>

          {/* Lane 2: Alternating Deck A / Deck B Track Blocks */}
          <div className="relative h-[74px] rounded-b-lg border border-white/[0.07] bg-[#0d0d11] overflow-hidden">
            {/* Subtle lane divider */}
            <div className="absolute inset-x-0 top-1/2 border-t border-white/[0.05] pointer-events-none" />
            <span className="absolute left-1.5 top-1 text-[8px] font-mono text-zinc-600 pointer-events-none z-10">
              A
            </span>
            <span className="absolute left-1.5 bottom-1 text-[8px] font-mono text-amber-500/40 pointer-events-none z-10">
              B
            </span>

            {/* Track blocks */}
            {blocks.map((b) => {
              const isActive = activeTrackId === b.track.id;
              const isLaneA = b.lane === 0;
              return (
                <button
                  key={`blk-${b.track.id}-${b.idx}`}
                  type="button"
                  onClick={() => onSelectTrack(b.track)}
                  style={{
                    left: pct(b.startSec),
                    width: pct(b.playDurSec),
                    top: isLaneA ? "5px" : "39px",
                    height: "29px",
                  }}
                  title={`${String(b.idx + 1).padStart(2, "0")}. ${b.track.title} · ${formatClock(b.startSec)}–${formatClock(b.endSec)}${b.camelot ? ` · ${b.camelot}` : ""}${b.track.bpm ? ` · ${b.track.bpm} BPM` : ""}`}
                  className={`absolute rounded-md border px-2 flex items-center justify-between gap-1.5 overflow-hidden text-left transition-colors cursor-pointer ${
                    isActive
                      ? "border-amber-400 bg-amber-500/25 text-amber-100 z-20"
                      : isLaneA
                        ? "border-white/15 bg-zinc-800/70 text-zinc-200 hover:bg-zinc-700/80"
                        : "border-amber-500/30 bg-amber-500/12 text-amber-200/90 hover:bg-amber-500/22"
                  }`}
                >
                  <span className="text-[10px] font-medium truncate">
                    {String(b.idx + 1).padStart(2, "0")} {b.track.title}
                  </span>
                  {b.camelot && (
                    <span className="text-[9px] font-mono opacity-75 shrink-0 hidden sm:inline">
                      {b.camelot}
                    </span>
                  )}
                </button>
              );
            })}

            {/* Shaded overlap transition brackets spanning both lanes */}
            {transitions.map((tr) => {
              const color = relationStroke(tr.relation);
              const isHov = hoveredTransIdx === tr.idx;
              const minWidthPx = tr.curve === "drop" ? 4 : 8;
              return (
                <button
                  key={`ov-${tr.idx}`}
                  type="button"
                  onMouseEnter={() => setHoveredTransIdx(tr.idx)}
                  onMouseLeave={() => setHoveredTransIdx(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    onEditTransition?.(tr.idx);
                  }}
                  style={{
                    left: pct(tr.startSec),
                    width: `max(${minWidthPx}px, ${pct(tr.overlapSec)})`,
                    borderColor: color,
                    backgroundColor: isHov ? `${color}38` : `${color}1e`,
                  }}
                  className="absolute inset-y-0 border-x z-10 cursor-pointer transition-colors"
                  aria-label={`Transition overlap ${tr.idx + 1}`}
                />
              );
            })}
          </div>

          {/* Vertical Hover Scrubber Line */}
          {hoverSec !== null && (
            <div
              style={{ left: pct(hoverSec) }}
              className="pointer-events-none absolute top-5 bottom-0 w-px bg-white/40 z-30"
            />
          )}
        </div>
      </div>

      {/* Footer Legend + Quick Edit button */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500 pt-1 border-t border-white/[0.06]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rotate-45 border-2 border-emerald-400 inline-block scale-75" />
            {isEs ? "Mezcla armónica" : "Smooth mix point"}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rotate-45 border-2 border-amber-400 inline-block scale-75" />
            {isEs ? "Salto energía (±2)" : "Energy jump (±2)"}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rotate-45 border-2 border-rose-400 inline-block scale-75" />
            {isEs ? "Choque tonal" : "Clash"}
          </span>
        </div>

        {onEditTransition && activeHoverTrans && (
          <button
            type="button"
            onClick={() => onEditTransition(activeHoverTrans.idx)}
            className="px-2.5 py-1 rounded-md border border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 text-[11px] font-medium flex items-center gap-1.5 transition-colors"
          >
            <SlidersHorizontal className="w-3 h-3" />
            {isEs ? "Abrir editor de transición" : "Open transition editor"}
          </button>
        )}
      </div>
    </div>
  );
}
