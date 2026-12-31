import { useMemo, useState } from "react";
import * as d3 from "d3";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AlertTriangle, Compass, GitBranch, Play, SlidersHorizontal } from "lucide-react";
import type { FlowTrack } from "../types";
import { getHarmonicMatch, parseCamelotKey, type CamelotKey, type HarmonicMatch, type HarmonicRelation } from "../utils/camelot";
import { estimateTrackEnergy } from "../utils/recommendations";
import { useI18n } from "../utils/i18n";

export interface FlowDiagramEntry {
  track: FlowTrack;
  phase?: string | null;
}

interface CamelotEnergyFlowDiagramProps {
  items: FlowDiagramEntry[];
  activeTrackId?: string | null;
  isPreview?: boolean;
  onLoadPreviewIntoSet?: () => void;
  onSelectTrack: (track: FlowTrack) => void;
  onEditTransition?: (transitionIndex: number) => void;
}

interface FlowNodeDatum {
  idx: number;
  seqLabel: string;
  track: FlowTrack;
  titleShort: string;
  phase: string | null;
  startSec: number;
  timeLabel: string;
  energy: number;
  deltaEnergy: number;
  bpm: number | null;
  deltaBpm: number | null;
  camelot: CamelotKey | null;
  camelotPlot: number | null;
  prevCamelot: CamelotKey | null;
  match: HarmonicMatch | null;
  relationColor: string;
}

interface TransitionEdge {
  idx: number; // outgoing track index
  from: FlowNodeDatum;
  to: FlowNodeDatum;
  match: HarmonicMatch | null;
  color: string;
  isClash: boolean;
  isSmooth: boolean;
  deltaEnergy: number;
  deltaBpm: number | null;
}

type DiagramMode = "recharts" | "d3";

function formatTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function getRelationColor(relation: HarmonicRelation | null | undefined): string {
  switch (relation) {
    case "exact":
    case "adjacent-up":
    case "adjacent-down":
      return "#10b981";
    case "relative":
      return "#38bdf8";
    case "energy":
      return "#f59e0b";
    case "clash":
      return "#f43f5e";
    default:
      return "#71717a";
  }
}

function getRelationName(relation: HarmonicRelation | null | undefined, isEs: boolean): string {
  switch (relation) {
    case "exact":
      return isEs ? "Misma clave" : "Exact Match";
    case "relative":
      return isEs ? "Relativa A↔B" : "Relative A↔B";
    case "adjacent-up":
      return isEs ? "Subida +1" : "Camelot +1";
    case "adjacent-down":
      return isEs ? "Bajada -1" : "Camelot -1";
    case "energy":
      return isEs ? "Salto ±2" : "Energy ±2";
    case "clash":
      return isEs ? "Choque tonal" : "Key Clash";
    default:
      return isEs ? "Sin clave" : "No Key";
  }
}

function getCamelotSectorColor(num: number, letter: "A" | "B"): string {
  // Subtle wheel-derived studio hue keeping 60-30-10 discipline
  const hue = ((num - 1) * 30 + 145) % 360;
  return letter === "A" ? `hsl(${hue}, 62%, 52%)` : `hsl(${hue}, 74%, 64%)`;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: FlowNodeDatum }>;
  isEs: boolean;
}

