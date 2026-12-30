import { useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Download,
  GripVertical,
  Play,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { FlowPlaylist, FlowTrack, SequenceResult } from "../types";
import type { HotCue, SavedSet, TrackUserMeta } from "../utils/djStorage";
import { getNextTrackRecommendations } from "../utils/recommendations";
import {
  exportSetOrderAsCsv,
  exportSetOrderAsCue,
  exportSetOrderAsM3u,
  exportSetOrderAsRekordboxXml,
  exportSetOrderAsText,
} from "../utils/exportSetOrder";
import { Artwork } from "./Artwork";
import { HarmonicBadge } from "./HarmonicBadge";
import { EnergyArcChart } from "./EnergyArcChart";

interface SetOrderViewProps {
  playlist: FlowPlaylist | null;
  allTracks: FlowTrack[];
  currentTrack: FlowTrack | null;
  trackNotes: Record<string, string>;
  userMeta: Record<string, TrackUserMeta>;
  hotCuesMap: Record<string, HotCue[]>;
  savedSets: SavedSet[];
  onSaveSet: (set: SavedSet) => void;
  onDeleteSet: (id: string) => void;
  onPlayTrack: (track: FlowTrack, queue: FlowTrack[]) => void;
  onSendToDeckB: (track: FlowTrack) => void;
  onOpenMp3Export: (playlist: FlowPlaylist, tracks: FlowTrack[]) => void;
  onNotice: (message: string) => void;
}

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
  savedSets,
  onSaveSet,
  onDeleteSet,
  onPlayTrack,
  onSendToDeckB,
  onOpenMp3Export,
  onNotice,
}: SetOrderViewProps) {
  const [sequencePrompt, setSequencePrompt] = useState(
    "Build a smooth 125–126 BPM club progression: minimal opening, hypnotic groove build, peak warehouse pressure, and dub afterhours close."
  );
  const [sequencing, setSequencing] = useState(false);
  const [sequenceError, setSequenceError] = useState<string | null>(null);
  const [arcSummary, setArcSummary] = useState("");
  const [orderedIds, setOrderedIds] = useState<string[]>([]);
  const [transitionNotes, setTransitionNotes] = useState<Record<string, { phase: string; note: string }>>({});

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
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Set Order Sequencer</h1>
          <p className="text-sm text-zinc-400">
            Sequence, drag-and-drop reorder, save multiple sets, and check harmonic continuity from{" "}
            <span className="text-zinc-200">{playlist?.name || "your library"}</span>.
          </p>
        </div>

        <button
          type="button"
          disabled={!playlist}
          onClick={handleLoadPlaylistOrder}
          className="px-3.5 py-2 rounded-lg border border-white/15 text-xs font-medium text-zinc-200 hover:bg-white/5 transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
        >
          Load Current Playlist
        </button>
      </div>

      {/* Saved Sets Library Strip */}
      {savedSets.length > 0 && (
        <section className="space-y-2.5">
          <div className="text-xs font-medium text-zinc-400">Saved Sets ({savedSets.length})</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {savedSets.map((s) => (
              <div
                key={s.id}
                onClick={() => handleLoadSavedSet(s)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleLoadSavedSet(s);
                  }
                }}
                className="flex items-center justify-between gap-3 p-3 rounded-lg border border-white/[0.08] bg-[#131317] hover:border-white/25 transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-zinc-100 truncate">{s.name}</div>
                  <div className="text-xs font-mono text-zinc-500 truncate">
                    {s.orderedIds.length} tracks · {s.createdAt}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteSet(s.id);
                    onNotice(`Deleted "${s.name}".`);
                  }}
                  aria-label={`Delete ${s.name}`}
                  className="p-1.5 text-zinc-500 hover:text-rose-400 transition-colors shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Gemini Sequencing Form */}
      <form onSubmit={handleSequenceSet} className="rounded-xl border border-white/[0.08] bg-[#131317] p-5 space-y-4">
        <label className="block space-y-2">
          <span className="text-xs font-medium text-zinc-300">Target energy curve or set direction</span>
          <textarea
            rows={2}
            value={sequencePrompt}
            onChange={(e) => setSequencePrompt(e.target.value)}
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

      {/* Active Working Set: Energy Chart + Reorderable List */}
      {workingEntries.length > 0 && playlist && (
        <section className="space-y-5">
          <EnergyArcChart
            items={workingEntries.map((e) => ({ track: e.track, phase: e.meta?.phase }))}
            activeTrackId={currentTrack?.id}
            onSelectTrack={(t) => {
              setAnchorTrackId(t.id);
              onPlayTrack(
                t,
                workingEntries.map((x) => x.track)
              );
            }}
          />

          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl space-y-1">
              <h2 className="text-base font-semibold text-zinc-100">
                Running Order ({workingEntries.length} cuts)
              </h2>
              {arcSummary && <p className="text-xs text-zinc-400">{arcSummary}</p>}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowSaveBar((v) => !v)}
                className="px-3.5 py-2 rounded-lg border border-white/15 bg-[#131317] text-zinc-200 hover:bg-white/5 text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Save className="w-3.5 h-3.5" />
                Save Set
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
                        const f = exportSetOrderAsRekordboxXml(playlist, workingEntries, hotCuesMap);
                        setShowExportMenu(false);
                        onNotice(`Downloaded ${f}.`);
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-white/5 transition-colors flex flex-col gap-0.5"
                    >
                      <span className="text-xs text-zinc-100">Rekordbox XML (.xml)</span>
                      <span className="text-[11px] text-zinc-500">BPM, Camelot &amp; Hot Cues 1–4</span>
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
