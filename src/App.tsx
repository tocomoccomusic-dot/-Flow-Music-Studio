import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Link2,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { FlowPlaylist, FlowTrack, SequenceResult } from "./types";
import { Artwork, PlaylistCollage } from "./components/Artwork";
import { SpectrumBar } from "./components/SpectrumBar";
import { DjDeckView } from "./components/DjDeckView";
import { FilterKnob } from "./components/FilterKnob";
import { HarmonicBadge } from "./components/HarmonicBadge";
import {
  exportSetOrderAsCsv,
  exportSetOrderAsM3u,
  exportSetOrderAsText,
} from "./utils/exportSetOrder";
import { applySweepFilter } from "./utils/filterAudio";

const DEFAULT_PLAYLIST_IDS = [
  "32bdf024-12cc-4041-9f6d-12b5a80c0167", // Underground 126 (17 cuts)
  "f6c179b1-85b3-429f-ba14-bb19b7b7dfe8", // Underground 126 (Orden Live) (15 cuts)
];

const CUSTOM_IDS_KEY = "flow_studio_custom_playlist_ids_v1";

function formatTotalRuntime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0m";
  const hours = Math.floor(seconds / 3600);
  const mins = Math.round((seconds % 3600) / 60);
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
}

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function loadCustomIds(): string[] {
  try {
    const raw = localStorage.getItem(CUSTOM_IDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<"playlists" | "djdeck" | "sequence">("playlists");
  const [playlists, setPlaylists] = useState<FlowPlaylist[]>([]);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>(DEFAULT_PLAYLIST_IDS[0]);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Import modal
  const [showImport, setShowImport] = useState(false);
  const [importInput, setImportInput] = useState("");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  // Filtering & sorting
  const [searchQuery, setSearchQuery] = useState("");
  const [sortMode, setSortMode] = useState<"session" | "original" | "plays" | "duration">("session");
  const [diffFilter, setDiffFilter] = useState<"all" | "shared" | "only">("all");
  const [expandedTrackId, setExpandedTrackId] = useState<string | null>(null);

  // Track DJ notes via Gemini
  const [trackNotes, setTrackNotes] = useState<Record<string, string>>({});
  const [noteLoadingId, setNoteLoadingId] = useState<string | null>(null);

  // Set Order sequencer via Gemini
  const [sequencePrompt, setSequencePrompt] = useState(
    "Build a smooth 125–126 BPM club progression: minimal opening, hypnotic groove build, peak warehouse pressure, and dub afterhours close."
  );
  const [sequencing, setSequencing] = useState(false);
  const [sequenceError, setSequenceError] = useState<string | null>(null);
  const [sequenceResult, setSequenceResult] = useState<SequenceResult | null>(null);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showPlaylistExportMenu, setShowPlaylistExportMenu] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const playlistExportMenuRef = useRef<HTMLDivElement | null>(null);

  // Toast notice
  const [notice, setNotice] = useState<string | null>(null);

  // Global Audio Player
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sweepFilterRef = useRef<BiquadFilterNode | null>(null);
  const sourceConnectedRef = useRef(false);

  const [globalFilter, setGlobalFilter] = useState(0);
  const [globalFilterEnabled, setGlobalFilterEnabled] = useState(false);

  const [queue, setQueue] = useState<FlowTrack[]>([]);
  const [currentTrack, setCurrentTrack] = useState<FlowTrack | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.85);
  const [isMuted, setIsMuted] = useState(false);
  const [isShuffle, setIsShuffle] = useState(false);
  const [isRepeat, setIsRepeat] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);

  // DJ Deck state
  const [deckATrack, setDeckATrack] = useState<FlowTrack | null>(null);
  const [deckBTrack, setDeckBTrack] = useState<FlowTrack | null>(null);

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((curr) => (curr === message ? null : curr));
    }, 2800);
  }, []);

  const fetchPlaylistById = useCallback(async (id: string, refresh = false): Promise<FlowPlaylist> => {
    const res = await fetch(`/api/flowmusic/playlist/${encodeURIComponent(id)}${refresh ? "?refresh=1" : ""}`);
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || `Failed to load playlist ${id}`);
    }
    return data as FlowPlaylist;
  }, []);

  // Load both pasted playlists + any user-saved custom playlists on mount
  useEffect(() => {
    let active = true;
    const customIds = loadCustomIds().filter((id) => !DEFAULT_PLAYLIST_IDS.includes(id));
    const allIds = [...DEFAULT_PLAYLIST_IDS, ...customIds];

    (async () => {
      setLoadingInitial(true);
      setLoadError(null);
      const settled = await Promise.allSettled(allIds.map((id) => fetchPlaylistById(id)));
      if (!active) return;

      const loaded: FlowPlaylist[] = [];
      const errors: string[] = [];
      for (const r of settled) {
        if (r.status === "fulfilled") {
          loaded.push(r.value);
        } else {
          errors.push(r.reason?.message || "Failed to load a playlist.");
        }
      }

      setPlaylists(loaded);
      if (loaded.length > 0) {
        const primary = loaded[0];
        setSelectedPlaylistId(primary.id);
        const ordered = [...primary.tracks].sort((a, b) => (a.orderNumber ?? 999) - (b.orderNumber ?? 999));
        setQueue(ordered);
        setCurrentTrack(ordered[0] ?? null);
        setDeckATrack(ordered[0] ?? null);
        setDeckBTrack(ordered[1] ?? ordered[0] ?? null);
      } else if (errors.length > 0) {
        setLoadError(errors[0]);
      }
      setLoadingInitial(false);
    })();

    return () => {
      active = false;
    };
  }, [fetchPlaylistById]);

  const selectedPlaylist = useMemo(
    () => playlists.find((p) => p.id === selectedPlaylistId) ?? playlists[0] ?? null,
    [playlists, selectedPlaylistId]
  );

  // Compare against the sibling playlist when viewing either Underground 126 list
  const comparisonPlaylist = useMemo(() => {
    if (!selectedPlaylist) return null;
    if (selectedPlaylist.id === DEFAULT_PLAYLIST_IDS[0]) {
      return playlists.find((p) => p.id === DEFAULT_PLAYLIST_IDS[1]) ?? null;
    }
    if (selectedPlaylist.id === DEFAULT_PLAYLIST_IDS[1]) {
      return playlists.find((p) => p.id === DEFAULT_PLAYLIST_IDS[0]) ?? null;
    }
    return null;
  }, [playlists, selectedPlaylist]);

  const comparisonTrackIds = useMemo(() => {
    if (!comparisonPlaylist) return null;
    return new Set(comparisonPlaylist.tracks.map((t) => t.id));
  }, [comparisonPlaylist]);

  // All unique tracks across loaded playlists (for DJ deck dropdowns)
  const allUniqueTracks = useMemo(() => {
    const map = new Map<string, FlowTrack>();
    for (const pl of playlists) {
      for (const t of pl.tracks) {
        if (!map.has(t.id)) map.set(t.id, t);
      }
    }
    return [...map.values()].sort((a, b) => (a.orderNumber ?? 999) - (b.orderNumber ?? 999));
  }, [playlists]);

  // Filtered and sorted track rows for the selected playlist
  const visibleTracks = useMemo(() => {
    if (!selectedPlaylist) return [];
    let list = [...selectedPlaylist.tracks];

    if (comparisonTrackIds && diffFilter === "shared") {
      list = list.filter((t) => comparisonTrackIds.has(t.id));
    } else if (comparisonTrackIds && diffFilter === "only") {
      list = list.filter((t) => !comparisonTrackIds.has(t.id));
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.genre.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          (t.soundPrompt ?? "").toLowerCase().includes(q)
      );
    }

    if (sortMode === "session") {
      list.sort((a, b) => {
        const oa = a.orderNumber ?? 9999;
        const ob = b.orderNumber ?? 9999;
        if (oa !== ob) return oa - ob;
        return a.title.localeCompare(b.title);
      });
    } else if (sortMode === "plays") {
      list.sort((a, b) => b.playCount - a.playCount);
    } else if (sortMode === "duration") {
      list.sort((a, b) => b.durationSec - a.durationSec);
    }

    return list;
  }, [selectedPlaylist, comparisonTrackIds, diffFilter, searchQuery, sortMode]);

  const diffCounts = useMemo(() => {
    if (!selectedPlaylist || !comparisonTrackIds) return { all: 0, shared: 0, only: 0 };
    const shared = selectedPlaylist.tracks.filter((t) => comparisonTrackIds.has(t.id)).length;
    return {
      all: selectedPlaylist.tracks.length,
      shared,
      only: selectedPlaylist.tracks.length - shared,
    };
  }, [selectedPlaylist, comparisonTrackIds]);

  // Reset diffFilter when switching to a playlist without comparison
  useEffect(() => {
    setDiffFilter("all");
    setExpandedTrackId(null);
    setSequenceResult(null);
    setSequenceError(null);
    setShowExportMenu(false);
    setShowPlaylistExportMenu(false);
  }, [selectedPlaylistId]);

  useEffect(() => {
    if (!showExportMenu && !showPlaylistExportMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (showExportMenu && exportMenuRef.current && !exportMenuRef.current.contains(target)) {
        setShowExportMenu(false);
      }
      if (
        showPlaylistExportMenu &&
        playlistExportMenuRef.current &&
        !playlistExportMenuRef.current.contains(target)
      ) {
        setShowPlaylistExportMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowExportMenu(false);
        setShowPlaylistExportMenu(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [showExportMenu, showPlaylistExportMenu]);

  // Sync volume/mute to audio element
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = isMuted ? 0 : volume;
    }
  }, [volume, isMuted]);

  // Apply global resonant LPF/HPF sweep filter
  useEffect(() => {
    applySweepFilter(
      sweepFilterRef.current,
      audioCtxRef.current,
      globalFilter,
      globalFilterEnabled,
      5.0
    );
  }, [globalFilter, globalFilterEnabled]);

  const ensureAnalyser = () => {
    const audio = audioRef.current;
    if (!audio || sourceConnectedRef.current) return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = audioCtxRef.current ?? new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaElementSource(audio);
      const sweep = ctx.createBiquadFilter();
      sweep.type = "lowpass";
      sweep.frequency.value = 20000;
      sweep.Q.value = 0.0001;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;
      source.connect(sweep);
      sweep.connect(analyser);
      analyser.connect(ctx.destination);
      sweepFilterRef.current = sweep;
      analyserRef.current = analyser;
      sourceConnectedRef.current = true;
      applySweepFilter(sweep, ctx, globalFilter, globalFilterEnabled, 5.0);
    } catch {
      // Fallback gracefully if Web Audio fails
    }
  };

  const playTrack = async (track: FlowTrack, nextQueue?: FlowTrack[]) => {
    setPlaybackError(null);
    if (!track.audioUrl) {
      setPlaybackError("This clip does not have a public audio stream.");
      return;
    }

    if (nextQueue) setQueue(nextQueue);

    const isSame = currentTrack?.id === track.id;
    if (isSame && audioRef.current) {
      if (isPlaying) {
        audioRef.current.pause();
        setIsPlaying(false);
      } else {
        ensureAnalyser();
        audioCtxRef.current?.resume().catch(() => {});
        try {
          await audioRef.current.play();
          setIsPlaying(true);
        } catch (err: any) {
          setPlaybackError(err?.message || "Playback blocked by browser.");
        }
      }
      return;
    }

    setCurrentTrack(track);
    setCurrentTime(0);
    setDuration(track.durationSec);
    setIsPlaying(true);

    // Wait a tick for src attribute update, then play
    window.setTimeout(() => {
      const audio = audioRef.current;
      if (!audio) return;
      ensureAnalyser();
      audioCtxRef.current?.resume().catch(() => {});
      audio.load();
      audio.play().catch((err) => {
        setIsPlaying(false);
        setPlaybackError(err?.message || "Unable to start audio stream.");
      });
    }, 20);
  };

  const togglePlayPause = () => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;
    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      ensureAnalyser();
      audioCtxRef.current?.resume().catch(() => {});
      audio.play().then(() => setIsPlaying(true)).catch((err) => {
        setPlaybackError(err?.message || "Playback failed.");
      });
    }
  };

  const pauseGlobalPlayer = useCallback(() => {
    if (audioRef.current) audioRef.current.pause();
    setIsPlaying(false);
  }, []);

  const handleNext = () => {
    const activeQueue = queue.length > 0 ? queue : visibleTracks;
    if (activeQueue.length === 0) return;
    if (isShuffle && activeQueue.length > 1) {
      const candidates = activeQueue.filter((t) => t.id !== currentTrack?.id);
      const next = candidates[Math.floor(Math.random() * candidates.length)];
      playTrack(next);
      return;
    }
    const idx = currentTrack ? activeQueue.findIndex((t) => t.id === currentTrack.id) : -1;
    const next = activeQueue[(idx + 1) % activeQueue.length];
    playTrack(next);
  };

  const handlePrev = () => {
    if (audioRef.current && audioRef.current.currentTime > 4) {
      audioRef.current.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    const activeQueue = queue.length > 0 ? queue : visibleTracks;
    if (activeQueue.length === 0) return;
    const idx = currentTrack ? activeQueue.findIndex((t) => t.id === currentTrack.id) : 0;
    const prev = activeQueue[(idx - 1 + activeQueue.length) % activeQueue.length];
    playTrack(prev);
  };

  const handleRefreshPlaylist = async (id: string) => {
    setRefreshingId(id);
    try {
      const updated = await fetchPlaylistById(id, true);
      setPlaylists((prev) => prev.map((p) => (p.id === id ? updated : p)));
      showNotice(`Synced "${updated.name}" (${updated.tracks.length} tracks).`);
    } catch (err: any) {
      showNotice(err?.message || "Refresh failed.");
    } finally {
      setRefreshingId(null);
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportError(null);
    if (!importInput.trim()) return;
    setImporting(true);
    try {
      const res = await fetch("/api/flowmusic/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: importInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Could not import playlist.");
      const imported = data as FlowPlaylist;

      setPlaylists((prev) => {
        const exists = prev.some((p) => p.id === imported.id);
        return exists ? prev.map((p) => (p.id === imported.id ? imported : p)) : [...prev, imported];
      });

      if (!DEFAULT_PLAYLIST_IDS.includes(imported.id)) {
        const nextCustom = [...new Set([...loadCustomIds(), imported.id])];
        localStorage.setItem(CUSTOM_IDS_KEY, JSON.stringify(nextCustom));
      }

      setSelectedPlaylistId(imported.id);
      setActiveTab("playlists");
      setImportInput("");
      setShowImport(false);
      showNotice(`Imported "${imported.name}" (${imported.tracks.length} tracks).`);
    } catch (err: any) {
      setImportError(err?.message || "Failed to import link.");
    } finally {
      setImporting(false);
    }
  };

  const handleRemovePlaylist = (id: string) => {
    if (DEFAULT_PLAYLIST_IDS.includes(id)) return;
    setPlaylists((prev) => prev.filter((p) => p.id !== id));
    const nextCustom = loadCustomIds().filter((x) => x !== id);
    localStorage.setItem(CUSTOM_IDS_KEY, JSON.stringify(nextCustom));
    if (selectedPlaylistId === id) {
      setSelectedPlaylistId(DEFAULT_PLAYLIST_IDS[0]);
    }
    showNotice("Removed imported playlist.");
  };

  const handleGenerateTrackNote = async (track: FlowTrack, idx: number) => {
    setNoteLoadingId(track.id);
    const nextTrack = visibleTracks[idx + 1];
    try {
      const res = await fetch("/api/gemini/track-insights", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: track.title,
          genre: track.genre,
          bpm: track.bpm,
          musicalKey: track.musicalKey,
          description: track.description,
          soundPrompt: track.soundPrompt,
          nextTitle: nextTrack?.title,
          nextGenre: nextTrack?.genre,
          nextBpm: nextTrack?.bpm,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Could not generate DJ note.");
      setTrackNotes((prev) => ({ ...prev, [track.id]: data.insights }));
    } catch (err: any) {
      showNotice(err?.message || "Failed to generate note.");
    } finally {
      setNoteLoadingId(null);
    }
  };

  const handleSequenceSet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlaylist) return;
    setSequencing(true);
    setSequenceError(null);
    try {
      const res = await fetch("/api/gemini/sequence-set", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: sequencePrompt,
          tracks: selectedPlaylist.tracks.map((t) => ({
            id: t.id,
            title: t.title,
            duration: t.duration,
            bpm: t.bpm,
            genre: t.genre,
            description: t.description,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Sequencing failed.");
      setSequenceResult(data as SequenceResult);
    } catch (err: any) {
      setSequenceError(err?.message || "Failed to sequence tracks.");
    } finally {
      setSequencing(false);
    }
  };

  const sequencedTracks = useMemo(() => {
    if (!selectedPlaylist || !sequenceResult?.orderedIds?.length) return [];
    const byId = new Map(selectedPlaylist.tracks.map((t) => [t.id, t]));
    const notesById = new Map((sequenceResult.transitionNotes ?? []).map((n) => [n.id, n]));
    return sequenceResult.orderedIds
      .map((id) => {
        const track = byId.get(id);
        if (!track) return null;
        return { track, meta: notesById.get(id) ?? null };
      })
      .filter((x): x is { track: FlowTrack; meta: { id: string; phase: string; note: string } | null } => x !== null);
  }, [selectedPlaylist, sequenceResult]);

  const handleSendToDeck = (track: FlowTrack, deck: "A" | "B") => {
    if (deck === "A") {
      setDeckATrack(track);
      showNotice(`Loaded "${track.title}" to Deck A.`);
    } else {
      setDeckBTrack(track);
      showNotice(`Loaded "${track.title}" to Deck B.`);
    }
    setActiveTab("djdeck");
  };

  return (
    <div className="min-h-screen bg-[#0b0b0d] text-zinc-100 flex flex-col">
      {/* Global HTML5 Audio Stream Element */}
      <audio
        ref={audioRef}
        src={currentTrack?.audioUrl ?? undefined}
        crossOrigin="anonymous"
        preload="metadata"
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || currentTrack?.durationSec || 0)}
        onEnded={() => {
          if (isRepeat && audioRef.current) {
            audioRef.current.currentTime = 0;
            audioRef.current.play().catch(() => {});
          } else {
            handleNext();
          }
        }}
        onError={() => {
          if (currentTrack?.audioUrl) {
            setIsPlaying(false);
            setPlaybackError("Audio stream failed to load.");
          }
        }}
      />

      {/* Toast Notice */}
      {notice && (
        <div
          role="status"
          className="fixed top-20 right-6 z-50 rounded-lg border border-white/15 bg-[#18181d] px-4 py-2.5 text-xs font-medium text-zinc-100 shadow-2xl"
        >
          {notice}
        </div>
      )}

      {/* Top Bar Contract: [Brand] — [Nav Links] — [1 Primary Action] */}
      <header className="sticky top-0 z-40 h-16 border-b border-white/[0.08] bg-[#0b0b0d]/90 backdrop-blur-md px-6 flex items-center justify-between gap-8">
        <button
          onClick={() => setActiveTab("playlists")}
          className="text-base font-bold tracking-tight text-zinc-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 rounded"
        >
          Flow Studio
        </button>

        <nav className="flex items-center gap-6 text-sm">
          {(
            [
              { id: "playlists", label: "Playlists" },
              { id: "djdeck", label: "DJ Deck" },
              { id: "sequence", label: "Set Order" },
            ] as const
          ).map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b ${
                  active
                    ? "text-zinc-100 border-zinc-100 font-medium"
                    : "text-zinc-400 border-transparent hover:text-zinc-200"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <button
          onClick={() => {
            setImportError(null);
            setShowImport(true);
          }}
          className="px-4 py-2 rounded-lg bg-zinc-100 text-zinc-950 text-xs font-semibold hover:bg-white transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
        >
          <Link2 className="w-3.5 h-3.5" />
          Import Link
        </button>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-8 pb-32">
        {loadingInitial ? (
          <div className="space-y-8 animate-pulse">
            <div className="flex flex-col sm:flex-row gap-8">
              <div className="w-44 h-44 rounded-lg bg-zinc-900 shrink-0" />
              <div className="flex-1 space-y-4 py-2">
                <div className="h-4 w-40 rounded bg-zinc-900" />
                <div className="h-9 w-80 rounded bg-zinc-900" />
                <div className="h-4 w-full max-w-lg rounded bg-zinc-900" />
                <div className="h-10 w-44 rounded-lg bg-zinc-900 mt-4" />
              </div>
            </div>
            <div className="space-y-2 border-t border-white/[0.06] pt-6">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="h-14 rounded-lg bg-zinc-900/70" />
              ))}
            </div>
          </div>
        ) : loadError && playlists.length === 0 ? (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-8 text-center space-y-3">
            <h2 className="text-lg font-semibold text-zinc-100">Could not load Flow Music playlists</h2>
            <p className="text-sm text-red-300">{loadError}</p>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg bg-zinc-100 text-zinc-950 text-xs font-semibold hover:bg-white transition-colors"
            >
              Retry
            </button>
          </div>
        ) : activeTab === "playlists" && selectedPlaylist ? (
          <div className="space-y-8">
            {/* Playlist Switcher Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {playlists.map((pl) => {
                const isSelected = pl.id === selectedPlaylist.id;
                const isDefault = DEFAULT_PLAYLIST_IDS.includes(pl.id);
                return (
                  <div
                    key={pl.id}
                    onClick={() => setSelectedPlaylistId(pl.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedPlaylistId(pl.id);
                      }
                    }}
                    className={`group flex items-center gap-3.5 p-3 rounded-lg border transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-[#16161b] border-white/25"
                        : "bg-[#111114] border-white/[0.06] hover:border-white/15"
                    }`}
                  >
                    <PlaylistCollage
                      urls={pl.previewImageUrls}
                      alt={pl.name}
                      className="w-12 h-12"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-zinc-100 truncate">{pl.name}</div>
                      <div className="text-xs text-zinc-400 font-mono truncate">
                        {pl.tracks.length} cuts · {formatTotalRuntime(pl.totalDurationSec)}
                        {pl.avgBpm ? ` · ${pl.avgBpm} BPM` : ""}
                      </div>
                    </div>
                    {!isDefault && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemovePlaylist(pl.id);
                        }}
                        title="Remove playlist"
                        className="p-1.5 text-zinc-500 hover:text-red-400 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Selected Playlist Hero */}
            <section className="flex flex-col md:flex-row gap-8 items-start border-b border-white/[0.08] pb-8">
              <PlaylistCollage
                urls={selectedPlaylist.previewImageUrls}
                alt={selectedPlaylist.name}
                className="w-44 h-44 md:w-48 md:h-48"
              />

              <div className="flex-1 min-w-0 space-y-3">
                <div className="text-xs text-zinc-400 flex flex-wrap items-center gap-2">
                  <span>{selectedPlaylist.creator}</span>
                  <span aria-hidden="true">·</span>
                  <span className="capitalize">{selectedPlaylist.privacy}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{selectedPlaylist.tracks.length} tracks</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{formatTotalRuntime(selectedPlaylist.totalDurationSec)}</span>
                  {selectedPlaylist.avgBpm && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{selectedPlaylist.avgBpm} BPM</span>
                    </>
                  )}
                </div>

                <h1 className="text-3xl md:text-4xl font-semibold tracking-tight text-zinc-100 leading-tight [text-wrap:balance]">
                  {selectedPlaylist.name}
                </h1>

                {selectedPlaylist.description && (
                  <p className="text-sm leading-relaxed text-zinc-400 max-w-2xl">
                    {selectedPlaylist.description}
                  </p>
                )}

                <div className="pt-3 flex flex-wrap items-center gap-3">
                  <button
                    onClick={() => {
                      const first = visibleTracks[0];
                      if (first) playTrack(first, visibleTracks);
                    }}
                    disabled={visibleTracks.length === 0}
                    className="px-5 py-2.5 rounded-lg bg-zinc-100 text-zinc-950 text-xs font-semibold hover:bg-white transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-40"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    Play Playlist
                  </button>

                  <button
                    onClick={() => {
                      navigator.clipboard?.writeText(selectedPlaylist.sourceUrl);
                      showNotice("Copied Flow Music playlist link.");
                    }}
                    className="px-4 py-2.5 rounded-lg border border-white/15 text-zinc-200 hover:bg-white/5 transition-colors text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copy Link
                  </button>

                  <button
                    onClick={() => handleRefreshPlaylist(selectedPlaylist.id)}
                    disabled={refreshingId === selectedPlaylist.id}
                    className="px-4 py-2.5 rounded-lg border border-white/10 text-zinc-300 hover:bg-white/5 transition-colors text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${refreshingId === selectedPlaylist.id ? "animate-spin" : ""}`} />
                    Sync
                  </button>

                  <div ref={playlistExportMenuRef} className="relative">
                    <button
                      type="button"
                      disabled={visibleTracks.length === 0}
                      onClick={() => setShowPlaylistExportMenu((open) => !open)}
                      aria-haspopup="menu"
                      aria-expanded={showPlaylistExportMenu}
                      className="px-4 py-2.5 rounded-lg border border-white/15 bg-[#131317] text-zinc-200 hover:bg-white/5 transition-colors text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export Set
                      <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                    </button>

                    {showPlaylistExportMenu && (
                      <div
                        role="menu"
                        className="absolute left-0 mt-1.5 w-56 rounded-lg border border-white/15 bg-[#16161b] py-1 shadow-2xl z-30"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            const entries = visibleTracks.map((track) => ({ track, meta: null }));
                            const file = exportSetOrderAsText(selectedPlaylist, entries, null, trackNotes);
                            setShowPlaylistExportMenu(false);
                            showNotice(`Downloaded ${file}.`);
                          }}
                          className="w-full px-3.5 py-2 text-left hover:bg-white/5 transition-colors flex flex-col gap-0.5"
                        >
                          <span className="text-xs font-medium text-zinc-100">Final Set Sheet (.txt)</span>
                          <span className="text-[11px] text-zinc-500">Timestamps, Camelot &amp; links</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            const entries = visibleTracks.map((track) => ({ track, meta: null }));
                            const file = exportSetOrderAsCsv(selectedPlaylist, entries, trackNotes);
                            setShowPlaylistExportMenu(false);
                            showNotice(`Downloaded ${file}.`);
                          }}
                          className="w-full px-3.5 py-2 text-left hover:bg-white/5 transition-colors flex flex-col gap-0.5"
                        >
                          <span className="text-xs font-medium text-zinc-100">Spreadsheet (.csv)</span>
                          <span className="text-[11px] text-zinc-500">BPM, Camelot, WAV &amp; M4A URLs</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            const entries = visibleTracks.map((track) => ({ track, meta: null }));
                            const file = exportSetOrderAsM3u(selectedPlaylist, entries);
                            setShowPlaylistExportMenu(false);
                            showNotice(`Downloaded ${file}.`);
                          }}
                          className="w-full px-3.5 py-2 text-left hover:bg-white/5 transition-colors flex flex-col gap-0.5"
                        >
                          <span className="text-xs font-medium text-zinc-100">DJ Crate Playlist (.m3u)</span>
                          <span className="text-[11px] text-zinc-500">Playable stream URLs</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <a
                    href={selectedPlaylist.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-2.5 text-zinc-400 hover:text-zinc-100 transition-colors text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    Open on Flow Music
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            </section>

            {/* Toolbar: Comparison Segmented Control + Search + Sort */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              {comparisonTrackIds && comparisonPlaylist ? (
                <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#131317] border border-white/[0.06] self-start">
                  <button
                    onClick={() => setDiffFilter("all")}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      diffFilter === "all" ? "bg-zinc-100 text-zinc-950" : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    All ({diffCounts.all})
                  </button>
                  <button
                    onClick={() => setDiffFilter("shared")}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      diffFilter === "shared" ? "bg-zinc-100 text-zinc-950" : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    In Both ({diffCounts.shared})
                  </button>
                  <button
                    onClick={() => setDiffFilter("only")}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      diffFilter === "only" ? "bg-amber-500 text-zinc-950" : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    Only Here ({diffCounts.only})
                  </button>
                </div>
              ) : (
                <div className="text-xs font-mono text-zinc-500">
                  {visibleTracks.length} {visibleTracks.length === 1 ? "track" : "tracks"}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <div className="relative flex-1 sm:flex-none sm:w-64">
                  <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter title, style, or prompt"
                    className="w-full rounded-lg border border-white/10 bg-[#131317] pl-9 pr-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-400 focus:outline-none"
                  />
                </div>

                <select
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as typeof sortMode)}
                  aria-label="Sort tracks"
                  className="rounded-lg border border-white/10 bg-[#131317] px-3 py-1.5 text-xs text-zinc-200 focus:border-zinc-400 focus:outline-none"
                >
                  <option value="session">Sort: Track Number</option>
                  <option value="original">Sort: Flow Order</option>
                  <option value="plays">Sort: Most Played</option>
                  <option value="duration">Sort: Longest</option>
                </select>
              </div>
            </div>

            {/* Tracklist Table */}
            <div className="overflow-x-auto">
              <div className="min-w-[640px]">
                <div className="grid grid-cols-12 gap-3 px-3 py-2 text-xs text-zinc-500 border-b border-white/[0.08]">
                  <div className="col-span-1 font-mono">#</div>
                  <div className="col-span-5">Track</div>
                  <div className="col-span-2">Style</div>
                  <div className="col-span-1 text-right font-mono">Plays</div>
                  <div className="col-span-1 text-right font-mono">Time</div>
                  <div className="col-span-2 text-right">Deck / Info</div>
                </div>

                {visibleTracks.length === 0 ? (
                  <div className="py-16 text-center text-sm text-zinc-500">
                    No tracks match this filter.
                    {(searchQuery || diffFilter !== "all") && (
                      <button
                        onClick={() => {
                          setSearchQuery("");
                          setDiffFilter("all");
                        }}
                        className="ml-2 text-zinc-200 underline underline-offset-4 hover:text-white"
                      >
                        Reset filters
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.05]">
                    {visibleTracks.map((track, idx) => {
                      const isCurrent = currentTrack?.id === track.id;
                      const isExpanded = expandedTrackId === track.id;
                      const onlyInThisList = Boolean(comparisonTrackIds && !comparisonTrackIds.has(track.id));

                      return (
                        <div key={track.id} className={isCurrent ? "bg-white/[0.04]" : ""}>
                          <div
                            onClick={() => playTrack(track, visibleTracks)}
                            className="grid grid-cols-12 gap-3 px-3 py-3 items-center hover:bg-white/[0.04] transition-colors cursor-pointer group"
                          >
                            <div className="col-span-1 text-xs font-mono text-zinc-500 flex items-center">
                              {isCurrent && isPlaying ? (
                                <Pause className="w-3.5 h-3.5 text-amber-400 fill-current" />
                              ) : (
                                <>
                                  <span className="group-hover:hidden">{String(idx + 1).padStart(2, "0")}</span>
                                  <Play className="w-3.5 h-3.5 text-zinc-100 fill-current hidden group-hover:block" />
                                </>
                              )}
                            </div>

                            <div className="col-span-5 flex items-center gap-3 min-w-0">
                              <Artwork src={track.imageUrl} alt={track.title} className="w-10 h-10" />
                              <div className="min-w-0">
                                <div className={`text-sm font-medium truncate ${isCurrent ? "text-amber-400" : "text-zinc-100"}`}>
                                  {track.title}
                                </div>
                                <div className="text-xs text-zinc-500 flex items-center gap-1.5 flex-wrap">
                                  <span className="truncate">
                                    {track.bpm ? `${track.bpm} BPM` : "Flow Audio"}
                                    {track.musicalKey ? ` · ${track.musicalKey}` : ""}
                                  </span>
                                  {track.musicalKey && (
                                    <HarmonicBadge
                                      trackKey={track.musicalKey}
                                      referenceKey={currentTrack?.musicalKey}
                                      isReference={isCurrent}
                                      showRelation={!isCurrent && Boolean(currentTrack?.musicalKey)}
                                    />
                                  )}
                                  {onlyInThisList && comparisonPlaylist && (
                                    <span className="truncate">· Not in {comparisonPlaylist.name}</span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="col-span-2 text-xs text-zinc-400 truncate">
                              {track.genre}
                            </div>

                            <div className="col-span-1 text-right text-xs font-mono text-zinc-400 tabular-nums">
                              {track.playCount}
                            </div>

                            <div className="col-span-1 text-right text-xs font-mono text-zinc-400 tabular-nums">
                              {track.duration}
                            </div>

                            <div
                              className="col-span-2 flex items-center justify-end gap-1.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                onClick={() => handleSendToDeck(track, "A")}
                                title="Load to Deck A"
                                className="px-2 py-1 text-[11px] font-mono rounded border border-white/10 text-zinc-400 hover:text-zinc-100 hover:border-white/30 transition-colors"
                              >
                                A
                              </button>
                              <button
                                onClick={() => handleSendToDeck(track, "B")}
                                title="Load to Deck B"
                                className="px-2 py-1 text-[11px] font-mono rounded border border-white/10 text-zinc-400 hover:text-amber-400 hover:border-amber-400/40 transition-colors"
                              >
                                B
                              </button>
                              <button
                                onClick={() => setExpandedTrackId(isExpanded ? null : track.id)}
                                title={isExpanded ? "Hide details" : "Show details"}
                                className="p-1.5 text-zinc-500 hover:text-zinc-100 transition-colors"
                              >
                                {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                              </button>
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="px-4 pb-5 pt-2 pl-16 bg-[#111115] border-t border-white/[0.04] space-y-4">
                              <div className="space-y-1.5">
                                <div className="text-xs font-medium text-zinc-300">Sound profile</div>
                                <p className="text-xs leading-relaxed text-zinc-400 max-w-3xl">
                                  {track.description}
                                </p>
                              </div>

                              {track.soundPrompt && (
                                <div className="space-y-1.5">
                                  <div className="text-xs font-medium text-zinc-300">Generation prompt</div>
                                  <p className="text-xs leading-relaxed text-zinc-500 max-w-3xl">
                                    {track.soundPrompt}
                                  </p>
                                </div>
                              )}

                              {trackNotes[track.id] && (
                                <div className="space-y-1.5 rounded-lg border border-amber-500/20 bg-amber-500/[0.04] p-3.5 max-w-3xl">
                                  <div className="text-xs font-medium text-amber-400">DJ booth note</div>
                                  <p className="text-xs leading-relaxed text-zinc-300">
                                    {trackNotes[track.id]}
                                  </p>
                                </div>
                              )}

                              <div className="flex flex-wrap items-center gap-3 pt-1">
                                <button
                                  onClick={() => handleGenerateTrackNote(track, idx)}
                                  disabled={noteLoadingId === track.id}
                                  className="px-3 py-1.5 rounded-md border border-white/15 text-zinc-200 hover:bg-white/5 text-xs font-medium transition-colors flex items-center gap-1.5 disabled:opacity-50"
                                >
                                  <Sparkles className="w-3.5 h-3.5" />
                                  {noteLoadingId === track.id ? "Analyzing..." : "DJ Transition Note"}
                                </button>

                                {track.wavUrl && (
                                  <a
                                    href={track.wavUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="px-3 py-1.5 rounded-md border border-white/10 text-zinc-300 hover:bg-white/5 text-xs flex items-center gap-1.5 transition-colors"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    WAV
                                  </a>
                                )}

                                {track.audioUrl && (
                                  <a
                                    href={track.audioUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="px-3 py-1.5 rounded-md border border-white/10 text-zinc-300 hover:bg-white/5 text-xs flex items-center gap-1.5 transition-colors"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    M4A
                                  </a>
                                )}

                                <a
                                  href={track.flowUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="px-2 py-1.5 text-zinc-500 hover:text-zinc-200 text-xs flex items-center gap-1 transition-colors"
                                >
                                  Flow page
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : activeTab === "djdeck" ? (
          <DjDeckView
            tracks={allUniqueTracks}
            deckATrack={deckATrack}
            deckBTrack={deckBTrack}
            onSelectDeckA={setDeckATrack}
            onSelectDeckB={setDeckBTrack}
            onPauseGlobalPlayer={pauseGlobalPlayer}
          />
        ) : (
          <div className="space-y-8">
            <div className="border-b border-white/[0.08] pb-5 space-y-1">
              <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Set Order Sequencer</h1>
              <p className="text-sm text-zinc-400">
                Sequence the real tracks from{" "}
                <span className="text-zinc-200">{selectedPlaylist?.name || "your playlist"}</span>{" "}
                by energy curve and transition phrasing.
              </p>
            </div>

            <form onSubmit={handleSequenceSet} className="rounded-xl border border-white/[0.08] bg-[#131317] p-6 space-y-4">
              <label className="block space-y-2">
                <span className="text-xs font-medium text-zinc-300">Target energy curve or set direction</span>
                <textarea
                  rows={3}
                  value={sequencePrompt}
                  onChange={(e) => setSequencePrompt(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#0b0b0d] p-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-400 focus:outline-none"
                />
              </label>

              {sequenceError && (
                <div className="text-xs text-red-300">{sequenceError}</div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs font-mono text-zinc-500">
                  Source: {selectedPlaylist?.tracks.length ?? 0} cuts · {selectedPlaylist?.name}
                </span>
                <button
                  type="submit"
                  disabled={sequencing || !selectedPlaylist}
                  className="px-5 py-2.5 rounded-lg bg-zinc-100 text-zinc-950 text-xs font-semibold hover:bg-white transition-colors disabled:opacity-40 flex items-center gap-2 whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {sequencing ? "Building order..." : "Sequence Tracks"}
                </button>
              </div>
            </form>

            {sequenceResult && sequencedTracks.length > 0 && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="max-w-2xl space-y-1">
                    <h2 className="text-base font-semibold text-zinc-100">Suggested Running Order</h2>
                    <p className="text-sm text-zinc-400">{sequenceResult.arcSummary}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div ref={exportMenuRef} className="relative">
                      <button
                        type="button"
                        onClick={() => setShowExportMenu((open) => !open)}
                        aria-haspopup="menu"
                        aria-expanded={showExportMenu}
                        className="px-4 py-2 rounded-lg border border-white/15 bg-[#131317] text-zinc-200 hover:bg-white/5 text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export
                        <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                      </button>

                      {showExportMenu && selectedPlaylist && (
                        <div
                          role="menu"
                          className="absolute right-0 mt-1.5 w-52 rounded-lg border border-white/15 bg-[#16161b] py-1 shadow-2xl z-30"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              const file = exportSetOrderAsText(
                                selectedPlaylist,
                                sequencedTracks,
                                sequenceResult,
                                trackNotes,
                                sequencePrompt
                              );
                              setShowExportMenu(false);
                              showNotice(`Downloaded ${file}.`);
                            }}
                            className="w-full px-3.5 py-2 text-left hover:bg-white/5 transition-colors flex flex-col gap-0.5"
                          >
                            <span className="text-xs font-medium text-zinc-100">Formatted Text (.txt)</span>
                            <span className="text-[11px] text-zinc-500">Booth sheet with timestamps</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              const file = exportSetOrderAsCsv(
                                selectedPlaylist,
                                sequencedTracks,
                                trackNotes
                              );
                              setShowExportMenu(false);
                              showNotice(`Downloaded ${file}.`);
                            }}
                            className="w-full px-3.5 py-2 text-left hover:bg-white/5 transition-colors flex flex-col gap-0.5"
                          >
                            <span className="text-xs font-medium text-zinc-100">Spreadsheet (.csv)</span>
                            <span className="text-[11px] text-zinc-500">Columns for Rekordbox / sheets</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              const file = exportSetOrderAsM3u(selectedPlaylist, sequencedTracks);
                              setShowExportMenu(false);
                              showNotice(`Downloaded ${file}.`);
                            }}
                            className="w-full px-3.5 py-2 text-left hover:bg-white/5 transition-colors flex flex-col gap-0.5"
                          >
                            <span className="text-xs font-medium text-zinc-100">DJ Crate Playlist (.m3u)</span>
                            <span className="text-[11px] text-zinc-500">Playable stream URLs</span>
                          </button>
                        </div>
                      )}
                    </div>

                    <button
                      onClick={() => {
                        const ordered = sequencedTracks.map((x) => x.track);
                        playTrack(ordered[0], ordered);
                        showNotice("Queued sequenced running order.");
                      }}
                      className="px-4 py-2 rounded-lg bg-amber-500 text-zinc-950 text-xs font-semibold hover:bg-amber-400 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Play This Order
                    </button>
                  </div>
                </div>

                <div className="divide-y divide-white/[0.06] border-t border-white/[0.08]">
                  {sequencedTracks.map(({ track, meta }, i) => (
                    <div
                      key={track.id}
                      onClick={() => playTrack(track, sequencedTracks.map((x) => x.track))}
                      className="flex items-start gap-4 py-3.5 px-2 hover:bg-white/[0.03] transition-colors cursor-pointer"
                    >
                      <span className="text-xs font-mono text-zinc-500 pt-2 w-6 shrink-0">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <Artwork src={track.imageUrl} alt={track.title} className="w-10 h-10" />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-zinc-100">{track.title}</span>
                          {track.musicalKey && (
                            <HarmonicBadge
                              trackKey={track.musicalKey}
                              referenceKey={i > 0 ? sequencedTracks[i - 1].track.musicalKey : null}
                              isReference={i === 0}
                              showRelation={i > 0}
                            />
                          )}
                          {meta?.phase && <span className="text-xs text-amber-400">{meta.phase}</span>}
                        </div>
                        {meta?.note && <p className="text-xs text-zinc-400">{meta.note}</p>}
                      </div>
                      <span className="text-xs font-mono text-zinc-500 shrink-0 pt-2">{track.duration}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </main>

      {/* Import Playlist Modal */}
      {showImport && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowImport(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-white/10 bg-[#131317] p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-zinc-100">Import Flow Music Playlist</h2>
              <button
                onClick={() => setShowImport(false)}
                className="p-1 text-zinc-500 hover:text-zinc-200 transition-colors"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-zinc-400">
              Paste any public or unlisted <span className="font-mono text-zinc-300">flowmusic.app/playlist/...</span> link to load its artwork, track metadata, and playable audio streams.
            </p>

            <form onSubmit={handleImportSubmit} className="space-y-3">
              <input
                type="text"
                autoFocus
                value={importInput}
                onChange={(e) => setImportInput(e.target.value)}
                placeholder="https://www.flowmusic.app/playlist/..."
                className="w-full rounded-lg border border-white/15 bg-[#0b0b0d] px-3 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-300 focus:outline-none"
                required
              />

              {importError && (
                <div className="text-xs text-red-300">{importError}</div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowImport(false)}
                  className="px-4 py-2 text-xs font-medium text-zinc-400 hover:text-zinc-200 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={importing}
                  className="px-4 py-2 rounded-lg bg-zinc-100 text-zinc-950 text-xs font-semibold hover:bg-white transition-colors disabled:opacity-50"
                >
                  {importing ? "Loading..." : "Load Playlist"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Persistent Audio Player Bar */}
      <footer className="fixed bottom-0 left-0 right-0 z-40 border-t border-white/[0.08] bg-[#0e0e12]/95 backdrop-blur-xl px-5 py-3">
        <div className="max-w-6xl mx-auto flex flex-col md:flex-row items-center gap-3 md:gap-6">
          {/* Now Playing */}
          <div className="flex items-center gap-3 w-full md:w-64 min-w-0">
            <Artwork src={currentTrack?.imageUrl} alt={currentTrack?.title || "Now playing"} className="w-11 h-11" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-zinc-100 truncate">
                {currentTrack?.title || "No track selected"}
              </div>
              <div className="text-xs text-zinc-400 flex items-center gap-1.5 min-w-0">
                <span className="truncate">
                  {playbackError || (currentTrack ? `${currentTrack.genre} · ${currentTrack.artist}` : "Select a cut to play")}
                </span>
                {!playbackError && currentTrack?.musicalKey && (
                  <HarmonicBadge trackKey={currentTrack.musicalKey} isReference />
                )}
              </div>
            </div>
          </div>

          {/* Transport + Scrubber */}
          <div className="flex-1 w-full flex flex-col gap-1.5">
            <div className="flex items-center justify-center gap-5">
              <button
                onClick={() => setIsShuffle((v) => !v)}
                aria-label="Toggle shuffle"
                className={`transition-colors ${isShuffle ? "text-amber-400" : "text-zinc-500 hover:text-zinc-200"}`}
              >
                <Shuffle className="w-3.5 h-3.5" />
              </button>
              <button onClick={handlePrev} aria-label="Previous track" className="text-zinc-300 hover:text-white transition-colors">
                <SkipBack className="w-4 h-4 fill-current" />
              </button>
              <button
                onClick={togglePlayPause}
                disabled={!currentTrack?.audioUrl}
                aria-label={isPlaying ? "Pause" : "Play"}
                className="w-9 h-9 rounded-full bg-zinc-100 text-zinc-950 flex items-center justify-center hover:bg-white transition-colors disabled:opacity-40"
              >
                {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
              </button>
              <button onClick={handleNext} aria-label="Next track" className="text-zinc-300 hover:text-white transition-colors">
                <SkipForward className="w-4 h-4 fill-current" />
              </button>
              <button
                onClick={() => setIsRepeat((v) => !v)}
                aria-label="Toggle repeat"
                className={`transition-colors ${isRepeat ? "text-amber-400" : "text-zinc-500 hover:text-zinc-200"}`}
              >
                <Repeat className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-3 text-[11px] font-mono text-zinc-500">
              <span className="w-9 text-right">{formatClock(currentTime)}</span>
              <input
                type="range"
                min={0}
                max={duration || 1}
                step={0.1}
                value={currentTime}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setCurrentTime(val);
                  if (audioRef.current) audioRef.current.currentTime = val;
                }}
                className="studio-slider flex-1"
                aria-label="Playback progress"
              />
              <span className="w-9">{formatClock(duration)}</span>
            </div>
          </div>

          {/* Filter Sweep + Spectrum + Volume */}
          <div className="hidden lg:flex items-center justify-end gap-4 shrink-0">
            <FilterKnob
              value={globalFilter}
              enabled={globalFilterEnabled}
              onChange={(val) => {
                if (!globalFilterEnabled && Math.abs(val) >= 2) setGlobalFilterEnabled(true);
                setGlobalFilter(val);
              }}
              onToggleEnabled={() => setGlobalFilterEnabled((v) => !v)}
              size="sm"
            />
            <SpectrumBar analyser={analyserRef.current} isPlaying={isPlaying} height={24} barCount={16} />
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => setIsMuted((m) => !m)}
                aria-label={isMuted ? "Unmute" : "Mute"}
                className="text-zinc-400 hover:text-zinc-100 transition-colors"
              >
                {isMuted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={isMuted ? 0 : volume}
                onChange={(e) => {
                  setVolume(Number(e.target.value));
                  if (isMuted) setIsMuted(false);
                }}
                className="studio-slider w-20"
                aria-label="Volume"
              />
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