function FlowTooltipCard({ active, payload, isEs }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const node = payload[0]?.payload;
  if (!node) return null;

  return (
    <div className="min-w-[235px] max-w-[300px] rounded-lg border border-white/15 bg-[#0b0b0d]/95 p-3 shadow-2xl text-xs space-y-2 backdrop-blur-sm">
      <div className="flex items-start justify-between gap-2 border-b border-white/[0.08] pb-2">
        <div className="min-w-0">
          <div className="font-mono text-[10px] text-zinc-400 tabular-nums">
            #{node.seqLabel} · {node.timeLabel}
            {node.phase ? ` · ${node.phase}` : ""}
          </div>
          <div className="font-semibold text-zinc-100 truncate">{node.track.title}</div>
          <div className="text-[11px] text-zinc-400 truncate">{node.track.artist}</div>
        </div>
        {node.camelot && (
          <div
            className="px-2 py-0.5 rounded font-mono text-[11px] font-bold text-zinc-950 shrink-0 tabular-nums"
            style={{ backgroundColor: getCamelotSectorColor(node.camelot.number, node.camelot.letter) }}
          >
            {node.camelot.code}
          </div>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-[11px]">
        <div>
          <div className="text-[10px] text-zinc-500">{isEs ? "Energía" : "Energy"}</div>
          <div className="text-amber-300 font-semibold">
            E{node.energy}
            {node.idx > 0 && node.deltaEnergy !== 0 && (
              <span className={node.deltaEnergy > 0 ? "text-emerald-400 ml-1" : "text-sky-400 ml-1"}>
                {node.deltaEnergy > 0 ? `+${node.deltaEnergy}` : node.deltaEnergy}
              </span>
            )}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-zinc-500">BPM</div>
          <div className="text-sky-300 font-semibold">
            {node.bpm ?? "—"}
            {node.deltaBpm !== null && node.deltaBpm !== 0 && (
              <span className="text-zinc-400 ml-1">
                ({node.deltaBpm > 0 ? `+${node.deltaBpm}` : node.deltaBpm})
              </span>
            )}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-zinc-500">{isEs ? "Tono" : "Key"}</div>
          <div className="text-zinc-200 truncate">{node.camelot?.label ?? "—"}</div>
        </div>
      </div>

      {node.idx > 0 && (
        <div className="pt-1.5 border-t border-white/[0.08] flex items-center justify-between gap-2 text-[11px]">
          <span className="text-zinc-400 font-mono">
            {node.prevCamelot?.code ?? "?"} → {node.camelot?.code ?? "?"}
          </span>
          <span className="font-medium" style={{ color: node.relationColor }}>
            {getRelationName(node.match?.relation, isEs)}
          </span>
        </div>
      )}
    </div>
  );
}

export function CamelotEnergyFlowDiagram({
  items,
  activeTrackId,
  isPreview = false,
  onLoadPreviewIntoSet,
  onSelectTrack,
  onEditTransition,
}: CamelotEnergyFlowDiagramProps) {
  const { lang } = useI18n();
  const isEs = lang === "es";

  const [mode, setMode] = useState<DiagramMode>("recharts");
  const [showBpm, setShowBpm] = useState(true);
  const [highlightClashes, setHighlightClashes] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [hoveredEdgeIdx, setHoveredEdgeIdx] = useState<number | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  const { nodes, edges, stats, bpmDomain } = useMemo(() => {
    let elapsed = 0;
    const list: FlowNodeDatum[] = [];

    for (let i = 0; i < items.length; i++) {
      const { track, phase } = items[i];
      const energy = Math.round(estimateTrackEnergy(track, phase));
      const prev = i > 0 ? list[i - 1] : null;
      const camelot = parseCamelotKey(track.musicalKey);
      const prevCamelot = prev ? prev.camelot : null;
      const match = i > 0 ? getHarmonicMatch(prev?.track.musicalKey, track.musicalKey) : null;
      const relationColor = i === 0 ? "#a1a1aa" : getRelationColor(match?.relation);
      const deltaEnergy = prev ? energy - prev.energy : 0;
      const deltaBpm =
        prev && track.bpm && prev.bpm ? Math.round((track.bpm - prev.bpm) * 10) / 10 : null;

      // Map Camelot key onto numeric 1..12 scale with -0.22 (Minor A) / +0.22 (Major B)
      const camelotPlot = camelot
        ? Number((camelot.number + (camelot.letter === "B" ? 0.22 : -0.22)).toFixed(2))
        : null;

      list.push({
        idx: i,
        seqLabel: String(i + 1).padStart(2, "0"),
        track,
        titleShort:
          track.title.length > 22 ? `${track.title.slice(0, 20).trimEnd()}…` : track.title,
        phase: phase ?? null,
        startSec: elapsed,
        timeLabel: formatTime(elapsed),
        energy,
        deltaEnergy,
        bpm: track.bpm ?? null,
        deltaBpm,
        camelot,
        camelotPlot,
        prevCamelot,
        match,
        relationColor,
      });

      elapsed += track.durationSec || 0;
    }

    const linkList: TransitionEdge[] = [];
    for (let i = 1; i < list.length; i++) {
      const from = list[i - 1];
      const to = list[i];
      const rel = to.match?.relation ?? null;
      const isSmooth =
        rel === "exact" || rel === "relative" || rel === "adjacent-up" || rel === "adjacent-down";
      linkList.push({
        idx: i - 1,
        from,
        to,
        match: to.match,
        color: getRelationColor(rel),
        isClash: rel === "clash",
        isSmooth,
        deltaEnergy: to.deltaEnergy,
        deltaBpm: to.deltaBpm,
      });
    }

    const evaluated = linkList.filter((e) => e.match !== null);
    const smoothCount = evaluated.filter((e) => e.isSmooth).length;
    const clashCount = evaluated.filter((e) => e.isClash).length;
    const energyJumpCount = evaluated.filter((e) => e.match?.relation === "energy").length;
    const harmonicPct =
      evaluated.length > 0 ? Math.round((smoothCount / evaluated.length) * 100) : null;

    const energies = list.map((n) => n.energy);
    const minEnergy = energies.length > 0 ? Math.min(...energies) : 0;
    const peakEnergy = energies.length > 0 ? Math.max(...energies) : 0;

    const keyCounts = new Map<string, number>();
    for (const n of list) {
      if (n.camelot) {
        keyCounts.set(n.camelot.code, (keyCounts.get(n.camelot.code) ?? 0) + 1);
      }
    }
    let dominantKey: string | null = null;
    let dominantFreq = 0;
    for (const [k, count] of keyCounts.entries()) {
      if (count > dominantFreq) {
        dominantFreq = count;
        dominantKey = k;
      }
    }

    const bpms = list.map((n) => n.bpm).filter((b): b is number => b !== null && b > 0);
    const minBpm = bpms.length > 0 ? Math.floor(Math.min(...bpms) - 2) : 118;
    const maxBpm = bpms.length > 0 ? Math.ceil(Math.max(...bpms) + 2) : 134;

    return {
      nodes: list,
      edges: linkList,
      stats: {
        harmonicPct,
        smoothCount,
        evaluatedCount: evaluated.length,
        clashCount,
        energyJumpCount,
        minEnergy,
        peakEnergy,
        uniqueKeys: keyCounts.size,
        dominantKey,
        hasBpm: bpms.length > 0,
        hasKeys: keyCounts.size > 0,
      },
      bpmDomain: [minBpm, Math.max(minBpm + 4, maxBpm)] as [number, number],
    };
  }, [items]);

  // D3 geometry computation for Trajectory Stream & Camelot Wheel
  const d3Geometry = useMemo(() => {
    const streamW = Math.max(760, nodes.length * 46);
    const streamH = 310;
    const padL = 44;
    const padR = 26;
    const keyTop = 22;
    const keyBottom = 196;
    const energyTop = 216;
    const energyBottom = 282;

    const xScale = d3
      .scalePoint<number>()
      .domain(nodes.map((n) => n.idx))
      .range([padL, streamW - padR])
      .padding(0.35);

    const keyYScale = d3.scaleLinear().domain([12.5, 0.5]).range([keyTop, keyBottom]);
    const energyYScale = d3.scaleLinear().domain([0, 100]).range([energyBottom, energyTop]);

    const nodeCoords = nodes.map((n) => {
      const x = xScale(n.idx) ?? padL;
      const keyY = n.camelotPlot !== null ? keyYScale(n.camelotPlot) : (keyTop + keyBottom) / 2;
      const energyY = energyYScale(n.energy);
      return { node: n, x, keyY, energyY };
    });

    // D3 smooth energy area + line
    const areaGen = d3
      .area<(typeof nodeCoords)[number]>()
      .x((d) => d.x)
      .y0(energyBottom)
      .y1((d) => d.energyY)
      .curve(d3.curveMonotoneX);

    const lineGen = d3
      .line<(typeof nodeCoords)[number]>()
      .x((d) => d.x)
      .y((d) => d.energyY)
      .curve(d3.curveMonotoneX);

    const energyAreaPath = nodeCoords.length > 1 ? areaGen(nodeCoords) ?? "" : "";
    const energyLinePath = nodeCoords.length > 1 ? lineGen(nodeCoords) ?? "" : "";

    // D3 curved transition flow paths between consecutive Camelot keys
    const edgePaths = edges.map((edge) => {
      const a = nodeCoords[edge.from.idx];
      const b = nodeCoords[edge.to.idx];
      const dx = (b.x - a.x) * 0.5;
      const path = `M ${a.x.toFixed(1)} ${a.keyY.toFixed(1)} C ${(a.x + dx).toFixed(1)} ${a.keyY.toFixed(1)}, ${(b.x - dx).toFixed(1)} ${b.keyY.toFixed(1)}, ${b.x.toFixed(1)} ${b.keyY.toFixed(1)}`;
      return {
        edge,
        path,
        x1: a.x,
        y1: a.keyY,
        x2: b.x,
        y2: b.keyY,
        midX: (a.x + b.x) / 2,
        midY: (a.keyY + b.keyY) / 2,
      };
    });

    // D3 Camelot Wheel Sectors (24 sectors: 1A..12A inner, 1B..12B outer)
    const wheelSize = 264;
    const cx = wheelSize / 2;
    const cy = wheelSize / 2;
    const sectorArc = d3.arc<{ inner: number; outer: number; start: number; end: number }>();

    const visitedMap = new Map<string, number[]>();
    for (const n of nodes) {
      if (n.camelot) {
        const list = visitedMap.get(n.camelot.code) ?? [];
        list.push(n.idx);
        visitedMap.set(n.camelot.code, list);
      }
    }

    const wheelSectors: Array<{
      code: string;
      num: number;
      letter: "A" | "B";
      d: string;
      labelX: number;
      labelY: number;
      cx: number;
      cy: number;
      color: string;
      visitedIndices: number[];
    }> = [];

    const posLookup = new Map<string, { x: number; y: number }>();
    const stepAngle = (Math.PI * 2) / 12;

    for (let num = 1; num <= 12; num++) {
      // Hour 12 at top (-PI/2), clockwise
      const centerAngle = -Math.PI / 2 + (num % 12) * stepAngle;
      const startAngle = centerAngle - stepAngle / 2 + 0.02;
      const endAngle = centerAngle + stepAngle / 2 - 0.02;

      (["A", "B"] as const).forEach((letter) => {
        const inner = letter === "A" ? 44 : 80;
        const outer = letter === "A" ? 77 : 116;
        const d =
          sectorArc({
            inner,
            outer,
            start: startAngle + Math.PI / 2,
            end: endAngle + Math.PI / 2,
          }) ?? "";
        const rMid = (inner + outer) / 2;
        const lx = cx + Math.cos(centerAngle) * rMid;
        const ly = cy + Math.sin(centerAngle) * rMid;
        const code = `${num}${letter}`;
        posLookup.set(code, { x: lx, y: ly });
        wheelSectors.push({
          code,
          num,
          letter,
          d,
          labelX: lx,
          labelY: ly,
          cx,
          cy,
          color: getCamelotSectorColor(num, letter),
          visitedIndices: visitedMap.get(code) ?? [],
        });
      });
    }

    // D3 curved chords on the Camelot Wheel following track sequence
    const wheelEdges: Array<{
      edge: TransitionEdge;
      d: string;
      isSelf: boolean;
    }> = [];
    for (const edge of edges) {
      const fromCode = edge.from.camelot?.code;
      const toCode = edge.to.camelot?.code;
      if (!fromCode || !toCode) continue;
      const p1 = posLookup.get(fromCode);
      const p2 = posLookup.get(toCode);
      if (!p1 || !p2) continue;

      if (fromCode === toCode) {
        wheelEdges.push({ edge, d: "", isSelf: true });
        continue;
      }

      // Curve gently toward center of wheel for readable chord routing
      const ctrlX = cx + ((p1.x + p2.x) / 2 - cx) * 0.42;
      const ctrlY = cy + ((p1.y + p2.y) / 2 - cy) * 0.42;
      wheelEdges.push({
        edge,
        d: `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`,
        isSelf: false,
      });
    }

    return {
      streamW,
      streamH,
      padL,
      padR,
      keyTop,
      keyBottom,
      energyTop,
      energyBottom,
      keyYScale,
      energyYScale,
      nodeCoords,
      energyAreaPath,
      energyLinePath,
      edgePaths,
      wheelSize,
      wheelSectors,
      wheelEdges,
    };
  }, [nodes, edges]);

  if (items.length === 0) return null;

  const inspectEdge =
    hoveredEdgeIdx !== null
      ? edges[hoveredEdgeIdx] ?? null
      : hoveredIdx !== null && hoveredIdx > 0
        ? edges[hoveredIdx - 1] ?? null
        : selectedIdx !== null && selectedIdx > 0
          ? edges[selectedIdx - 1] ?? null
          : null;

  const inspectNode =
    hoveredIdx !== null
      ? nodes[hoveredIdx] ?? null
      : selectedIdx !== null
        ? nodes[selectedIdx] ?? null
        : inspectEdge
          ? inspectEdge.to
          : null;

  const activeNodeIdx = activeTrackId
    ? nodes.findIndex((n) => n.track.id === activeTrackId)
    : -1;

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#131317] p-5 space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <GitBranch className="w-4 h-4 text-emerald-400 shrink-0" />
            <h3 className="text-sm font-semibold text-zinc-100">
              {isEs
                ? "Diagrama de Flujo: Trayectoria Camelot y Energía"
                : "Camelot Key Trajectory & Energy Flow Diagram"}
            </h3>
            {isPreview && (
              <span className="text-[11px] font-mono text-amber-300/90">
                · {isEs ? "Vista previa de playlist" : "Playlist preview"}
              </span>
            )}
          </div>

          <p className="text-xs text-zinc-400 truncate">
            {inspectNode ? (
              <>
                <span className="font-mono text-zinc-200 tabular-nums">
                  #{inspectNode.seqLabel} ({inspectNode.timeLabel})
                </span>
                {" · "}
                <span className="text-zinc-100 font-medium">{inspectNode.track.title}</span>
                {" · "}
                <span className="font-mono text-amber-300 tabular-nums">
                  E{inspectNode.energy}
                  {inspectNode.idx > 0 && inspectNode.deltaEnergy !== 0
                    ? ` (${inspectNode.deltaEnergy > 0 ? `+${inspectNode.deltaEnergy}` : inspectNode.deltaEnergy})`
                    : ""}
                </span>
                {inspectNode.camelot && (
                  <span className="font-mono text-emerald-300">
                    {" · "}
                    {inspectNode.prevCamelot ? `${inspectNode.prevCamelot.code} → ` : ""}
                    {inspectNode.camelot.code}
                  </span>
                )}
                {inspectNode.match && (
                  <span style={{ color: inspectNode.relationColor }}>
                    {" · "}
                    {getRelationName(inspectNode.match.relation, isEs)}
                  </span>
                )}
              </>
            ) : isEs ? (
              "Mapea la trayectoria armónica Camelot (1A–12B) y la curva de energía. Clic en un nodo para reproducir o en un enlace para editar."
            ) : (
              "Maps Camelot key trajectory (1A–12B) and energy progression. Click a node to play or any transition link to edit."
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isPreview && onLoadPreviewIntoSet && (
            <button
              type="button"
              onClick={onLoadPreviewIntoSet}
              className="px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0"
            >
              {isEs ? "Cargar en Editor" : "Load into Set Editor"}
            </button>
          )}

          {stats.clashCount > 0 && (
            <button
              type="button"
              onClick={() => setHighlightClashes((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                highlightClashes
                  ? "border-rose-500/50 bg-rose-500/15 text-rose-300"
                  : "border-white/10 bg-[#0b0b0d] text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <AlertTriangle className="w-3 h-3" />
              {isEs ? `Choques (${stats.clashCount})` : `Clashes (${stats.clashCount})`}
            </button>
          )}

          {mode === "recharts" && stats.hasBpm && (
            <button
              type="button"
              onClick={() => setShowBpm((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                showBpm
                  ? "border-sky-500/40 bg-sky-500/10 text-sky-300"
                  : "border-white/10 bg-[#0b0b0d] text-zinc-400 hover:text-zinc-200"
              }`}
            >
              BPM
            </button>
          )}

          <div className="inline-flex items-center p-0.5 rounded-lg bg-[#0b0b0d] border border-white/10 text-[11px] shrink-0">
            <button
              type="button"
              onClick={() => setMode("recharts")}
              className={`px-2.5 py-1 rounded-md transition-colors whitespace-nowrap ${
                mode === "recharts"
                  ? "bg-zinc-100 text-zinc-950 font-semibold"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {isEs ? "Curva Dual" : "Trajectory Chart"}
            </button>
            <button
              type="button"
              onClick={() => setMode("d3")}
              className={`px-2.5 py-1 rounded-md transition-colors whitespace-nowrap ${
                mode === "d3"
                  ? "bg-zinc-100 text-zinc-950 font-semibold"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {isEs ? "Flujo & Rueda D3" : "D3 Flow & Wheel"}
            </button>
          </div>
        </div>
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="rounded-lg border border-white/[0.06] bg-[#0b0b0d] px-3 py-2">
          <div className="text-[10px] text-zinc-500">
            {isEs ? "Flujo Armónico" : "Harmonic Continuity"}
          </div>
          <div className="text-sm font-mono font-semibold text-emerald-300 tabular-nums">
            {stats.harmonicPct !== null
              ? `${stats.harmonicPct}% · ${stats.smoothCount}/${stats.evaluatedCount}`
              : "—"}
          </div>
        </div>

        <div className="rounded-lg border border-white/[0.06] bg-[#0b0b0d] px-3 py-2">
          <div className="text-[10px] text-zinc-500">
            {isEs ? "Progresión Energía" : "Energy Progression"}
          </div>
          <div className="text-sm font-mono font-semibold text-amber-300 tabular-nums">
            E{stats.minEnergy} → E{stats.peakEnergy}
          </div>
        </div>

        <div className="rounded-lg border border-white/[0.06] bg-[#0b0b0d] px-3 py-2">
          <div className="text-[10px] text-zinc-500">
            {isEs ? "Saltos & Choques" : "Jumps & Clashes"}
          </div>
          <div className="text-sm font-mono font-semibold text-zinc-100 tabular-nums">
            <span className={stats.clashCount > 0 ? "text-rose-400" : "text-emerald-400"}>
              {stats.clashCount} {isEs ? "choques" : "clash"}
            </span>
            <span className="text-zinc-500"> · </span>
            <span className="text-amber-300">{stats.energyJumpCount} ±2</span>
          </div>
        </div>

        <div className="rounded-lg border border-white/[0.06] bg-[#0b0b0d] px-3 py-2">
          <div className="text-[10px] text-zinc-500">
            {isEs ? "Claves Camelot" : "Camelot Footprint"}
          </div>
          <div className="text-sm font-mono font-semibold text-sky-300 tabular-nums">
            {stats.hasKeys
              ? `${stats.uniqueKeys} ${isEs ? "claves" : "keys"}${stats.dominantKey ? ` · ${stats.dominantKey}` : ""}`
              : isEs
                ? "Sin analizar"
                : "Unanalyzed"}
          </div>
        </div>
      </div>

      {/* MODE 1: RECHARTS INTERACTIVE COMBINED TRAJECTORY */}
      {mode === "recharts" && (
        <div className="rounded-lg border border-white/[0.06] bg-[#0b0b0d] p-3">
          <div className="h-[290px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={nodes}
                margin={{ top: 18, right: showBpm && stats.hasBpm ? 14 : 6, left: -12, bottom: 6 }}
                onMouseMove={(state) => {
                  const rawIdx = state?.activeTooltipIndex;
                  const idx = typeof rawIdx === "number" ? rawIdx : Number(rawIdx);
                  if (Number.isInteger(idx) && idx >= 0 && idx < nodes.length) {
                    setHoveredIdx(idx);
                  }
                }}
                onMouseLeave={() => setHoveredIdx(null)}
                onClick={(state) => {
                  const rawIdx = state?.activeTooltipIndex;
                  const idx = typeof rawIdx === "number" ? rawIdx : Number(rawIdx);
                  if (Number.isInteger(idx) && idx >= 0 && idx < nodes.length) {
                    setSelectedIdx(idx);
                    onSelectTrack(nodes[idx].track);
                  }
                }}
              >
                <defs>
                  <linearGradient id="rechartsEnergyGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.28} />
                    <stop offset="65%" stopColor="#10b981" stopOpacity={0.09} />
                    <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                </defs>

                <CartesianGrid
                  stroke="rgba(255,255,255,0.05)"
                  strokeDasharray="3 3"
                  vertical={false}
                />

                {/* Highlight clash zones softly in the chart background */}
                {edges
                  .filter((e) => e.isClash)
                  .map((e) => (
                    <ReferenceArea
                      key={`clash-zone-${e.idx}`}
                      yAxisId="energy"
                      x1={e.from.seqLabel}
                      x2={e.to.seqLabel}
                      fill="#f43f5e"
                      fillOpacity={highlightClashes ? 0.16 : 0.06}
                    />
                  ))}

                <XAxis
                  dataKey="seqLabel"
                  stroke="#52525b"
                  tick={{ fill: "#71717a", fontSize: 10, fontFamily: "monospace" }}
                  tickLine={false}
                  axisLine={{ stroke: "rgba(255,255,255,0.08)" }}
                />

                {/* Left Y Axis: Energy 0–100 */}
                <YAxis
                  yAxisId="energy"
                  domain={[0, 100]}
                  ticks={[25, 50, 75, 100]}
                  stroke="#d97706"
                  tick={{ fill: "#fbbf24", fontSize: 10, fontFamily: "monospace" }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `E${v}`}
                  width={42}
                />

                {/* Right Y Axis: Camelot Wheel Hour 1..12 */}
                <YAxis
                  yAxisId="camelot"
                  orientation="right"
                  domain={[0.5, 12.5]}
                  ticks={[1, 3, 5, 7, 9, 11]}
                  stroke="#10b981"
                  tick={{ fill: "#34d399", fontSize: 10, fontFamily: "monospace" }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `${v}A/B`}
                  width={44}
                />

                {/* Hidden BPM Axis */}
                {showBpm && stats.hasBpm && (
                  <YAxis yAxisId="bpm" hide domain={bpmDomain} />
                )}

                {activeNodeIdx >= 0 && (
                  <ReferenceLine
                    yAxisId="energy"
                    x={nodes[activeNodeIdx].seqLabel}
                    stroke="#f59e0b"
                    strokeDasharray="4 2"
                    strokeOpacity={0.75}
                  />
                )}

                <Tooltip
                  cursor={{ stroke: "rgba(255,255,255,0.22)", strokeDasharray: "3 3" }}
                  content={<FlowTooltipCard isEs={isEs} />}
                />

                {/* Energy Progression Area */}
                <Area
                  yAxisId="energy"
                  type="monotone"
                  dataKey="energy"
                  name={isEs ? "Energía" : "Energy"}
                  stroke="#f59e0b"
                  strokeWidth={2}
                  fill="url(#rechartsEnergyGrad)"
                  isAnimationActive={false}
                  activeDot={{ r: 5, fill: "#fbbf24", stroke: "#0b0b0d", strokeWidth: 2 }}
                />

                {/* Optional BPM Overlay */}
                {showBpm && stats.hasBpm && (
                  <Line
                    yAxisId="bpm"
                    type="monotone"
                    dataKey="bpm"
                    name="BPM"
                    stroke="#38bdf8"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                )}

                {/* Camelot Key Trajectory Line with Custom Key-Coded Nodes */}
                <Line
                  yAxisId="camelot"
                  type="monotone"
                  dataKey="camelotPlot"
                  name="Camelot"
                  stroke="#10b981"
                  strokeWidth={2}
                  strokeOpacity={highlightClashes ? 0.35 : 0.85}
                  connectNulls
                  isAnimationActive={false}
                  dot={(dotProps) => {
                    const { cx, cy, payload } = dotProps as {
                      cx?: number;
                      cy?: number;
                      payload?: FlowNodeDatum;
                    };
                    if (
                      typeof cx !== "number" ||
                      typeof cy !== "number" ||
                      !payload ||
                      !payload.camelot
                    ) {
                      return <g key={`empty-${payload?.idx ?? Math.random()}`} />;
                    }
                    const isActive = activeTrackId === payload.track.id;
                    const isHov = hoveredIdx === payload.idx || selectedIdx === payload.idx;
                    const isClashNode = payload.match?.relation === "clash";
                    const dimmed = highlightClashes && !isClashNode && !isHov;
                    const nodeColor =
                      payload.idx === 0
                        ? getCamelotSectorColor(payload.camelot.number, payload.camelot.letter)
                        : payload.relationColor;

                    return (
                      <g
                        key={`cam-dot-${payload.idx}`}
                        style={{ opacity: dimmed ? 0.25 : 1, cursor: "pointer" }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedIdx(payload.idx);
                          onSelectTrack(payload.track);
                        }}
                      >
                        {(isActive || isHov || (highlightClashes && isClashNode)) && (
                          <circle
                            cx={cx}
                            cy={cy}
                            r={14}
                            fill={isActive ? "rgba(245,158,11,0.22)" : `${nodeColor}28`}
                          />
                        )}
                        <circle
                          cx={cx}
                          cy={cy}
                          r={nodes.length <= 20 ? 10.5 : 8}
                          fill="#0b0b0d"
                          stroke={isActive ? "#fbbf24" : nodeColor}
                          strokeWidth={payload.camelot.letter === "B" ? 2.4 : 1.8}
                        />
                        {(nodes.length <= 20 || isHov || isActive || isClashNode) && (
                          <text
                            x={cx}
                            y={cy + 3}
                            textAnchor="middle"
                            className="fill-zinc-100 text-[8px] font-mono font-bold pointer-events-none"
                          >
                            {payload.camelot.code}
                          </text>
                        )}
                      </g>
                    );
                  }}
                  activeDot={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* MODE 2: D3 CAMELOT SEQUENTIAL STREAM + CAMELOT WHEEL FLOW */}
      {mode === "d3" && (
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_276px] gap-3 items-stretch">
          {/* D3 Sequential Key Stream + Energy Ribbon */}
          <div className="rounded-lg border border-white/[0.06] bg-[#0b0b0d] p-3 overflow-x-auto">
            <svg
              width={d3Geometry.streamW}
              height={d3Geometry.streamH}
              viewBox={`0 0 ${d3Geometry.streamW} ${d3Geometry.streamH}`}
              className="block select-none"
              role="img"
              aria-label="D3 Camelot key trajectory and energy stream"
            >
              <defs>
                <linearGradient id="d3EnergyRibbonGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="rgba(245, 158, 11, 0.32)" />
                  <stop offset="100%" stopColor="rgba(245, 158, 11, 0.02)" />
                </linearGradient>
                <marker
                  id="flowArrow"
                  viewBox="0 0 8 8"
                  refX="6"
                  refY="4"
                  markerWidth="5"
                  markerHeight="5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 7 4 L 0 7 z" fill="rgba(255,255,255,0.45)" />
                </marker>
              </defs>

              {/* Horizontal Camelot Lane Guidelines (1..12) */}
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((num) => {
                const y = d3Geometry.keyYScale(num);
                return (
                  <g key={`lane-${num}`}>
                    <line
                      x1={d3Geometry.padL}
                      y1={y}
                      x2={d3Geometry.streamW - d3Geometry.padR}
                      y2={y}
                      stroke={num % 2 === 0 ? "rgba(255,255,255,0.055)" : "rgba(255,255,255,0.03)"}
                      strokeWidth={1}
                    />
                    <text
                      x={d3Geometry.padL - 10}
                      y={y + 3}
                      textAnchor="end"
                      className="fill-zinc-500 text-[9px] font-mono tabular-nums"
                    >
                      {num}
                    </text>
                  </g>
                );
              })}

              {/* Energy Band Label & Baseline */}
              <line
                x1={d3Geometry.padL}
                y1={d3Geometry.energyTop - 8}
                x2={d3Geometry.streamW - d3Geometry.padR}
                y2={d3Geometry.energyTop - 8}
                stroke="rgba(255,255,255,0.08)"
              />
              <text
                x={d3Geometry.padL - 10}
                y={d3Geometry.energyTop + 10}
                textAnchor="end"
                className="fill-amber-400/80 text-[9px] font-mono"
              >
                E100
              </text>
              <text
                x={d3Geometry.padL - 10}
                y={d3Geometry.energyBottom}
                textAnchor="end"
                className="fill-amber-400/50 text-[9px] font-mono"
              >
                E0
              </text>

              {/* D3 Energy Area + Line */}
              {d3Geometry.energyAreaPath && (
                <path d={d3Geometry.energyAreaPath} fill="url(#d3EnergyRibbonGrad)" />
              )}
              {d3Geometry.energyLinePath && (
                <path
                  d={d3Geometry.energyLinePath}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth={2}
                />
              )}

              {/* Hover Vertical Crosshair */}
              {hoveredIdx !== null && d3Geometry.nodeCoords[hoveredIdx] && (
                <line
                  x1={d3Geometry.nodeCoords[hoveredIdx].x}
                  y1={d3Geometry.keyTop - 8}
                  x2={d3Geometry.nodeCoords[hoveredIdx].x}
                  y2={d3Geometry.energyBottom + 4}
                  stroke="rgba(255,255,255,0.22)"
                  strokeDasharray="3 3"
                />
              )}

              {/* Curved Camelot Transition Links (clickable to edit transition!) */}
              {d3Geometry.edgePaths.map((ep) => {
                const isEdgeHov =
                  hoveredEdgeIdx === ep.edge.idx ||
                  hoveredIdx === ep.edge.from.idx ||
                  hoveredIdx === ep.edge.to.idx;
                const dimmed = highlightClashes && !ep.edge.isClash && !isEdgeHov;

                return (
                  <g
                    key={`d3-edge-${ep.edge.idx}`}
                    style={{ opacity: dimmed ? 0.16 : 1, cursor: onEditTransition ? "pointer" : "default" }}
                    onMouseEnter={() => setHoveredEdgeIdx(ep.edge.idx)}
                    onMouseLeave={() => setHoveredEdgeIdx(null)}
                    onClick={() => onEditTransition?.(ep.edge.idx)}
                  >
                    <path d={ep.path} fill="none" stroke="transparent" strokeWidth={14} />
                    <path
                      d={ep.path}
                      fill="none"
                      stroke={ep.edge.color}
                      strokeWidth={isEdgeHov ? 3.2 : ep.edge.isClash ? 2.2 : 2.4}
                      strokeDasharray={ep.edge.isClash ? "5 3" : undefined}
                      markerEnd="url(#flowArrow)"
                    />
                    {isEdgeHov && ep.edge.match && (
                      <g transform={`translate(${ep.midX}, ${Math.max(14, ep.midY - 12)})`}>
                        <rect
                          x={-22}
                          y={-9}
                          width={44}
                          height={17}
                          rx={4}
                          fill="#0b0b0d"
                          stroke={ep.edge.color}
                          strokeWidth={1}
                        />
                        <text
                          textAnchor="middle"
                          y={3}
                          className="fill-zinc-100 text-[8.5px] font-mono font-semibold"
                        >
                          {ep.edge.match.shortLabel}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Track Nodes on Camelot Stream + Energy Points + Sequence Labels */}
              {d3Geometry.nodeCoords.map(({ node, x, keyY, energyY }) => {
                const isActive = activeTrackId === node.track.id;
                const isHov = hoveredIdx === node.idx || selectedIdx === node.idx;
                const isClash = node.match?.relation === "clash";
                const dimmed = highlightClashes && !isClash && !isHov;
                const fillBadge = node.camelot
                  ? getCamelotSectorColor(node.camelot.number, node.camelot.letter)
                  : "#52525b";

                return (
                  <g
                    key={`d3-node-${node.idx}`}
                    style={{ opacity: dimmed ? 0.28 : 1, cursor: "pointer" }}
                    onMouseEnter={() => setHoveredIdx(node.idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    onClick={() => {
                      setSelectedIdx(node.idx);
                      onSelectTrack(node.track);
                    }}
                  >
                    {/* Subtle connector between Camelot node and Energy point */}
                    <line
                      x1={x}
                      y1={keyY}
                      x2={x}
                      y2={energyY}
                      stroke="rgba(255,255,255,0.06)"
                      strokeWidth={1}
                    />

                    {/* Energy Point */}
                    <circle
                      cx={x}
                      cy={energyY}
                      r={isHov || isActive ? 4.5 : 3}
                      fill={isActive ? "#fbbf24" : "#0b0b0d"}
                      stroke="#f59e0b"
                      strokeWidth={1.6}
                    />

                    {/* Camelot Key Node */}
                    {(isActive || isHov) && (
                      <circle
                        cx={x}
                        cy={keyY}
                        r={15}
                        fill={isActive ? "rgba(245,158,11,0.22)" : "rgba(255,255,255,0.12)"}
                      />
                    )}
                    <circle
                      cx={x}
                      cy={keyY}
                      r={11}
                      fill="#0b0b0d"
                      stroke={isActive ? "#fbbf24" : isClash ? "#f43f5e" : fillBadge}
                      strokeWidth={node.camelot?.letter === "B" ? 2.4 : 1.7}
                    />
                    <text
                      x={x}
                      y={keyY + 3}
                      textAnchor="middle"
                      className="fill-zinc-100 text-[8.5px] font-mono font-bold pointer-events-none"
                    >
                      {node.camelot?.code ?? "?"}
                    </text>

                    {/* Sequence Number Footer */}
                    <text
                      x={x}
                      y={d3Geometry.streamH - 8}
                      textAnchor="middle"
                      className={`text-[9px] font-mono tabular-nums ${
                        isActive || isHov ? "fill-amber-300 font-semibold" : "fill-zinc-500"
                      }`}
                    >
                      {node.seqLabel}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* D3 Mini Camelot Wheel Trajectory Map */}
          <div className="rounded-lg border border-white/[0.06] bg-[#0b0b0d] p-3 flex flex-col items-center justify-between">
            <div className="w-full flex items-center justify-between text-[11px]">
              <span className="font-medium text-zinc-200 flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-emerald-400" />
                {isEs ? "Rueda Camelot" : "Wheel Path"}
              </span>
              <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
                1A–12B
              </span>
            </div>

            <svg
              width={d3Geometry.wheelSize}
              height={d3Geometry.wheelSize}
              viewBox={`0 0 ${d3Geometry.wheelSize} ${d3Geometry.wheelSize}`}
              className="block select-none"
              role="img"
              aria-label="Camelot wheel harmonic flow paths"
            >
              <g transform={`translate(${d3Geometry.wheelSize / 2}, ${d3Geometry.wheelSize / 2})`}>
                {d3Geometry.wheelSectors.map((sec) => {
                  const isVisited = sec.visitedIndices.length > 0;
                  const isHoveredSector =
                    inspectNode?.camelot?.code === sec.code;
                  return (
                    <path
                      key={sec.code}
                      d={sec.d}
                      fill={
                        isHoveredSector
                          ? sec.color
                          : isVisited
                            ? `${sec.color}38`
                            : "rgba(255,255,255,0.03)"
                      }
                      stroke={
                        isHoveredSector
                          ? "#fafafa"
                          : isVisited
                            ? sec.color
                            : "rgba(255,255,255,0.08)"
                      }
                      strokeWidth={isHoveredSector ? 1.8 : 1}
                      className="cursor-pointer transition-colors"
                      onClick={() => {
                        if (sec.visitedIndices.length > 0) {
                          const target = nodes[sec.visitedIndices[0]];
                          setSelectedIdx(target.idx);
                          onSelectTrack(target.track);
                        }
                      }}
                    />
                  );
                })}
              </g>

              {/* Directed Flow Chords across Wheel */}
              {d3Geometry.wheelEdges.map((we) => {
                if (we.isSelf || !we.d) return null;
                const isActiveEdge =
                  hoveredEdgeIdx === we.edge.idx ||
                  hoveredIdx === we.edge.from.idx ||
                  hoveredIdx === we.edge.to.idx;
                const dimmed = highlightClashes && !we.edge.isClash && !isActiveEdge;
                return (
                  <path
                    key={`wheel-edge-${we.edge.idx}`}
                    d={we.d}
                    fill="none"
                    stroke={we.edge.color}
                    strokeWidth={isActiveEdge ? 2.8 : 1.5}
                    strokeDasharray={we.edge.isClash ? "4 3" : undefined}
                    opacity={dimmed ? 0.14 : isActiveEdge ? 1 : 0.72}
                    className="pointer-events-none"
                  />
                );
              })}

              {/* Sector Code Labels */}
              {d3Geometry.wheelSectors.map((sec) => {
                const isVisited = sec.visitedIndices.length > 0;
                const isHoveredSector = inspectNode?.camelot?.code === sec.code;
                return (
                  <text
                    key={`lbl-${sec.code}`}
                    x={sec.labelX}
                    y={sec.labelY + 3}
                    textAnchor="middle"
                    className={`text-[8.5px] font-mono pointer-events-none ${
                      isHoveredSector
                        ? "fill-zinc-950 font-bold"
                        : isVisited
                          ? "fill-zinc-100 font-semibold"
                          : "fill-zinc-600"
                    }`}
                  >
                    {sec.code}
                  </text>
                );
              })}

              {/* Center Readout */}
              <text
                x={d3Geometry.wheelSize / 2}
                y={d3Geometry.wheelSize / 2 - 2}
                textAnchor="middle"
                className="fill-zinc-100 text-xs font-mono font-bold tabular-nums"
              >
                {inspectNode?.camelot?.code ?? `${stats.uniqueKeys}K`}
              </text>
              <text
                x={d3Geometry.wheelSize / 2}
                y={d3Geometry.wheelSize / 2 + 12}
                textAnchor="middle"
                className="fill-zinc-400 text-[9px] font-mono"
              >
                {inspectNode?.camelot
                  ? `E${inspectNode.energy}`
                  : isEs
                    ? "Claves"
                    : "Keys"}
              </text>
            </svg>

            <div className="w-full text-[10px] text-zinc-500 text-center">
              {isEs
                ? "Clic en una clave iluminada para saltar al track"
                : "Click a highlighted key to jump to track"}
            </div>
          </div>
        </div>
      )}

      {/* Interactive Footer Legend + Direct Track / Transition Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-emerald-400 inline-block" />
            {isEs ? "Match / ±1" : "Match / ±1"}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-sky-400 inline-block" />
            {isEs ? "Relativa A↔B" : "Relative A↔B"}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-amber-400 inline-block" />
            {isEs ? "Salto ±2 / Energía" : "±2 Jump / Energy"}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 border-t-2 border-dashed border-rose-400 inline-block" />
            {isEs ? "Choque tonal" : "Key Clash"}
          </span>
        </div>

        {inspectNode && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onSelectTrack(inspectNode.track)}
              className="px-2.5 py-1 rounded-md border border-white/15 bg-[#0b0b0d] text-zinc-200 hover:bg-white/5 text-[11px] font-medium flex items-center gap-1.5 transition-colors"
            >
              <Play className="w-3 h-3" />
              {isEs ? `Reproducir #${inspectNode.seqLabel}` : `Play #${inspectNode.seqLabel}`}
            </button>

            {onEditTransition && inspectEdge && (
              <button
                type="button"
                onClick={() => onEditTransition(inspectEdge.idx)}
                className="px-2.5 py-1 rounded-md border border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 text-[11px] font-medium flex items-center gap-1.5 transition-colors"
              >
                <SlidersHorizontal className="w-3 h-3" />
                {isEs
                  ? `Editar ${inspectEdge.from.seqLabel}→${inspectEdge.to.seqLabel}`
                  : `Edit ${inspectEdge.from.seqLabel}→${inspectEdge.to.seqLabel}`}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
