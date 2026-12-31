import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookmarkPlus, Check, Layers, Pause, Play, RotateCcw, SlidersHorizontal, Trash2, X } from "lucide-react";
import type { FlowTrack } from "../types";
import {
  BUILT_IN_TRANSITION_TEMPLATES,
  loadCustomTransitionTemplates,
  saveCustomTransitionTemplates,
  transitionPairKey,
  type TrackMixPoints,
  type TransitionCurveType,
  type TransitionOverride,
  type TransitionTemplate,
} from "../utils/djStorage";
import { decodeTrackWaveform } from "../utils/waveform";
import { useI18n } from "../utils/i18n";

interface TransitionEditorModalProps {
  title: string;
  tracks: FlowTrack[];
  initialIndex?: number;
  mixPointsMap: Record<string, TrackMixPoints>;
  transitionOverrides: Record<string, TransitionOverride>;
  onUpdateMixPoints: (trackId: string, points: TrackMixPoints) => void;
  onUpdateTransitionOverride: (pairKey: string, override: TransitionOverride) => void;
  onBatchUpdateTransitionOverrides?: (updates: Record<string, TransitionOverride>) => void;
  onClose: () => void;
}

const BEAT_OPTIONS: Array<8 | 16 | 32 | 64 | 96> = [8, 16, 32, 64, 96];
const CURVE_OPTIONS: Array<{ id: TransitionCurveType; label: string; desc: string }> = [
  { id: "troxler", label: "Seth Troxler", desc: "Warm 3-band rotary blend (≥30s recommended)" },
  { id: "bass-swap", label: "Bass Swap", desc: "220 Hz low-end switch at midpoint" },
  { id: "smooth", label: "Smooth", desc: "Equal-power full-range blend" },
  { id: "filter-cut", label: "Filter Cut", desc: "Outgoing high-pass sweep into B" },
  { id: "drop", label: "Hard Drop", desc: "Tight beat-locked cut on the one" },
];

function formatClock(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  const tenths = Math.floor((safe % 1) * 10);
  return `${m}:${String(s).padStart(2, "0")}.${tenths}`;
}

interface HandleWaveformProps {
  label: string;
  track: FlowTrack;
  peaks: number[];
  handleSec: number;
  overlapSec: number;
  mode: "out" | "in";
  accent: "zinc" | "amber";
  onChangeHandle: (sec: number) => void;
}

