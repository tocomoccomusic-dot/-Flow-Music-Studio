import { useEffect, useMemo, useState } from "react";
import { Compass, Filter, Grid3X3, Play, Disc3, X } from "lucide-react";
import type { FlowTrack } from "../types";
import { getHarmonicMatch, parseCamelotKey, type HarmonicRelation } from "../utils/camelot";
import { useI18n } from "../utils/i18n";

export type HarmonicFilterScope = "exact" | "compatible" | "energy";

interface HarmonicGuideModalProps {
  initialKey?: string | null;
  initialScope?: HarmonicFilterScope;
  secondaryKey?: string | null;
  tracks?: FlowTrack[];
  allLibraryTracks?: FlowTrack[];
  onPlayTrack?: (track: FlowTrack, queue: FlowTrack[]) => void;
  onSendToDeckA?: (track: FlowTrack) => void;
  onSendToDeckB?: (track: FlowTrack) => void;
  onFilterPlaylistByKey?: (camelotCode: string, scope: HarmonicFilterScope) => void;
  onLiveFilterPlaylistByKey?: (camelotCode: string, scope: HarmonicFilterScope) => void;
  onClearPlaylistFilter?: () => void;
  onClose: () => void;
}

const WHEEL_NUMBERS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;
const MATRIX_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

const WHEEL_KEY_LABELS: Record<string, string> = {
  "1A": "Abm", "1B": "B",
  "2A": "Ebm", "2B": "F#",
  "3A": "Bbm", "3B": "Db",
  "4A": "Fm",  "4B": "Ab",
  "5A": "Cm",  "5B": "Eb",
  "6A": "Gm",  "6B": "Bb",
  "7A": "Dm",  "7B": "F",
  "8A": "Am",  "8B": "C",
  "9A": "Em",  "9B": "G",
  "10A": "Bm", "10B": "D",
  "11A": "F#m","11B": "A",
  "12A": "Dbm","12B": "E",
};

type ViewMode = "matrix" | "wheel";
type MatchScope = HarmonicFilterScope;

