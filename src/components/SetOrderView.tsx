import { useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Compass,
  Copy,
  Download,
  FolderPlus,
  GripVertical,
  ListOrdered,
  Loader2,
  Pencil,
  Play,
  Plus,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { FlowPlaylist, FlowTrack, SequenceResult } from "../types";
import type { BatchAnalyzeProgress } from "../utils/batchAnalyze";
import { useI18n } from "../utils/i18n";
import type {
  HotCue,
  SavedSet,
  TrackMixPoints,
  TrackUserMeta,
  TransitionOverride,
} from "../utils/djStorage";
import { getNextTrackRecommendations } from "../utils/recommendations";
import { sortTracksHarmonically } from "../utils/harmonicSort";
import {
  exportSetOrderAsCsv,
  exportSetOrderAsCue,
  exportSetOrderAsM3u,
  exportSetOrderAsRekordboxXml,
  exportSetOrderAsText,
} from "../utils/exportSetOrder";
import { Artwork } from "./Artwork";
import { HarmonicBadge } from "./HarmonicBadge";
import { CamelotEnergyFlowDiagram } from "./CamelotEnergyFlowDiagram";
import { SetTimelineChart } from "./SetTimelineChart";

interface SetOrderViewProps {
  playlist: FlowPlaylist | null;
  allTracks: FlowTrack[];
  currentTrack: FlowTrack | null;
  trackNotes: Record<string, string>;
  userMeta: Record<string, TrackUserMeta>;
  hotCuesMap: Record<string, HotCue[]>;
  mixPointsMap?: Record<string, TrackMixPoints>;
  transitionOverrides?: Record<string, TransitionOverride>;
  savedSets: SavedSet[];
  onSaveSet: (set: SavedSet) => void;
  onUpdateSet?: (set: SavedSet) => void;
  onDeleteSet: (id: string) => void;
  onCreateCrateFromSet?: (name: string, trackIds: string[]) => void;
  batchAnalyzeProgress?: BatchAnalyzeProgress | null;
  onBatchAnalyzeTracks?: (tracks: FlowTrack[]) => void;
  onCancelBatchAnalyze?: () => void;
  onPlayTrack: (track: FlowTrack, queue: FlowTrack[]) => void;
  onSendToDeckB: (track: FlowTrack) => void;
  onOpenMp3Export: (playlist: FlowPlaylist, tracks: FlowTrack[]) => void;
  onOpenTransitionEditor: (title: string, tracks: FlowTrack[], initialIndex?: number) => void;
  onOpenHarmonicGuide: () => void;
  onNotice: (message: string) => void;
}

interface SetTemplate {
  id: string;
  label: { en: string; es: string };
  meta: { en: string; es: string };
  prompt: { en: string; es: string };
  curve: string; // SVG polyline points in 0..48 x 0..16 viewBox
}

const SET_TEMPLATES: SetTemplate[] = [
  {
    id: "seth-troxler-minimal",
    label: { en: "Seth Troxler Minimal", es: "Seth Troxler Minimal" },
    meta: { en: "Strict BPM · ≥30s EQ blend", es: "BPM estricto · Blend ≥30s" },
    prompt: {
      en: "Sequence a hypnotic minimal house and Detroit techno set inspired by Seth Troxler: strictly match BPMs across adjacent tracks (0–2 BPM deltas), preserve smooth Camelot continuity, and plan patient 30+ second rotary EQ transitions from deep opener to rolling peak and dub afterhours close.",
      es: "Secuencia un set hipnótico de minimal house y techno Detroit al estilo Seth Troxler: iguala estrictamente los BPM entre tracks consecutivos (Δ0–2 BPM), cuida la continuidad Camelot y diseña transiciones pacientes de ≥30 segundos con mezcla suave de EQ rotativo.",
    },
    curve: "0,12 10,11 20,8 32,4 42,6 48,10",
  },
  {
    id: "club-arc",
    label: { en: "Club Progression", es: "Progresión Club" },
    meta: { en: "Build → Peak → Dub", es: "Build → Peak → Dub" },
    prompt: {
      en: "Build a smooth 125–126 BPM club progression: minimal opening, hypnotic groove build, peak warehouse pressure, and dub afterhours close.",
      es: "Construye una progresión club fluida a 125–126 BPM: apertura minimal, build hipnótico de groove, presión peak warehouse y cierre dub afterhours.",
    },
    curve: "0,13 10,11 20,7 30,2 38,5 48,11",
  },
  {
    id: "warmup",
    label: { en: "Warm-Up Opener", es: "Apertura Warm-Up" },
    meta: { en: "Low pressure, gradual", es: "Baja presión, gradual" },
    prompt: {
      en: "Craft a patient warm-up opening set: start with spacious, deep minimal grooves and gradually tighten percussion and warmth without hitting peak drops.",
      es: "Diseña un warm-up paciente: comienza con grooves deep minimal espaciosos y aumenta gradualmente la percusión y calidez sin caer en drops agresivos.",
    },
    curve: "0,14 14,13 28,10 40,8 48,7",
  },
  {
    id: "peak-hour",
    label: { en: "Peak Hour Driver", es: "Peak Hour Intenso" },
    meta: { en: "High tension, acid/tech", es: "Alta tensión, acid/tech" },
    prompt: {
      en: "Sequence a relentless peak-hour warehouse set: ramp quickly into driving basslines, tight energy retention, acid/hypnotic pressure, and maximum dancefloor impact.",
      es: "Secuencia un set peak-hour imparable: sube rápido hacia bajos potentes, tensión constante, presión acid/hipnótica y máximo impacto en pista.",
    },
    curve: "0,9 8,4 18,3 28,2 38,2 48,4",
  },
  {
    id: "harmonic-lock",
    label: { en: "Harmonic Journey", es: "Viaje Armónico" },
    meta: { en: "Strict Camelot ±1 / Rel", es: "Camelot estricto ±1 / Rel" },
    prompt: {
      en: "Prioritize strict Camelot wheel harmonic continuity (+1/-1 or relative A↔B moves) over dramatic energy jumps, creating seamless, musical, long-blend transitions.",
      es: "Prioriza continuidad armónica estricta en la rueda Camelot (+1/-1 o relativa A↔B) por encima de saltos bruscos de energía para mezclas largas y musicales.",
    },
    curve: "0,11 10,10 20,8 30,6 40,5 48,6",
  },
  {
    id: "afterhours",
    label: { en: "Afterhours Hypnotic", es: "Afterhours Hipnótico" },
    meta: { en: "Dubby, deep & looping", es: "Dub, profundo y hipnótico" },
    prompt: {
      en: "Create a hypnotic late-night afterhours flow: deep rolling basslines, dubbed-out atmospheres, subtle rhythmic shifts, and slow tension release.",
      es: "Crea un flujo hipnótico de afterhours: bajos profundos y continuos, atmósferas dub, cambios rítmicos sutiles y liberación lenta de tensión.",
    },
    curve: "0,6 12,7 24,9 36,11 48,13",
  },
  {
    id: "vinyl-roller",
    label: { en: "Steady Groove Roller", es: "Groove Continuo" },
    meta: { en: "Flat locked pocket", es: "Bolsillo constante" },
    prompt: {
      en: "Lock into a steady, hypnotic vinyl-style rolling groove with consistent tempo and percussion energy—favor clean intros/outros and smooth track-to-track blends.",
      es: "Mantén un groove continuo estilo vinilo con tempo y percusión constantes, priorizando intros/outros limpios y transiciones muy fluidas.",
    },
    curve: "0,8 12,7 24,8 36,7 48,8",
  },
  {
    id: "rollercoaster",
    label: { en: "Dynamic Rollercoaster", es: "Montaña Rusa" },
    meta: { en: "Peaks & crowd resets", es: "Picos y respiros" },
    prompt: {
      en: "Build alternating waves of high energy and atmospheric breakdowns so the crowd gets breathing room before each bigger drop.",
      es: "Construye olas alternadas de alta energía y breaks atmosféricos para dar respiro a la pista antes de cada subida más fuerte.",
    },
    curve: "0,12 8,5 16,11 26,3 34,10 42,2 48,8",
  },
  {
    id: "sunrise-close",
    label: { en: "Sunrise Closer", es: "Cierre Amanecer" },
    meta: { en: "Melodic wind-down", es: "Bajada melódica" },
    prompt: {
      en: "Wind down from driving peak energy into warm melodic chords, emotional breakdowns, and spacious percussive tails ideal for sunrise closing.",
      es: "Baja desde la energía pico hacia acordes melódicos cálidos, breaks emotivos y colas percusivas espaciosas ideales para cerrar al amanecer.",
    },
    curve: "0,3 10,4 22,7 34,11 48,14",
  },
];

function formatCumulative(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function SetOrderView({
  playlist,
  allTracks,
  currentTrack,
  trackNotes,
  userMeta,
  hotCuesMap,
  mixPointsMap,
  transitionOverrides,
  savedSets,
  onSaveSet,
  onUpdateSet,
  onDeleteSet,
  onCreateCrateFromSet,
  batchAnalyzeProgress,
  onBatchAnalyzeTracks,
  onCancelBatchAnalyze,
  onPlayTrack,
  onSendToDeckB,
  onOpenMp3Export,
  onOpenTransitionEditor,
  onOpenHarmonicGuide,
  onNotice,
}: SetOrderViewProps) {
  const { lang, t } = useI18n();
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("club-arc");
  const [sequencePrompt, setSequencePrompt] = useState(SET_TEMPLATES[0].prompt.en);
  const [sequencing, setSequencing] = useState(false);
  const [sequenceError, setSequenceError] = useState<string | null>(null);
  const [arcSummary, setArcSummary] = useState("");
  const [orderedIds, setOrderedIds] = useState<string[]>([]);
  const [transitionNotes, setTransitionNotes] = useState<Record<string, { phase: string; note: string }>>({});

  // Saved sets organization state
  const [setSearch, setSetSearch] = useState("");
  const [editingSetId, setEditingSetId] = useState<string | null>(null);
  const [editingSetName, setEditingSetName] = useState("");

  // Save set dialog
  const [showSaveBar, setShowSaveBar] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [showExportMenu, setShowExportMenu] = useState(false);
  const dragIndexRef = useRef<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  // Anchor track for Harmonic Recommender
  const [anchorTrackId, setAnchorTrackId] = useState<string | null>(null);

  const trackById = useMemo(() => {
    const map = new Map<string, FlowTrack>();
    for (const t of allTracks) map.set(t.id, t);
    if (playlist) {
      for (const t of playlist.tracks) map.set(t.id, t);
    }
    return map;
  }, [allTracks, playlist]);

  // Resolved working set order
  const workingEntries = useMemo(() => {
    return orderedIds
      .map((id) => {
        const track = trackById.get(id);
        if (!track) return null;
        const meta = transitionNotes[id];
        return {
          track,
          meta: meta ? { id, phase: meta.phase, note: meta.note } : null,
        };
      })
      .filter(
        (x): x is { track: FlowTrack; meta: { id: string; phase: string; note: string } | null } =>
          x !== null
      );
  }, [orderedIds, trackById, transitionNotes]);

  const workingSetIds = useMemo(() => new Set(orderedIds), [orderedIds]);

  const recommenderAnchor = useMemo(() => {
    if (anchorTrackId && trackById.has(anchorTrackId)) return trackById.get(anchorTrackId)!;
    if (workingEntries.length > 0) return workingEntries[workingEntries.length - 1].track;
    return currentTrack ?? playlist?.tracks[0] ?? null;
  }, [anchorTrackId, currentTrack, playlist, trackById, workingEntries]);

  const recommendations = useMemo(
    () => getNextTrackRecommendations(recommenderAnchor, allTracks, workingSetIds, 6),
    [allTracks, recommenderAnchor, workingSetIds]
  );

  const handleLoadPlaylistOrder = () => {
    if (!playlist) return;
    setOrderedIds(playlist.tracks.map((t) => t.id));
    setTransitionNotes({});
    setArcSummary(`Loaded ${playlist.tracks.length} cuts from "${playlist.name}". Drag rows to reorder or ask Gemini to optimize.`);
    onNotice(`Loaded ${playlist.name} into Set Order editor.`);
  };

  const handleSequenceSet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!playlist) return;
    setSequencing(true);
    setSequenceError(null);
    try {
      const res = await fetch("/api/gemini/sequence-set", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: sequencePrompt,
          tracks: playlist.tracks.map((t) => ({
            id: t.id,
            title: t.title,
            duration: t.duration,
            bpm: t.bpm,
            musicalKey: t.musicalKey,
            genre: t.genre,
            description: t.description,
          })),
        }),
      });
      const data = (await res.json()) as SequenceResult & { error?: string };
      if (!res.ok) throw new Error(data?.error || "Sequencing failed.");
      const notesMap: Record<string, { phase: string; note: string }> = {};
      for (const n of data.transitionNotes ?? []) {
        notesMap[n.id] = { phase: n.phase, note: n.note };
      }
      setOrderedIds(data.orderedIds ?? []);
      setTransitionNotes(notesMap);
      setArcSummary(data.arcSummary || "");
      onNotice("AI sequence ready. Drag tracks to fine-tune the order.");
    } catch (err: any) {
      setSequenceError(err?.message || "Failed to sequence tracks.");
    } finally {
      setSequencing(false);
    }
  };

  const moveItem = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || toIdx < 0 || toIdx >= orderedIds.length) return;
    setOrderedIds((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      return copy;
    });
  };

  const removeItem = (idx: number) => {
    setOrderedIds((prev) => prev.filter((_, i) => i !== idx));
  };

  const addTrackToSet = (track: FlowTrack) => {
    if (workingSetIds.has(track.id)) return;
    setOrderedIds((prev) => [...prev, track.id]);
    setAnchorTrackId(track.id);
    onNotice(`Added "${track.title}" to set order.`);
  };

  const handleConfirmSaveSet = (e: React.FormEvent) => {
    e.preventDefault();
    if (!playlist || orderedIds.length === 0) return;
    const name = saveName.trim() || `${playlist.name} Mix`;
    const newSet: SavedSet = {
      id: `set-${Date.now()}`,
      name,
      sourcePlaylistId: playlist.id,
      sourcePlaylistName: playlist.name,
      prompt: sequencePrompt,
      arcSummary,
      orderedIds: [...orderedIds],
      transitionNotes: { ...transitionNotes },
      createdAt: new Date().toISOString().slice(0, 10),
    };
    onSaveSet(newSet);
    setSaveName("");
    setShowSaveBar(false);
    onNotice(`Saved set "${name}".`);
  };

  const handleLoadSavedSet = (set: SavedSet) => {
    setOrderedIds(set.orderedIds);
    setTransitionNotes(set.transitionNotes ?? {});
    setArcSummary(set.arcSummary || "");
    if (set.prompt) setSequencePrompt(set.prompt);
    onNotice(`Loaded saved set "${set.name}".`);
  };

  // Precompute cumulative start times
  const startTimes = useMemo(() => {
    const times: number[] = [];
    let elapsed = 0;
    for (const e of workingEntries) {
      times.push(elapsed);
      elapsed += e.track.durationSec || 0;
    }
    return times;
  }, [workingEntries]);

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">{t("setOrderTitle")}</h1>
          <p className="text-sm text-zinc-400">
            Sequence, drag-and-drop reorder, save multiple sets, and check harmonic continuity from{" "}
            <span className="text-zinc-200">{playlist?.name || "your library"}</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenHarmonicGuide}
            className="px-3.5 py-2 rounded-lg border border-white/15 text-xs font-medium text-zinc-200 hover:bg-white/5 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Compass className="w-3.5 h-3.5" />
            {t("harmonicGuide")}
          </button>

          <button
            type="button"
            disabled={!playlist}
            onClick={handleLoadPlaylistOrder}
            className="px-3.5 py-2 rounded-lg border border-white/15 text-xs font-medium text-zinc-200 hover:bg-white/5 transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            {t("loadCurrentPlaylist")}
          </button>
        </div>
      </div>

      {/* Saved Sets Library Strip */}
      {savedSets.length > 0 && (() => {
        const q = setSearch.trim().toLowerCase();
        const filteredSets = q
          ? savedSets.filter(
              (s) =>
                s.name.toLowerCase().includes(q) ||
                s.sourcePlaylistName.toLowerCase().includes(q)
            )
          : savedSets;
        return (
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-medium text-zinc-400">
                {lang === "es"
                  ? `Sets Guardados (${savedSets.length})`
                  : `Saved Sets (${savedSets.length})`}
              </div>
              {savedSets.length >= 3 && (
                <div className="relative w-full sm:w-56">
                  <Search className="w-3 h-3 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={setSearch}
                    onChange={(e) => setSetSearch(e.target.value)}
                    placeholder={lang === "es" ? "Filtrar sets..." : "Filter saved sets..."}
                    className="w-full rounded-md border border-white/10 bg-[#131317] pl-7 pr-2.5 py-1 text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-400 focus:outline-none"
                  />
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredSets.map((s) => {
                const totalSec = s.orderedIds.reduce(
                  (acc, id) => acc + (trackById.get(id)?.durationSec ?? 0),
                  0
                );
                const isEditing = editingSetId === s.id;
                return (
                  <div
                    key={s.id}
                    onClick={() => {
                      if (!isEditing) handleLoadSavedSet(s);
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (!isEditing && (e.key === "Enter" || e.key === " ")) {
                        e.preventDefault();
                        handleLoadSavedSet(s);
                      }
                    }}
                    className="flex items-start justify-between gap-2 p-3 rounded-lg border border-white/[0.08] bg-[#131317] hover:border-white/25 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      {isEditing ? (
                        <form
                          onClick={(e) => e.stopPropagation()}
                          onSubmit={(e) => {
                            e.preventDefault();
                            const trimmed = editingSetName.trim();
                            if (trimmed && onUpdateSet) {
                              onUpdateSet({ ...s, name: trimmed });
                              onNotice(`Renamed set to "${trimmed}".`);
                            }
                            setEditingSetId(null);
                          }}
                          className="flex items-center gap-1"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={editingSetName}
                            onChange={(e) => setEditingSetName(e.target.value)}
                            className="w-full rounded border border-white/20 bg-[#0b0b0d] px-2 py-0.5 text-xs text-zinc-100 focus:outline-none focus:border-amber-400"
                          />
                          <button
                            type="submit"
                            className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-950 text-[10px] font-semibold"
                          >
                            OK
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingSetId(null)}
                            className="p-0.5 text-zinc-500 hover:text-zinc-200"
                            aria-label="Cancel rename"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </form>
                      ) : (
                        <div className="text-sm font-medium text-zinc-100 truncate">{s.name}</div>
                      )}
                      <div className="text-[11px] font-mono text-zinc-500 truncate">
                        {s.orderedIds.length} tracks
                        {totalSec > 0 ? ` · ${formatCumulative(totalSec)}` : ""} · {s.createdAt}
                      </div>
                      {s.sourcePlaylistName && (
                        <div className="text-[10px] text-zinc-600 truncate">
                          {s.sourcePlaylistName}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      {onUpdateSet && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingSetId(s.id);
                            setEditingSetName(s.name);
                          }}
                          title={lang === "es" ? "Renombrar set" : "Rename set"}
                          aria-label={`Rename ${s.name}`}
                          className="p-1 text-zinc-500 hover:text-zinc-200 transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSaveSet({
                            ...s,
                            id: `set-${Date.now()}`,
                            name: `${s.name} (Copy)`,
                            createdAt: new Date().toISOString().slice(0, 10),
                          });
                          onNotice(`Duplicated "${s.name}".`);
                        }}
                        title={lang === "es" ? "Duplicar set" : "Duplicate set"}
                        aria-label={`Duplicate ${s.name}`}
                        className="p-1 text-zinc-500 hover:text-zinc-200 transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      {onCreateCrateFromSet && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onCreateCrateFromSet(s.name, s.orderedIds);
                          }}
                          title={lang === "es" ? "Guardar como Crate" : "Save as Crate"}
                          aria-label={`Save ${s.name} as crate`}
                          className="p-1 text-zinc-500 hover:text-amber-300 transition-colors"
                        >
                          <FolderPlus className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteSet(s.id);
                          onNotice(`Deleted "${s.name}".`);
                        }}
                        aria-label={`Delete ${s.name}`}
                        className="p-1 text-zinc-500 hover:text-rose-400 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })()}

      {/* Gemini Sequencing Form */}
      <form onSubmit={handleSequenceSet} className="rounded-xl border border-white/[0.08] bg-[#131317] p-5 space-y-4">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-zinc-300">
              {lang === "es" ? "Plantillas de curva de energía" : "Energy curve templates"}
            </span>
            <span className="text-[11px] font-mono text-zinc-500">
              {lang === "es" ? "Elige una y ajústala abajo" : "Pick one and customize below"}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {SET_TEMPLATES.map((tpl) => {
              const active = selectedTemplateId === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    setSelectedTemplateId(tpl.id);
                    setSequencePrompt(tpl.prompt[lang]);
                  }}
                  className={`group text-left rounded-lg border px-3 py-2 transition-colors ${
                    active
                      ? "border-amber-500/50 bg-amber-500/10 text-zinc-100"
                      : "border-white/[0.08] bg-[#0b0b0d]/80 text-zinc-300 hover:border-white/20 hover:bg-white/[0.03]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium truncate">{tpl.label[lang]}</span>
                    <svg
                      width="36"
                      height="14"
                      viewBox="0 0 48 16"
                      className="shrink-0 overflow-visible"
                      aria-hidden="true"
                    >
                      <polyline
                        points={tpl.curve}
                        fill="none"
                        stroke={active ? "#fbbf24" : "#71717a"}
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </div>
                  <div className={`mt-0.5 text-[10px] truncate ${active ? "text-amber-300/80" : "text-zinc-500"}`}>
                    {tpl.meta[lang]}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <label className="block space-y-2">
          <span className="text-xs font-medium text-zinc-300">
            {lang === "es" ? "Curva de energía o dirección del set" : "Target energy curve or set direction"}
          </span>
          <textarea
            rows={2}
            value={sequencePrompt}
            onChange={(e) => {
              setSequencePrompt(e.target.value);
              setSelectedTemplateId("custom");
            }}
            className="w-full rounded-lg border border-white/10 bg-[#0b0b0d] p-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-400 focus:outline-none"
          />
        </label>

        {sequenceError && <div className="text-xs text-red-300">{sequenceError}</div>}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-mono text-zinc-500">
            Source: {playlist?.tracks.length ?? 0} cuts · {playlist?.name}
          </span>
          <button
            type="submit"
            disabled={sequencing || !playlist}
            className="px-5 py-2.5 rounded-lg bg-zinc-100 text-zinc-950 text-xs font-semibold hover:bg-white transition-colors disabled:opacity-40 flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {sequencing ? "Building order..." : "Sequence with AI"}
          </button>
        </div>
      </form>

      {/* Playlist Preview Flow Diagram before loading or sequencing a custom set */}
      {workingEntries.length === 0 && playlist && playlist.tracks.length > 0 && (
        <section className="space-y-4">
          <CamelotEnergyFlowDiagram
            items={playlist.tracks.map((track) => ({ track }))}
            activeTrackId={currentTrack?.id}
            isPreview
            onLoadPreviewIntoSet={handleLoadPlaylistOrder}
            onSelectTrack={(t) => {
              setAnchorTrackId(t.id);
              onPlayTrack(t, playlist.tracks);
            }}
            onEditTransition={(idx) =>
              onOpenTransitionEditor(playlist.name, playlist.tracks, idx)
            }
          />
        </section>
      )}

      {/* Active Working Set: Flow Diagram, Timeline & Reorderable List */}
      {workingEntries.length > 0 && playlist && (
        <section className="space-y-5">
          <CamelotEnergyFlowDiagram
            items={workingEntries.map((e) => ({ track: e.track, phase: e.meta?.phase }))}
            activeTrackId={currentTrack?.id}
            onSelectTrack={(t) => {
              setAnchorTrackId(t.id);
              onPlayTrack(
                t,
                workingEntries.map((x) => x.track)
              );
            }}
            onEditTransition={(idx) =>
              onOpenTransitionEditor(
                playlist.name,
                workingEntries.map((x) => x.track),
                idx
              )
            }
          />

          <SetTimelineChart
            items={workingEntries.map((e) => ({ track: e.track, phase: e.meta?.phase }))}
            mixPointsMap={mixPointsMap}
            transitionOverrides={transitionOverrides}
            activeTrackId={currentTrack?.id}
            onSelectTrack={(t) => {
              setAnchorTrackId(t.id);
              onPlayTrack(
                t,
                workingEntries.map((x) => x.track)
              );
            }}
            onEditTransition={(idx) =>
              onOpenTransitionEditor(
                playlist.name,
                workingEntries.map((x) => x.track),
                idx
              )
            }
          />

          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl space-y-1">
              <h2 className="text-base font-semibold text-zinc-100">
                Running Order ({workingEntries.length} cuts)
              </h2>
              {arcSummary && <p className="text-xs text-zinc-400">{arcSummary}</p>}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onBatchAnalyzeTracks && (() => {
                const missing = workingEntries
                  .map((x) => x.track)
                  .filter((tr) => tr.audioUrl && (!tr.bpm || !tr.musicalKey));
                if (missing.length === 0 && !batchAnalyzeProgress) return null;
                return (
                  <button
                    type="button"
                    disabled={Boolean(batchAnalyzeProgress)}
                    onClick={() => onBatchAnalyzeTracks(missing)}
                    className="px-3.5 py-2 rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    {batchAnalyzeProgress ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Activity className="w-3.5 h-3.5" />
                    )}
                    {batchAnalyzeProgress
                      ? `${batchAnalyzeProgress.done}/${batchAnalyzeProgress.total}`
                      : lang === "es"
                        ? `Analizar (${missing.length})`
                        : `Analyze (${missing.length})`}
                  </button>
                );
              })()}

              <button
                type="button"
                disabled={workingEntries.length < 2}
                onClick={() => {
                  const anchor = currentTrack ?? workingEntries[0]?.track ?? null;
                  const result = sortTracksHarmonically(
                    workingEntries.map((x) => x.track),
                    anchor,
                    { strictBpm: true, maxBpmStep: 2 }
                  );
                  setOrderedIds(result.ordered.map((t) => t.id));
                  const bpmLabel = result.targetBpm ? `${result.targetBpm} BPM` : "BPM";
                  setArcSummary(
                    lang === "es"
                      ? `Auto-ordenado estilo Seth Troxler (${bpmLabel} · ΔBPM máx ${result.maxBpmJump} · ${result.strictBpmPct}% estricto · ${result.smoothTransitions}/${result.totalTransitions} armónico ${result.smoothPct}%).`
                      : `Auto-sorted Seth Troxler flow (${bpmLabel} · max Δ${result.maxBpmJump} BPM · ${result.strictBpmPct}% locked · ${result.smoothTransitions}/${result.totalTransitions} harmonic ${result.smoothPct}%).`
                  );
                  onNotice(
                    lang === "es"
                      ? `Set ordenado: ${result.strictBpmPct}% BPM estricto (máx Δ${result.maxBpmJump}) · ${result.smoothPct}% armónico.`
                      : `Set sorted: ${result.strictBpmPct}% strict BPM (max Δ${result.maxBpmJump}) · ${result.smoothPct}% harmonic.`
                  );
                }}
                className="px-3.5 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40"
              >
                <ListOrdered className="w-3.5 h-3.5" />
                {lang === "es" ? "Auto-Ordenar" : "Auto-Sort"}
              </button>

              <button
                type="button"
                disabled={workingEntries.length < 2}
                onClick={() =>
                  onOpenTransitionEditor(
                    playlist.name,
                    workingEntries.map((x) => x.track),
                    0
                  )
                }
                className="px-3.5 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/15 text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                {t("editTransitions")}
              </button>

              {onCreateCrateFromSet && (
                <button
                  type="button"
                  onClick={() =>
                    onCreateCrateFromSet(
                      saveName.trim() || `${playlist.name} Set`,
                      workingEntries.map((x) => x.track.id)
                    )
                  }
                  className="px-3 py-2 rounded-lg border border-white/15 bg-[#131317] text-zinc-200 hover:bg-white/5 text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  {lang === "es" ? "Al Crate" : "To Crate"}
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowSaveBar((v) => !v)}
                className="px-3.5 py-2 rounded-lg border border-white/15 bg-[#131317] text-zinc-200 hover:bg-white/5 text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Save className="w-3.5 h-3.5" />
                {t("saveSet")}
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowExportMenu((v) => !v)}
                  className="px-3.5 py-2 rounded-lg border border-white/15 bg-[#131317] text-zinc-200 hover:bg-white/5 text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export
                  <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                </button>

                {showExportMenu && (
                  <div className="absolute right-0 mt-1.5 w-60 rounded-lg border border-white/15 bg-[#16161b] py-1 shadow-2xl z-30">
                    <button
                      type="button"
                      onClick={() => {
                        setShowExportMenu(false);
                        onOpenMp3Export(
                          playlist,
                          workingEntries.map((x) => x.track)
                        );
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-amber-500/10 transition-colors flex flex-col gap-0.5"
                    >
                      <span className="text-xs font-medium text-amber-300">MP3 320 kbps Studio...</span>
                      <span className="text-[11px] text-zinc-400">Crossfade, LUFS, Cover &amp; CUE</span>
                    </button>
                    <div className="my-1 border-t border-white/[0.08]" />
                    <button
                      type="button"
                      onClick={() => {
                        const f = exportSetOrderAsCue(playlist, workingEntries, 4);
                        setShowExportMenu(false);
                        onNotice(`Downloaded ${f}.`);
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-white/5 transition-colors text-xs text-zinc-100"
                    >
                      Cue Sheet (.cue)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const f = exportSetOrderAsRekordboxXml(
                          playlist,
                          workingEntries,
                          hotCuesMap,
                          mixPointsMap
                        );
                        setShowExportMenu(false);
                        onNotice(`Downloaded ${f}.`);
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-white/5 transition-colors flex flex-col gap-0.5"
                    >
                      <span className="text-xs text-zinc-100">Rekordbox XML (.xml)</span>
                      <span className="text-[11px] text-zinc-500">BPM, Camelot, Hot Cues &amp; Mix-In/Out</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const f = exportSetOrderAsText(
                          playlist,
                          workingEntries,
                          { arcSummary, orderedIds },
                          trackNotes,
                          sequencePrompt,
                          userMeta
                        );
                        setShowExportMenu(false);
                        onNotice(`Downloaded ${f}.`);
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-white/5 transition-colors text-xs text-zinc-100"
                    >
                      Booth Sheet (.txt)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const f = exportSetOrderAsCsv(playlist, workingEntries, trackNotes, userMeta);
                        setShowExportMenu(false);
                        onNotice(`Downloaded ${f}.`);
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-white/5 transition-colors text-xs text-zinc-100"
                    >
                      Spreadsheet (.csv)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const f = exportSetOrderAsM3u(playlist, workingEntries);
                        setShowExportMenu(false);
                        onNotice(`Downloaded ${f}.`);
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-white/5 transition-colors text-xs text-zinc-100"
                    >
                      DJ Crate (.m3u)
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  const ordered = workingEntries.map((x) => x.track);
                  onPlayTrack(ordered[0], ordered);
                  onNotice("Queued running order.");
                }}
                className="px-4 py-2 rounded-lg bg-amber-500 text-zinc-950 text-xs font-semibold hover:bg-amber-400 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Play Order
              </button>
            </div>
          </div>

          {showSaveBar && (
            <form
              onSubmit={handleConfirmSaveSet}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-white/15 bg-[#131317] p-3"
            >
              <input
                type="text"
                autoFocus
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                placeholder={`${playlist.name} — Late Night Edit`}
                className="flex-1 min-w-[200px] rounded-md border border-white/10 bg-[#0b0b0d] px-3 py-1.5 text-xs text-zinc-100 focus:border-zinc-400 focus:outline-none"
              />
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-md bg-zinc-100 text-zinc-950 text-xs font-semibold hover:bg-white"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setShowSaveBar(false)}
                className="px-2 py-1.5 text-xs text-zinc-400 hover:text-zinc-200"
              >
                Cancel
              </button>
            </form>
          )}

          {/* Drag & Drop Reorderable List */}
          <div className="divide-y divide-white/[0.06] border-t border-white/[0.08]">
            {workingEntries.map(({ track, meta }, i) => {
              const prevTrack = i > 0 ? workingEntries[i - 1].track : null;
              const isOver = dragOverIdx === i;
              const uTags = userMeta[track.id]?.tags ?? [];
              return (
                <div
                  key={`${track.id}-${i}`}
                  draggable
                  onDragStart={() => {
                    dragIndexRef.current = i;
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverIdx(i);
                  }}
                  onDragLeave={() => {
                    if (dragOverIdx === i) setDragOverIdx(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragIndexRef.current !== null) {
                      moveItem(dragIndexRef.current, i);
                    }
                    dragIndexRef.current = null;
                    setDragOverIdx(null);
                  }}
                  onDragEnd={() => {
                    dragIndexRef.current = null;
                    setDragOverIdx(null);
                  }}
                  className={`flex items-start gap-3 py-3 px-2 transition-colors ${
                    isOver ? "bg-amber-500/10" : "hover:bg-white/[0.03]"
                  }`}
                >
                  <div className="flex items-center gap-1 pt-2 shrink-0 text-zinc-600 cursor-grab active:cursor-grabbing">
                    <GripVertical className="w-4 h-4" />
                    <span className="text-[11px] font-mono w-5 text-zinc-500 tabular-nums">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setAnchorTrackId(track.id);
                      onPlayTrack(
                        track,
                        workingEntries.map((x) => x.track)
                      );
                    }}
                    className="shrink-0"
                  >
                    <Artwork src={track.imageUrl} alt={track.title} className="w-10 h-10" />
                  </button>

                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setAnchorTrackId(track.id);
                          onPlayTrack(
                            track,
                            workingEntries.map((x) => x.track)
                          );
                        }}
                        className="text-sm font-medium text-zinc-100 hover:text-amber-300 transition-colors text-left"
                      >
                        {track.title}
                      </button>
                      {track.bpm && (
                        <span className="text-[11px] font-mono text-zinc-500">{track.bpm} BPM</span>
                      )}
                      {track.musicalKey && (
                        <HarmonicBadge
                          trackKey={track.musicalKey}
                          referenceKey={prevTrack?.musicalKey}
                          isReference={i === 0}
                          showRelation={i > 0}
                        />
                      )}
                      {meta?.phase && <span className="text-xs text-amber-400">{meta.phase}</span>}
                      {uTags.length > 0 && (
                        <span className="text-[11px] text-zinc-500">· {uTags.join(", ")}</span>
                      )}
                    </div>
                    {meta?.note && <p className="text-xs text-zinc-400">{meta.note}</p>}
                  </div>

                  <div className="flex items-center gap-1 pt-1 shrink-0">
                    <span className="text-[11px] font-mono text-zinc-500 tabular-nums mr-2 hidden sm:inline">
                      {formatCumulative(startTimes[i] ?? 0)}
                    </span>
                    <button
                      type="button"
                      disabled={i === 0}
                      onClick={() => moveItem(i, i - 1)}
                      aria-label="Move up"
                      className="p-1 text-zinc-500 hover:text-zinc-100 disabled:opacity-25"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={i === workingEntries.length - 1}
                      onClick={() => moveItem(i, i + 1)}
                      aria-label="Move down"
                      className="p-1 text-zinc-500 hover:text-zinc-100 disabled:opacity-25"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeItem(i)}
                      aria-label="Remove from set"
                      className="p-1 text-zinc-500 hover:text-rose-400"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Harmonic Next-Track Recommender */}
      {recommenderAnchor && recommendations.length > 0 && (
        <section className="rounded-xl border border-white/[0.08] bg-[#131317] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">Compatible Next Tracks</h2>
              <p className="text-xs text-zinc-400">
                Matched by Camelot key and BPM against{" "}
                <span className="text-zinc-200">{recommenderAnchor.title}</span>
              </p>
            </div>
            {recommenderAnchor.musicalKey && (
              <HarmonicBadge trackKey={recommenderAnchor.musicalKey} isReference />
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {recommendations.map((rec) => (
              <div
                key={rec.track.id}
                className="flex items-center gap-3 p-2.5 rounded-lg border border-white/[0.06] bg-[#0b0b0d]"
              >
                <Artwork src={rec.track.imageUrl} alt={rec.track.title} className="w-9 h-9" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-zinc-100 truncate">{rec.track.title}</div>
                  <div className="text-[11px] font-mono text-zinc-500 truncate">
                    {rec.reason}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => addTrackToSet(rec.track)}
                    className="px-2 py-1 rounded border border-white/15 text-[11px] text-zinc-200 hover:bg-white/10 flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    Set
                  </button>
                  <button
                    type="button"
                    onClick={() => onSendToDeckB(rec.track)}
                    className="px-2 py-1 rounded border border-amber-500/30 text-[11px] font-mono text-amber-300 hover:bg-amber-500/10"
                  >
                    B
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