function HandleWaveform({
  label,
  track,
  peaks,
  handleSec,
  overlapSec,
  mode,
  accent,
  onChangeHandle,
}: HandleWaveformProps) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const dur = Math.max(10, track.durationSec || 180);

  const clientXToSec = useCallback(
    (clientX: number) => {
      const rect = barRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return handleSec;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const raw = ratio * dur;
      if (mode === "out") return Math.max(8, Math.min(dur, raw));
      return Math.max(0, Math.min(dur - 8, raw));
    },
    [dur, handleSec, mode]
  );

  const handlePct = Math.max(0, Math.min(100, (handleSec / dur) * 100));
  const overlapStartSec = mode === "out" ? Math.max(0, handleSec - overlapSec) : handleSec;
  const overlapEndSec = mode === "out" ? handleSec : Math.min(dur, handleSec + overlapSec);
  const ovLeftPct = (overlapStartSec / dur) * 100;
  const ovWidthPct = Math.max(0.5, ((overlapEndSec - overlapStartSec) / dur) * 100);
  const beatSec = 60 / Math.max(60, track.bpm ?? 126);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold ${
              accent === "zinc" ? "bg-zinc-200 text-zinc-950" : "bg-amber-400 text-zinc-950"
            }`}
          >
            {label}
          </span>
          <span className="font-medium text-zinc-100 truncate">{track.title}</span>
          <span className="font-mono text-[11px] text-zinc-500 shrink-0">
            {track.bpm ? `${track.bpm} BPM` : ""}
          </span>
        </div>

        <div className="flex items-center gap-1.5 font-mono text-[11px]">
          <button
            type="button"
            onClick={() => onChangeHandle(Math.max(mode === "out" ? 8 : 0, handleSec - beatSec * 4))}
            className="px-1.5 py-0.5 rounded border border-white/10 text-zinc-400 hover:text-zinc-100 hover:bg-white/5"
          >
            -4b
          </button>
          <button
            type="button"
            onClick={() => onChangeHandle(Math.max(mode === "out" ? 8 : 0, handleSec - beatSec))}
            className="px-1.5 py-0.5 rounded border border-white/10 text-zinc-400 hover:text-zinc-100 hover:bg-white/5"
          >
            -1b
          </button>
          <span className={`min-w-[54px] text-center tabular-nums ${accent === "zinc" ? "text-zinc-100" : "text-amber-300"}`}>
            {formatClock(handleSec)}
          </span>
          <button
            type="button"
            onClick={() => onChangeHandle(Math.min(mode === "out" ? dur : dur - 8, handleSec + beatSec))}
            className="px-1.5 py-0.5 rounded border border-white/10 text-zinc-400 hover:text-zinc-100 hover:bg-white/5"
          >
            +1b
          </button>
          <button
            type="button"
            onClick={() => onChangeHandle(Math.min(mode === "out" ? dur : dur - 8, handleSec + beatSec * 4))}
            className="px-1.5 py-0.5 rounded border border-white/10 text-zinc-400 hover:text-zinc-100 hover:bg-white/5"
          >
            +4b
          </button>
        </div>
      </div>

      <div
        ref={barRef}
        role="slider"
        tabIndex={0}
        aria-label={`${label} point for ${track.title}`}
        aria-valuemin={0}
        aria-valuemax={Math.round(dur)}
        aria-valuenow={Math.round(handleSec)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging(true);
          onChangeHandle(clientXToSec(e.clientX));
        }}
        onPointerMove={(e) => {
          if (!dragging) return;
          onChangeHandle(clientXToSec(e.clientX));
        }}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
        className="relative h-16 rounded-lg border border-white/10 bg-[#0b0b0d] overflow-hidden cursor-ew-resize select-none"
      >
        {/* Waveform bars */}
        <div className="absolute inset-0 flex items-center gap-[1px] px-1">
          {peaks.map((amp, i) => {
            const pct = (i / Math.max(1, peaks.length)) * 100;
            const inActiveRegion = mode === "out" ? pct <= handlePct : pct >= handlePct;
            const barColor = inActiveRegion
              ? accent === "zinc"
                ? "bg-zinc-300/75"
                : "bg-amber-400/80"
              : "bg-zinc-700/35";
            return (
              <div
                key={i}
                className={`flex-1 rounded-full transition-colors ${barColor}`}
                style={{ height: `${Math.max(8, Math.round(amp * 88))}%` }}
              />
            );
          })}
        </div>

        {/* Overlap highlight zone */}
        <div
          className={`absolute top-0 bottom-0 pointer-events-none border-y ${
            accent === "zinc"
              ? "bg-emerald-500/15 border-emerald-400/40"
              : "bg-amber-500/15 border-amber-400/40"
          }`}
          style={{ left: `${ovLeftPct}%`, width: `${ovWidthPct}%` }}
        />

        {/* Draggable handle marker */}
        <div
          className={`absolute top-0 bottom-0 w-[2px] pointer-events-none ${
            accent === "zinc" ? "bg-white" : "bg-amber-300"
          }`}
          style={{ left: `${handlePct}%` }}
        >
          <div
            className={`absolute -top-0.5 -translate-x-1/2 px-1.5 py-0.5 rounded-b text-[9px] font-mono font-bold whitespace-nowrap ${
              accent === "zinc" ? "bg-white text-zinc-950" : "bg-amber-400 text-zinc-950"
            }`}
          >
            {mode === "out" ? "OUT" : "IN"}
          </div>
        </div>
      </div>
    </div>
  );
}

export function TransitionEditorModal({
  title,
  tracks,
  initialIndex = 0,
  mixPointsMap,
  transitionOverrides,
  onUpdateMixPoints,
  onUpdateTransitionOverride,
  onBatchUpdateTransitionOverrides,
  onClose,
}: TransitionEditorModalProps) {
  const { t, lang } = useI18n();
  const isEs = lang === "es";
  const maxPairIdx = Math.max(0, tracks.length - 2);
  const [pairIdx, setPairIdx] = useState(Math.min(maxPairIdx, Math.max(0, initialIndex)));
  const [peaksMap, setPeaksMap] = useState<Record<string, number[]>>({});
  const [customTemplates, setCustomTemplates] = useState<TransitionTemplate[]>(() =>
    loadCustomTransitionTemplates()
  );
  const [showSaveTemplate, setShowSaveTemplate] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [appliedAllCount, setAppliedAllCount] = useState<number | null>(null);

  // Real-time Web Audio preview state
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [previewProgress, setPreviewProgress] = useState(0);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const audioARef = useRef<HTMLAudioElement | null>(null);
  const audioBRef = useRef<HTMLAudioElement | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const graphRef = useRef<{
    gainA: GainNode;
    gainB: GainNode;
    lowA: BiquadFilterNode;
    highA: BiquadFilterNode;
    lowB: BiquadFilterNode;
    highB: BiquadFilterNode;
  } | null>(null);

  const trackA = tracks[pairIdx];
  const trackB = tracks[pairIdx + 1];

  const key = trackA && trackB ? transitionPairKey(trackA.id, trackB.id) : "";
  const override: TransitionOverride = useMemo(
    () =>
      (key && transitionOverrides[key]) || {
        beats: 64,
        curve: "troxler",
      },
    [key, transitionOverrides]
  );

  const defaultOutA = Math.max(12, (trackA?.durationSec || 180) - 8);
  const mixOutA = trackA ? mixPointsMap[trackA.id]?.mixOutSec ?? defaultOutA : 0;
  const mixInB = trackB ? mixPointsMap[trackB.id]?.mixInSec ?? 0 : 0;
  const effBpm = trackA?.bpm ?? trackB?.bpm ?? 126;
  const overlapSec =
    override.curve === "drop"
      ? 0.4
      : Math.max(2, (override.beats * 60) / Math.max(60, effBpm));

  // Decode waveforms for active pair
  useEffect(() => {
    let active = true;
    const load = async (tr?: FlowTrack) => {
      if (!tr || peaksMap[tr.id]) return;
      const p = await decodeTrackWaveform(tr.audioUrl, tr.id, 140);
      if (active) setPeaksMap((prev) => ({ ...prev, [tr.id]: p }));
    };
    load(trackA);
    load(trackB);
    return () => {
      active = false;
    };
  }, [trackA, trackB, peaksMap]);

  const stopPreview = useCallback(() => {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    audioARef.current?.pause();
    audioBRef.current?.pause();
    setIsPreviewing(false);
    setPreviewProgress(0);
  }, []);

  useEffect(() => {
    return () => {
      stopPreview();
      ctxRef.current?.close().catch(() => {});
    };
  }, [stopPreview]);

  useEffect(() => {
    stopPreview();
    setPreviewError(null);
  }, [pairIdx, stopPreview]);

  const ensurePreviewGraph = () => {
    if (!audioARef.current || !audioBRef.current) return null;
    if (!ctxRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctxRef.current = new AudioCtx();
    }
    const ctx = ctxRef.current;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    if (graphRef.current) return { ctx, ...graphRef.current };

    const srcA = ctx.createMediaElementSource(audioARef.current);
    const lowA = ctx.createBiquadFilter();
    lowA.type = "lowshelf";
    lowA.frequency.value = 220;
    const highA = ctx.createBiquadFilter();
    highA.type = "highpass";
    highA.frequency.value = 20;
    const gainA = ctx.createGain();

    const srcB = ctx.createMediaElementSource(audioBRef.current);
    const lowB = ctx.createBiquadFilter();
    lowB.type = "lowshelf";
    lowB.frequency.value = 220;
    const highB = ctx.createBiquadFilter();
    highB.type = "highpass";
    highB.frequency.value = 20;
    const gainB = ctx.createGain();

    srcA.connect(lowA);
    lowA.connect(highA);
    highA.connect(gainA);
    gainA.connect(ctx.destination);

    srcB.connect(lowB);
    lowB.connect(highB);
    highB.connect(gainB);
    gainB.connect(ctx.destination);

    graphRef.current = { gainA, gainB, lowA, highA, lowB, highB };
    return { ctx, ...graphRef.current };
  };

  const handleStartPreview = async () => {
    if (!trackA?.audioUrl || !trackB?.audioUrl || !audioARef.current || !audioBRef.current) {
      setPreviewError("Both tracks need playable audio streams to preview.");
      return;
    }
    setPreviewError(null);
    stopPreview();

    const g = ensurePreviewGraph();
    if (!g) return;
    const { ctx, gainA, gainB, lowA, highA, lowB, highB } = g;

    const leadInSec = 2.0;
    const startA = Math.max(0, mixOutA - overlapSec - leadInSec);
    const startB = Math.max(0, mixInB);
    const totalPreviewMs = (leadInSec + overlapSec + 2.5) * 1000;

    // Reset filters & gains
    const now = ctx.currentTime;
    lowA.gain.setValueAtTime(0, now);
    highA.frequency.setValueAtTime(20, now);
    gainA.gain.setValueAtTime(1, now);
    lowB.gain.setValueAtTime(
      override.curve === "bass-swap" || override.curve === "troxler" ? -24 : 0,
      now
    );
    highB.frequency.setValueAtTime(override.curve === "troxler" ? 560 : 20, now);
    gainB.gain.setValueAtTime(0, now);

    const aEl = audioARef.current;
    const bEl = audioBRef.current;
    aEl.currentTime = startA;
    bEl.currentTime = startB;

    let bpmRatio = 1;
    if (trackA.bpm && trackB.bpm && trackA.bpm > 0 && trackB.bpm > 0) {
      let normB = trackB.bpm;
      for (const cand of [normB * 0.5, normB, normB * 2]) {
        if (
          cand >= 60 &&
          cand <= 200 &&
          Math.abs(Math.log2(trackA.bpm / cand)) < Math.abs(Math.log2(trackA.bpm / normB))
        ) {
          normB = cand;
        }
      }
      bpmRatio = Math.max(0.65, Math.min(1.55, trackA.bpm / Math.max(40, normB)));
    }
    aEl.playbackRate = 1;
    bEl.playbackRate = bpmRatio;

    try {
      await aEl.play();
    } catch (err: any) {
      setPreviewError(err?.message || "Could not play preview audio.");
      return;
    }

    setIsPreviewing(true);
    let bStarted = false;
    const t0 = performance.now();

    const tick = (ts: number) => {
      const elapsedMs = ts - t0;
      const elapsedSec = elapsedMs / 1000;
      setPreviewProgress(Math.min(100, (elapsedMs / totalPreviewMs) * 100));

      if (elapsedSec >= leadInSec && !bStarted) {
        bStarted = true;
        bEl.play().catch(() => {});
      }

      if (bStarted) {
        const mixT = Math.max(0, Math.min(1, (elapsedSec - leadInSec) / Math.max(0.3, overlapSec)));
        const tNow = ctx.currentTime;
        if (override.curve === "troxler") {
          // Seth Troxler rotary preview: airy HPF intro (0–48%), warm bass swap (36–72%), long tail-out (62–100%)
          const airInT = Math.max(0, Math.min(1, mixT / 0.48));
          const bassOutT = Math.max(0, Math.min(1, (mixT - 0.36) / 0.32));
          const bassInT = Math.max(0, Math.min(1, (mixT - 0.42) / 0.30));
          const outFadeT = Math.max(0, Math.min(1, (mixT - 0.62) / 0.38));

          highB.frequency.setTargetAtTime(20 + (1 - airInT) * 540, tNow, 0.05);
          highA.frequency.setTargetAtTime(20 + outFadeT * 420, tNow, 0.05);
          lowA.gain.setTargetAtTime(-24 * bassOutT, tNow, 0.05);
          lowB.gain.setTargetAtTime(-24 * (1 - bassInT), tNow, 0.05);
          gainA.gain.setTargetAtTime(Math.cos(outFadeT * Math.PI * 0.5), tNow, 0.04);
          gainB.gain.setTargetAtTime(Math.sin(Math.min(1, mixT / 0.55) * Math.PI * 0.5), tNow, 0.04);
        } else if (override.curve === "smooth") {
          gainA.gain.setTargetAtTime(Math.cos(mixT * Math.PI * 0.5), tNow, 0.03);
          gainB.gain.setTargetAtTime(Math.sin(mixT * Math.PI * 0.5), tNow, 0.03);
        } else if (override.curve === "filter-cut") {
          highA.frequency.setTargetAtTime(20 + mixT * 1200, tNow, 0.04);
          gainA.gain.setTargetAtTime(1 - mixT, tNow, 0.03);
          gainB.gain.setTargetAtTime(Math.min(1, mixT * 1.4), tNow, 0.03);
        } else if (override.curve === "drop") {
          gainA.gain.setTargetAtTime(mixT < 0.7 ? 1 : 0, tNow, 0.02);
          gainB.gain.setTargetAtTime(mixT < 0.7 ? 0 : 1, tNow, 0.02);
        } else {
          // Bass Swap at midpoint
          const swapT = Math.max(0, Math.min(1, (mixT - 0.35) / 0.3));
          gainA.gain.setTargetAtTime(Math.cos(mixT * Math.PI * 0.5), tNow, 0.03);
          gainB.gain.setTargetAtTime(Math.sin(mixT * Math.PI * 0.5), tNow, 0.03);
          lowA.gain.setTargetAtTime(-24 * swapT, tNow, 0.04);
          lowB.gain.setTargetAtTime(-24 * (1 - swapT), tNow, 0.04);
        }
      }

      if (elapsedMs < totalPreviewMs) {
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        stopPreview();
      }
    };

    rafRef.current = window.requestAnimationFrame(tick);
  };

  if (tracks.length < 2) {
    return (
      <div
        className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        onClick={onClose}
      >
        <div
          className="w-full max-w-md rounded-xl border border-white/10 bg-[#131317] p-6 space-y-4"
          onClick={(e) => e.stopPropagation()}
        >
          <h2 className="text-base font-semibold text-zinc-100">{t("transEditorTitle")}</h2>
          <p className="text-sm text-zinc-400">Add at least two tracks to edit transitions.</p>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-zinc-100 text-zinc-950 text-xs font-semibold"
            >
              {t("applyClose")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-xl border border-white/10 bg-[#131317] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5 min-w-0">
            <SlidersHorizontal className="w-4 h-4 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-zinc-100 truncate">
                {t("transEditorTitle")} — {title}
              </h2>
              <p className="text-[11px] text-zinc-400">
                Drag handles on waveforms to set custom Mix-Out / Mix-In points applied directly in Pro Club MP3 export.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close transition editor"
            className="p-1 text-zinc-500 hover:text-zinc-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Left rail: transition list */}
          <aside className="w-full md:w-64 border-b md:border-b-0 md:border-r border-white/[0.08] overflow-y-auto bg-[#0e0e12] shrink-0">
            {tracks.slice(0, -1).map((tr, i) => {
              const next = tracks[i + 1];
              const pKey = transitionPairKey(tr.id, next.id);
              const ov = transitionOverrides[pKey];
              const active = i === pairIdx;
              return (
                <button
                  key={pKey}
                  type="button"
                  onClick={() => setPairIdx(i)}
                  className={`w-full px-3.5 py-2.5 text-left border-b border-white/[0.05] transition-colors ${
                    active ? "bg-amber-500/10 border-l-2 border-l-amber-400" : "hover:bg-white/[0.04]"
                  }`}
                >
                  <div className="text-[11px] font-mono text-zinc-500 flex items-center justify-between">
                    <span>#{i + 1} → #{i + 2}</span>
                    <span className={ov ? "text-amber-300" : "text-zinc-600"}>
                      {ov ? (ov.curve === "drop" ? "Drop" : `${ov.beats}b · ${ov.curve}`) : "Auto 16b"}
                    </span>
                  </div>
                  <div className="text-xs text-zinc-200 truncate mt-0.5">{tr.title}</div>
                  <div className="text-[11px] text-zinc-400 truncate">→ {next.title}</div>
                </button>
              );
            })}
          </aside>

          {/* Right editor canvas */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {trackA && trackB && (
              <>
                <HandleWaveform
                  label={t("mixOutHandle")}
                  track={trackA}
                  peaks={peaksMap[trackA.id] ?? Array(100).fill(0.25)}
                  handleSec={mixOutA}
                  overlapSec={overlapSec}
                  mode="out"
                  accent="zinc"
                  onChangeHandle={(sec) =>
                    onUpdateMixPoints(trackA.id, { ...mixPointsMap[trackA.id], mixOutSec: Number(sec.toFixed(2)) })
                  }
                />

                <HandleWaveform
                  label={t("mixInHandle")}
                  track={trackB}
                  peaks={peaksMap[trackB.id] ?? Array(100).fill(0.25)}
                  handleSec={mixInB}
                  overlapSec={overlapSec}
                  mode="in"
                  accent="amber"
                  onChangeHandle={(sec) =>
                    onUpdateMixPoints(trackB.id, { ...mixPointsMap[trackB.id], mixInSec: Number(sec.toFixed(2)) })
                  }
                />

                {/* Per-transition overrides */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-white/[0.08]">
                  <div className="space-y-2">
                    <div className="text-xs font-medium text-zinc-300">{t("overlapBeats")}</div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {BEAT_OPTIONS.map((b) => {
                        const selected = override.beats === b && override.curve !== "drop";
                        return (
                          <button
                            key={b}
                            type="button"
                            disabled={override.curve === "drop"}
                            onClick={() => onUpdateTransitionOverride(key, { ...override, beats: b })}
                            className={`py-2 rounded-lg border text-xs font-mono transition-colors disabled:opacity-30 ${
                              selected
                                ? "border-amber-400 bg-amber-500/20 text-amber-200 font-semibold"
                                : "border-white/10 bg-[#0b0b0d] text-zinc-400 hover:text-zinc-100 hover:border-white/25"
                            }`}
                          >
                            {b}b
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-medium text-zinc-300">{t("curveStyle")}</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {CURVE_OPTIONS.map((c) => {
                        const selected = override.curve === c.id;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            title={c.desc}
                            onClick={() => onUpdateTransitionOverride(key, { ...override, curve: c.id })}
                            className={`py-1.5 px-2.5 rounded-lg border text-xs text-left transition-colors ${
                              selected
                                ? "border-zinc-100 bg-zinc-100 text-zinc-950 font-semibold"
                                : "border-white/10 bg-[#0b0b0d] text-zinc-400 hover:text-zinc-100 hover:border-white/25"
                            }`}
                          >
                            {c.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Transition Templates (Plantillas de Transición) */}
                <div className="rounded-lg border border-white/[0.08] bg-[#0b0b0d] p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-medium text-zinc-200">
                      <Layers className="w-3.5 h-3.5 text-amber-400" />
                      <span>{t("transitionTemplates")}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowSaveTemplate((v) => !v)}
                        className="px-2.5 py-1 rounded-md border border-white/10 text-[11px] text-zinc-300 hover:bg-white/5 transition-colors flex items-center gap-1"
                      >
                        <BookmarkPlus className="w-3 h-3" />
                        {t("saveTemplate")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const updates: Record<string, TransitionOverride> = {};
                          for (let i = 0; i < tracks.length - 1; i++) {
                            const pKey = transitionPairKey(tracks[i].id, tracks[i + 1].id);
                            updates[pKey] = { beats: override.beats, curve: override.curve };
                          }
                          if (onBatchUpdateTransitionOverrides) {
                            onBatchUpdateTransitionOverrides(updates);
                          } else {
                            Object.entries(updates).forEach(([k, ov]) =>
                              onUpdateTransitionOverride(k, ov)
                            );
                          }
                          setAppliedAllCount(tracks.length - 1);
                          window.setTimeout(() => setAppliedAllCount(null), 2200);
                        }}
                        className="px-2.5 py-1 rounded-md border border-amber-500/40 bg-amber-500/10 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20 transition-colors flex items-center gap-1"
                      >
                        {appliedAllCount !== null ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-300" />
                            <span>
                              {isEs
                                ? `Aplicado (${appliedAllCount})`
                                : `Applied (${appliedAllCount})`}
                            </span>
                          </>
                        ) : (
                          <span>{t("applyToEntireSet")}</span>
                        )}
                      </button>
                    </div>
                  </div>

                  {showSaveTemplate && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const trimmed = templateName.trim();
                        if (!trimmed) return;
                        const tpl: TransitionTemplate = {
                          id: `tpl-custom-${Date.now()}`,
                          name: trimmed,
                          description: `${override.curve === "drop" ? "Drop" : `${override.beats}b`} · ${override.curve}`,
                          beats: override.beats,
                          curve: override.curve,
                        };
                        const next = [...customTemplates, tpl];
                        setCustomTemplates(next);
                        saveCustomTransitionTemplates(next);
                        setTemplateName("");
                        setShowSaveTemplate(false);
                      }}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={templateName}
                        onChange={(e) => setTemplateName(e.target.value)}
                        placeholder={isEs ? "Nombre de plantilla (ej. Deep 32b)" : "Template name (e.g. Deep 32b)"}
                        className="flex-1 rounded-md border border-white/15 bg-[#131317] px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-400 focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-md bg-amber-400 text-zinc-950 text-xs font-semibold hover:bg-amber-300"
                      >
                        {isEs ? "Guardar" : "Save"}
                      </button>
                    </form>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {[...BUILT_IN_TRANSITION_TEMPLATES, ...customTemplates].map((tpl) => {
                      const active =
                        override.beats === tpl.beats && override.curve === tpl.curve;
                      const label = isEs && tpl.nameEs ? tpl.nameEs : tpl.name;
                      const desc = isEs && tpl.descriptionEs ? tpl.descriptionEs : tpl.description;
                      return (
                        <div
                          key={tpl.id}
                          className={`group relative rounded-lg border p-2 transition-colors ${
                            active
                              ? "border-amber-400/60 bg-amber-500/15"
                              : "border-white/[0.08] bg-[#131317] hover:border-white/25"
                          }`}
                        >
                          <button
                            type="button"
                            title={desc}
                            onClick={() =>
                              onUpdateTransitionOverride(key, {
                                beats: tpl.beats,
                                curve: tpl.curve,
                              })
                            }
                            className="w-full text-left space-y-0.5 pr-4"
                          >
                            <div
                              className={`text-xs font-medium truncate ${
                                active ? "text-amber-200" : "text-zinc-200"
                              }`}
                            >
                              {label}
                            </div>
                            <div className="text-[10px] font-mono text-zinc-500">
                              {tpl.curve === "drop" ? "Drop" : `${tpl.beats}b · ${tpl.curve}`}
                            </div>
                          </button>
                          {!tpl.builtIn && (
                            <button
                              type="button"
                              aria-label={`Delete ${tpl.name}`}
                              onClick={() => {
                                const next = customTemplates.filter((x) => x.id !== tpl.id);
                                setCustomTemplates(next);
                                saveCustomTransitionTemplates(next);
                              }}
                              className="absolute top-1.5 right-1.5 p-0.5 text-zinc-500 hover:text-rose-400"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Live Transition Preview Bar */}
                <div className="rounded-lg border border-white/10 bg-[#0b0b0d] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-zinc-400 font-mono">
                      Overlap: <span className="text-zinc-100">{overlapSec.toFixed(1)}s</span> ·{" "}
                      {override.curve === "drop" ? "Cut on beat" : `${override.beats} beats @ ${effBpm} BPM`}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateMixPoints(trackA.id, { ...mixPointsMap[trackA.id], mixOutSec: undefined });
                          onUpdateMixPoints(trackB.id, { ...mixPointsMap[trackB.id], mixInSec: undefined });
                          onUpdateTransitionOverride(key, { beats: 64, curve: "troxler" });
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-white/10 text-[11px] text-zinc-400 hover:text-zinc-100 flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Reset
                      </button>
                      {isPreviewing ? (
                        <button
                          type="button"
                          onClick={stopPreview}
                          className="px-4 py-1.5 rounded-lg bg-rose-500 text-white text-xs font-semibold hover:bg-rose-400 flex items-center gap-1.5"
                        >
                          <Pause className="w-3.5 h-3.5 fill-current" />
                          {t("stopPreview")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={handleStartPreview}
                          className="px-4 py-1.5 rounded-lg bg-amber-500 text-zinc-950 text-xs font-semibold hover:bg-amber-400 flex items-center gap-1.5"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          {t("previewTransition")}
                        </button>
                      )}
                    </div>
                  </div>

                  {previewError && <div className="text-xs text-rose-300">{previewError}</div>}

                  <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full bg-amber-400 transition-all duration-100"
                      style={{ width: `${previewProgress}%` }}
                    />
                  </div>
                </div>

                {/* Hidden audio elements for real-time dual preview */}
                <audio ref={audioARef} src={trackA.audioUrl ?? undefined} crossOrigin="anonymous" preload="auto" />
                <audio ref={audioBRef} src={trackB.audioUrl ?? undefined} crossOrigin="anonymous" preload="auto" />
              </>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-white/[0.08] flex items-center justify-between">
          <span className="text-[11px] text-zinc-500">
            Transition {pairIdx + 1} of {tracks.length - 1}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-zinc-100 text-zinc-950 text-xs font-semibold hover:bg-white"
          >
            {t("applyClose")}
          </button>
        </div>
      </div>
    </div>
  );
}
