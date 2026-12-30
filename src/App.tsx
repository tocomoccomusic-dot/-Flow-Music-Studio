import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Link2,
  Loader2,
  Pause,
  Play,
  Plus,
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
import type { FlowPlaylist, FlowTrack } from "./types";
import { Artwork, PlaylistCollage } from "./components/Artwork";
import { SpectrumBar } from "./components/SpectrumBar";
import { DjDeckView } from "./components/DjDeckView";
import { SetOrderView } from "./components/SetOrderView";
import { ExportStudioModal, type Mp3ExportOptions } from "./components/ExportStudioModal";
import { EqBandKnob } from "./components/EqBandKnob";
import { FilterKnob } from "./components/FilterKnob";
import { HarmonicBadge } from "./components/HarmonicBadge";
import {
  exportSetOrderAsCsv,
  exportSetOrderAsCue,
  exportSetOrderAsM3u,
  exportSetOrderAsRekordboxXml,
  exportSetOrderAsText,
} from "./utils/exportSetOrder";
import { parseCamelotKey } from "./utils/camelot";
import {
  loadAllHotCues,
  loadAllTrackUserMeta,
  loadCustomCrates,
  loadSavedSets,
  PRESET_TRACK_TAGS,
  saveAllHotCues,
  saveAllTrackUserMeta,
  saveCustomCrates,
  saveSavedSets,
  type CustomCrate,
  type HotCue,
  type SavedSet,
  type TrackUserMeta,
} from "./utils/djStorage";
import {
  applyEqNodes,
  createEqNodes,
  DEFAULT_EQ_KILL,
  DEFAULT_EQ_STATE,
  type EqKillState,
  type EqNodes,
  type EqState,
} from "./utils/eqAudio";
import { applySweepFilter } from "./utils/filterAudio";

interface Mp3JobState {
  jobId: string;
  status: "downloading" | "analyzing" | "encoding" | "ready" | "error";
  progress: number;
  message: string;
  filename: string;
  sizeBytes?: number;
  wantCue?: boolean;
  error?: string;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes)) return "";
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

const ORDEN_LIVE_PLAYLIST_ID = "f6c179b1-85b3-429f-ba14-bb19b7b7dfe8"; // Underground 126 (Orden Live) (15 cuts)
const UNDERGROUND_PLAYLIST_ID = "32bdf024-12cc-4041-9f6d-12b5a80c0167"; // Underground 126 (17 cuts)
const TECH_HOUSE_PLAYLIST_ID = "22b6b1a4-0353-4d24-96b3-3ecdcf4b2ed6"; // Tech House & Club Groove
const ACID_PEAK_PLAYLIST_ID = "f88f935c-61be-4ab6-b1ea-10d669d90aec"; // Acid & Peak Techno
const MINIMAL_DUB_PLAYLIST_ID = "a1b51389-7a89-4c18-9ae5-ce58e4d57e2f"; // Minimal & Dub 125

const DEFAULT_PLAYLIST_IDS = [
  ORDEN_LIVE_PLAYLIST_ID,
  UNDERGROUND_PLAYLIST_ID,
  TECH_HOUSE_PLAYLIST_ID,
  ACID_PEAK_PLAYLIST_ID,
  MINIMAL_DUB_PLAYLIST_ID,
];

