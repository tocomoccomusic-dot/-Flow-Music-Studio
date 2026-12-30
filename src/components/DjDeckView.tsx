import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Circle,
  Compass,
  Download,
  Keyboard,
  Loader2,
  Lock,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Square,
  Unlock,
  X,
} from "lucide-react";
import type { FlowTrack } from "../types";
import { Artwork } from "./Artwork";
import { EqBandKnob } from "./EqBandKnob";
import { FilterKnob } from "./FilterKnob";
import { HarmonicBadge } from "./HarmonicBadge";
import { WaveformView } from "./WaveformView";
import { BeatmatchView } from "./BeatmatchView";
import { VuMeter } from "./VuMeter";
import {
  applyEqNodes,
  DEFAULT_EQ_KILL,
  DEFAULT_EQ_STATE,
  type EqKillState,
  type EqState,
} from "../utils/eqAudio";
import { applySweepFilter } from "../utils/filterAudio";
import {
  applyDeckFx,
  createDeckFxNodes,
  DEFAULT_FX_STATE,
  type DeckFxNodes,
  type DeckFxState,
  type EchoDivision,
} from "../utils/fxAudio";
import {
  analyzeTrackAudio,
  computePhaseAlignedTime,
  type TrackAudioAnalysis,
} from "../utils/beatAnalysis";
import { getHarmonicMatch } from "../utils/camelot";
import type { HotCue } from "../utils/djStorage";
import { SAMPLER_PADS, triggerSamplerPad, type SamplerPadId } from "../utils/djSampler";
import { useI18n } from "../utils/i18n";

interface DeckNodeGraph {
  audio: HTMLAudioElement;
  source: MediaElementAudioSourceNode;
  trim: GainNode;
  low: BiquadFilterNode;
  mid: BiquadFilterNode;
  high: BiquadFilterNode;
  sweep: BiquadFilterNode;
  fx: DeckFxNodes;
  analyser: AnalyserNode;
  gain: GainNode;
}

interface DjDeckViewProps {
  tracks: FlowTrack[];
  deckATrack: FlowTrack | null;
  deckBTrack: FlowTrack | null;
  hotCuesMap: Record<string, HotCue[]>;
  onUpdateHotCues: (trackId: string, cues: HotCue[]) => void;
  onSelectDeckA: (track: FlowTrack) => void;
  onSelectDeckB: (track: FlowTrack) => void;
  onPauseGlobalPlayer: () => void;
  onOpenHarmonicGuide: () => void;
}

type CrossfaderCurve = "smooth" | "cut";