function wedgePath(
  cx: number,
  cy: number,
  innerR: number,
  outerR: number,
  startDeg: number,
  endDeg: number
): string {
  const rad = Math.PI / 180;
  const s = startDeg * rad;
  const e = endDeg * rad;
  const x1 = cx + outerR * Math.cos(s);
  const y1 = cy + outerR * Math.sin(s);
  const x2 = cx + outerR * Math.cos(e);
  const y2 = cy + outerR * Math.sin(e);
  const x3 = cx + innerR * Math.cos(e);
  const y3 = cy + innerR * Math.sin(e);
  const x4 = cx + innerR * Math.cos(s);
  const y4 = cy + innerR * Math.sin(s);
  return [
    `M ${x1.toFixed(2)} ${y1.toFixed(2)}`,
    `A ${outerR} ${outerR} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
    `L ${x3.toFixed(2)} ${y3.toFixed(2)}`,
    `A ${innerR} ${innerR} 0 0 0 ${x4.toFixed(2)} ${y4.toFixed(2)}`,
    "Z",
  ].join(" ");
}

function segmentColors(relation: HarmonicRelation | null, isSelected: boolean): {
  fill: string;
  stroke: string;
  text: string;
} {
  if (isSelected) {
    return { fill: "#10b981", stroke: "#ecfdf5", text: "#052e16" };
  }
  switch (relation) {
    case "exact":
      return { fill: "rgba(16,185,129,0.28)", stroke: "#34d399", text: "#d1fae5" };
    case "relative":
      return { fill: "rgba(14,165,233,0.28)", stroke: "#38bdf8", text: "#e0f2fe" };
    case "adjacent-up":
    case "adjacent-down":
      return { fill: "rgba(245,158,11,0.26)", stroke: "#fbbf24", text: "#fef3c7" };
    case "energy":
      return { fill: "rgba(161,161,170,0.18)", stroke: "#71717a", text: "#e4e4e7" };
    default:
      return { fill: "#15151a", stroke: "rgba(255,255,255,0.09)", text: "#71717a" };
  }
}

function matrixCellClasses(relation: HarmonicRelation | null, isSelected: boolean): string {
  if (isSelected) {
    return "border-emerald-300 bg-emerald-500 text-emerald-950 shadow-sm shadow-emerald-500/25";
  }
  switch (relation) {
    case "exact":
      return "border-emerald-500/45 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30";
    case "relative":
      return "border-sky-500/45 bg-sky-500/20 text-sky-200 hover:bg-sky-500/30";
    case "adjacent-up":
    case "adjacent-down":
      return "border-amber-500/45 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30";
    case "energy":
      return "border-white/20 bg-white/[0.08] text-zinc-200 hover:bg-white/[0.14]";
    default:
      return "border-white/[0.07] bg-[#0e0e12] text-zinc-500 hover:border-white/20 hover:text-zinc-300";
  }
}

function relationBadgeClass(relation: HarmonicRelation): string {
  switch (relation) {
    case "exact":
      return "border-emerald-500/40 bg-emerald-500/15 text-emerald-300";
    case "relative":
      return "border-sky-500/40 bg-sky-500/15 text-sky-300";
    case "adjacent-up":
    case "adjacent-down":
      return "border-amber-500/40 bg-amber-500/15 text-amber-300";
    case "energy":
      return "border-white/20 bg-white/[0.07] text-zinc-300";
    default:
      return "border-rose-500/30 bg-rose-500/10 text-rose-300";
  }
}

export function HarmonicGuideModal({
  initialKey,
  initialScope = "compatible",
  secondaryKey,
  tracks = [],
  allLibraryTracks,
  onPlayTrack,
  onSendToDeckA,
  onSendToDeckB,
  onFilterPlaylistByKey,
  onLiveFilterPlaylistByKey,
  onClearPlaylistFilter,
  onClose,
}: HarmonicGuideModalProps) {
  const { lang } = useI18n();
  const isEs = lang === "es";

  const parsedInitial = parseCamelotKey(initialKey);
  const [selectedCode, setSelectedCode] = useState<string>(parsedInitial?.code ?? "8A");
  const [viewMode, setViewMode] = useState<ViewMode>(tracks.length > 0 ? "matrix" : "wheel");
  const [matchScope, setMatchScope] = useState<MatchScope>(initialScope);
  const [sourceScope, setSourceScope] = useState<"playlist" | "library">("playlist");
  const [liveFilterOnClick, setLiveFilterOnClick] = useState<boolean>(Boolean(onLiveFilterPlaylistByKey));

  const activeTracksPool = useMemo(() => {
    if (sourceScope === "library" && allLibraryTracks && allLibraryTracks.length > 0) {
      return allLibraryTracks;
    }
    return tracks;
  }, [allLibraryTracks, sourceScope, tracks]);

  const handleSelectKey = (code: string) => {
    setSelectedCode(code);
    if (liveFilterOnClick && onLiveFilterPlaylistByKey) {
      onLiveFilterPlaylistByKey(code, matchScope);
    }
  };

  const handleSelectScope = (nextScope: MatchScope) => {
    setMatchScope(nextScope);
    if (liveFilterOnClick && onLiveFilterPlaylistByKey) {
      onLiveFilterPlaylistByKey(selectedCode, nextScope);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const activeKey = useMemo(() => parseCamelotKey(selectedCode)!, [selectedCode]);
  const pairCheck = useMemo(
    () => (secondaryKey ? getHarmonicMatch(selectedCode, secondaryKey) : null),
    [secondaryKey, selectedCode]
  );

  // Count tracks per Camelot code across the active track pool
  const countsByCode = useMemo(() => {
    const map: Record<string, number> = {};
    for (const tr of activeTracksPool) {
      const c = parseCamelotKey(tr.musicalKey);
      if (!c) continue;
      map[c.code] = (map[c.code] ?? 0) + 1;
    }
    return map;
  }, [activeTracksPool]);

  // Instant filtered tracks for the selected Camelot key
  const matchedTracks = useMemo(() => {
    const rank: Record<HarmonicRelation, number> = {
      exact: 0,
      relative: 1,
      "adjacent-up": 2,
      "adjacent-down": 3,
      energy: 4,
      clash: 5,
    };

    const items: Array<{ track: FlowTrack; relation: HarmonicRelation; code: string; shortLabel: string }> = [];
    for (const tr of activeTracksPool) {
      const match = getHarmonicMatch(selectedCode, tr.musicalKey);
      if (!match) continue;
      const include =
        matchScope === "exact"
          ? match.relation === "exact"
          : matchScope === "compatible"
            ? match.relation === "exact" ||
              match.relation === "relative" ||
              match.relation === "adjacent-up" ||
              match.relation === "adjacent-down"
            : match.relation !== "clash";
      if (!include) continue;
      items.push({
        track: tr,
        relation: match.relation,
        code: match.camelot.code,
        shortLabel: match.shortLabel,
      });
    }

    items.sort((a, b) => {
      if (rank[a.relation] !== rank[b.relation]) return rank[a.relation] - rank[b.relation];
      return (a.track.bpm ?? 999) - (b.track.bpm ?? 999);
    });
    return items;
  }, [activeTracksPool, selectedCode, matchScope]);

  const neighbors = useMemo(() => {
    const num = activeKey.number;
    const up = num === 12 ? 1 : num + 1;
    const down = num === 1 ? 12 : num - 1;
    const boost = ((num + 1) % 12) + 1;
    const relLetter = activeKey.letter === "A" ? "B" : "A";
    return {
      down: `${down}${activeKey.letter}`,
      up: `${up}${activeKey.letter}`,
      relative: `${num}${relLetter}`,
      boost: `${boost}${activeKey.letter}`,
    };
  }, [activeKey]);

  const rules = isEs
    ? [
        {
          tag: "Match",
          style: "text-emerald-300 border-emerald-500/35 bg-emerald-500/10",
          title: `Misma tonalidad (${activeKey.code} → ${activeKey.code})`,
          body: "Mezcla armónica perfecta. Permite transiciones largas de 32–64 beats y superponer vocales o pads sin choque.",
        },
        {
          tag: "+1 / -1",
          style: "text-amber-300 border-amber-500/35 bg-amber-500/10",
          title: `Adyacentes (${neighbors.down} / ${neighbors.up})`,
          body: "Comparten 6 de 7 notas. +1 eleva la energía con suavidad; -1 relaja la pista para bajar intensidad.",
        },
        {
          tag: "Rel",
          style: "text-sky-300 border-sky-500/35 bg-sky-500/10",
          title: `Relativa mayor / menor (${activeKey.code} → ${neighbors.relative})`,
          body: "Mismas notas exactas con distinta sensación emocional: A → B ilumina; B → A profundiza.",
        },
        {
          tag: "+2 / -2",
          style: "text-zinc-200 border-white/20 bg-white/[0.06]",
          title: `Salto de energía (${activeKey.code} → ${neighbors.boost})`,
          body: "Levantón perceptible en hora pico. Funciona mejor sobre breakdowns percusivos o barrido de filtro.",
        },
        {
          tag: "Clash",
          style: "text-rose-300 border-rose-500/30 bg-rose-500/10",
          title: "No adyacentes (choque tonal)",
          body: "Evita melodías superpuestas. Mezcla solo sobre baterías, corte en drop o filtro HPF.",
        },
      ]
    : [
        {
          tag: "Match",
          style: "text-emerald-300 border-emerald-500/35 bg-emerald-500/10",
          title: `Same Key (${activeKey.code} → ${activeKey.code})`,
          body: "Seamless harmonic lock. Ideal for long 32–64 beat blends, layered pads, and vocal-over-groove transitions.",
        },
        {
          tag: "+1 / -1",
          style: "text-amber-300 border-amber-500/35 bg-amber-500/10",
          title: `Adjacent Steps (${neighbors.down} / ${neighbors.up})`,
          body: "Shares 6 of 7 notes. Move +1 to gently lift dancefloor energy; move -1 to cool down after a peak track.",
        },
        {
          tag: "Rel",
          style: "text-sky-300 border-sky-500/35 bg-sky-500/10",
          title: `Relative Major / Minor (${activeKey.code} → ${neighbors.relative})`,
          body: "Identical notes with a shifted mood. A → B brightens the room; B → A turns darker and more hypnotic.",
        },
        {
          tag: "+2 / -2",
          style: "text-zinc-200 border-white/20 bg-white/[0.06]",
          title: `Energy Boost (${activeKey.code} → ${neighbors.boost})`,
          body: "Noticeable peak-hour lift. Bridge cleanly during a drum-heavy section, loop, or resonant filter sweep.",
        },
        {
          tag: "Clash",
          style: "text-rose-300 border-rose-500/30 bg-rose-500/10",
          title: "Non-Adjacent Keys (Clash)",
          body: "Avoid overlapping synths or basslines. Mix using percussion-only intros/outros, a drop cut, or an HPF sweep.",
        },
      ];

  const tips = isEs
    ? [
        {
          heading: "Prioriza el fraseo y el bajo",
          text: "En minimal, tech house y techno, un intercambio limpio de bajos a 220 Hz durante 16–32 beats pesa más que forzar la clave.",
        },
        {
          heading: "Cuidado con el pitch sin Key Lock",
          text: "Mover el BPM ±6% sin preservar el tono desplaza casi 1 semitono y rompe una mezcla que en papel era compatible.",
        },
        {
          heading: "Evita chocar dos líneas vocales o leads",
          text: "Incluso en claves compatibles, baja ligeramente los medios (Mid EQ) del track saliente para dejar aire al nuevo hook.",
        },
        {
          heading: "Sube la energía en escalera",
          text: "Encadena 2–3 tracks +1 en warm-up y usa el salto relativo A → B o +2 en el pico de la noche.",
        },
      ]
    : [
        {
          heading: "Phrase & bass swap come first",
          text: "In minimal, tech house, and techno, locking 16–32 beat phrases and swapping lows at 220 Hz beats forcing an awkward key match.",
        },
        {
          heading: "Watch pitch drift without Key Lock",
          text: "Shifting tempo by roughly ±6% without pitch preservation moves the track a semitone and can turn a match into a clash.",
        },
        {
          heading: "Protect midrange space for hooks",
          text: "Even on matching keys, dip the outgoing Mid EQ by a few dB so basslines, synths, and vocals never fight each other.",
        },
        {
          heading: "Build sets like a staircase",
          text: "Step +1 across 2–3 warm-up tracks, flip A → B for a mood reveal, and save +2 energy jumps for peak-time drops.",
        },
      ];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isEs ? "Matriz y rueda Camelot" : "Camelot wheel & grid matrix"}
        className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-xl border border-white/10 bg-[#131317] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Compass className="w-4 h-4 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-zinc-100 truncate">
                {isEs
                  ? "Matriz & Rueda Camelot · Filtro Armónico"
                  : "Camelot Wheel & Matrix · Harmonic Filter"}
              </h2>
              <p className="text-[11px] text-zinc-400">
                {isEs
                  ? "Haz clic en cualquier clave para resaltar compatibilidades y filtrar tracks al instante."
                  : "Click any key cell or wedge to highlight transitions and instantly filter compatible tracks."}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center p-0.5 rounded-lg bg-[#0b0b0d] border border-white/10">
              <button
                type="button"
                onClick={() => setViewMode("matrix")}
                className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  viewMode === "matrix"
                    ? "bg-zinc-100 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Grid3X3 className="w-3.5 h-3.5" />
                {isEs ? "Matriz" : "Grid Matrix"}
              </button>
              <button
                type="button"
                onClick={() => setViewMode("wheel")}
                className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  viewMode === "wheel"
                    ? "bg-zinc-100 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Disc3 className="w-3.5 h-3.5" />
                {isEs ? "Rueda" : "Wheel"}
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label={isEs ? "Cerrar guía armónica" : "Close harmonic guide"}
              className="p-1.5 text-zinc-500 hover:text-zinc-200 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {viewMode === "matrix" ? (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-mono font-semibold text-emerald-300">{activeKey.code}</span>
                  <span className="text-zinc-300">{activeKey.label}</span>
                  {pairCheck && secondaryKey && (
                    <span className="ml-2 px-2 py-0.5 rounded border border-white/10 bg-[#0b0b0d] text-[10px] font-mono text-zinc-300">
                      {isEs ? "vs Deck B:" : "vs Deck B:"} {pairCheck.camelot.code} · {pairCheck.shortLabel}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                  <span className="px-1.5 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/15 text-emerald-300">
                    {activeKey.code} Match
                  </span>
                  <span className="px-1.5 py-0.5 rounded border border-amber-500/40 bg-amber-500/15 text-amber-300">
                    {neighbors.down} / {neighbors.up} ±1
                  </span>
                  <span className="px-1.5 py-0.5 rounded border border-sky-500/40 bg-sky-500/15 text-sky-300">
                    {neighbors.relative} Rel
                  </span>
                  <span className="px-1.5 py-0.5 rounded border border-white/20 bg-white/[0.06] text-zinc-300">
                    {neighbors.boost} +2
                  </span>
                </div>
              </div>

              {/* Interactive 12x2 Camelot Grid Matrix */}
              <div className="overflow-x-auto pb-1">
                <div className="min-w-[660px] space-y-2">
                  {(["B", "A"] as const).map((letter) => (
                    <div key={letter} className="grid grid-cols-[56px_repeat(12,minmax(0,1fr))] gap-1.5 items-stretch">
                      <div className="flex flex-col justify-center pr-1 text-right">
                        <span className="text-[11px] font-mono font-semibold text-zinc-300">
                          {letter === "B" ? (isEs ? "MAY" : "MAJ") : (isEs ? "MEN" : "MIN")}
                        </span>
                        <span className="text-[9px] font-mono text-zinc-500">
                          {letter === "B" ? "B" : "A"}
                        </span>
                      </div>

                      {MATRIX_NUMBERS.map((num) => {
                        const code = `${num}${letter}`;
                        const isSelected = selectedCode === code;
                        const rel = getHarmonicMatch(selectedCode, code)?.relation ?? null;
                        const count = countsByCode[code] ?? 0;

                        return (
                          <button
                            key={code}
                            type="button"
                            onClick={() => handleSelectKey(code)}
                            onDoubleClick={() => {
                              onFilterPlaylistByKey?.(code, matchScope);
                              onClose();
                            }}
                            title={
                              onFilterPlaylistByKey
                                ? isEs
                                  ? `${code} (${WHEEL_KEY_LABELS[code]}) · Clic para filtrar, doble clic para cerrar y aplicar`
                                  : `${code} (${WHEEL_KEY_LABELS[code]}) · Click to filter, double-click to apply & close`
                                : `${code} (${WHEEL_KEY_LABELS[code]})`
                            }
                            aria-pressed={isSelected}
                            className={`rounded-lg border px-1.5 py-2.5 flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer ${matrixCellClasses(rel, isSelected)}`}
                          >
                            <span className="text-xs font-mono font-bold leading-none">{code}</span>
                            <span className="text-[9px] opacity-80 leading-none">
                              {WHEEL_KEY_LABELS[code]}
                            </span>
                            {activeTracksPool.length > 0 && (
                              <span
                                className={`mt-1 text-[9px] font-mono leading-none px-1 py-0.5 rounded ${
                                  isSelected
                                    ? "bg-emerald-950/20 text-emerald-950 font-semibold"
                                    : count > 0
                                      ? "bg-black/30 text-zinc-100"
                                      : "opacity-35"
                                }`}
                              >
                                {count}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </section>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Interactive Camelot Wheel */}
              <div className="lg:col-span-5 flex flex-col items-center gap-3">
                <svg
                  viewBox="0 0 320 320"
                  className="w-full max-w-[290px] h-auto select-none"
                  role="img"
                  aria-label="Interactive Camelot Wheel"
                >
                  {WHEEL_NUMBERS.map((num, idx) => {
                    const startDeg = -105 + idx * 30;
                    const endDeg = startDeg + 30;
                    const midRad = ((startDeg + 15) * Math.PI) / 180;

                    const majorCode = `${num}B`;
                    const minorCode = `${num}A`;
                    const majorSel = selectedCode === majorCode;
                    const minorSel = selectedCode === minorCode;
                    const majorRel = getHarmonicMatch(selectedCode, majorCode)?.relation ?? null;
                    const minorRel = getHarmonicMatch(selectedCode, minorCode)?.relation ?? null;
                    const mColors = segmentColors(majorRel, majorSel);
                    const aColors = segmentColors(minorRel, minorSel);

                    const mx = 160 + 129 * Math.cos(midRad);
                    const my = 160 + 129 * Math.sin(midRad);
                    const ax = 160 + 83 * Math.cos(midRad);
                    const ay = 160 + 83 * Math.sin(midRad);

                    return (
                      <g key={num}>
                        <path
                          d={wedgePath(160, 160, 105, 152, startDeg, endDeg)}
                          fill={mColors.fill}
                          stroke={mColors.stroke}
                          strokeWidth={majorSel ? 2 : 1}
                          className="cursor-pointer transition-opacity hover:opacity-85"
                          onClick={() => handleSelectKey(majorCode)}
                        />
                        <text
                          x={mx}
                          y={my - 4}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill={mColors.text}
                          fontSize="10"
                          fontWeight="700"
                          className="pointer-events-none font-mono"
                        >
                          {majorCode}
                        </text>
                        <text
                          x={mx}
                          y={my + 7}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill={mColors.text}
                          fontSize="8.5"
                          opacity={0.8}
                          className="pointer-events-none"
                        >
                          {WHEEL_KEY_LABELS[majorCode]}
                        </text>

                        <path
                          d={wedgePath(160, 160, 62, 105, startDeg, endDeg)}
                          fill={aColors.fill}
                          stroke={aColors.stroke}
                          strokeWidth={minorSel ? 2 : 1}
                          className="cursor-pointer transition-opacity hover:opacity-85"
                          onClick={() => handleSelectKey(minorCode)}
                        />
                        <text
                          x={ax}
                          y={ay - 4}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill={aColors.text}
                          fontSize="10"
                          fontWeight="700"
                          className="pointer-events-none font-mono"
                        >
                          {minorCode}
                        </text>
                        <text
                          x={ax}
                          y={ay + 7}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill={aColors.text}
                          fontSize="8"
                          opacity={0.78}
                          className="pointer-events-none"
                        >
                          {WHEEL_KEY_LABELS[minorCode]}
                        </text>
                      </g>
                    );
                  })}

                  <circle cx="160" cy="160" r="56" fill="#0b0b0d" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
                  <text
                    x="160"
                    y="150"
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#fafafa"
                    fontSize="24"
                    fontWeight="700"
                    className="font-mono"
                  >
                    {activeKey.code}
                  </text>
                  <text
                    x="160"
                    y="174"
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#a1a1aa"
                    fontSize="11"
                  >
                    {activeKey.label}
                  </text>
                </svg>

                {pairCheck && secondaryKey && (
                  <div className="w-full rounded-lg border border-white/10 bg-[#0b0b0d] px-3 py-2 text-[11px] text-zinc-300 text-center">
                    <span className="font-mono text-zinc-500 mr-1.5">
                      {isEs ? "Comparando Deck B:" : "vs Deck B:"}
                    </span>
                    <span className="font-mono text-zinc-100">{pairCheck.camelot.code}</span>
                    <span className="mx-1.5 text-zinc-600">·</span>
                    <span>{pairCheck.shortLabel}</span>
                  </div>
                )}
              </div>

              {/* Compatibility Rules */}
              <div className="lg:col-span-7 space-y-2.5">
                <div className="text-xs font-medium text-zinc-300">
                  {isEs ? "Reglas de compatibilidad" : "Compatibility Rules"}
                </div>
                {rules.map((r) => (
                  <div
                    key={r.tag}
                    className="rounded-lg border border-white/[0.07] bg-[#0e0e12] px-3.5 py-2.5 flex items-start gap-3"
                  >
                    <span
                      className={`mt-0.5 px-1.5 py-0.5 rounded border text-[10px] font-mono whitespace-nowrap shrink-0 ${r.style}`}
                    >
                      {r.tag}
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-medium text-zinc-100">{r.title}</div>
                      <p className="text-[11px] leading-relaxed text-zinc-400">{r.body}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Instant Filtered Compatible Tracks Panel */}
          {activeTracksPool.length > 0 && (
            <section className="rounded-xl border border-white/[0.08] bg-[#0e0e12] overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-white/[0.06]">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="text-xs font-semibold text-zinc-100">
                    {isEs
                      ? `Tracks compatibles con ${activeKey.code}`
                      : `Compatible tracks for ${activeKey.code}`}
                  </span>
                  <span className="text-[11px] font-mono text-emerald-300">
                    ({matchedTracks.length})
                  </span>

                  {allLibraryTracks && allLibraryTracks.length > tracks.length && (
                    <div className="inline-flex items-center p-0.5 rounded-md bg-[#131317] border border-white/10 ml-1">
                      <button
                        type="button"
                        onClick={() => setSourceScope("playlist")}
                        className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
                          sourceScope === "playlist"
                            ? "bg-zinc-200 text-zinc-950"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {isEs ? "Lista" : "Playlist"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSourceScope("library")}
                        className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
                          sourceScope === "library"
                            ? "bg-zinc-200 text-zinc-950"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {isEs ? "Biblioteca" : "All Library"}
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: "exact", label: isEs ? "Exacta" : "Exact" },
                      { id: "compatible", label: isEs ? "±1 & Rel" : "±1 & Rel" },
                      { id: "energy", label: isEs ? "+ Energía (±2)" : "+ Energy (±2)" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectScope(opt.id)}
                      className={`px-2 py-1 rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap ${
                        matchScope === opt.id
                          ? "border-amber-500/50 bg-amber-500/15 text-amber-300"
                          : "border-white/10 bg-[#131317] text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}

                  {onLiveFilterPlaylistByKey && (
                    <button
                      type="button"
                      aria-pressed={liveFilterOnClick}
                      onClick={() => {
                        const next = !liveFilterOnClick;
                        setLiveFilterOnClick(next);
                        if (next) {
                          onLiveFilterPlaylistByKey(activeKey.code, matchScope);
                        } else {
                          onClearPlaylistFilter?.();
                        }
                      }}
                      title={
                        isEs
                          ? "Filtrar la playlist automáticamente al hacer clic en cualquier clave"
                          : "Automatically filter the playlist live whenever you click a key"
                      }
                      className={`px-2 py-1 rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap ${
                        liveFilterOnClick
                          ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-300"
                          : "border-white/10 bg-[#131317] text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {isEs ? "Filtro en vivo" : "Live Sync"}
                    </button>
                  )}

                  {onFilterPlaylistByKey && (
                    <button
                      type="button"
                      onClick={() => {
                        onFilterPlaylistByKey(activeKey.code, matchScope);
                        onClose();
                      }}
                      className="ml-1 px-2.5 py-1 rounded-md bg-emerald-500 text-emerald-950 hover:bg-emerald-400 text-[11px] font-semibold flex items-center gap-1 transition-colors whitespace-nowrap"
                    >
                      <Filter className="w-3 h-3" />
                      {isEs ? `Filtrar lista (${activeKey.code})` : `Filter Playlist (${activeKey.code})`}
                    </button>
                  )}
                </div>
              </div>

              {matchedTracks.length === 0 ? (
                <div className="px-4 py-7 text-center text-xs text-zinc-500">
                  {isEs
                    ? `No hay tracks compatibles con ${activeKey.code} en este filtro.`
                    : `No tracks match ${activeKey.code} for this compatibility scope.`}
                </div>
              ) : (
                <div className="max-h-56 overflow-y-auto divide-y divide-white/[0.05]">
                  {matchedTracks.map(({ track, relation, code, shortLabel }) => (
                    <div
                      key={track.id}
                      onClick={() =>
                        onPlayTrack?.(
                          track,
                          matchedTracks.map((m) => m.track)
                        )
                      }
                      className={`flex items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors ${
                        onPlayTrack ? "cursor-pointer hover:bg-white/[0.04]" : ""
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {onPlayTrack && (
                          <Play className="w-3 h-3 text-zinc-500 shrink-0" />
                        )}
                        <span className="font-medium text-zinc-100 truncate">{track.title}</span>
                        <span className="text-[11px] text-zinc-500 truncate hidden sm:inline">
                          {track.genre}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                        <span className="text-zinc-400">
                          {track.bpm ? `${track.bpm} BPM` : "—"}
                        </span>
                        <span className="text-zinc-300">{code}</span>
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] ${relationBadgeClass(relation)}`}>
                          {shortLabel}
                        </span>
                        {(onSendToDeckA || onSendToDeckB) && (
                          <div className="flex items-center gap-1 ml-1" onClick={(e) => e.stopPropagation()}>
                            {onSendToDeckA && (
                              <button
                                type="button"
                                onClick={() => onSendToDeckA(track)}
                                title="Load to Deck A"
                                className="px-1.5 py-0.5 rounded border border-white/15 bg-[#131317] text-[10px] text-zinc-200 hover:bg-white/10"
                              >
                                A
                              </button>
                            )}
                            {onSendToDeckB && (
                              <button
                                type="button"
                                onClick={() => onSendToDeckB(track)}
                                title="Load to Deck B"
                                className="px-1.5 py-0.5 rounded border border-amber-500/30 bg-amber-500/10 text-[10px] text-amber-300 hover:bg-amber-500/20"
                              >
                                B
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Compact Rules + Tips footer in Matrix mode (or tips in Wheel mode) */}
          {viewMode === "matrix" && (
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
              {rules.map((r) => (
                <div
                  key={r.tag}
                  className="rounded-lg border border-white/[0.06] bg-[#0e0e12] p-2.5 space-y-1"
                >
                  <span className={`inline-block px-1.5 py-0.5 rounded border text-[9px] font-mono ${r.style}`}>
                    {r.tag}
                  </span>
                  <div className="text-[11px] font-medium text-zinc-200 leading-tight">{r.title}</div>
                </div>
              ))}
            </section>
          )}

          <section className="pt-3 border-t border-white/[0.08] space-y-2.5">
            <div className="text-xs font-medium text-zinc-300">
              {isEs
                ? "Consejos clave para DJs de electrónica"
                : "Key Matching Tips for Electronic DJs"}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {tips.map((tip) => (
                <div
                  key={tip.heading}
                  className="rounded-lg border border-white/[0.06] bg-[#0b0b0d] p-3 space-y-1"
                >
                  <div className="text-xs font-semibold text-zinc-100">{tip.heading}</div>
                  <p className="text-[11px] leading-relaxed text-zinc-400">{tip.text}</p>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
          <span>
            {viewMode === "matrix"
              ? isEs
                ? "Fila superior: Mayor (B) · Fila inferior: Menor (A) · Número = tracks en lista"
                : "Top row: Major (B) · Bottom row: Minor (A) · Number = tracks in list"
              : isEs
                ? "Anillo exterior: Mayor (B) · Anillo interior: Menor (A)"
                : "Outer ring: Major (B) · Inner ring: Minor (A)"}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-zinc-100 text-zinc-950 text-xs font-semibold hover:bg-white transition-colors"
          >
            {isEs ? "Cerrar" : "Done"}
          </button>
        </div>
      </div>
    </div>
  );
}