function inheritSharedMusicalKeys(lists: FlowPlaylist[]): FlowPlaylist[] {
  const knownKeys = new Map<string, string>();
  for (const pl of lists) {
    for (const t of pl.tracks) {
      if (t.musicalKey && !knownKeys.has(t.id)) {
        knownKeys.set(t.id, t.musicalKey);
      }
    }
  }
  if (knownKeys.size === 0) return lists;
  return lists.map((pl) => ({
    ...pl,
    tracks: pl.tracks.map((t) =>
      t.musicalKey ? t : { ...t, musicalKey: knownKeys.get(t.id) ?? null }
    ),
  }));
}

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
  const [tagFilter, setTagFilter] = useState<string>("all");
  const [sortMode, setSortMode] = useState<"session" | "original" | "plays" | "duration" | "bpm" | "key">("original");
  const [diffFilter, setDiffFilter] = useState<"all" | "shared" | "only">("all");
  const [expandedTrackId, setExpandedTrackId] = useState<string | null>(null);

  // Track DJ notes via Gemini
  const [trackNotes, setTrackNotes] = useState<Record<string, string>>({});
  const [noteLoadingId, setNoteLoadingId] = useState<string | null>(null);

  // Persisted DJ studio data
  const [hotCuesMap, setHotCuesMap] = useState<Record<string, HotCue[]>>(() => loadAllHotCues());
  const [userMeta, setUserMeta] = useState<Record<string, TrackUserMeta>>(() => loadAllTrackUserMeta());
  const [customCrates, setCustomCrates] = useState<CustomCrate[]>(() => loadCustomCrates());
  const [savedSets, setSavedSets] = useState<SavedSet[]>(() => loadSavedSets());

  // Custom crate modal & export studio modal
  const [showCreateCrate, setShowCreateCrate] = useState(false);
  const [newCrateName, setNewCrateName] = useState("");
  const [exportModalTarget, setExportModalTarget] = useState<{ playlist: FlowPlaylist; tracks: FlowTrack[] } | null>(null);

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
  const eqNodesRef = useRef<EqNodes | null>(null);
  const sweepFilterRef = useRef<BiquadFilterNode | null>(null);
  const sourceConnectedRef = useRef(false);

  const [globalEq, setGlobalEq] = useState<EqState>(DEFAULT_EQ_STATE);
  const [globalEqKill, setGlobalEqKill] = useState<EqKillState>(DEFAULT_EQ_KILL);
  const [globalFilter, setGlobalFilter] = useState(0);
  const [globalFilterEnabled, setGlobalFilterEnabled] = useState(false);

  // MP3 320 kbps export job state
  const [mp3Job, setMp3Job] = useState<Mp3JobState | null>(null);
  const triggeredDownloadJobRef = useRef<string | null>(null);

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

      const enriched = inheritSharedMusicalKeys(loaded);
      setPlaylists(enriched);
      if (enriched.length > 0) {
        const primary = enriched[0];
        setSelectedPlaylistId(primary.id);
        const ordered =
          primary.id === ORDEN_LIVE_PLAYLIST_ID
            ? [...primary.tracks]
            : [...primary.tracks].sort((a, b) => (a.orderNumber ?? 999) - (b.orderNumber ?? 999));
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

  // All unique tracks across loaded Flow Music playlists
  const allUniqueTracks = useMemo(() => {
    const map = new Map<string, FlowTrack>();
    for (const pl of playlists) {
      for (const t of pl.tracks) {
        if (!map.has(t.id)) map.set(t.id, t);
      }
    }
    return [...map.values()].sort((a, b) => (a.orderNumber ?? 999) - (b.orderNumber ?? 999));
  }, [playlists]);

  // Combine Flow Music playlists with user-created local crates
  const cratePlaylists = useMemo<FlowPlaylist[]>(() => {
    const byId = new Map(allUniqueTracks.map((t) => [t.id, t]));
    return customCrates.map((crate) => {
      const tracks = crate.trackIds
        .map((id) => byId.get(id))
        .filter((t): t is FlowTrack => Boolean(t));
      const totalDurationSec = tracks.reduce((sum, t) => sum + t.durationSec, 0);
      const bpms = tracks.map((t) => t.bpm).filter((b): b is number => b !== null);
      const avgBpm = bpms.length > 0 ? Math.round(bpms.reduce((a, b) => a + b, 0) / bpms.length) : null;
      return {
        id: crate.id,
        name: crate.name,
        description: crate.description || "Custom local crate combining cuts across your imported playlists.",
        creator: "My Crate",
        privacy: "local",
        createdAt: crate.createdAt,
        numSongs: tracks.length,
        totalDurationSec,
        avgBpm,
        previewImageUrls: tracks
          .slice(0, 4)
          .map((t) => t.imageUrl)
          .filter((u): u is string => Boolean(u)),
        sourceUrl: "https://www.flowmusic.app",
        tracks,
      };
    });
  }, [allUniqueTracks, customCrates]);

  const combinedPlaylists = useMemo(
    () => [...playlists, ...cratePlaylists],
    [playlists, cratePlaylists]
  );

  const selectedPlaylist = useMemo(
    () => combinedPlaylists.find((p) => p.id === selectedPlaylistId) ?? combinedPlaylists[0] ?? null,
    [combinedPlaylists, selectedPlaylistId]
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

  // Filtered and sorted track rows for the selected playlist
  const visibleTracks = useMemo(() => {
    if (!selectedPlaylist) return [];
    let list = [...selectedPlaylist.tracks];

    if (comparisonTrackIds && diffFilter === "shared") {
      list = list.filter((t) => comparisonTrackIds.has(t.id));
    } else if (comparisonTrackIds && diffFilter === "only") {
      list = list.filter((t) => !comparisonTrackIds.has(t.id));
    }

    if (tagFilter !== "all") {
      list = list.filter((t) => (userMeta[t.id]?.tags ?? []).includes(tagFilter));
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((t) => {
        const meta = userMeta[t.id];
        return (
          t.title.toLowerCase().includes(q) ||
          t.genre.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          (t.soundPrompt ?? "").toLowerCase().includes(q) ||
          (meta?.note ?? "").toLowerCase().includes(q) ||
          (meta?.tags ?? []).some((tag) => tag.toLowerCase().includes(q))
        );
      });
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
    } else if (sortMode === "bpm") {
      list.sort((a, b) => (a.bpm ?? 999) - (b.bpm ?? 999));
    } else if (sortMode === "key") {
      list.sort((a, b) => {
        const ca = parseCamelotKey(a.musicalKey);
        const cb = parseCamelotKey(b.musicalKey);
        if (!ca && !cb) return 0;
        if (!ca) return 1;
        if (!cb) return -1;
        return ca.number !== cb.number ? ca.number - cb.number : ca.letter.localeCompare(cb.letter);
      });
    }

    return list;
  }, [selectedPlaylist, comparisonTrackIds, diffFilter, tagFilter, userMeta, searchQuery, sortMode]);

  const diffCounts = useMemo(() => {
    if (!selectedPlaylist || !comparisonTrackIds) return { all: 0, shared: 0, only: 0 };
    const shared = selectedPlaylist.tracks.filter((t) => comparisonTrackIds.has(t.id)).length;
    return {
      all: selectedPlaylist.tracks.length,
      shared,
      only: selectedPlaylist.tracks.length - shared,
    };
  }, [selectedPlaylist, comparisonTrackIds]);

  // Reset filters and pick natural default order when switching playlists
  useEffect(() => {
    setDiffFilter("all");
    setTagFilter("all");
    setSortMode(selectedPlaylistId === ORDEN_LIVE_PLAYLIST_ID ? "original" : "session");
    setExpandedTrackId(null);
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

  // Apply global 3-band EQ kill/boost
  useEffect(() => {
    applyEqNodes(eqNodesRef.current, audioCtxRef.current, globalEq, globalEqKill);
  }, [globalEq, globalEqKill]);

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

  // Poll server MP3 320 kbps export job until ready or error
  useEffect(() => {
    if (
      !mp3Job ||
      (mp3Job.status !== "downloading" &&
        mp3Job.status !== "analyzing" &&
        mp3Job.status !== "encoding")
    ) {
      return;
    }
    const jobId = mp3Job.jobId;
    const wantCue = Boolean(mp3Job.wantCue);
    let cancelled = false;

    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/export/mp3/${encodeURIComponent(jobId)}`);
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setMp3Job((prev) =>
            prev && prev.jobId === jobId
              ? { ...prev, status: "error", error: data?.error || "Export status check failed." }
              : prev
          );
          return;
        }
        const next: Mp3JobState = {
          jobId: data.jobId,
          status: data.status,
          progress: typeof data.progress === "number" ? data.progress : 0,
          message: data.message || "",
          filename: data.filename,
          sizeBytes: data.sizeBytes,
          wantCue,
          error: data.error,
        };
        setMp3Job(next);

        if (next.status === "ready" && triggeredDownloadJobRef.current !== jobId) {
          triggeredDownloadJobRef.current = jobId;
          const a = document.createElement("a");
          a.href = `/api/export/mp3/${encodeURIComponent(jobId)}/download`;
          a.download = next.filename;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);

          if (wantCue) {
            window.setTimeout(() => {
              const cueLink = document.createElement("a");
              cueLink.href = `/api/export/mp3/${encodeURIComponent(jobId)}/cue`;
              cueLink.download = next.filename.replace(/\.mp3$/i, ".cue");
              document.body.appendChild(cueLink);
              cueLink.click();
              document.body.removeChild(cueLink);
            }, 350);
          }

          showNotice(`MP3 320 kbps ready: ${next.filename}`);
        }
      } catch {
        // Keep polling on transient network blip
      }
    }, 1500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [mp3Job?.jobId, mp3Job?.status, mp3Job?.wantCue, showNotice]);

  const ensureAnalyser = () => {
    const audio = audioRef.current;
    if (!audio || sourceConnectedRef.current) return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = audioCtxRef.current ?? new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaElementSource(audio);
      const eqNodes = createEqNodes(ctx);
      const sweep = ctx.createBiquadFilter();
      sweep.type = "lowpass";
      sweep.frequency.value = 20000;
      sweep.Q.value = 0.0001;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;
      source.connect(eqNodes.low);
      eqNodes.low.connect(eqNodes.mid);
      eqNodes.mid.connect(eqNodes.high);
      eqNodes.high.connect(sweep);
      sweep.connect(analyser);
      analyser.connect(ctx.destination);
      eqNodesRef.current = eqNodes;
      sweepFilterRef.current = sweep;
      analyserRef.current = analyser;
      sourceConnectedRef.current = true;
      applyEqNodes(eqNodes, ctx, globalEq, globalEqKill);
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

  // Global Space key shortcut for play/pause outside DJ Deck
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeTab === "djdeck") return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space" && currentTrack?.audioUrl) {
        e.preventDefault();
        togglePlayPause();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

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
      setPlaylists((prev) =>
        inheritSharedMusicalKeys(prev.map((p) => (p.id === id ? updated : p)))
      );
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
        const next = exists ? prev.map((p) => (p.id === imported.id ? imported : p)) : [...prev, imported];
        return inheritSharedMusicalKeys(next);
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

  const handleUpdateHotCues = useCallback((trackId: string, cues: HotCue[]) => {
    setHotCuesMap((prev) => {
      const next = { ...prev, [trackId]: cues };
      saveAllHotCues(next);
      return next;
    });
  }, []);

  const handleUpdateUserNote = useCallback((trackId: string, note: string) => {
    setUserMeta((prev) => {
      const cur = prev[trackId] ?? { note: "", tags: [] };
      const next = { ...prev, [trackId]: { ...cur, note } };
      saveAllTrackUserMeta(next);
      return next;
    });
  }, []);

  const handleToggleUserTag = useCallback((trackId: string, tag: string) => {
    setUserMeta((prev) => {
      const cur = prev[trackId] ?? { note: "", tags: [] };
      const exists = cur.tags.includes(tag);
      const nextTags = exists ? cur.tags.filter((t) => t !== tag) : [...cur.tags, tag];
      const next = { ...prev, [trackId]: { ...cur, tags: nextTags } };
      saveAllTrackUserMeta(next);
      return next;
    });
  }, []);

  const handleCreateCrate = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newCrateName.trim();
    if (!name) return;
    const crate: CustomCrate = {
      id: `crate-${Date.now()}`,
      name,
      description: "",
      trackIds: [],
      createdAt: new Date().toISOString().slice(0, 10),
    };
    setCustomCrates((prev) => {
      const next = [...prev, crate];
      saveCustomCrates(next);
      return next;
    });
    setSelectedPlaylistId(crate.id);
    setNewCrateName("");
    setShowCreateCrate(false);
    showNotice(`Created crate "${name}".`);
  };

  const handleDeleteCrate = (crateId: string) => {
    setCustomCrates((prev) => {
      const next = prev.filter((c) => c.id !== crateId);
      saveCustomCrates(next);
      return next;
    });
    if (selectedPlaylistId === crateId) {
      setSelectedPlaylistId(DEFAULT_PLAYLIST_IDS[0]);
    }
    showNotice("Removed custom crate.");
  };

  const handleToggleTrackInCrate = (crateId: string, track: FlowTrack) => {
    let added = false;
    setCustomCrates((prev) => {
      const next = prev.map((c) => {
        if (c.id !== crateId) return c;
        const exists = c.trackIds.includes(track.id);
        added = !exists;
        return {
          ...c,
          trackIds: exists ? c.trackIds.filter((id) => id !== track.id) : [...c.trackIds, track.id],
        };
      });
      saveCustomCrates(next);
      return next;
    });
    const crateName = customCrates.find((c) => c.id === crateId)?.name ?? "crate";
    showNotice(added ? `Added "${track.title}" to ${crateName}.` : `Removed from ${crateName}.`);
  };

  const handleSaveSet = useCallback((set: SavedSet) => {
    setSavedSets((prev) => {
      const next = [set, ...prev];
      saveSavedSets(next);
      return next;
    });
  }, []);

  const handleDeleteSet = useCallback((id: string) => {
    setSavedSets((prev) => {
      const next = prev.filter((s) => s.id !== id);
      saveSavedSets(next);
      return next;
    });
  }, []);

  const handleExportMp3WithOptions = useCallback(
    async (playlist: FlowPlaylist, tracks: FlowTrack[], options: Mp3ExportOptions) => {
      setExportModalTarget(null);
      setShowExportMenu(false);
      setShowPlaylistExportMenu(false);

      if (
        mp3Job &&
        (mp3Job.status === "downloading" ||
          mp3Job.status === "analyzing" ||
          mp3Job.status === "encoding")
      ) {
        showNotice("An MP3 320 kbps export is already running.");
        return;
      }

      const playable = tracks.filter((t) => Boolean(t.audioUrl));
      if (playable.length === 0) {
        showNotice("No playable audio streams available to export.");
        return;
      }

      const coverImageUrl = options.embedCover
        ? playlist.previewImageUrls[0] || playable[0]?.imageUrl || undefined
        : undefined;

      try {
        const res = await fetch("/api/export/mp3", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: playlist.name,
            artist: playlist.creator,
            mixMode: options.mixMode,
            transitionBeats: options.transitionBeats,
            timeStretchBpm: options.timeStretchBpm,
            crossfadeSec: options.crossfadeSec,
            normalizeLufs: options.normalizeLufs,
            coverImageUrl,
            tracks: playable.map((t) => ({
              title: t.title,
              artist: t.artist,
              audioUrl: t.audioUrl,
              durationSec: t.durationSec,
              bpm: t.bpm,
            })),
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || "Failed to start MP3 export.");
        triggeredDownloadJobRef.current = null;
        setMp3Job({
          jobId: data.jobId,
          status: data.status,
          progress: typeof data.progress === "number" ? data.progress : 0,
          message: data.message || "Preparing audio...",
          filename: data.filename,
          wantCue: options.alsoDownloadCue,
        });
      } catch (err: any) {
        showNotice(err?.message || "Could not start MP3 320 kbps export.");
      }
    },
    [mp3Job, showNotice]
  );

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
            {/* Playlist & Custom Crate Switcher Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {combinedPlaylists.map((pl) => {
                const isSelected = pl.id === selectedPlaylist.id;
                const isDefault = DEFAULT_PLAYLIST_IDS.includes(pl.id);
                const isLocalCrate = pl.privacy === "local";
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
                    className={`group flex items-center gap-3 p-3 rounded-lg border transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-[#16161b] border-white/25"
                        : "bg-[#111114] border-white/[0.06] hover:border-white/15"
                    }`}
                  >
                    <PlaylistCollage
                      urls={pl.previewImageUrls}
                      alt={pl.name}
                      className="w-11 h-11"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-zinc-100 truncate">{pl.name}</div>
                      <div className="text-xs text-zinc-400 font-mono truncate">
                        {pl.tracks.length} cuts{isLocalCrate ? " · Crate" : ""}
                        {pl.avgBpm ? ` · ${pl.avgBpm} BPM` : ""}
                      </div>
                    </div>
                    {!isDefault && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isLocalCrate) handleDeleteCrate(pl.id);
                          else handleRemovePlaylist(pl.id);
                        }}
                        title={isLocalCrate ? "Delete crate" : "Remove playlist"}
                        className="p-1.5 text-zinc-500 hover:text-red-400 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() => setShowCreateCrate(true)}
                className="flex items-center justify-center gap-2 p-3 rounded-lg border border-dashed border-white/15 bg-transparent text-xs font-medium text-zinc-400 hover:text-zinc-100 hover:border-white/30 transition-colors"
              >
                <Plus className="w-4 h-4" />
                New Crate
              </button>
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

                  {selectedPlaylist.privacy !== "local" && (
                    <button
                      onClick={() => handleRefreshPlaylist(selectedPlaylist.id)}
                      disabled={refreshingId === selectedPlaylist.id}
                      className="px-4 py-2.5 rounded-lg border border-white/10 text-zinc-300 hover:bg-white/5 transition-colors text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${refreshingId === selectedPlaylist.id ? "animate-spin" : ""}`} />
                      Sync
                    </button>
                  )}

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
                        className="absolute left-0 mt-1.5 w-64 rounded-lg border border-white/15 bg-[#16161b] py-1 shadow-2xl z-30"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowPlaylistExportMenu(false);
                            setExportModalTarget({ playlist: selectedPlaylist, tracks: visibleTracks });
                          }}
                          className="w-full px-3.5 py-2 text-left hover:bg-amber-500/10 transition-colors flex flex-col gap-0.5"
                        >
                          <span className="text-xs font-medium text-amber-300">MP3 320 kbps Studio...</span>
                          <span className="text-[11px] text-zinc-400">Custom crossfade, LUFS, Cover &amp; CUE</span>
                        </button>
                        <div className="my-1 border-t border-white/[0.08]" />
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            const entries = visibleTracks.map((track) => ({ track, meta: null }));
                            const file = exportSetOrderAsCue(selectedPlaylist, entries, 4);
                            setShowPlaylistExportMenu(false);
                            showNotice(`Downloaded ${file}.`);
                          }}
                          className="w-full px-3.5 py-2 text-left hover:bg-white/5 transition-colors flex flex-col gap-0.5"
                        >
                          <span className="text-xs font-medium text-zinc-100">Cue Sheet (.cue)</span>
                          <span className="text-[11px] text-zinc-500">Rekordbox / VLC chapter markers</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            const entries = visibleTracks.map((track) => ({ track, meta: null }));
                            const file = exportSetOrderAsRekordboxXml(
                              selectedPlaylist,
                              entries,
                              hotCuesMap
                            );
                            setShowPlaylistExportMenu(false);
                            showNotice(`Downloaded ${file}.`);
                          }}
                          className="w-full px-3.5 py-2 text-left hover:bg-white/5 transition-colors flex flex-col gap-0.5"
                        >
                          <span className="text-xs font-medium text-zinc-100">Rekordbox XML (.xml)</span>
                          <span className="text-[11px] text-zinc-500">Tracks, BPM, Camelot &amp; Hot Cues</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            const entries = visibleTracks.map((track) => ({ track, meta: null }));
                            const file = exportSetOrderAsText(
                              selectedPlaylist,
                              entries,
                              null,
                              trackNotes,
                              undefined,
                              userMeta
                            );
                            setShowPlaylistExportMenu(false);
                            showNotice(`Downloaded ${file}.`);
                          }}
                          className="w-full px-3.5 py-2 text-left hover:bg-white/5 transition-colors flex flex-col gap-0.5"
                        >
                          <span className="text-xs font-medium text-zinc-100">Final Set Sheet (.txt)</span>
                          <span className="text-[11px] text-zinc-500">Timestamps, tags, notes &amp; links</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            const entries = visibleTracks.map((track) => ({ track, meta: null }));
                            const file = exportSetOrderAsCsv(selectedPlaylist, entries, trackNotes, userMeta);
                            setShowPlaylistExportMenu(false);
                            showNotice(`Downloaded ${file}.`);
                          }}
                          className="w-full px-3.5 py-2 text-left hover:bg-white/5 transition-colors flex flex-col gap-0.5"
                        >
                          <span className="text-xs font-medium text-zinc-100">Spreadsheet (.csv)</span>
                          <span className="text-[11px] text-zinc-500">BPM, Camelot, tags &amp; URLs</span>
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
                  value={tagFilter}
                  onChange={(e) => setTagFilter(e.target.value)}
                  aria-label="Filter by tag"
                  className="rounded-lg border border-white/10 bg-[#131317] px-3 py-1.5 text-xs text-zinc-200 focus:border-zinc-400 focus:outline-none"
                >
                  <option value="all">All Tags</option>
                  {PRESET_TRACK_TAGS.map((tag) => (
                    <option key={tag} value={tag}>{tag}</option>
                  ))}
                </select>

                <select
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as typeof sortMode)}
                  aria-label="Sort tracks"
                  className="rounded-lg border border-white/10 bg-[#131317] px-3 py-1.5 text-xs text-zinc-200 focus:border-zinc-400 focus:outline-none"
                >
                  <option value="session">Sort: Track Number</option>
                  <option value="original">Sort: Flow Order</option>
                  <option value="bpm">Sort: BPM</option>
                  <option value="key">Sort: Camelot Key</option>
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
                                  {(userMeta[track.id]?.tags?.length ?? 0) > 0 && (
                                    <span className="truncate text-amber-400/80">
                                      · {userMeta[track.id].tags.join(", ")}
                                    </span>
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
                                  <div className="text-xs font-medium text-amber-400">AI DJ booth note</div>
                                  <p className="text-xs leading-relaxed text-zinc-300">
                                    {trackNotes[track.id]}
                                  </p>
                                </div>
                              )}

                              {/* Editable Personal Tags, Note & Crate Assignment */}
                              <div className="space-y-3 pt-2 border-t border-white/[0.05] max-w-3xl">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[11px] text-zinc-500 mr-1">Tags:</span>
                                  {PRESET_TRACK_TAGS.map((tag) => {
                                    const active = (userMeta[track.id]?.tags ?? []).includes(tag);
                                    return (
                                      <button
                                        key={tag}
                                        type="button"
                                        onClick={() => handleToggleUserTag(track.id, tag)}
                                        className={`px-2 py-0.5 rounded text-[11px] border transition-colors ${
                                          active
                                            ? "border-amber-400/60 bg-amber-500/20 text-amber-300"
                                            : "border-white/10 text-zinc-400 hover:border-white/25 hover:text-zinc-200"
                                        }`}
                                      >
                                        {tag}
                                      </button>
                                    );
                                  })}
                                </div>

                                <label className="block space-y-1">
                                  <span className="text-[11px] text-zinc-500">My booth note (saved locally)</span>
                                  <textarea
                                    rows={2}
                                    value={userMeta[track.id]?.note ?? ""}
                                    onChange={(e) => handleUpdateUserNote(track.id, e.target.value)}
                                    placeholder="Cue point, transition idea, crowd reaction..."
                                    className="w-full rounded-lg border border-white/10 bg-[#0b0b0d] px-3 py-2 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-zinc-400 focus:outline-none"
                                  />
                                </label>

                                {customCrates.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-[11px] text-zinc-500 mr-1">Crates:</span>
                                    {customCrates.map((crate) => {
                                      const inCrate = crate.trackIds.includes(track.id);
                                      return (
                                        <button
                                          key={crate.id}
                                          type="button"
                                          onClick={() => handleToggleTrackInCrate(crate.id, track)}
                                          className={`px-2 py-0.5 rounded text-[11px] border transition-colors ${
                                            inCrate
                                              ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-300"
                                              : "border-white/10 text-zinc-400 hover:border-white/25 hover:text-zinc-200"
                                          }`}
                                        >
                                          {inCrate ? `✓ ${crate.name}` : `+ ${crate.name}`}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>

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
            hotCuesMap={hotCuesMap}
            onUpdateHotCues={handleUpdateHotCues}
            onSelectDeckA={setDeckATrack}
            onSelectDeckB={setDeckBTrack}
            onPauseGlobalPlayer={pauseGlobalPlayer}
          />
        ) : (
          <SetOrderView
            playlist={selectedPlaylist}
            allTracks={allUniqueTracks}
            currentTrack={currentTrack}
            trackNotes={trackNotes}
            userMeta={userMeta}
            hotCuesMap={hotCuesMap}
            savedSets={savedSets}
            onSaveSet={handleSaveSet}
            onDeleteSet={handleDeleteSet}
            onPlayTrack={playTrack}
            onSendToDeckB={(t) => handleSendToDeck(t, "B")}
            onOpenMp3Export={(pl, tracks) => setExportModalTarget({ playlist: pl, tracks })}
            onNotice={showNotice}
          />
        )}
      </main>

      {/* Create Custom Crate Modal */}
      {showCreateCrate && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowCreateCrate(false)}
        >
          <div
            className="w-full max-w-sm rounded-xl border border-white/10 bg-[#131317] p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-zinc-100">Create Custom Crate</h2>
              <button
                type="button"
                onClick={() => setShowCreateCrate(false)}
                className="p-1 text-zinc-500 hover:text-zinc-200"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-400">
              Group favorite tracks from any imported Flow Music playlist into a local crate.
            </p>
            <form onSubmit={handleCreateCrate} className="space-y-3">
              <input
                type="text"
                autoFocus
                value={newCrateName}
                onChange={(e) => setNewCrateName(e.target.value)}
                placeholder="e.g. Saturday Peak Hours"
                className="w-full rounded-lg border border-white/15 bg-[#0b0b0d] px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-300 focus:outline-none"
                required
              />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreateCrate(false)}
                  className="px-3 py-2 text-xs text-zinc-400 hover:text-zinc-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-zinc-100 text-zinc-950 text-xs font-semibold hover:bg-white"
                >
                  Create Crate
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MP3 320 kbps Export Studio Modal */}
      {exportModalTarget && (
        <ExportStudioModal
          playlist={exportModalTarget.playlist}
          tracks={exportModalTarget.tracks}
          onClose={() => setExportModalTarget(null)}
          onStartExport={(opts) =>
            handleExportMp3WithOptions(exportModalTarget.playlist, exportModalTarget.tracks, opts)
          }
        />
      )}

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

      {/* Floating MP3 320 kbps Export Progress Banner */}
      {mp3Job && (
        <div
          role="status"
          className="fixed bottom-24 right-5 z-50 w-80 rounded-xl border border-white/15 bg-[#15151a]/95 backdrop-blur-xl p-3.5 shadow-2xl space-y-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0">
              {mp3Job.status === "ready" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : mp3Job.status === "error" ? (
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              ) : (
                <Loader2 className="w-4 h-4 text-amber-400 animate-spin shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <div className="text-xs font-semibold text-zinc-100">
                  {mp3Job.status === "ready"
                    ? "MP3 320 kbps Ready"
                    : mp3Job.status === "error"
                      ? "MP3 Export Failed"
                      : "Exporting MP3 320 kbps"}
                </div>
                <div className="text-[11px] font-mono text-zinc-400 truncate" title={mp3Job.filename}>
                  {mp3Job.filename}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMp3Job(null)}
              aria-label="Dismiss MP3 export status"
              className="p-0.5 text-zinc-500 hover:text-zinc-200 transition-colors shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-1.5">
            <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  mp3Job.status === "ready"
                    ? "bg-emerald-400"
                    : mp3Job.status === "error"
                      ? "bg-rose-400"
                      : "bg-amber-400"
                }`}
                style={{ width: `${Math.max(4, Math.min(100, mp3Job.progress || 0))}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
              <span className="truncate">
                {mp3Job.status === "error" ? mp3Job.error || "Encoding error." : mp3Job.message}
              </span>
              <span className="font-mono tabular-nums shrink-0 text-zinc-300">
                {mp3Job.status === "ready" && mp3Job.sizeBytes
                  ? formatFileSize(mp3Job.sizeBytes)
                  : `${Math.round(mp3Job.progress || 0)}%`}
              </span>
            </div>
          </div>

          {mp3Job.status === "ready" && (
            <div className="flex items-center justify-end gap-2 pt-0.5">
              <a
                href={`/api/export/mp3/${encodeURIComponent(mp3Job.jobId)}/cue`}
                download={mp3Job.filename.replace(/\.mp3$/i, ".cue")}
                className="px-2.5 py-1.5 rounded-lg border border-white/15 text-zinc-200 text-[11px] font-medium hover:bg-white/5 transition-colors"
              >
                .CUE
              </a>
              <a
                href={`/api/export/mp3/${encodeURIComponent(mp3Job.jobId)}/download`}
                download={mp3Job.filename}
                className="px-3 py-1.5 rounded-lg bg-zinc-100 text-zinc-950 text-[11px] font-semibold hover:bg-white transition-colors flex items-center gap-1.5"
              >
                <Download className="w-3 h-3" />
                Download MP3
              </a>
            </div>
          )}
        </div>
      )}

      {/* Persistent Audio Player Bar */}
      <footer className="fixed bottom-0 left-0 right-0 z-40 border-t border-white/[0.08] bg-[#0e0e12]/95 backdrop-blur-xl px-5 py-3">
        <div className="max-w-[1400px] mx-auto flex flex-col md:flex-row items-center gap-3 md:gap-5">
          {/* Now Playing */}
          <div className="flex items-center gap-3 w-full md:w-52 lg:w-56 min-w-0 shrink-0">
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
          <div className="flex-1 w-full min-w-0 flex flex-col gap-1.5">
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

          {/* 3-Band EQ + Filter Sweep + Spectrum + Volume */}
          <div className="hidden lg:flex items-center justify-end gap-3.5 shrink-0">
            <div className="flex items-center gap-2 pr-3 border-r border-white/[0.08]">
              {(["low", "mid", "high"] as const).map((band) => (
                <EqBandKnob
                  key={band}
                  label={band.toUpperCase()}
                  value={globalEq[band]}
                  killed={globalEqKill[band]}
                  onChange={(db) => setGlobalEq((prev) => ({ ...prev, [band]: db }))}
                  onToggleKill={() => setGlobalEqKill((prev) => ({ ...prev, [band]: !prev[band] }))}
                  size="sm"
                />
              ))}
            </div>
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
            <div className="hidden xl:block">
              <SpectrumBar analyser={analyserRef.current} isPlaying={isPlaying} height={24} barCount={16} />
            </div>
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