const LOOP_BARS = [4, 8, 16, 32] as const;
const ROLL_FRACTIONS = [
  { label: "1/8", beats: 0.5 },
  { label: "1/4", beats: 1 },
  { label: "1/2", beats: 2 },
  { label: "1b", beats: 4 },
] as const;

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function applyPreservesPitch(audio: HTMLAudioElement | null, enabled: boolean): void {
  if (!audio) return;
  const el = audio as HTMLAudioElement & {
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  el.preservesPitch = enabled;
  if ("mozPreservesPitch" in el) el.mozPreservesPitch = enabled;
  if ("webkitPreservesPitch" in el) el.webkitPreservesPitch = enabled;
}

function computeCrossfaderGains(pos: number, curve: CrossfaderCurve): [number, number] {
  const x = Math.max(0, Math.min(1, pos));
  if (curve === "cut") {
    const gA = x <= 0.85 ? 1 : (1 - x) / 0.15;
    const gB = x >= 0.15 ? 1 : x / 0.15;
    return [gA, gB];
  }
  return [Math.cos(x * Math.PI * 0.5), Math.sin(x * Math.PI * 0.5)];
}

export function DjDeckView({
  tracks,
  deckATrack,
  deckBTrack,
  hotCuesMap,
  onUpdateHotCues,
  onSelectDeckA,
  onSelectDeckB,
  onPauseGlobalPlayer,
  onOpenHarmonicGuide,
}: DjDeckViewProps) {
  const { t } = useI18n();
  const ctxRef = useRef<AudioContext | null>(null);
  const masterBusRef = useRef<GainNode | null>(null);
  const masterLimiterRef = useRef<DynamicsCompressorNode | null>(null);
  const recGainRef = useRef<GainNode | null>(null);
  const recDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const nodeARef = useRef<DeckNodeGraph | null>(null);
  const nodeBRef = useRef<DeckNodeGraph | null>(null);
  const audioARef = useRef<HTMLAudioElement | null>(null);
  const audioBRef = useRef<HTMLAudioElement | null>(null);

  const [analyserA, setAnalyserA] = useState<AnalyserNode | null>(null);
  const [analyserB, setAnalyserB] = useState<AnalyserNode | null>(null);
  const [masterAnalyser, setMasterAnalyser] = useState<AnalyserNode | null>(null);

  const [playingA, setPlayingA] = useState(false);
  const [playingB, setPlayingB] = useState(false);
  const [timeA, setTimeA] = useState(0);
  const [timeB, setTimeB] = useState(0);
  const [durA, setDurA] = useState(0);
  const [durB, setDurB] = useState(0);

  const [rateA, setRateA] = useState(1);
  const [rateB, setRateB] = useState(1);
  const [keyLockA, setKeyLockA] = useState(true);
  const [keyLockB, setKeyLockB] = useState(true);
  const [nudgeA, setNudgeA] = useState(0); // -0.03 | 0 | 0.03
  const [nudgeB, setNudgeB] = useState(0);
  const [trimA, setTrimA] = useState(1);
  const [trimB, setTrimB] = useState(1);

  const [crossfader, setCrossfader] = useState(0.5);
  const [curve, setCurve] = useState<CrossfaderCurve>("smooth");

  const [eqA, setEqA] = useState<EqState>(DEFAULT_EQ_STATE);
  const [eqB, setEqB] = useState<EqState>(DEFAULT_EQ_STATE);
  const [eqKillA, setEqKillA] = useState<EqKillState>(DEFAULT_EQ_KILL);
  const [eqKillB, setEqKillB] = useState<EqKillState>(DEFAULT_EQ_KILL);
  const [filterA, setFilterA] = useState(0);
  const [filterEnabledA, setFilterEnabledA] = useState(false);
  const [filterB, setFilterB] = useState(0);
  const [filterEnabledB, setFilterEnabledB] = useState(false);

  // Per-deck FX Rack (Echo + Reverb)
  const [fxA, setFxA] = useState<DeckFxState>(DEFAULT_FX_STATE);
  const [fxB, setFxB] = useState<DeckFxState>(DEFAULT_FX_STATE);

  // Real Beatgrid & BPM Analysis + Tap Tempo override
  const [analysisA, setAnalysisA] = useState<TrackAudioAnalysis | null>(null);
  const [analysisB, setAnalysisB] = useState<TrackAudioAnalysis | null>(null);
  const [tapBpmA, setTapBpmA] = useState<number | null>(null);
  const [tapBpmB, setTapBpmB] = useState<number | null>(null);
  const tapTimesARef = useRef<number[]>([]);
  const tapTimesBRef = useRef<number[]>([]);

  // Beat Loops, Slip Mode & Momentary Loop Roll
  const [loopA, setLoopA] = useState<{ start: number; end: number; bars: number; active: boolean } | null>(null);
  const [loopB, setLoopB] = useState<{ start: number; end: number; bars: number; active: boolean } | null>(null);
  const [slipA, setSlipA] = useState(false);
  const [slipB, setSlipB] = useState(false);
  const [rollA, setRollA] = useState<{ start: number; end: number; label: string; startedAt: number; originTime: number } | null>(null);
  const [rollB, setRollB] = useState<{ start: number; end: number; label: string; startedAt: number; originTime: number } | null>(null);

  // Jog / Scrub wheel drag state
  const jogDragRef = useRef<{ deck: "A" | "B"; lastX: number; time: number } | null>(null);

  // Master Limiter / Clip Guard, Recording Gain & FX Sampler
  const [clipGuard, setClipGuard] = useState(true);
  const [recGain, setRecGain] = useState(1.0);
  const [isClipping, setIsClipping] = useState(false);
  const [samplerVol, setSamplerVol] = useState(0.75);
  const [activePad, setActivePad] = useState<SamplerPadId | null>(null);

  // Auto-Mix state
  const [autoMixDuration, setAutoMixDuration] = useState<number>(8);
  const [autoMixingDir, setAutoMixingDir] = useState<"AtoB" | "BtoA" | null>(null);
  const [autoMixProgress, setAutoMixProgress] = useState(0);
  const autoMixRafRef = useRef<number | null>(null);

  // Live Mix Recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [recordedMix, setRecordedMix] = useState<{
    url: string;
    blob: Blob;
    filename: string;
    sizeMb: string;
  } | null>(null);
  const [convertingRecMp3, setConvertingRecMp3] = useState(false);

  const [showShortcuts, setShowShortcuts] = useState(false);
  const [deckError, setDeckError] = useState<string | null>(null);

  const baseBpmA = tapBpmA ?? analysisA?.bpm ?? deckATrack?.bpm ?? 126;
  const baseBpmB = tapBpmB ?? analysisB?.bpm ?? deckBTrack?.bpm ?? 126;
  const effectiveBpmA = baseBpmA * rateA;
  const effectiveBpmB = baseBpmB * rateB;
  const cuesA = deckATrack ? hotCuesMap[deckATrack.id] ?? [] : [];
  const cuesB = deckBTrack ? hotCuesMap[deckBTrack.id] ?? [] : [];

  const ensureContextAndMaster = useCallback(() => {
    if (!ctxRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctxRef.current = new AudioCtx();
    }
    const ctx = ctxRef.current;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    if (!masterBusRef.current) {
      const master = ctx.createGain();
      master.gain.value = 1;

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = clipGuard ? -1.5 : 0;
      limiter.knee.value = 0;
      limiter.ratio.value = clipGuard ? 20 : 1;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.08;

      const mAnalyser = ctx.createAnalyser();
      mAnalyser.fftSize = 256;
      mAnalyser.smoothingTimeConstant = 0.72;

      const rGain = ctx.createGain();
      rGain.gain.value = recGain;
      const recDest = ctx.createMediaStreamDestination();

      master.connect(limiter);
      limiter.connect(mAnalyser);
      mAnalyser.connect(ctx.destination);
      mAnalyser.connect(rGain);
      rGain.connect(recDest);

      masterBusRef.current = master;
      masterLimiterRef.current = limiter;
      recGainRef.current = rGain;
      recDestRef.current = recDest;
      setMasterAnalyser(mAnalyser);
    }
    return ctx;
  }, [clipGuard, recGain]);

  const ensureGraph = useCallback(
    (deck: "A" | "B"): DeckNodeGraph | null => {
      const audioEl = deck === "A" ? audioARef.current : audioBRef.current;
      if (!audioEl) return null;
      const ctx = ensureContextAndMaster();
      const ref = deck === "A" ? nodeARef : nodeBRef;
      if (ref.current) return ref.current;

      const source = ctx.createMediaElementSource(audioEl);
      const trim = ctx.createGain();
      trim.gain.value = deck === "A" ? trimA : trimB;

      const low = ctx.createBiquadFilter();
      low.type = "lowshelf";
      low.frequency.value = 250;

      const mid = ctx.createBiquadFilter();
      mid.type = "peaking";
      mid.frequency.value = 1000;
      mid.Q.value = 1.1;

      const high = ctx.createBiquadFilter();
      high.type = "highshelf";
      high.frequency.value = 4000;

      const sweep = ctx.createBiquadFilter();
      sweep.type = "lowpass";
      sweep.frequency.value = 20000;
      sweep.Q.value = 0.0001;

      const fx = createDeckFxNodes(ctx);

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.8;

      const gain = ctx.createGain();

      source.connect(trim);
      trim.connect(low);
      low.connect(mid);
      mid.connect(high);
      high.connect(sweep);
      sweep.connect(fx.input);
      fx.output.connect(analyser);
      analyser.connect(gain);
      if (masterBusRef.current) {
        gain.connect(masterBusRef.current);
      } else {
        gain.connect(ctx.destination);
      }

      ref.current = { audio: audioEl, source, trim, low, mid, high, sweep, fx, analyser, gain };
      if (deck === "A") {
        setAnalyserA(analyser);
        applyEqNodes(ref.current, ctx, eqA, eqKillA);
        applySweepFilter(sweep, ctx, filterA, filterEnabledA, 5.2);
        applyDeckFx(fx, ctx, fxA, effectiveBpmA);
      } else {
        setAnalyserB(analyser);
        applyEqNodes(ref.current, ctx, eqB, eqKillB);
        applySweepFilter(sweep, ctx, filterB, filterEnabledB, 5.2);
        applyDeckFx(fx, ctx, fxB, effectiveBpmB);
      }
      return ref.current;
    },
    [
      ensureContextAndMaster,
      eqA,
      eqB,
      eqKillA,
      eqKillB,
      filterA,
      filterB,
      filterEnabledA,
      filterEnabledB,
      fxA,
      fxB,
      effectiveBpmA,
      effectiveBpmB,
      trimA,
      trimB,
    ]
  );

  // Apply crossfader gains using selected curve
  useEffect(() => {
    const [gainA, gainB] = computeCrossfaderGains(crossfader, curve);
    if (nodeARef.current && ctxRef.current) {
      nodeARef.current.gain.gain.setTargetAtTime(gainA, ctxRef.current.currentTime, 0.015);
    }
    if (nodeBRef.current && ctxRef.current) {
      nodeBRef.current.gain.gain.setTargetAtTime(gainB, ctxRef.current.currentTime, 0.015);
    }
  }, [crossfader, curve, playingA, playingB]);

  // Trim / Gain
  useEffect(() => {
    if (nodeARef.current && ctxRef.current) {
      nodeARef.current.trim.gain.setTargetAtTime(trimA, ctxRef.current.currentTime, 0.02);
    }
  }, [trimA]);
  useEffect(() => {
    if (nodeBRef.current && ctxRef.current) {
      nodeBRef.current.trim.gain.setTargetAtTime(trimB, ctxRef.current.currentTime, 0.02);
    }
  }, [trimB]);

  // Apply EQ, Filters & FX
  useEffect(() => {
    applyEqNodes(nodeARef.current, ctxRef.current, eqA, eqKillA);
  }, [eqA, eqKillA]);
  useEffect(() => {
    applyEqNodes(nodeBRef.current, ctxRef.current, eqB, eqKillB);
  }, [eqB, eqKillB]);
  useEffect(() => {
    applySweepFilter(nodeARef.current?.sweep ?? null, ctxRef.current, filterA, filterEnabledA, 5.2);
  }, [filterA, filterEnabledA]);
  useEffect(() => {
    applySweepFilter(nodeBRef.current?.sweep ?? null, ctxRef.current, filterB, filterEnabledB, 5.2);
  }, [filterB, filterEnabledB]);
  useEffect(() => {
    applyDeckFx(nodeARef.current?.fx ?? null, ctxRef.current, fxA, effectiveBpmA);
  }, [fxA, effectiveBpmA]);
  useEffect(() => {
    applyDeckFx(nodeBRef.current?.fx ?? null, ctxRef.current, fxB, effectiveBpmB);
  }, [fxB, effectiveBpmB]);

  // Master Limiter (Clip Guard) & Recording Gain live updates
  useEffect(() => {
    const lim = masterLimiterRef.current;
    const ctx = ctxRef.current;
    if (lim && ctx) {
      lim.threshold.setTargetAtTime(clipGuard ? -1.5 : 0, ctx.currentTime, 0.02);
      lim.ratio.setTargetAtTime(clipGuard ? 20 : 1, ctx.currentTime, 0.02);
    }
  }, [clipGuard]);

  useEffect(() => {
    if (recGainRef.current && ctxRef.current) {
      recGainRef.current.gain.setTargetAtTime(recGain, ctxRef.current.currentTime, 0.02);
    }
  }, [recGain]);

  // Master peak clip detector
  useEffect(() => {
    if (!masterAnalyser || (!playingA && !playingB)) {
      setIsClipping(false);
      return;
    }
    const buf = new Float32Array(masterAnalyser.fftSize);
    let raf = 0;
    const check = () => {
      masterAnalyser.getFloatTimeDomainData(buf);
      let peak = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = Math.abs(buf[i]);
        if (v > peak) peak = v;
      }
      setIsClipping(peak >= 0.96);
      raf = window.requestAnimationFrame(check);
    };
    raf = window.requestAnimationFrame(check);
    return () => window.cancelAnimationFrame(raf);
  }, [masterAnalyser, playingA, playingB]);

  // Playback rates, Key Lock (Master Tempo) & momentary nudge
  useEffect(() => {
    const audio = audioARef.current;
    if (!audio) return;
    applyPreservesPitch(audio, keyLockA);
    audio.playbackRate = Math.max(0.5, Math.min(2, rateA + nudgeA));
  }, [rateA, nudgeA, keyLockA, deckATrack?.id]);
  useEffect(() => {
    const audio = audioBRef.current;
    if (!audio) return;
    applyPreservesPitch(audio, keyLockB);
    audio.playbackRate = Math.max(0.5, Math.min(2, rateB + nudgeB));
  }, [rateB, nudgeB, keyLockB, deckBTrack?.id]);

  // Reset & analyze beatgrid on track swap
  useEffect(() => {
    setPlayingA(false);
    setTimeA(0);
    setLoopA(null);
    setTapBpmA(null);
    setDurA(deckATrack?.durationSec ?? 0);
    if (audioARef.current) {
      audioARef.current.pause();
      audioARef.current.currentTime = 0;
    }
    let active = true;
    if (deckATrack) {
      analyzeTrackAudio(deckATrack.audioUrl, deckATrack.id, deckATrack.bpm, deckATrack.durationSec).then(
        (res) => {
          if (active) setAnalysisA(res);
        }
      );
    } else {
      setAnalysisA(null);
    }
    return () => {
      active = false;
    };
  }, [deckATrack?.id]);

  useEffect(() => {
    setPlayingB(false);
    setTimeB(0);
    setLoopB(null);
    setTapBpmB(null);
    setDurB(deckBTrack?.durationSec ?? 0);
    if (audioBRef.current) {
      audioBRef.current.pause();
      audioBRef.current.currentTime = 0;
    }
    let active = true;
    if (deckBTrack) {
      analyzeTrackAudio(deckBTrack.audioUrl, deckBTrack.id, deckBTrack.bpm, deckBTrack.durationSec).then(
        (res) => {
          if (active) setAnalysisB(res);
        }
      );
    } else {
      setAnalysisB(null);
    }
    return () => {
      active = false;
    };
  }, [deckBTrack?.id]);

  // Recording timer
  useEffect(() => {
    if (!isRecording) return;
    const t = window.setInterval(() => setRecSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [isRecording]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (autoMixRafRef.current) window.cancelAnimationFrame(autoMixRafRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
      audioARef.current?.pause();
      audioBRef.current?.pause();
      ctxRef.current?.close().catch(() => {});
    };
  }, []);

  const toggleDeck = useCallback(
    async (deck: "A" | "B") => {
      setDeckError(null);
      const track = deck === "A" ? deckATrack : deckBTrack;
      const audio = deck === "A" ? audioARef.current : audioBRef.current;
      const isPlaying = deck === "A" ? playingA : playingB;
      if (!track?.audioUrl || !audio) return;

      if (isPlaying) {
        audio.pause();
        deck === "A" ? setPlayingA(false) : setPlayingB(false);
        return;
      }

      onPauseGlobalPlayer();
      const graph = ensureGraph(deck);
      if (graph && ctxRef.current) {
        const [gainA, gainB] = computeCrossfaderGains(crossfader, curve);
        graph.gain.gain.setValueAtTime(deck === "A" ? gainA : gainB, ctxRef.current.currentTime);
      }

      try {
        await audio.play();
        deck === "A" ? setPlayingA(true) : setPlayingB(true);
      } catch (err: any) {
        setDeckError(err?.message || `Unable to play Deck ${deck}.`);
      }
    },
    [crossfader, curve, deckATrack, deckBTrack, ensureGraph, onPauseGlobalPlayer, playingA, playingB]
  );

  const resetDeck = useCallback((deck: "A" | "B") => {
    const audio = deck === "A" ? audioARef.current : audioBRef.current;
    if (audio) {
      audio.currentTime = 0;
      deck === "A" ? setTimeA(0) : setTimeB(0);
    }
  }, []);

  const seekDeck = useCallback((deck: "A" | "B", sec: number) => {
    const audio = deck === "A" ? audioARef.current : audioBRef.current;
    const dur = deck === "A" ? durA : durB;
    const clamped = Math.max(0, Math.min(dur || sec, sec));
    if (audio) audio.currentTime = clamped;
    deck === "A" ? setTimeA(clamped) : setTimeB(clamped);
  }, [durA, durB]);

  const handleSyncDeck = useCallback(
    (deck: "A" | "B") => {
      if (deck === "A") {
        const ratio = Math.max(0.85, Math.min(1.15, effectiveBpmB / Math.max(40, baseBpmA)));
        setRateA(ratio);
        if (analysisA && analysisB && audioARef.current) {
          const curA = audioARef.current.currentTime;
          const curB = audioBRef.current?.currentTime ?? timeB;
          const aligned = computePhaseAlignedTime(
            curA,
            baseBpmA,
            analysisA.firstBeatSec,
            curB,
            baseBpmB,
            analysisB.firstBeatSec,
            durA
          );
          audioARef.current.currentTime = aligned;
          setTimeA(aligned);
        }
      } else {
        const ratio = Math.max(0.85, Math.min(1.15, effectiveBpmA / Math.max(40, baseBpmB)));
        setRateB(ratio);
        if (analysisA && analysisB && audioBRef.current) {
          const curB = audioBRef.current.currentTime;
          const curA = audioARef.current?.currentTime ?? timeA;
          const aligned = computePhaseAlignedTime(
            curB,
            baseBpmB,
            analysisB.firstBeatSec,
            curA,
            baseBpmA,
            analysisA.firstBeatSec,
            durB
          );
          audioBRef.current.currentTime = aligned;
          setTimeB(aligned);
        }
      }
    },
    [analysisA, analysisB, baseBpmA, baseBpmB, durA, durB, effectiveBpmA, effectiveBpmB, timeA, timeB]
  );

  const handleTapTempo = (deck: "A" | "B") => {
    const now = performance.now();
    const ref = deck === "A" ? tapTimesARef : tapTimesBRef;
    const prev = ref.current;
    if (prev.length > 0 && now - prev[prev.length - 1] > 2200) {
      ref.current = [now];
      return;
    }
    const next = [...prev, now].slice(-6);
    ref.current = next;
    if (next.length >= 2) {
      const intervals: number[] = [];
      for (let i = 1; i < next.length; i++) intervals.push(next[i] - next[i - 1]);
      const avgMs = intervals.reduce((a, b) => a + b, 0) / intervals.length;
      const bpm = Math.round(Math.max(60, Math.min(190, 60000 / avgMs)) * 10) / 10;
      if (deck === "A") {
        setTapBpmA(bpm);
        setRateA(1);
      } else {
        setTapBpmB(bpm);
        setRateB(1);
      }
    }
  };

  const handleHotCueClick = useCallback(
    (deck: "A" | "B", slot: number) => {
      const track = deck === "A" ? deckATrack : deckBTrack;
      if (!track) return;
      const existing = (hotCuesMap[track.id] ?? []).find((c) => c.slot === slot);
      if (existing) {
        seekDeck(deck, existing.timeSec);
      } else {
        const nowTime = deck === "A" ? timeA : timeB;
        const nextCues = [...(hotCuesMap[track.id] ?? []).filter((c) => c.slot !== slot), { slot, timeSec: nowTime }].sort(
          (a, b) => a.slot - b.slot
        );
        onUpdateHotCues(track.id, nextCues);
      }
    },
    [deckATrack, deckBTrack, hotCuesMap, onUpdateHotCues, seekDeck, timeA, timeB]
  );

  const handleHotCueClear = useCallback(
    (deck: "A" | "B", slot: number) => {
      const track = deck === "A" ? deckATrack : deckBTrack;
      if (!track) return;
      const nextCues = (hotCuesMap[track.id] ?? []).filter((c) => c.slot !== slot);
      onUpdateHotCues(track.id, nextCues);
    },
    [deckATrack, deckBTrack, hotCuesMap, onUpdateHotCues]
  );

  const triggerBeatLoop = (deck: "A" | "B", bars: number) => {
    const curLoop = deck === "A" ? loopA : loopB;
    const setLoop = deck === "A" ? setLoopA : setLoopB;
    if (curLoop && curLoop.active && curLoop.bars === bars) {
      setLoop({ ...curLoop, active: false });
      return;
    }
    const nowTime = deck === "A" ? timeA : timeB;
    const bpm = deck === "A" ? effectiveBpmA : effectiveBpmB;
    const dur = deck === "A" ? durA : durB;
    const loopSec = (bars * 4 * 60) / Math.max(40, bpm);
    const end = dur > 0 ? Math.min(dur, nowTime + loopSec) : nowTime + loopSec;
    setLoop({ start: nowTime, end, bars, active: true });
  };

  const startLoopRoll = (deck: "A" | "B", beats: number, label: string) => {
    const nowTime = deck === "A" ? timeA : timeB;
    const bpm = deck === "A" ? effectiveBpmA : effectiveBpmB;
    const dur = deck === "A" ? durA : durB;
    const len = Math.max(0.08, (beats * 60) / Math.max(40, bpm));
    const end = dur > 0 ? Math.min(dur, nowTime + len) : nowTime + len;
    const payload = { start: nowTime, end, label, startedAt: performance.now(), originTime: nowTime };
    if (deck === "A") setRollA(payload);
    else setRollB(payload);
  };

  const stopLoopRoll = (deck: "A" | "B") => {
    const roll = deck === "A" ? rollA : rollB;
    const slip = deck === "A" ? slipA : slipB;
    const audio = deck === "A" ? audioARef.current : audioBRef.current;
    const rate = deck === "A" ? rateA : rateB;
    const dur = deck === "A" ? durA : durB;
    if (deck === "A") setRollA(null);
    else setRollB(null);
    if (roll && slip && audio) {
      const elapsedSec = ((performance.now() - roll.startedAt) / 1000) * rate;
      const target = Math.max(0, Math.min(dur || 99999, roll.originTime + elapsedSec));
      audio.currentTime = target;
      if (deck === "A") setTimeA(target);
      else setTimeB(target);
    }
  };

  const handleFireSampler = useCallback(
    (padId: SamplerPadId) => {
      const ctx = ensureContextAndMaster();
      const dest = masterBusRef.current ?? ctx.destination;
      triggerSamplerPad(ctx, dest, padId, samplerVol);
      setActivePad(padId);
      window.setTimeout(() => setActivePad((c) => (c === padId ? null : c)), 180);
    },
    [ensureContextAndMaster, samplerVol]
  );

  // Auto-Mix automated transition with bass swap
  const cancelAutoMix = useCallback(() => {
    if (autoMixRafRef.current) {
      window.cancelAnimationFrame(autoMixRafRef.current);
      autoMixRafRef.current = null;
    }
    setAutoMixingDir(null);
    setAutoMixProgress(0);
  }, []);

  const startAutoMix = async (dir: "AtoB" | "BtoA") => {
    cancelAutoMix();
    const incoming = dir === "AtoB" ? "B" : "A";
    const incomingTrack = incoming === "A" ? deckATrack : deckBTrack;
    const incomingAudio = incoming === "A" ? audioARef.current : audioBRef.current;
    if (!incomingTrack?.audioUrl || !incomingAudio) return;

    onPauseGlobalPlayer();
    ensureGraph(dir === "AtoB" ? "A" : "B");
    ensureGraph(incoming);

    // Start incoming deck muted low EQ for smooth bass swap
    if (incoming === "B") {
      setEqB((prev) => ({ ...prev, low: -12 }));
      if (!playingB) {
        try {
          await incomingAudio.play();
          setPlayingB(true);
        } catch (err: any) {
          setDeckError(err?.message || "Could not start Deck B for Auto-Mix.");
          return;
        }
      }
    } else {
      setEqA((prev) => ({ ...prev, low: -12 }));
      if (!playingA) {
        try {
          await incomingAudio.play();
          setPlayingA(true);
        } catch (err: any) {
          setDeckError(err?.message || "Could not start Deck A for Auto-Mix.");
          return;
        }
      }
    }

    const startTime = performance.now();
    const startCf = dir === "AtoB" ? 0 : 1;
    const targetCf = dir === "AtoB" ? 1 : 0;
    const durationMs = Math.max(2000, autoMixDuration * 1000);
    setAutoMixingDir(dir);

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      setCrossfader(startCf + (targetCf - startCf) * eased);
      setAutoMixProgress(Math.round(t * 100));

      // Bass swap smoothly around midpoint (35%–65%)
      const swapT = Math.max(0, Math.min(1, (t - 0.35) / 0.3));
      if (dir === "AtoB") {
        setEqA((prev) => ({ ...prev, low: -12 * swapT }));
        setEqB((prev) => ({ ...prev, low: -12 * (1 - swapT) }));
      } else {
        setEqB((prev) => ({ ...prev, low: -12 * swapT }));
        setEqA((prev) => ({ ...prev, low: -12 * (1 - swapT) }));
      }

      if (t < 1) {
        autoMixRafRef.current = window.requestAnimationFrame(step);
      } else {
        autoMixRafRef.current = null;
        setAutoMixingDir(null);
        setAutoMixProgress(0);
        // Restore outgoing EQ back to 0 dB after fading out
        if (dir === "AtoB") {
          audioARef.current?.pause();
          setPlayingA(false);
          setEqA((prev) => ({ ...prev, low: 0 }));
          setEqB((prev) => ({ ...prev, low: 0 }));
        } else {
          audioBRef.current?.pause();
          setPlayingB(false);
          setEqB((prev) => ({ ...prev, low: 0 }));
          setEqA((prev) => ({ ...prev, low: 0 }));
        }
      }
    };

    autoMixRafRef.current = window.requestAnimationFrame(step);
  };

  // Live Mix Recording
  const startRecording = () => {
    setDeckError(null);
    ensureContextAndMaster();
    ensureGraph("A");
    ensureGraph("B");
    const recDest = recDestRef.current;
    if (!recDest) {
      setDeckError("Audio recorder could not initialize.");
      return;
    }
    if (recordedMix) {
      URL.revokeObjectURL(recordedMix.url);
      setRecordedMix(null);
    }

    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/ogg;codecs=opus",
      "audio/mp4",
    ];
    const mimeType = candidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || "";

    try {
      const recorder = mimeType
        ? new MediaRecorder(recDest.stream, { mimeType, audioBitsPerSecond: 192000 })
        : new MediaRecorder(recDest.stream);
      recChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) recChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const finalType = recorder.mimeType || "audio/webm";
        const ext = finalType.includes("mp4") ? "m4a" : finalType.includes("ogg") ? "ogg" : "webm";
        const blob = new Blob(recChunksRef.current, { type: finalType });
        const url = URL.createObjectURL(blob);
        const ts = new Date().toISOString().slice(11, 19).replace(/:/g, "-");
        setRecordedMix({
          url,
          blob,
          filename: `flow-studio-live-mix-${ts}.${ext}`,
          sizeMb: (blob.size / (1024 * 1024)).toFixed(1),
        });
      };
      recorder.start(500);
      mediaRecorderRef.current = recorder;
      setRecSeconds(0);
      setIsRecording(true);
    } catch (err: any) {
      setDeckError(err?.message || "MediaRecorder is not supported in this browser.");
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const handleDownloadRecordingAsMp3 = async () => {
    if (!recordedMix || convertingRecMp3) return;
    setConvertingRecMp3(true);
    setDeckError(null);
    try {
      const mixTitle = `${deckATrack?.title || "Deck A"} x ${deckBTrack?.title || "Deck B"}`;
      const res = await fetch("/api/export/recording-mp3", {
        method: "POST",
        headers: {
          "Content-Type": recordedMix.blob.type || "audio/webm",
          "X-Mix-Title": mixTitle,
          "X-Normalize-Lufs": "1",
        },
        body: recordedMix.blob,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || "MP3 conversion failed.");
      }
      const mp3Blob = await res.blob();
      const url = URL.createObjectURL(mp3Blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = recordedMix.filename.replace(/\.(webm|ogg|m4a)$/i, "-320kbps.mp3");
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err: any) {
      setDeckError(err?.message || "Failed to convert live mix to MP3.");
    } finally {
      setConvertingRecMp3(false);
    }
  };

  // Booth Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const k = e.key.toLowerCase();
      if (k === "q") {
        e.preventDefault();
        toggleDeck("A");
      } else if (k === "p") {
        e.preventDefault();
        toggleDeck("B");
      } else if (k === "w") {
        e.preventDefault();
        resetDeck("A");
      } else if (k === "o") {
        e.preventDefault();
        resetDeck("B");
      } else if (k === "a") {
        setEqKillA((prev) => ({ ...prev, low: !prev.low }));
      } else if (k === "s") {
        setEqKillA((prev) => ({ ...prev, mid: !prev.mid }));
      } else if (k === "d") {
        setEqKillA((prev) => ({ ...prev, high: !prev.high }));
      } else if (k === "j") {
        setEqKillB((prev) => ({ ...prev, low: !prev.low }));
      } else if (k === "k") {
        setEqKillB((prev) => ({ ...prev, mid: !prev.mid }));
      } else if (k === "l") {
        setEqKillB((prev) => ({ ...prev, high: !prev.high }));
      } else if (["1", "2", "3", "4"].includes(k)) {
        const slot = Number(k);
        if (e.shiftKey) handleHotCueClick("B", slot);
        else handleHotCueClick("A", slot);
      } else if (e.key === "ArrowLeft") {
        setCrossfader((v) => Math.max(0, Number((v - 0.05).toFixed(2))));
      } else if (e.key === "ArrowRight") {
        setCrossfader((v) => Math.min(1, Number((v + 0.05).toFixed(2))));
      } else if (k === "z") {
        handleFireSampler("airhorn");
      } else if (k === "x") {
        handleFireSampler("riser");
      } else if (k === "c") {
        handleFireSampler("subdrop");
      } else if (k === "v") {
        handleFireSampler("clap");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleFireSampler, handleHotCueClick, resetDeck, toggleDeck]);

  const harmonicPair = getHarmonicMatch(deckATrack?.musicalKey, deckBTrack?.musicalKey);
  const [gainAVal, gainBVal] = computeCrossfaderGains(crossfader, curve);

  const renderDeck = (deck: "A" | "B") => {
    const isA = deck === "A";
    const track = isA ? deckATrack : deckBTrack;
    const onSelect = isA ? onSelectDeckA : onSelectDeckB;
    const playing = isA ? playingA : playingB;
    const time = isA ? timeA : timeB;
    const dur = isA ? durA : durB;
    const rate = isA ? rateA : rateB;
    const setRate = isA ? setRateA : setRateB;
    const setNudge = isA ? setNudgeA : setNudgeB;
    const trim = isA ? trimA : trimB;
    const setTrim = isA ? setTrimA : setTrimB;
    const eq = isA ? eqA : eqB;
    const setEq = isA ? setEqA : setEqB;
    const eqKill = isA ? eqKillA : eqKillB;
    const setEqKill = isA ? setEqKillA : setEqKillB;
    const filter = isA ? filterA : filterB;
    const setFilter = isA ? setFilterA : setFilterB;
    const filterEnabled = isA ? filterEnabledA : filterEnabledB;
    const setFilterEnabled = isA ? setFilterEnabledA : setFilterEnabledB;
    const fx = isA ? fxA : fxB;
    const setFx = isA ? setFxA : setFxB;
    const effectiveBpm = isA ? effectiveBpmA : effectiveBpmB;
    const otherTrack = isA ? deckBTrack : deckATrack;
    const cues = isA ? cuesA : cuesB;
    const loop = isA ? loopA : loopB;
    const setLoop = isA ? setLoopA : setLoopB;
    const analyser = isA ? analyserA : analyserB;
    const accent = isA ? "zinc" : "amber";
    const accentText = isA ? "text-zinc-200" : "text-amber-400";
    const activeBtn = isA
      ? "bg-zinc-100 text-zinc-950 border-zinc-100"
      : "bg-amber-500 text-zinc-950 border-amber-500";

    return (
      <section className="rounded-xl border border-white/[0.08] bg-[#131317] p-5 flex flex-col gap-4">
        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          <div className={`text-xs font-mono font-semibold ${accentText}`}>Deck {deck}</div>
          <div className="flex items-center gap-2 text-xs font-mono text-zinc-400 tabular-nums">
            <span className="text-zinc-100">{effectiveBpm.toFixed(1)} BPM</span>
            {track?.musicalKey && (
              <>
                <span aria-hidden="true">·</span>
                <span>{track.musicalKey}</span>
                <HarmonicBadge
                  trackKey={track.musicalKey}
                  referenceKey={otherTrack?.musicalKey}
                  showRelation={Boolean(otherTrack?.musicalKey)}
                />
              </>
            )}
          </div>
        </div>

        {/* Track Picker */}
        <select
          value={track?.id ?? ""}
          onChange={(e) => {
            const found = tracks.find((t) => t.id === e.target.value);
            if (found) onSelect(found);
          }}
          className="w-full rounded-lg border border-white/10 bg-[#0b0b0d] px-3 py-2 text-sm text-zinc-100 focus:border-zinc-400 focus:outline-none"
        >
          {tracks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title} ({t.bpm ? `${t.bpm} BPM · ` : ""}{t.duration})
            </option>
          ))}
        </select>

        {/* Interactive Jog / Scrub Platter + Transport + VU */}
        <div className="flex items-center gap-4">
          <div
            role="slider"
            tabIndex={0}
            aria-label={`Deck ${deck} jog scrub wheel`}
            aria-valuemin={0}
            aria-valuemax={Math.round(dur || 1)}
            aria-valuenow={Math.round(time)}
            title="Drag left or right to scrub fast"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              jogDragRef.current = { deck, lastX: e.clientX, time };
            }}
            onPointerMove={(e) => {
              const st = jogDragRef.current;
              if (!st || st.deck !== deck) return;
              const dx = e.clientX - st.lastX;
              st.lastX = e.clientX;
              st.time = Math.max(0, Math.min(dur || 99999, st.time + dx * 0.14));
              seekDeck(deck, st.time);
            }}
            onPointerUp={() => {
              jogDragRef.current = null;
            }}
            onPointerCancel={() => {
              jogDragRef.current = null;
            }}
            className="relative w-20 h-20 shrink-0 cursor-grab active:cursor-grabbing select-none touch-none"
          >
            <div
              className={`w-20 h-20 rounded-full overflow-hidden border-2 ${
                isA ? "border-white/20 hover:border-zinc-300" : "border-amber-500/40 hover:border-amber-400"
              } bg-zinc-900 ${playing ? "animate-vinyl" : ""} pointer-events-none`}
            >
              <Artwork
                src={track?.imageUrl}
                alt={track?.title || `Deck ${deck} cover`}
                className="w-20 h-20"
                rounded="rounded-full"
              />
            </div>
            <div
              className={`absolute inset-0 m-auto w-4 h-4 rounded-full bg-[#0b0b0d] border pointer-events-none ${
                isA ? "border-white/20" : "border-amber-500/40"
              }`}
            />
          </div>

          <div className="min-w-0 flex-1 space-y-2">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100 truncate">
                {track?.title || "Select a track"}
              </h2>
              <p className="text-xs text-zinc-400 truncate">
                {track?.genre} · {track?.artist}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => toggleDeck(deck)}
                disabled={!track?.audioUrl}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  isA ? "bg-zinc-100 text-zinc-950 hover:bg-white" : "bg-amber-500 text-zinc-950 hover:bg-amber-400"
                }`}
              >
                {playing ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                {playing ? "Pause" : "Play"}
              </button>
              <button
                onClick={() => resetDeck(deck)}
                className="px-2.5 py-1.5 rounded-lg border border-white/10 text-zinc-300 hover:bg-white/5 transition-colors text-xs flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Cue
              </button>
              <button
                onClick={() => handleSyncDeck(deck)}
                title={`Beat + Phase Sync to Deck ${isA ? "B" : "A"}`}
                className="px-2.5 py-1.5 rounded-lg border border-white/15 text-zinc-200 hover:bg-white/10 transition-colors text-xs font-mono whitespace-nowrap shrink-0"
              >
                Phase Sync
              </button>
              <button
                type="button"
                onClick={() => handleTapTempo(deck)}
                title="Tap 4+ times to set BPM manually"
                className="px-2.5 py-1.5 rounded-lg border border-white/10 text-zinc-400 hover:text-zinc-100 hover:bg-white/5 transition-colors text-xs font-mono whitespace-nowrap shrink-0"
              >
                Tap
              </button>
            </div>
          </div>

          <VuMeter analyser={analyser} isPlaying={playing} accent={accent} orientation="vertical" />
        </div>

        {/* Real Interactive Waveform */}
        <div className="space-y-1">
          <WaveformView
            trackId={track?.id}
            audioUrl={track?.audioUrl}
            currentTime={time}
            duration={dur}
            bpm={track?.bpm}
            hotCues={cues}
            loopStart={loop?.start ?? null}
            loopEnd={loop?.end ?? null}
            loopActive={Boolean(loop?.active)}
            accent={accent}
            onSeek={(sec) => seekDeck(deck, sec)}
          />
          <div className="flex justify-between text-[11px] font-mono text-zinc-500 tabular-nums">
            <span>{formatClock(time)}</span>
            <span>-{formatClock(Math.max(0, dur - time))}</span>
          </div>
        </div>

        {/* Hot Cues (1–4) & Beat Loops */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-white/[0.06]">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-zinc-500">
              <span>Hot Cues</span>
              <span className="text-[10px]">Right-click clears</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {[1, 2, 3, 4].map((slot) => {
                const cue = cues.find((c) => c.slot === slot);
                return (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => handleHotCueClick(deck, slot)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      handleHotCueClear(deck, slot);
                    }}
                    title={cue ? `Jump to ${formatClock(cue.timeSec)} (right-click to clear)` : `Set Hot Cue ${slot}`}
                    className={`py-1.5 rounded-md border text-[11px] font-mono tabular-nums transition-colors ${
                      cue
                        ? activeBtn
                        : "border-white/10 bg-[#0b0b0d] text-zinc-400 hover:border-white/25 hover:text-zinc-200"
                    }`}
                  >
                    {cue ? formatClock(cue.timeSec) : slot}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-zinc-500">
              <span>Beat Loop</span>
              {loop && (
                <button
                  type="button"
                  onClick={() => setLoop(loop.active ? { ...loop, active: false } : { ...loop, active: true })}
                  className={`text-[10px] font-mono flex items-center gap-1 ${
                    loop.active ? "text-emerald-400 hover:text-emerald-300" : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Repeat className="w-3 h-3" />
                  {loop.active ? "Exit" : "Reloop"}
                </button>
              )}
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {LOOP_BARS.map((bars) => {
                const active = Boolean(loop?.active && loop.bars === bars);
                return (
                  <button
                    key={bars}
                    type="button"
                    onClick={() => triggerBeatLoop(deck, bars)}
                    className={`py-1.5 rounded-md border text-[11px] font-mono transition-colors ${
                      active
                        ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-300"
                        : "border-white/10 bg-[#0b0b0d] text-zinc-400 hover:border-white/25 hover:text-zinc-200"
                    }`}
                  >
                    {bars}b
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Slip Mode + Momentary Loop Roll */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
          <button
            type="button"
            onClick={() => (isA ? setSlipA((v) => !v) : setSlipB((v) => !v))}
            className={`px-2.5 py-1 rounded-md border text-[11px] font-mono transition-colors ${
              (isA ? slipA : slipB)
                ? "border-amber-400 bg-amber-500/20 text-amber-200"
                : "border-white/10 bg-[#0b0b0d] text-zinc-400 hover:text-zinc-200"
            }`}
          >
            {t("slipMode")}: {(isA ? slipA : slipB) ? "ON" : "OFF"}
          </button>

          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-mono text-zinc-500">{t("loopRoll")}</span>
            {ROLL_FRACTIONS.map((rf) => {
              const active = (isA ? rollA : rollB)?.label === rf.label;
              return (
                <button
                  key={rf.label}
                  type="button"
                  onPointerDown={() => startLoopRoll(deck, rf.beats, rf.label)}
                  onPointerUp={() => stopLoopRoll(deck)}
                  onPointerLeave={() => {
                    if ((isA ? rollA : rollB)?.label === rf.label) stopLoopRoll(deck);
                  }}
                  onPointerCancel={() => stopLoopRoll(deck)}
                  className={`px-2 py-1 rounded border text-[10px] font-mono transition-colors select-none touch-none ${
                    active
                      ? activeBtn
                      : "border-white/10 bg-[#0b0b0d] text-zinc-300 hover:border-white/25"
                  }`}
                >
                  {rf.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 3-Band EQ + Pitch/Nudge + Trim */}
        <div className="pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <EqBandKnob
              label="Low"
              value={eq.low}
              killed={eqKill.low}
              onChange={(db) => setEq((prev) => ({ ...prev, low: db }))}
              onToggleKill={() => setEqKill((prev) => ({ ...prev, low: !prev.low }))}
              size="md"
              accent={accent}
            />
            <EqBandKnob
              label="Mid"
              value={eq.mid}
              killed={eqKill.mid}
              onChange={(db) => setEq((prev) => ({ ...prev, mid: db }))}
              onToggleKill={() => setEqKill((prev) => ({ ...prev, mid: !prev.mid }))}
              size="md"
              accent={accent}
            />
            <EqBandKnob
              label="High"
              value={eq.high}
              killed={eqKill.high}
              onChange={(db) => setEq((prev) => ({ ...prev, high: db }))}
              onToggleKill={() => setEqKill((prev) => ({ ...prev, high: !prev.high }))}
              size="md"
              accent={accent}
            />
          </div>

          <div className="flex-1 min-w-[150px] max-w-[210px] space-y-2.5">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-zinc-400 tabular-nums">
                <span>Pitch</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-pressed={isA ? keyLockA : keyLockB}
                    onClick={() => (isA ? setKeyLockA((v) => !v) : setKeyLockB((v) => !v))}
                    title={
                      (isA ? keyLockA : keyLockB)
                        ? "Key Lock (Master Tempo) ON — pitch stays constant when changing BPM"
                        : "Key Lock OFF — pitch shifts naturally with BPM like vinyl"
                    }
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-mono flex items-center gap-1 transition-colors whitespace-nowrap ${
                      (isA ? keyLockA : keyLockB)
                        ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                        : "border-white/10 bg-[#0b0b0d] text-zinc-500 hover:text-zinc-200 hover:border-white/25"
                    }`}
                  >
                    {(isA ? keyLockA : keyLockB) ? (
                      <Lock className="w-2.5 h-2.5" />
                    ) : (
                      <Unlock className="w-2.5 h-2.5" />
                    )}
                    MT
                  </button>
                  <span>{((rate - 1) * 100).toFixed(1)}%</span>
                </div>
              </div>
              <input
                type="range"
                min={0.85}
                max={1.15}
                step={0.002}
                value={rate}
                onDoubleClick={() => setRate(1)}
                onChange={(e) => setRate(Number(e.target.value))}
                className={`studio-slider w-full ${isA ? "" : "amber"}`}
              />
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onPointerDown={() => setNudge(-0.035)}
                onPointerUp={() => setNudge(0)}
                onPointerLeave={() => setNudge(0)}
                className="flex-1 py-1 rounded border border-white/10 bg-[#0b0b0d] text-[11px] font-mono text-zinc-300 hover:bg-white/10 active:bg-white/20"
              >
                - Nudge
              </button>
              <button
                type="button"
                onPointerDown={() => setNudge(0.035)}
                onPointerUp={() => setNudge(0)}
                onPointerLeave={() => setNudge(0)}
                className="flex-1 py-1 rounded border border-white/10 bg-[#0b0b0d] text-[11px] font-mono text-zinc-300 hover:bg-white/10 active:bg-white/20"
              >
                + Nudge
              </button>
            </div>
          </div>
        </div>

        {/* Filter + Trim Gain */}
        <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between gap-4">
          <FilterKnob
            value={filter}
            enabled={filterEnabled}
            onChange={(val) => {
              if (!filterEnabled && Math.abs(val) >= 2) setFilterEnabled(true);
              setFilter(val);
            }}
            onToggleEnabled={() => setFilterEnabled((v) => !v)}
            label="LPF / HPF"
            size="md"
            accent={accent}
          />
          <label className="flex-1 max-w-[140px] space-y-1">
            <div className="flex justify-between text-[11px] font-mono text-zinc-400 tabular-nums">
              <span>Trim Gain</span>
              <span>{Math.round(trim * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1.8}
              step={0.02}
              value={trim}
              onDoubleClick={() => setTrim(1)}
              onChange={(e) => setTrim(Number(e.target.value))}
              className={`studio-slider w-full ${isA ? "" : "amber"}`}
            />
          </label>
        </div>

        {/* FX Rack: BPM-Synced Echo + Reverb */}
        <div className="pt-3 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400">
              <span>Echo ({Math.round((fx.echoAmount / 0.75) * 100)}%)</span>
              <div className="inline-flex gap-1">
                {(["0.5", "0.75", "1"] as EchoDivision[]).map((div) => (
                  <button
                    key={div}
                    type="button"
                    onClick={() => setFx((prev) => ({ ...prev, echoDivision: div }))}
                    className={`px-1.5 py-0.5 rounded text-[10px] border transition-colors ${
                      fx.echoDivision === div
                        ? activeBtn
                        : "border-white/10 text-zinc-500 hover:text-zinc-200"
                    }`}
                  >
                    {div === "0.5" ? "1/2" : div === "0.75" ? "3/4" : "1b"}
                  </button>
                ))}
              </div>
            </div>
            <input
              type="range"
              min={0}
              max={0.75}
              step={0.01}
              value={fx.echoAmount}
              onDoubleClick={() => setFx((prev) => ({ ...prev, echoAmount: 0 }))}
              onChange={(e) => setFx((prev) => ({ ...prev, echoAmount: Number(e.target.value) }))}
              className={`studio-slider w-full ${isA ? "" : "amber"}`}
            />
          </div>

          <label className="space-y-1.5">
            <div className="flex justify-between text-[11px] font-mono text-zinc-400 tabular-nums">
              <span>Club Reverb</span>
              <span>{Math.round((fx.reverbAmount / 0.75) * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={0.75}
              step={0.01}
              value={fx.reverbAmount}
              onDoubleClick={() => setFx((prev) => ({ ...prev, reverbAmount: 0 }))}
              onChange={(e) => setFx((prev) => ({ ...prev, reverbAmount: Number(e.target.value) }))}
              className={`studio-slider w-full ${isA ? "" : "amber"}`}
            />
          </label>
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">{t("deckTitle")}</h1>
          <p className="mt-0.5 text-sm text-zinc-400">{t("deckSubtitle")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenHarmonicGuide}
            className="px-3 py-2 rounded-lg border border-white/10 text-xs text-zinc-300 hover:bg-white/5 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Compass className="w-3.5 h-3.5" />
            {t("harmonicGuide")}
          </button>

          <button
            type="button"
            onClick={() => setShowShortcuts((v) => !v)}
            className="px-3 py-2 rounded-lg border border-white/10 text-xs text-zinc-300 hover:bg-white/5 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Keyboard className="w-3.5 h-3.5" />
            {t("shortcuts")}
          </button>

          {!isRecording ? (
            <button
              type="button"
              onClick={startRecording}
              className="px-3.5 py-2 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 transition-colors text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Circle className="w-3 h-3 fill-rose-400 text-rose-400" />
              {t("recordMix")}
            </button>
          ) : (
            <button
              type="button"
              onClick={stopRecording}
              className="px-3.5 py-2 rounded-lg bg-rose-500 text-white hover:bg-rose-400 transition-colors text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Square className="w-3 h-3 fill-current" />
              {t("stopRec")} ({formatClock(recSeconds)})
            </button>
          )}
        </div>
      </div>

      {/* Recorded Mix Download Banner */}
      {recordedMix && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/[0.07] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-emerald-200">
            Live recording ready · <span className="font-mono">{recordedMix.filename}</span> ({recordedMix.sizeMb} MB)
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={convertingRecMp3}
              onClick={handleDownloadRecordingAsMp3}
              className="px-3 py-1.5 rounded-lg bg-amber-400 text-zinc-950 text-xs font-semibold hover:bg-amber-300 transition-colors disabled:opacity-50 flex items-center gap-1.5"
            >
              {convertingRecMp3 ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              {convertingRecMp3 ? "Mastering MP3..." : "Export MP3 320 kbps"}
            </button>
            <a
              href={recordedMix.url}
              download={recordedMix.filename}
              className="px-3 py-1.5 rounded-lg border border-emerald-400/40 text-emerald-200 text-xs font-medium hover:bg-emerald-500/10 transition-colors flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Raw Audio
            </a>
            <button
              type="button"
              onClick={() => {
                URL.revokeObjectURL(recordedMix.url);
                setRecordedMix(null);
              }}
              aria-label="Dismiss recorded mix"
              className="p-1 text-emerald-200/70 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Keyboard Shortcuts Reference */}
      {showShortcuts && (
        <div className="rounded-lg border border-white/10 bg-[#131317] px-4 py-3 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs text-zinc-400">
          <div><span className="font-mono text-zinc-200">Q / P</span> · Play Deck A / B</div>
          <div><span className="font-mono text-zinc-200">W / O</span> · Cue Deck A / B</div>
          <div><span className="font-mono text-zinc-200">1–4</span> · Hot Cues A (Shift: B)</div>
          <div><span className="font-mono text-zinc-200">A S D / J K L</span> · EQ Kill A / B</div>
          <div><span className="font-mono text-zinc-200">Z X C V</span> · FX Sampler</div>
        </div>
      )}

      {deckError && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {deckError}
        </div>
      )}

      {/* Real Audio Elements with Beat Loop Enforcement */}
      <audio
        ref={audioARef}
        src={deckATrack?.audioUrl ?? undefined}
        crossOrigin="anonymous"
        preload="metadata"
        onTimeUpdate={(e) => {
          const curT = e.currentTarget.currentTime;
          if (rollA && curT >= rollA.end) {
            e.currentTarget.currentTime = rollA.start;
            setTimeA(rollA.start);
          } else if (loopA?.active && curT >= loopA.end) {
            e.currentTarget.currentTime = loopA.start;
            setTimeA(loopA.start);
          } else {
            setTimeA(curT);
          }
        }}
        onLoadedMetadata={(e) => setDurA(e.currentTarget.duration || deckATrack?.durationSec || 0)}
        onEnded={() => setPlayingA(false)}
      />
      <audio
        ref={audioBRef}
        src={deckBTrack?.audioUrl ?? undefined}
        crossOrigin="anonymous"
        preload="metadata"
        onTimeUpdate={(e) => {
          const curT = e.currentTarget.currentTime;
          if (rollB && curT >= rollB.end) {
            e.currentTarget.currentTime = rollB.start;
            setTimeB(rollB.start);
          } else if (loopB?.active && curT >= loopB.end) {
            e.currentTarget.currentTime = loopB.start;
            setTimeB(loopB.start);
          } else {
            setTimeB(curT);
          }
        }}
        onLoadedMetadata={(e) => setDurB(e.currentTarget.duration || deckBTrack?.durationSec || 0)}
        onEnded={() => setPlayingB(false)}
      />

      {/* Stacked Parallel Beatmatch Grid */}
      <BeatmatchView
        analysisA={analysisA}
        analysisB={analysisB}
        timeA={timeA}
        timeB={timeB}
        rateA={rateA}
        rateB={rateB}
        titleA={deckATrack?.title || "Deck A"}
        titleB={deckBTrack?.title || "Deck B"}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
        {renderDeck("A")}
        {renderDeck("B")}
      </div>

      {/* Crossfader + Curve + Auto-Mix Console */}
      <section className="rounded-xl border border-white/[0.08] bg-[#131317] px-5 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono text-zinc-400">
          <span>Deck A ({Math.round(gainAVal * 100)}%)</span>

          <div className="flex flex-wrap items-center gap-3">
            {harmonicPair && (
              <span className="text-[11px] text-zinc-500" title={harmonicPair.description}>
                Harmony: <span className="text-zinc-200">{harmonicPair.shortLabel}</span>
              </span>
            )}
            <div className="inline-flex items-center p-0.5 rounded-md border border-white/10 bg-[#0b0b0d]">
              <button
                type="button"
                onClick={() => setCurve("smooth")}
                className={`px-2 py-0.5 text-[11px] rounded transition-colors ${
                  curve === "smooth" ? "bg-zinc-200 text-zinc-950 font-semibold" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Smooth
              </button>
              <button
                type="button"
                onClick={() => setCurve("cut")}
                className={`px-2 py-0.5 text-[11px] rounded transition-colors ${
                  curve === "cut" ? "bg-zinc-200 text-zinc-950 font-semibold" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Cut
              </button>
            </div>
            <button
              type="button"
              onClick={() => setCrossfader(0.5)}
              className="text-zinc-400 hover:text-zinc-100 transition-colors"
            >
              Center
            </button>
          </div>

          <span className="text-amber-400">Deck B ({Math.round(gainBVal * 100)}%)</span>
        </div>

        <input
          type="range"
          min={0}
          max={1}
          step={0.005}
          value={crossfader}
          onChange={(e) => {
            if (autoMixingDir) cancelAutoMix();
            setCrossfader(Number(e.target.value));
          }}
          className="studio-slider w-full"
        />

        {/* Auto-Mix Controls */}
        <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <ArrowLeftRight className="w-3.5 h-3.5 text-zinc-500" />
            <span>Auto-Mix with bass swap</span>
            <select
              value={autoMixDuration}
              onChange={(e) => setAutoMixDuration(Number(e.target.value))}
              className="rounded border border-white/10 bg-[#0b0b0d] px-2 py-1 text-[11px] font-mono text-zinc-200"
            >
              <option value={4}>4s</option>
              <option value={8}>8s</option>
              <option value={16}>16s</option>
            </select>
          </div>

          {autoMixingDir ? (
            <div className="flex items-center gap-3">
              <span className="text-xs font-mono text-amber-300">
                Mixing {autoMixingDir === "AtoB" ? "A → B" : "B → A"} · {autoMixProgress}%
              </span>
              <button
                type="button"
                onClick={cancelAutoMix}
                className="px-3 py-1 rounded border border-white/15 text-xs text-zinc-200 hover:bg-white/10"
              >
                Cancel
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!deckBTrack?.audioUrl}
                onClick={() => startAutoMix("AtoB")}
                className="px-3 py-1.5 rounded-lg border border-white/15 text-xs text-zinc-200 hover:bg-white/10 transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                Mix A → B
              </button>
              <button
                type="button"
                disabled={!deckATrack?.audioUrl}
                onClick={() => startAutoMix("BtoA")}
                className="px-3 py-1.5 rounded-lg border border-amber-500/30 text-xs text-amber-300 hover:bg-amber-500/10 transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                Mix B → A
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Master Limiter / Clip Guard + Recording Gain + One-Shot DJ FX Sampler */}
      <section className="rounded-xl border border-white/[0.08] bg-[#131317] px-5 py-4 grid grid-cols-1 lg:grid-cols-2 gap-5 items-center">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="text-xs font-medium text-zinc-300">{t("masterBus")}</div>
            <div className="flex items-center gap-2">
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10px] border transition-colors ${
                  isClipping
                    ? "border-rose-500 bg-rose-500/25 text-rose-300"
                    : "border-white/10 bg-[#0b0b0d] text-zinc-500"
                }`}
              >
                {isClipping ? "CLIP" : "SAFE"}
              </span>
              <button
                type="button"
                onClick={() => setClipGuard((v) => !v)}
                className={`px-2.5 py-1 rounded-md border text-[11px] font-mono transition-colors ${
                  clipGuard
                    ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-300"
                    : "border-white/10 bg-[#0b0b0d] text-zinc-400"
                }`}
              >
                {t("clipGuard")}: {clipGuard ? "ON" : "OFF"}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="flex-1">
              <VuMeter
                analyser={masterAnalyser}
                isPlaying={playingA || playingB}
                accent="amber"
                orientation="horizontal"
              />
            </div>
            <label className="w-36 space-y-1 shrink-0">
              <div className="flex justify-between text-[10px] font-mono text-zinc-400 tabular-nums">
                <span>{t("recGain")}</span>
                <span>{Math.round(recGain * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.5}
                max={1.5}
                step={0.02}
                value={recGain}
                onDoubleClick={() => setRecGain(1)}
                onChange={(e) => setRecGain(Number(e.target.value))}
                className="studio-slider amber w-full"
              />
            </label>
          </div>
        </div>

        <div className="space-y-2.5 lg:border-l lg:border-white/[0.06] lg:pl-5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-zinc-300">{t("samplerPads")}</span>
            <label className="flex items-center gap-2 text-[10px] font-mono text-zinc-400">
              <span>Vol {Math.round(samplerVol * 100)}%</span>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.02}
                value={samplerVol}
                onChange={(e) => setSamplerVol(Number(e.target.value))}
                className="studio-slider w-20"
              />
            </label>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {SAMPLER_PADS.map((pad) => {
              const hot = activePad === pad.id;
              return (
                <button
                  key={pad.id}
                  type="button"
                  onClick={() => handleFireSampler(pad.id)}
                  className={`py-2.5 rounded-lg border text-xs font-medium transition-colors flex flex-col items-center gap-0.5 ${
                    hot
                      ? "border-amber-400 bg-amber-400 text-zinc-950 font-semibold"
                      : "border-white/10 bg-[#0b0b0d] text-zinc-200 hover:border-amber-400/50 hover:bg-amber-500/10"
                  }`}
                >
                  <span>{pad.label}</span>
                  <span className={`text-[9px] font-mono ${hot ? "text-zinc-900" : "text-zinc-500"}`}>
                    [{pad.keyHint}]
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
