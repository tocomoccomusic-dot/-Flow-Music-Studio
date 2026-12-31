import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Check,
  Circle,
  Compass,
  Download,
  Eye,
  EyeOff,
  FileText,
  HardDrive,
  Headphones,
  Keyboard,
  ListMusic,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Square,
  Unlock,
  Usb,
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
import { MidiPanel } from "./MidiPanel";
import {
  applyEqNodes,
  DEFAULT_EQ_KILL,
  DEFAULT_EQ_STATE,
  type EqKillState,
  type EqState,
} from "../utils/eqAudio";
import { applySweepFilter, type FilterSweepStyle } from "../utils/filterAudio";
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
  snapTimeToBeatGrid,
  type TrackAudioAnalysis,
} from "../utils/beatAnalysis";
import { getHarmonicMatch, suggestKeyShiftSemitones } from "../utils/camelot";
import type { HotCue } from "../utils/djStorage";
import { SAMPLER_PADS, triggerSamplerPad, type SamplerPadId } from "../utils/djSampler";
import {
  buildLiveMixCueString,
  downloadTextFile,
  type LiveMixCueEntry,
} from "../utils/exportSetOrder";
import {
  bindingMatchesMessage,
  cc14ToEqDb,
  cc14ToFilter,
  cc14ToPitchRate,
  cc14ToTrim,
  cc14ToUnit,
  ccToEqDb,
  ccToFilter,
  ccToPitchRate,
  ccToTrim,
  ccToUnit,
  combine14BitCc,
  decodeRelativeJog,
  formatMidiBindingCompact,
  isButtonPressMessage,
  isWebMidiSupported,
  loadMidiInputFilter,
  loadMidiMappings,
  loadMidiOverlayEnabled,
  MIDI_CONTROLS,
  MIDI_PRESETS,
  parseMidiMessage,
  saveMidiInputFilter,
  saveMidiMappings,
  saveMidiOverlayEnabled,
  sendMidiLedFeedback,
  type MidiControlId,
  type MidiDeviceInfo,
  type MidiEventSnapshot,
  type MidiMappingMap,
} from "../utils/webMidi";
import { useI18n } from "../utils/i18n";

const COMPACT_BOOTH_KEY = "flow_studio_compact_booth_v1";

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
  pflGain: GainNode;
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
  driveConnected?: boolean;
  onSaveRecordingToDrive?: (payload: {
    mp3Blob: Blob;
    mp3Filename: string;
    cueContent: string;
    cueFilename: string;
    trackCount: number;
  }) => Promise<{ ok: boolean; needsAuth?: boolean; error?: string }>;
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
  driveConnected = false,
  onSaveRecordingToDrive,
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
  const [volA, setVolA] = useState(1);
  const [volB, setVolB] = useState(1);
  const [pflA, setPflA] = useState(false);
  const [pflB, setPflB] = useState(false);
  const [cueMix, setCueMix] = useState(0); // 0 = Cue only, 1 = Master only
  const [cueSplitMono, setCueSplitMono] = useState(false);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [cueSinkId, setCueSinkId] = useState<string>("");
  const [cueSinkError, setCueSinkError] = useState<string | null>(null);
  const cueBusRef = useRef<GainNode | null>(null);
  const cueDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const cueAudioRef = useRef<HTMLAudioElement | null>(null);
  const cueMixCueGainRef = useRef<GainNode | null>(null);
  const cueMixMasterGainRef = useRef<GainNode | null>(null);
  const mainDirectGainRef = useRef<GainNode | null>(null);
  const splitMainGainRef = useRef<GainNode | null>(null);
  const splitCueGainRef = useRef<GainNode | null>(null);

  const [crossfader, setCrossfader] = useState(0.5);
  const [curve, setCurve] = useState<CrossfaderCurve>("smooth");

  const [eqA, setEqA] = useState<EqState>(DEFAULT_EQ_STATE);
  const [eqB, setEqB] = useState<EqState>(DEFAULT_EQ_STATE);
  const [eqKillA, setEqKillA] = useState<EqKillState>(DEFAULT_EQ_KILL);
  const [eqKillB, setEqKillB] = useState<EqKillState>(DEFAULT_EQ_KILL);
  const [filterA, setFilterA] = useState(0);
  const [filterEnabledA, setFilterEnabledA] = useState(false);
  const [filterResA, setFilterResA] = useState(5.2);
  const [filterStyleA, setFilterStyleA] = useState<FilterSweepStyle>("dual");
  const [filterB, setFilterB] = useState(0);
  const [filterEnabledB, setFilterEnabledB] = useState(false);
  const [filterResB, setFilterResB] = useState(5.2);
  const [filterStyleB, setFilterStyleB] = useState<FilterSweepStyle>("dual");

  // Auto-save live booth recordings to Google Drive (remembered preference)
  const [autoSaveRecDrive, setAutoSaveRecDrive] = useState<boolean>(() => {
    try {
      return localStorage.getItem("flow_studio_live_rec_autosave_drive_v1") === "1";
    } catch {
      return false;
    }
  });
  const autoSavedRecUrlRef = useRef<string | null>(null);

  // Per-deck FX Rack (Dub Echo Send + Reverb)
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

  // Auto-Mix & Continuous Auto-DJ state (default: Seth Troxler hypnotic rotary, ≥30s, BPM + Key Lock)
  const [autoMixStyle, setAutoMixStyle] = useState<"troxler" | "club">("troxler");
  const [autoMixDuration, setAutoMixDuration] = useState<number>(32);
  const [autoMixSync, setAutoMixSync] = useState<boolean>(true);
  const [autoDjEnabled, setAutoDjEnabled] = useState<boolean>(false);
  const [autoMixingDir, setAutoMixingDir] = useState<"AtoB" | "BtoA" | null>(null);
  const [autoMixProgress, setAutoMixProgress] = useState(0);
  const [autoMixPhase, setAutoMixPhase] = useState<string>("");
  const [autoMixRemainingSec, setAutoMixRemainingSec] = useState<number>(0);
  const autoMixRafRef = useRef<number | null>(null);
  const autoDjEnabledRef = useRef(false);
  const autoDjPlayedIdsRef = useRef<Set<string>>(new Set());
  const autoDjTriggeredKeyRef = useRef<string | null>(null);
  autoDjEnabledRef.current = autoDjEnabled;

  // Live Mix Recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [recTracklog, setRecTracklog] = useState<LiveMixCueEntry[]>([]);
  const recTracklogRef = useRef<LiveMixCueEntry[]>([]);
  const recStartedAtRef = useRef<number>(0);
  const activeLoggedByDeckRef = useRef<{ A: string | null; B: string | null }>({ A: null, B: null });
  const [showRecTracklist, setShowRecTracklist] = useState(false);
  const [recordedMix, setRecordedMix] = useState<{
    url: string;
    blob: Blob;
    filename: string;
    sizeMb: string;
    mp3Blob?: Blob;
    mp3Filename: string;
    cueContent: string;
    cueFilename: string;
    tracklist: LiveMixCueEntry[];
  } | null>(null);
  const [convertingRecMp3, setConvertingRecMp3] = useState(false);
  const [savingRecDrive, setSavingRecDrive] = useState(false);
  const [recDriveSaved, setRecDriveSaved] = useState(false);

  const [showShortcuts, setShowShortcuts] = useState(false);
  const [quantizeA, setQuantizeA] = useState(true);
  const [quantizeB, setQuantizeB] = useState(true);
  const [compactBooth, setCompactBooth] = useState<boolean>(() => {
    try {
      return localStorage.getItem(COMPACT_BOOTH_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [deckError, setDeckError] = useState<string | null>(null);

  // Web MIDI API DJ Controller state
  const midiSupported = isWebMidiSupported();
  const [showMidiPanel, setShowMidiPanel] = useState(false);
  const [midiPermissionState, setMidiPermissionState] = useState<
    "idle" | "granted" | "denied" | "unsupported"
  >(midiSupported ? "idle" : "unsupported");
  const [midiError, setMidiError] = useState<string | null>(null);
  const [midiDevices, setMidiDevices] = useState<MidiDeviceInfo[]>([]);
  const [selectedMidiInputId, setSelectedMidiInputId] = useState<string>(() =>
    loadMidiInputFilter()
  );
  const [midiMappings, setMidiMappings] = useState<MidiMappingMap>(() => loadMidiMappings());
  const [midiLearnTarget, setMidiLearnTarget] = useState<MidiControlId | null>(null);
  const [midiModalControl, setMidiModalControl] = useState<MidiControlId | null>(null);
  const [midiOverlay, setMidiOverlay] = useState<boolean>(() => loadMidiOverlayEnabled());
  const [lastMidiEvent, setLastMidiEvent] = useState<MidiEventSnapshot | null>(null);
  const [lastMatchedControlId, setLastMatchedControlId] = useState<MidiControlId | null>(null);
  const [midiPulse, setMidiPulse] = useState(false);

  const midiAccessRef = useRef<MIDIAccess | null>(null);
  const midiMappingsRef = useRef<MidiMappingMap>(midiMappings);
  const midiLearnTargetRef = useRef<MidiControlId | null>(midiLearnTarget);
  const selectedMidiInputIdRef = useRef<string>(selectedMidiInputId);
  const lastMsbAtRef = useRef<Map<string, number>>(new Map());
  const msb14ValuesRef = useRef<Map<string, number>>(new Map());
  const lsb14ValuesRef = useRef<Map<string, number>>(new Map());
  const [hiRes14BitDetected, setHiRes14BitDetected] = useState(false);
  const hiRes14BitRef = useRef(false);
  const jogBendTimerARef = useRef<number | null>(null);
  const jogBendTimerBRef = useRef<number | null>(null);
  const midiPulseTimerRef = useRef<number | null>(null);
  const lastMatchedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    midiMappingsRef.current = midiMappings;
  }, [midiMappings]);

  useEffect(() => {
    midiLearnTargetRef.current = midiLearnTarget;
  }, [midiLearnTarget]);

  useEffect(() => {
    selectedMidiInputIdRef.current = selectedMidiInputId;
    saveMidiInputFilter(selectedMidiInputId);
  }, [selectedMidiInputId]);

  const toggleMidiOverlay = () => {
    setMidiOverlay((prev) => {
      const next = !prev;
      saveMidiOverlayEnabled(next);
      return next;
    });
  };

  const openMidiModalForControl = (controlId: MidiControlId) => {
    setMidiModalControl(controlId);
    setShowMidiPanel(true);
    if (midiSupported && midiPermissionState === "idle") {
      connectMidiAccess();
    }
  };

  const toggleCompactBooth = () => {
    setCompactBooth((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COMPACT_BOOTH_KEY, next ? "1" : "0");
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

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

      // Main stereo output path (muted when Split L/R mono cue mode is active)
      const mainDirect = ctx.createGain();
      mainDirect.gain.value = cueSplitMono ? 0 : 1;
      mAnalyser.connect(mainDirect);
      mainDirect.connect(ctx.destination);

      // Pre-fader Headphone Cue / PFL bus
      const cueBus = ctx.createGain();
      cueBus.gain.value = 1;

      const cueMixCue = ctx.createGain();
      cueMixCue.gain.value = 1 - cueMix;
      const cueMixMaster = ctx.createGain();
      cueMixMaster.gain.value = cueMix;

      const cueSum = ctx.createGain();
      cueBus.connect(cueMixCue);
      mAnalyser.connect(cueMixMaster);
      cueMixCue.connect(cueSum);
      cueMixMaster.connect(cueSum);

      // Secondary output sink stream (for USB DJ audio interface headphones output)
      const cueDest = ctx.createMediaStreamDestination();
      cueSum.connect(cueDest);

      // Split-mono fallback (L = Headphone Cue, R = Master) for TRS splitter cables
      const splitMerger = ctx.createChannelMerger(2);
      const splitCue = ctx.createGain();
      splitCue.gain.value = cueSplitMono ? 1 : 0;
      const splitMain = ctx.createGain();
      splitMain.gain.value = cueSplitMono ? 1 : 0;
      cueSum.connect(splitCue);
      mAnalyser.connect(splitMain);
      splitCue.connect(splitMerger, 0, 0);
      splitMain.connect(splitMerger, 0, 1);
      splitMerger.connect(ctx.destination);

      mAnalyser.connect(rGain);
      rGain.connect(recDest);

      masterBusRef.current = master;
      masterLimiterRef.current = limiter;
      recGainRef.current = rGain;
      recDestRef.current = recDest;
      cueBusRef.current = cueBus;
      cueDestRef.current = cueDest;
      cueMixCueGainRef.current = cueMixCue;
      cueMixMasterGainRef.current = cueMixMaster;
      mainDirectGainRef.current = mainDirect;
      splitCueGainRef.current = splitCue;
      splitMainGainRef.current = splitMain;
      if (cueAudioRef.current) {
        cueAudioRef.current.srcObject = cueDest.stream;
      }
      setMasterAnalyser(mAnalyser);
    }
    return ctx;
  }, [clipGuard, cueMix, cueSplitMono, recGain]);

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
      const pflGain = ctx.createGain();
      pflGain.gain.value = deck === "A" ? (pflA ? 1 : 0) : (pflB ? 1 : 0);

      source.connect(trim);
      trim.connect(low);
      low.connect(mid);
      mid.connect(high);
      high.connect(sweep);
      sweep.connect(fx.input);
      fx.output.connect(analyser);
      analyser.connect(gain);
      analyser.connect(pflGain);
      if (cueBusRef.current) {
        pflGain.connect(cueBusRef.current);
      }
      if (masterBusRef.current) {
        gain.connect(masterBusRef.current);
      } else {
        gain.connect(ctx.destination);
      }

      ref.current = { audio: audioEl, source, trim, low, mid, high, sweep, fx, analyser, gain, pflGain };
      if (deck === "A") {
        setAnalyserA(analyser);
        applyEqNodes(ref.current, ctx, eqA, eqKillA);
        applySweepFilter(sweep, ctx, filterA, filterEnabledA, filterResA, filterStyleA);
        applyDeckFx(fx, ctx, fxA, effectiveBpmA);
      } else {
        setAnalyserB(analyser);
        applyEqNodes(ref.current, ctx, eqB, eqKillB);
        applySweepFilter(sweep, ctx, filterB, filterEnabledB, filterResB, filterStyleB);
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
      filterResA,
      filterResB,
      filterStyleA,
      filterStyleB,
      fxA,
      fxB,
      effectiveBpmA,
      effectiveBpmB,
      pflA,
      pflB,
      trimA,
      trimB,
    ]
  );

  // Apply crossfader & deck channel volume fader gains using selected curve
  useEffect(() => {
    const [gainA, gainB] = computeCrossfaderGains(crossfader, curve);
    if (nodeARef.current && ctxRef.current) {
      nodeARef.current.gain.gain.setTargetAtTime(gainA * volA, ctxRef.current.currentTime, 0.015);
    }
    if (nodeBRef.current && ctxRef.current) {
      nodeBRef.current.gain.gain.setTargetAtTime(gainB * volB, ctxRef.current.currentTime, 0.015);
    }
  }, [crossfader, curve, playingA, playingB, volA, volB]);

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

  // Headphone Cue / PFL gain routing & blend
  useEffect(() => {
    const ctx = ctxRef.current;
    if (nodeARef.current && ctx) {
      nodeARef.current.pflGain.gain.setTargetAtTime(pflA ? 1 : 0, ctx.currentTime, 0.015);
    }
  }, [pflA]);
  useEffect(() => {
    const ctx = ctxRef.current;
    if (nodeBRef.current && ctx) {
      nodeBRef.current.pflGain.gain.setTargetAtTime(pflB ? 1 : 0, ctx.currentTime, 0.015);
    }
  }, [pflB]);
  useEffect(() => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    if (cueMixCueGainRef.current) {
      cueMixCueGainRef.current.gain.setTargetAtTime(1 - cueMix, ctx.currentTime, 0.02);
    }
    if (cueMixMasterGainRef.current) {
      cueMixMasterGainRef.current.gain.setTargetAtTime(cueMix, ctx.currentTime, 0.02);
    }
  }, [cueMix]);
  useEffect(() => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    if (mainDirectGainRef.current) {
      mainDirectGainRef.current.gain.setTargetAtTime(cueSplitMono ? 0 : 1, ctx.currentTime, 0.02);
    }
    if (splitCueGainRef.current) {
      splitCueGainRef.current.gain.setTargetAtTime(cueSplitMono ? 1 : 0, ctx.currentTime, 0.02);
    }
    if (splitMainGainRef.current) {
      splitMainGainRef.current.gain.setTargetAtTime(cueSplitMono ? 1 : 0, ctx.currentTime, 0.02);
    }
  }, [cueSplitMono]);

  // Enumerate secondary audio outputs for hardware headphone monitoring (setSinkId)
  const refreshAudioOutputs = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setAudioOutputs(devices.filter((d) => d.kind === "audiooutput"));
    } catch {
      // Ignore permission issues
    }
  }, []);

  useEffect(() => {
    void refreshAudioOutputs();
  }, [refreshAudioOutputs]);

  useEffect(() => {
    const audioEl = cueAudioRef.current as (HTMLAudioElement & {
      setSinkId?: (id: string) => Promise<void>;
    }) | null;
    if (!audioEl) return;
    if (!cueSinkId) {
      audioEl.pause();
      setCueSinkError(null);
      return;
    }
    if (typeof audioEl.setSinkId !== "function") {
      setCueSinkError("Your browser does not support secondary audio output selection (use Split L/R mode).");
      return;
    }
    if (cueDestRef.current && audioEl.srcObject !== cueDestRef.current.stream) {
      audioEl.srcObject = cueDestRef.current.stream;
    }
    audioEl
      .setSinkId(cueSinkId)
      .then(() => {
        setCueSinkError(null);
        return audioEl.play().catch(() => {});
      })
      .catch(() => {
        setCueSinkError("Could not route headphones to that device. Try Split L/R mode.");
      });
  }, [cueSinkId]);

  // Apply EQ, Filters & FX
  useEffect(() => {
    applyEqNodes(nodeARef.current, ctxRef.current, eqA, eqKillA);
  }, [eqA, eqKillA]);
  useEffect(() => {
    applyEqNodes(nodeBRef.current, ctxRef.current, eqB, eqKillB);
  }, [eqB, eqKillB]);
  useEffect(() => {
    applySweepFilter(
      nodeARef.current?.sweep ?? null,
      ctxRef.current,
      filterA,
      filterEnabledA,
      filterResA,
      filterStyleA
    );
  }, [filterA, filterEnabledA, filterResA, filterStyleA]);
  useEffect(() => {
    applySweepFilter(
      nodeBRef.current?.sweep ?? null,
      ctxRef.current,
      filterB,
      filterEnabledB,
      filterResB,
      filterStyleB
    );
  }, [filterB, filterEnabledB, filterResB, filterStyleB]);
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

  const appendLiveCueEntry = useCallback(
    (deck: "A" | "B", track: FlowTrack, startedAtSec: number, bpm: number) => {
      const keyLabel = track.musicalKey || null;
      const entry: LiveMixCueEntry = {
        track,
        deck,
        startedAtSec,
        bpm,
        keyLabel,
      };
      const next = [...recTracklogRef.current, entry];
      recTracklogRef.current = next;
      setRecTracklog(next);
    },
    []
  );

  // Live Tracklist & CUE capture while recording
  useEffect(() => {
    if (!isRecording || recStartedAtRef.current <= 0) return;
    const [gainA, gainB] = computeCrossfaderGains(crossfader, curve);
    const elapsedSec = Math.max(0, (performance.now() - recStartedAtRef.current) / 1000);

    // Clear active flag when a deck stops, switches track, or fades fully out
    if (!playingA || !deckATrack || activeLoggedByDeckRef.current.A !== deckATrack.id || gainA < 0.05) {
      if (!playingA || !deckATrack || activeLoggedByDeckRef.current.A !== deckATrack.id || gainA < 0.05) {
        activeLoggedByDeckRef.current.A = null;
      }
    }
    if (!playingB || !deckBTrack || activeLoggedByDeckRef.current.B !== deckBTrack.id || gainB < 0.05) {
      activeLoggedByDeckRef.current.B = null;
    }

    const candidates: Array<{
      deck: "A" | "B";
      track: FlowTrack | null;
      playing: boolean;
      gain: number;
      bpm: number;
    }> = [
      { deck: "A" as const, track: deckATrack, playing: playingA, gain: gainA, bpm: effectiveBpmA },
      { deck: "B" as const, track: deckBTrack, playing: playingB, gain: gainB, bpm: effectiveBpmB },
    ].sort((a, b) => b.gain - a.gain);

    for (const c of candidates) {
      if (!c.track || !c.playing || c.gain < 0.2) continue;
      if (activeLoggedByDeckRef.current[c.deck] === c.track.id) continue;
      const lastEntry = recTracklogRef.current[recTracklogRef.current.length - 1];
      if (
        lastEntry &&
        lastEntry.track.id === c.track.id &&
        lastEntry.deck === c.deck &&
        elapsedSec - lastEntry.startedAtSec < 4
      ) {
        activeLoggedByDeckRef.current[c.deck] = c.track.id;
        continue;
      }
      activeLoggedByDeckRef.current[c.deck] = c.track.id;
      appendLiveCueEntry(c.deck, c.track, elapsedSec, c.bpm);
    }
  }, [
    appendLiveCueEntry,
    crossfader,
    curve,
    deckATrack,
    deckBTrack,
    effectiveBpmA,
    effectiveBpmB,
    isRecording,
    playingA,
    playingB,
  ]);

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
        const quantize = deck === "A" ? quantizeA : quantizeB;
        const analysis = deck === "A" ? analysisA : analysisB;
        const bpm = deck === "A" ? baseBpmA : baseBpmB;
        const dur = deck === "A" ? durA : durB;
        const targetSec = quantize
          ? snapTimeToBeatGrid(nowTime, analysis?.firstBeatSec ?? 0, bpm, dur)
          : nowTime;
        const nextCues = [
          ...(hotCuesMap[track.id] ?? []).filter((c) => c.slot !== slot),
          { slot, timeSec: targetSec },
        ].sort((a, b) => a.slot - b.slot);
        onUpdateHotCues(track.id, nextCues);
      }
    },
    [
      analysisA,
      analysisB,
      baseBpmA,
      baseBpmB,
      deckATrack,
      deckBTrack,
      durA,
      durB,
      hotCuesMap,
      onUpdateHotCues,
      quantizeA,
      quantizeB,
      seekDeck,
      timeA,
      timeB,
    ]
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
    const quantize = deck === "A" ? quantizeA : quantizeB;
    const analysis = deck === "A" ? analysisA : analysisB;
    const baseBpm = deck === "A" ? baseBpmA : baseBpmB;
    const dur = deck === "A" ? durA : durB;
    const startSec = quantize
      ? snapTimeToBeatGrid(nowTime, analysis?.firstBeatSec ?? 0, baseBpm, dur)
      : nowTime;
    const loopSec = (bars * 4 * 60) / Math.max(40, baseBpm);
    const end = dur > 0 ? Math.min(dur, startSec + loopSec) : startSec + loopSec;
    setLoop({ start: startSec, end, bars, active: true });
  };

  const startLoopRoll = (deck: "A" | "B", beats: number, label: string) => {
    const nowTime = deck === "A" ? timeA : timeB;
    const quantize = deck === "A" ? quantizeA : quantizeB;
    const analysis = deck === "A" ? analysisA : analysisB;
    const baseBpm = deck === "A" ? baseBpmA : baseBpmB;
    const dur = deck === "A" ? durA : durB;
    const startSec = quantize
      ? snapTimeToBeatGrid(nowTime, analysis?.firstBeatSec ?? 0, baseBpm, dur)
      : nowTime;
    const len = Math.max(0.08, (beats * 60) / Math.max(40, baseBpm));
    const end = dur > 0 ? Math.min(dur, startSec + len) : startSec + len;
    const payload = {
      start: startSec,
      end,
      label,
      startedAt: performance.now(),
      originTime: nowTime,
    };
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

  // Auto-Mix automated transition (Seth Troxler rotary ≥30s or Club EQ bass swap)
  const cancelAutoMix = useCallback(() => {
    if (autoMixRafRef.current) {
      window.cancelAnimationFrame(autoMixRafRef.current);
      autoMixRafRef.current = null;
    }
    setAutoMixingDir(null);
    setAutoMixProgress(0);
    setAutoMixPhase("");
    setAutoMixRemainingSec(0);
  }, []);

  const startAutoMix = async (dir: "AtoB" | "BtoA") => {
    cancelAutoMix();
    const isTroxler = autoMixStyle === "troxler";
    const incoming = dir === "AtoB" ? "B" : "A";
    const incomingTrack = incoming === "A" ? deckATrack : deckBTrack;
    const incomingAudio = incoming === "A" ? audioARef.current : audioBRef.current;
    if (!incomingTrack?.audioUrl || !incomingAudio) return;

    onPauseGlobalPlayer();
    ensureGraph(dir === "AtoB" ? "A" : "B");
    ensureGraph(incoming);

    // Beatmatch tempo & phase to outgoing deck with Key Lock enabled when Sync BPM is on
    if (autoMixSync) {
      const targetBpm = incoming === "B" ? effectiveBpmA : effectiveBpmB;
      const rawInBpm = Math.max(40, incoming === "B" ? baseBpmB : baseBpmA);
      // Normalize half/double-time detections closest to outgoing tempo
      let normInBpm = rawInBpm;
      for (const cand of [rawInBpm * 0.5, rawInBpm, rawInBpm * 2]) {
        if (
          cand >= 60 &&
          cand <= 200 &&
          Math.abs(Math.log2(targetBpm / cand)) < Math.abs(Math.log2(targetBpm / normInBpm))
        ) {
          normInBpm = cand;
        }
      }
      const ratio = Math.max(0.65, Math.min(1.55, targetBpm / Math.max(40, normInBpm)));
      const outgoingAudio = incoming === "B" ? audioARef.current : audioBRef.current;
      applyPreservesPitch(incomingAudio, true);
      applyPreservesPitch(outgoingAudio, true);

      if (incoming === "B") {
        setKeyLockB(true);
        setKeyLockA(true);
        setRateB(ratio);
        incomingAudio.playbackRate = Math.max(0.5, Math.min(2, ratio + nudgeB));
        if (analysisA && analysisB) {
          const curA = audioARef.current?.currentTime ?? timeA;
          const baseInB =
            incomingAudio.currentTime < 1.5 && analysisB.mixInSec > 0.5
              ? analysisB.mixInSec
              : incomingAudio.currentTime;
          const aligned = computePhaseAlignedTime(
            baseInB,
            normInBpm,
            analysisB.firstBeatSec,
            curA,
            baseBpmA,
            analysisA.firstBeatSec,
            durB
          );
          incomingAudio.currentTime = aligned;
          setTimeB(aligned);
        }
      } else {
        setKeyLockA(true);
        setKeyLockB(true);
        setRateA(ratio);
        incomingAudio.playbackRate = Math.max(0.5, Math.min(2, ratio + nudgeA));
        if (analysisA && analysisB) {
          const curB = audioBRef.current?.currentTime ?? timeB;
          const baseInA =
            incomingAudio.currentTime < 1.5 && analysisA.mixInSec > 0.5
              ? analysisA.mixInSec
              : incomingAudio.currentTime;
          const aligned = computePhaseAlignedTime(
            baseInA,
            normInBpm,
            analysisA.firstBeatSec,
            curB,
            baseBpmB,
            analysisB.firstBeatSec,
            durA
          );
          incomingAudio.currentTime = aligned;
          setTimeA(aligned);
        }
      }
    }

    // Prepare incoming deck EQ/filter based on selected style
    if (incoming === "B") {
      if (isTroxler) {
        setEqB((prev) => ({ ...prev, low: -24, mid: -6, high: -3 }));
        setFilterB(28);
        setFilterEnabledB(true);
      } else {
        setEqB((prev) => ({ ...prev, low: -12, mid: -3 }));
      }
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
      if (isTroxler) {
        setEqA((prev) => ({ ...prev, low: -24, mid: -6, high: -3 }));
        setFilterA(28);
        setFilterEnabledA(true);
      } else {
        setEqA((prev) => ({ ...prev, low: -12, mid: -3 }));
      }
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
    const effectiveDurationSec = isTroxler
      ? Math.max(30, autoMixDuration)
      : Math.max(4, autoMixDuration);
    const durationMs = effectiveDurationSec * 1000;
    setAutoMixingDir(dir);
    setAutoMixRemainingSec(Math.ceil(effectiveDurationSec));
    setAutoMixPhase(isTroxler ? "Entrada percusión" : "Bass Swap");

    const step = (now: number) => {
      const elapsedMs = now - startTime;
      const t = Math.min(1, elapsedMs / durationMs);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      setCrossfader(startCf + (targetCf - startCf) * eased);
      setAutoMixProgress(Math.round(t * 100));
      setAutoMixRemainingSec(Math.max(0, Math.ceil((durationMs - elapsedMs) / 1000)));

      if (isTroxler) {
        // Seth Troxler rotary phrasing:
        // 0–48%: airy percussion & HPF glide down
        // 36–72%: rounded bass swap & warm mid exchange
        // 62–100%: ghostly outgoing highs with subtle HPF drift
        const airInT = Math.max(0, Math.min(1, t / 0.48));
        const bassOutT = Math.max(0, Math.min(1, (t - 0.36) / 0.32));
        const bassInT = Math.max(0, Math.min(1, (t - 0.42) / 0.30));
        const midInT = Math.max(0, Math.min(1, (t - 0.14) / 0.56));
        const midOutT = Math.max(0, Math.min(1, (t - 0.40) / 0.50));
        const tailOutT = Math.max(0, Math.min(1, (t - 0.62) / 0.38));

        if (t < 0.36) setAutoMixPhase("Entrada percusión");
        else if (t < 0.72) setAutoMixPhase("Swap de bajos");
        else setAutoMixPhase("Cola hipnótica");

        const outLow = -24 * bassOutT;
        const outMid = -8 * midOutT;
        const outHigh = -6 * tailOutT;
        const outFilter = Math.round(24 * tailOutT);

        const inLow = -24 * (1 - bassInT);
        const inMid = -6 * (1 - midInT);
        const inHigh = -3 * (1 - airInT);
        const inFilter = Math.round(28 * (1 - airInT));

        if (dir === "AtoB") {
          setEqA({ low: outLow, mid: outMid, high: outHigh });
          setEqB({ low: inLow, mid: inMid, high: inHigh });
          setFilterA(outFilter);
          setFilterEnabledA(outFilter >= 2);
          setFilterB(inFilter);
          setFilterEnabledB(inFilter >= 2);
        } else {
          setEqB({ low: outLow, mid: outMid, high: outHigh });
          setEqA({ low: inLow, mid: inMid, high: inHigh });
          setFilterB(outFilter);
          setFilterEnabledB(outFilter >= 2);
          setFilterA(inFilter);
          setFilterEnabledA(inFilter >= 2);
        }
      } else {
        // Club Bass Swap around midpoint (35%–65%) + gentle mid blend
        const swapT = Math.max(0, Math.min(1, (t - 0.35) / 0.3));
        const midIn = -3 * (1 - eased);
        const midOut = -3 * eased;
        if (dir === "AtoB") {
          setEqA((prev) => ({ ...prev, low: -12 * swapT, mid: midOut }));
          setEqB((prev) => ({ ...prev, low: -12 * (1 - swapT), mid: midIn }));
        } else {
          setEqB((prev) => ({ ...prev, low: -12 * swapT, mid: midOut }));
          setEqA((prev) => ({ ...prev, low: -12 * (1 - swapT), mid: midIn }));
        }
      }

      if (t < 1) {
        autoMixRafRef.current = window.requestAnimationFrame(step);
      } else {
        autoMixRafRef.current = null;
        setAutoMixingDir(null);
        setAutoMixProgress(0);
        setAutoMixPhase("");
        setAutoMixRemainingSec(0);
        // Restore EQ bands & filters back to neutral after blending out
        const finishedTrack = dir === "AtoB" ? deckATrack : deckBTrack;
        const activeTrack = dir === "AtoB" ? deckBTrack : deckATrack;
        if (finishedTrack) autoDjPlayedIdsRef.current.add(finishedTrack.id);
        if (dir === "AtoB") {
          audioARef.current?.pause();
          setPlayingA(false);
        } else {
          audioBRef.current?.pause();
          setPlayingB(false);
        }
        setEqA({ low: 0, mid: 0, high: 0 });
        setEqB({ low: 0, mid: 0, high: 0 });
        setFilterA(0);
        setFilterB(0);
        setFilterEnabledA(false);
        setFilterEnabledB(false);

        // Continuous Auto-DJ: queue next unplayed track into the idle deck
        if (autoDjEnabledRef.current && tracks.length > 1) {
          let nextCandidate = tracks.find(
            (t) =>
              t.audioUrl &&
              t.id !== activeTrack?.id &&
              !autoDjPlayedIdsRef.current.has(t.id)
          );
          if (!nextCandidate) {
            autoDjPlayedIdsRef.current.clear();
            if (activeTrack) autoDjPlayedIdsRef.current.add(activeTrack.id);
            nextCandidate = tracks.find((t) => t.audioUrl && t.id !== activeTrack?.id);
          }
          if (nextCandidate) {
            if (dir === "AtoB") onSelectDeckA(nextCandidate);
            else onSelectDeckB(nextCandidate);
          }
        }
      }
    };

    autoMixRafRef.current = window.requestAnimationFrame(step);
  };

  // Continuous Auto-DJ scheduler: trigger ≥30s Seth Troxler transition before active track ends
  useEffect(() => {
    if (!autoDjEnabled || autoMixingDir) return;
    const isSoloA = playingA && !playingB && Boolean(deckATrack) && Boolean(deckBTrack?.audioUrl);
    const isSoloB = playingB && !playingA && Boolean(deckBTrack) && Boolean(deckATrack?.audioUrl);
    if (!isSoloA && !isSoloB) return;

    const activeDeck = isSoloA ? "A" : "B";
    const activeTrack = isSoloA ? deckATrack! : deckBTrack!;
    const activeDur = isSoloA ? durA : durB;
    const activeTime = isSoloA ? timeA : timeB;
    const activeRate = Math.max(0.5, isSoloA ? rateA : rateB);
    if (activeDur <= 20) return;

    const leadSec =
      autoMixStyle === "troxler" ? Math.max(30, autoMixDuration) : Math.max(8, autoMixDuration);
    const activeAnalysis = isSoloA ? analysisA : analysisB;
    const targetTriggerSec = activeAnalysis?.outroStartSec
      ? Math.min(activeAnalysis.outroStartSec, activeDur - Math.min(leadSec, activeDur * 0.45))
      : activeDur - leadSec;
    const remainingSec = (activeDur - activeTime) / activeRate;
    const triggerKey = `${activeDeck}:${activeTrack.id}`;

    if (
      activeTime >= Math.max(12, targetTriggerSec) &&
      remainingSec > 2 &&
      autoDjTriggeredKeyRef.current !== triggerKey
    ) {
      autoDjTriggeredKeyRef.current = triggerKey;
      autoDjPlayedIdsRef.current.add(activeTrack.id);
      void startAutoMix(activeDeck === "A" ? "AtoB" : "BtoA");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    autoDjEnabled,
    autoMixingDir,
    autoMixDuration,
    autoMixStyle,
    deckATrack,
    deckBTrack,
    durA,
    durB,
    playingA,
    playingB,
    rateA,
    rateB,
    timeA,
    timeB,
  ]);

  // Live Mix Recording
  const handleManualCueMark = () => {
    if (!isRecording || recStartedAtRef.current <= 0) return;
    const [gainA, gainB] = computeCrossfaderGains(crossfader, curve);
    const elapsedSec = Math.max(0, (performance.now() - recStartedAtRef.current) / 1000);
    const useA =
      (playingA && deckATrack && (!playingB || !deckBTrack || gainA >= gainB)) ||
      (!playingB && Boolean(deckATrack));
    if (useA && deckATrack) {
      activeLoggedByDeckRef.current.A = deckATrack.id;
      appendLiveCueEntry("A", deckATrack, elapsedSec, effectiveBpmA);
    } else if (deckBTrack) {
      activeLoggedByDeckRef.current.B = deckBTrack.id;
      appendLiveCueEntry("B", deckBTrack, elapsedSec, effectiveBpmB);
    }
  };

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
      recTracklogRef.current = [];
      setRecTracklog([]);
      activeLoggedByDeckRef.current = { A: null, B: null };
      recStartedAtRef.current = performance.now();
      setRecDriveSaved(false);
      setShowRecTracklist(false);

      // Snapshot whichever deck(s) are already playing at 00:00
      const [gainA, gainB] = computeCrossfaderGains(crossfader, curve);
      const initialCandidates: Array<{
        deck: "A" | "B";
        track: FlowTrack | null;
        playing: boolean;
        gain: number;
        bpm: number;
      }> = [
        { deck: "A" as const, track: deckATrack, playing: playingA, gain: gainA, bpm: effectiveBpmA },
        { deck: "B" as const, track: deckBTrack, playing: playingB, gain: gainB, bpm: effectiveBpmB },
      ].sort((a, b) => b.gain - a.gain);

      for (const c of initialCandidates) {
        if (c.track && c.playing && c.gain >= 0.15) {
          activeLoggedByDeckRef.current[c.deck] = c.track.id;
          appendLiveCueEntry(c.deck, c.track, 0, c.bpm);
        }
      }

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) recChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const finalType = recorder.mimeType || "audio/webm";
        const ext = finalType.includes("mp4") ? "m4a" : finalType.includes("ogg") ? "ogg" : "webm";
        const blob = new Blob(recChunksRef.current, { type: finalType });
        const url = URL.createObjectURL(blob);
        const ts = new Date().toISOString().slice(11, 19).replace(/:/g, "-");
        const baseName = `flow-studio-live-mix-${ts}`;
        const rawFilename = `${baseName}.${ext}`;
        const mp3Filename = `${baseName}-320kbps.mp3`;
        const cueFilename = `${baseName}-320kbps.cue`;
        const tracklist = [...recTracklogRef.current];
        const mixTitle =
          tracklist.length > 0
            ? tracklist
                .map((e) => e.track.title)
                .slice(0, 3)
                .join(" / ")
            : `${deckATrack?.title || "Deck A"} x ${deckBTrack?.title || "Deck B"}`;
        const cueContent = buildLiveMixCueString(tracklist, mp3Filename, mixTitle);

        setRecordedMix({
          url,
          blob,
          filename: rawFilename,
          sizeMb: (blob.size / (1024 * 1024)).toFixed(1),
          mp3Filename,
          cueContent,
          cueFilename,
          tracklist,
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

  const convertRecordedMixToMp3 = async (): Promise<{ blob: Blob; filename: string }> => {
    if (!recordedMix) throw new Error("No recording available.");
    if (recordedMix.mp3Blob) {
      return { blob: recordedMix.mp3Blob, filename: recordedMix.mp3Filename };
    }
    const mixTitle =
      recordedMix.tracklist.length > 0
        ? recordedMix.tracklist
            .map((e) => e.track.title)
            .slice(0, 3)
            .join(" / ")
        : `${deckATrack?.title || "Deck A"} x ${deckBTrack?.title || "Deck B"}`;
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
    setRecordedMix((prev) => (prev ? { ...prev, mp3Blob } : prev));
    return { blob: mp3Blob, filename: recordedMix.mp3Filename };
  };

  const handleDownloadRecordingAsMp3 = async () => {
    if (!recordedMix || convertingRecMp3) return;
    setConvertingRecMp3(true);
    setDeckError(null);
    try {
      const { blob, filename } = await convertRecordedMixToMp3();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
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

  const handleDownloadRecordingCue = () => {
    if (!recordedMix) return;
    downloadTextFile(recordedMix.cueContent, recordedMix.cueFilename);
  };

  const handleSaveRecordingToDrive = async () => {
    if (!recordedMix || !onSaveRecordingToDrive || savingRecDrive) return;
    setSavingRecDrive(true);
    setDeckError(null);
    try {
      const { blob, filename } = await convertRecordedMixToMp3();
      const result = await onSaveRecordingToDrive({
        mp3Blob: blob,
        mp3Filename: filename,
        cueContent: recordedMix.cueContent,
        cueFilename: recordedMix.cueFilename,
        trackCount: recordedMix.tracklist.length,
      });
      if (result.ok) {
        setRecDriveSaved(true);
      } else if (result.error) {
        setDeckError(result.error);
      }
    } catch (err: any) {
      setDeckError(err?.message || "Failed to save live recording to Google Drive.");
    } finally {
      setSavingRecDrive(false);
    }
  };

  // Auto-save finished live recording to Google Drive when opted in
  useEffect(() => {
    if (
      autoSaveRecDrive &&
      driveConnected &&
      onSaveRecordingToDrive &&
      recordedMix &&
      !recDriveSaved &&
      !savingRecDrive &&
      autoSavedRecUrlRef.current !== recordedMix.url
    ) {
      autoSavedRecUrlRef.current = recordedMix.url;
      void handleSaveRecordingToDrive();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSaveRecDrive, driveConnected, recordedMix, recDriveSaved, savingRecDrive]);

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

  // Cancel MIDI Learn or close MIDI Modal with Escape
  useEffect(() => {
    if (!midiLearnTarget && !showMidiPanel) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (midiLearnTarget) {
          setMidiLearnTarget(null);
        } else if (showMidiPanel) {
          setShowMidiPanel(false);
        }
      }
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [midiLearnTarget, showMidiPanel]);

  // Latest Booth actions ref for Web MIDI listener (prevents stale closures)
  const midiActionsRef = useRef<{
    toggleDeck: (deck: "A" | "B") => void;
    resetDeck: (deck: "A" | "B") => void;
    handleSyncDeck: (deck: "A" | "B") => void;
    cancelAutoMix: () => void;
    handleHotCueClick: (deck: "A" | "B", slot: number) => void;
    beatJump: (deck: "A" | "B", beats: number) => void;
    scratchJog: (deck: "A" | "B", delta: number) => void;
  }>({
    toggleDeck: () => {},
    resetDeck: () => {},
    handleSyncDeck: () => {},
    cancelAutoMix: () => {},
    handleHotCueClick: () => {},
    beatJump: () => {},
    scratchJog: () => {},
  });

  const beatJumpDeck = useCallback(
    (deck: "A" | "B", beats: number) => {
      const bpm = deck === "A" ? baseBpmA : baseBpmB;
      const nowTime = deck === "A" ? timeA : timeB;
      const dur = deck === "A" ? durA : durB;
      const deltaSec = (beats * 60) / Math.max(40, bpm || 120);
      const nextTime = Math.max(0, Math.min(dur > 0 ? dur : nowTime + Math.abs(deltaSec), nowTime + deltaSec));
      seekDeck(deck, nextTime);
    },
    [baseBpmA, baseBpmB, durA, durB, seekDeck, timeA, timeB]
  );

  const scratchJogDeck = useCallback(
    (deck: "A" | "B", delta: number) => {
      const audioEl = deck === "A" ? audioARef.current : audioBRef.current;
      if (!audioEl || !Number.isFinite(audioEl.duration) || audioEl.duration <= 0) return;
      const nextTime = Math.max(0, Math.min(audioEl.duration, audioEl.currentTime + delta * 0.065));
      audioEl.currentTime = nextTime;
    },
    []
  );

  useEffect(() => {
    midiActionsRef.current = {
      toggleDeck,
      resetDeck,
      handleSyncDeck,
      cancelAutoMix,
      handleHotCueClick,
      beatJump: beatJumpDeck,
      scratchJog: scratchJogDeck,
    };
  }, [beatJumpDeck, cancelAutoMix, handleHotCueClick, handleSyncDeck, resetDeck, scratchJogDeck, toggleDeck]);

  const handleMidiMessage = useCallback((event: MIDIMessageEvent) => {
    const input = event.target as MIDIInput | null;
    const filterId = selectedMidiInputIdRef.current;
    if (filterId !== "all" && input?.id && input.id !== filterId) return;

    const msg = parseMidiMessage(event.data);
    if (!msg || msg.msgType === "other") return;

    // Pair 14-bit CC MSB (0..31) with LSB (32..63) for 16,384-step precision on pitch & faders
    const now = performance.now();
    let effectiveMsg = msg;
    let raw14Value: number | null = null;

    if (msg.msgType === "cc") {
      if (msg.number < 32) {
        const key = `${msg.channel}:${msg.number}`;
        lastMsbAtRef.current.set(key, now);
        msb14ValuesRef.current.set(key, msg.value);
        const pairedLsb = lsb14ValuesRef.current.get(key);
        if (pairedLsb !== undefined) {
          raw14Value = combine14BitCc(msg.value, pairedLsb);
        }
      } else if (msg.number >= 32 && msg.number <= 63) {
        const msbNum = msg.number - 32;
        const key = `${msg.channel}:${msbNum}`;
        lsb14ValuesRef.current.set(key, msg.value);
        if (!hiRes14BitRef.current) {
          hiRes14BitRef.current = true;
          setHiRes14BitDetected(true);
        }
        const pairedMsb = msb14ValuesRef.current.get(key);
        // Only synthesize paired MSB message when a controller actually sent that MSB recently
        if (pairedMsb !== undefined && lastMsbAtRef.current.has(key)) {
          effectiveMsg = { msgType: "cc", channel: msg.channel, number: msbNum, value: pairedMsb };
          raw14Value = combine14BitCc(pairedMsb, msg.value);
        } else {
          return;
        }
      }
    }

    setLastMidiEvent({
      kind: effectiveMsg.msgType === "cc" ? "cc" : "note",
      channel: effectiveMsg.channel,
      number: effectiveMsg.number,
      value: raw14Value !== null ? Math.round(raw14Value / 128) : effectiveMsg.value,
      deviceName: input?.name || "MIDI Device",
      timestamp: Date.now(),
    });
    setMidiPulse(true);
    if (midiPulseTimerRef.current) window.clearTimeout(midiPulseTimerRef.current);
    midiPulseTimerRef.current = window.setTimeout(() => setMidiPulse(false), 180);

    // Handle active MIDI Learn capture
    const targetId = midiLearnTargetRef.current;
    if (targetId) {
      const spec = MIDI_CONTROLS.find((c) => c.id === targetId);
      const acceptable =
        spec?.mode === "continuous" || spec?.mode === "relative"
          ? effectiveMsg.msgType === "cc"
          : effectiveMsg.msgType === "noteon" ||
            (effectiveMsg.msgType === "cc" && effectiveMsg.value >= 64);
      if (!acceptable) return;

      const nextBinding = {
        kind: effectiveMsg.msgType === "cc" ? ("cc" as const) : ("note" as const),
        channel: effectiveMsg.channel,
        number: effectiveMsg.number,
      };
      setMidiMappings((prev) => {
        const next = { ...prev, [targetId]: nextBinding };
        saveMidiMappings(next);
        return next;
      });
      setMidiLearnTarget(null);
      return;
    }

    // Execute all matching active bindings
    const bindings = midiMappingsRef.current;
    const actions = midiActionsRef.current;

    (Object.keys(bindings) as MidiControlId[]).forEach((controlId) => {
      const b = bindings[controlId];
      if (!b || !bindingMatchesMessage(b, effectiveMsg)) return;

      setLastMatchedControlId(controlId);
      if (lastMatchedTimerRef.current) window.clearTimeout(lastMatchedTimerRef.current);
      lastMatchedTimerRef.current = window.setTimeout(() => setLastMatchedControlId(null), 260);

      switch (controlId) {
        case "crossfader":
          actions.cancelAutoMix();
          setCrossfader(
            raw14Value !== null
              ? cc14ToUnit(raw14Value, true, b.invert)
              : ccToUnit(effectiveMsg.value, true, b.invert)
          );
          break;
        case "deckA.volume":
          setVolA(
            raw14Value !== null
              ? cc14ToUnit(raw14Value, false, b.invert)
              : ccToUnit(effectiveMsg.value, false, b.invert)
          );
          break;
        case "deckB.volume":
          setVolB(
            raw14Value !== null
              ? cc14ToUnit(raw14Value, false, b.invert)
              : ccToUnit(effectiveMsg.value, false, b.invert)
          );
          break;
        case "deckA.play":
          if (isButtonPressMessage(b, effectiveMsg)) actions.toggleDeck("A");
          break;
        case "deckB.play":
          if (isButtonPressMessage(b, effectiveMsg)) actions.toggleDeck("B");
          break;
        case "deckA.cue":
          if (isButtonPressMessage(b, effectiveMsg)) actions.resetDeck("A");
          break;
        case "deckB.cue":
          if (isButtonPressMessage(b, effectiveMsg)) actions.resetDeck("B");
          break;
        case "deckA.sync":
          if (isButtonPressMessage(b, effectiveMsg)) actions.handleSyncDeck("A");
          break;
        case "deckB.sync":
          if (isButtonPressMessage(b, effectiveMsg)) actions.handleSyncDeck("B");
          break;
        case "deckA.pfl":
          if (isButtonPressMessage(b, effectiveMsg)) setPflA((v) => !v);
          break;
        case "deckB.pfl":
          if (isButtonPressMessage(b, effectiveMsg)) setPflB((v) => !v);
          break;
        case "deckA.jogBend": {
          const delta = decodeRelativeJog(effectiveMsg.value, b.invert);
          if (delta !== 0) {
            setNudgeA(Math.max(-0.08, Math.min(0.08, delta * 0.012)));
            if (jogBendTimerARef.current) window.clearTimeout(jogBendTimerARef.current);
            jogBendTimerARef.current = window.setTimeout(() => setNudgeA(0), 120);
          }
          break;
        }
        case "deckB.jogBend": {
          const delta = decodeRelativeJog(effectiveMsg.value, b.invert);
          if (delta !== 0) {
            setNudgeB(Math.max(-0.08, Math.min(0.08, delta * 0.012)));
            if (jogBendTimerBRef.current) window.clearTimeout(jogBendTimerBRef.current);
            jogBendTimerBRef.current = window.setTimeout(() => setNudgeB(0), 120);
          }
          break;
        }
        case "deckA.jogScratch": {
          const delta = decodeRelativeJog(effectiveMsg.value, b.invert);
          if (delta !== 0) actions.scratchJog("A", delta);
          break;
        }
        case "deckB.jogScratch": {
          const delta = decodeRelativeJog(effectiveMsg.value, b.invert);
          if (delta !== 0) actions.scratchJog("B", delta);
          break;
        }
        case "deckA.hotCue1":
          if (isButtonPressMessage(b, effectiveMsg)) actions.handleHotCueClick("A", 1);
          break;
        case "deckA.hotCue2":
          if (isButtonPressMessage(b, effectiveMsg)) actions.handleHotCueClick("A", 2);
          break;
        case "deckA.hotCue3":
          if (isButtonPressMessage(b, effectiveMsg)) actions.handleHotCueClick("A", 3);
          break;
        case "deckA.hotCue4":
          if (isButtonPressMessage(b, effectiveMsg)) actions.handleHotCueClick("A", 4);
          break;
        case "deckB.hotCue1":
          if (isButtonPressMessage(b, effectiveMsg)) actions.handleHotCueClick("B", 1);
          break;
        case "deckB.hotCue2":
          if (isButtonPressMessage(b, effectiveMsg)) actions.handleHotCueClick("B", 2);
          break;
        case "deckB.hotCue3":
          if (isButtonPressMessage(b, effectiveMsg)) actions.handleHotCueClick("B", 3);
          break;
        case "deckB.hotCue4":
          if (isButtonPressMessage(b, effectiveMsg)) actions.handleHotCueClick("B", 4);
          break;
        case "deckA.beatJumpBack":
          if (isButtonPressMessage(b, effectiveMsg)) actions.beatJump("A", -4);
          break;
        case "deckA.beatJumpFwd":
          if (isButtonPressMessage(b, effectiveMsg)) actions.beatJump("A", 4);
          break;
        case "deckB.beatJumpBack":
          if (isButtonPressMessage(b, effectiveMsg)) actions.beatJump("B", -4);
          break;
        case "deckB.beatJumpFwd":
          if (isButtonPressMessage(b, effectiveMsg)) actions.beatJump("B", 4);
          break;
        case "deckA.eqLow":
          setEqA((prev) => ({
            ...prev,
            low: raw14Value !== null ? cc14ToEqDb(raw14Value, b.invert) : ccToEqDb(effectiveMsg.value, b.invert),
          }));
          break;
        case "deckA.eqMid":
          setEqA((prev) => ({
            ...prev,
            mid: raw14Value !== null ? cc14ToEqDb(raw14Value, b.invert) : ccToEqDb(effectiveMsg.value, b.invert),
          }));
          break;
        case "deckA.eqHigh":
          setEqA((prev) => ({
            ...prev,
            high: raw14Value !== null ? cc14ToEqDb(raw14Value, b.invert) : ccToEqDb(effectiveMsg.value, b.invert),
          }));
          break;
        case "deckB.eqLow":
          setEqB((prev) => ({
            ...prev,
            low: raw14Value !== null ? cc14ToEqDb(raw14Value, b.invert) : ccToEqDb(effectiveMsg.value, b.invert),
          }));
          break;
        case "deckB.eqMid":
          setEqB((prev) => ({
            ...prev,
            mid: raw14Value !== null ? cc14ToEqDb(raw14Value, b.invert) : ccToEqDb(effectiveMsg.value, b.invert),
          }));
          break;
        case "deckB.eqHigh":
          setEqB((prev) => ({
            ...prev,
            high: raw14Value !== null ? cc14ToEqDb(raw14Value, b.invert) : ccToEqDb(effectiveMsg.value, b.invert),
          }));
          break;
        case "deckA.filter": {
          const val =
            raw14Value !== null
              ? cc14ToFilter(raw14Value, b.invert)
              : ccToFilter(effectiveMsg.value, b.invert);
          setFilterA(val);
          setFilterEnabledA(Math.abs(val) >= 2);
          break;
        }
        case "deckB.filter": {
          const val =
            raw14Value !== null
              ? cc14ToFilter(raw14Value, b.invert)
              : ccToFilter(effectiveMsg.value, b.invert);
          setFilterB(val);
          setFilterEnabledB(Math.abs(val) >= 2);
          break;
        }
        case "deckA.pitch":
          setRateA(
            raw14Value !== null
              ? cc14ToPitchRate(raw14Value, b.invert)
              : ccToPitchRate(effectiveMsg.value, b.invert)
          );
          break;
        case "deckB.pitch":
          setRateB(
            raw14Value !== null
              ? cc14ToPitchRate(raw14Value, b.invert)
              : ccToPitchRate(effectiveMsg.value, b.invert)
          );
          break;
        case "deckA.trim":
          setTrimA(
            raw14Value !== null
              ? cc14ToTrim(raw14Value, b.invert)
              : ccToTrim(effectiveMsg.value, b.invert)
          );
          break;
        case "deckB.trim":
          setTrimB(
            raw14Value !== null
              ? cc14ToTrim(raw14Value, b.invert)
              : ccToTrim(effectiveMsg.value, b.invert)
          );
          break;
      }
    });
  }, []);

  const syncMidiInputs = useCallback(
    (access: MIDIAccess) => {
      const list: MidiDeviceInfo[] = [];
      access.inputs.forEach((input) => {
        if (input.state === "connected") {
          list.push({
            id: input.id,
            name: input.name || "USB MIDI Controller",
            manufacturer: input.manufacturer || "",
            state: input.state,
          });
        }
        input.onmidimessage = handleMidiMessage;
      });
      setMidiDevices(list);
    },
    [handleMidiMessage]
  );

  const connectMidiAccess = useCallback(async () => {
    if (!midiSupported) {
      setMidiPermissionState("unsupported");
      return;
    }
    setMidiError(null);
    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      midiAccessRef.current = access;
      setMidiPermissionState("granted");
      syncMidiInputs(access);
      access.onstatechange = () => {
        syncMidiInputs(access);
      };
    } catch (err: any) {
      setMidiPermissionState("denied");
      setMidiError(
        err?.message || "MIDI access was denied. Allow MIDI device access in browser settings."
      );
    }
  }, [midiSupported, syncMidiInputs]);

  // Auto-attach Web MIDI if supported (plug & play when USB controller is connected)
  useEffect(() => {
    if (!midiSupported) return;
    connectMidiAccess();
    return () => {
      if (midiPulseTimerRef.current) window.clearTimeout(midiPulseTimerRef.current);
      if (lastMatchedTimerRef.current) window.clearTimeout(lastMatchedTimerRef.current);
      if (midiAccessRef.current) {
        midiAccessRef.current.inputs.forEach((input) => {
          input.onmidimessage = null;
        });
        midiAccessRef.current.onstatechange = null;
      }
    };
  }, [connectMidiAccess, midiSupported]);

  // Sync Play/Pause & PFL LED feedback out to hardware controllers
  useEffect(() => {
    sendMidiLedFeedback(midiAccessRef.current, midiMappings["deckA.play"], playingA);
    sendMidiLedFeedback(midiAccessRef.current, midiMappings["deckB.play"], playingB);
    sendMidiLedFeedback(midiAccessRef.current, midiMappings["deckA.pfl"], pflA);
    sendMidiLedFeedback(midiAccessRef.current, midiMappings["deckB.pfl"], pflB);
  }, [midiMappings, pflA, pflB, playingA, playingB]);

  const harmonicPair = getHarmonicMatch(deckATrack?.musicalKey, deckBTrack?.musicalKey);
  const [rawGainAVal, rawGainBVal] = computeCrossfaderGains(crossfader, curve);
  const gainAVal = rawGainAVal * volA;
  const gainBVal = rawGainBVal * volB;

  const renderMidiOverlayBadge = (controlId: MidiControlId) => {
    if (!midiOverlay) return null;
    const binding = midiMappings[controlId];
    const isLearning = midiLearnTarget === controlId;
    const isMatched = lastMatchedControlId === controlId;
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (e.shiftKey && midiPermissionState === "granted") {
            setMidiLearnTarget(isLearning ? null : controlId);
          } else {
            openMidiModalForControl(controlId);
          }
        }}
        title="Click to edit MIDI CC/Note/Channel (Shift+Click for instant MIDI Learn)"
        className={`px-1.5 py-0.5 rounded border text-[9px] font-mono tabular-nums transition-colors whitespace-nowrap shrink-0 ${
          isLearning
            ? "border-amber-400 bg-amber-400 text-zinc-950 font-bold"
            : isMatched
              ? "border-emerald-400 bg-emerald-500/25 text-emerald-200 font-semibold"
              : binding
                ? "border-amber-400/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
                : "border-white/20 bg-[#0b0b0d] text-zinc-400 hover:text-zinc-100"
        }`}
      >
        {isLearning ? "LEARN" : binding ? formatMidiBindingCompact(binding) : "+ MIDI"}
      </button>
    );
  };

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
    const filterRes = isA ? filterResA : filterResB;
    const setFilterRes = isA ? setFilterResA : setFilterResB;
    const filterStyle = isA ? filterStyleA : filterStyleB;
    const setFilterStyle = isA ? setFilterStyleA : setFilterStyleB;
    const deckAnalysis = isA ? analysisA : analysisB;
    const fx = isA ? fxA : fxB;
    const setFx = isA ? setFxA : setFxB;
    const effectiveBpm = isA ? effectiveBpmA : effectiveBpmB;
    const otherTrack = isA ? deckBTrack : deckATrack;
    const keyShiftHint =
      track?.musicalKey && otherTrack?.musicalKey
        ? suggestKeyShiftSemitones(otherTrack.musicalKey, track.musicalKey)
        : null;
    const cues = isA ? cuesA : cuesB;
    const loop = isA ? loopA : loopB;
    const setLoop = isA ? setLoopA : setLoopB;
    const analyser = isA ? analyserA : analyserB;
    const quantize = isA ? quantizeA : quantizeB;
    const setQuantize = isA ? setQuantizeA : setQuantizeB;
    const accent = isA ? "zinc" : "amber";
    const accentText = isA ? "text-zinc-200" : "text-amber-400";
    const activeBtn = isA
      ? "bg-zinc-100 text-zinc-950 border-zinc-100"
      : "bg-amber-500 text-zinc-950 border-amber-500";

    const remaining = dur > 0 ? Math.max(0, dur - time) : 0;
    const warningLevel: "none" | "warn" | "critical" =
      playing && dur > 35 && !loop?.active && remaining > 0.2 && remaining <= 12
        ? "critical"
        : playing && dur > 35 && !loop?.active && remaining > 12 && remaining <= 30
          ? "warn"
          : "none";

    const cardBorder =
      warningLevel === "critical"
        ? "border-rose-500/80 shadow-[0_0_24px_rgba(244,63,94,0.2)] animate-pulse"
        : warningLevel === "warn"
          ? "border-amber-500/60 shadow-[0_0_16px_rgba(245,158,11,0.14)]"
          : "border-white/[0.08]";

    return (
      <section
        className={`rounded-xl border ${cardBorder} bg-[#131317] ${
          compactBooth ? "p-3.5 gap-2.5" : "p-5 gap-4"
        } flex flex-col transition-colors`}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className={`text-xs font-mono font-semibold ${accentText}`}>Deck {deck}</div>
            {warningLevel !== "none" && (
              <span
                className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold tabular-nums ${
                  warningLevel === "critical"
                    ? "bg-rose-500/20 border border-rose-500/60 text-rose-300 animate-pulse"
                    : "bg-amber-500/15 border border-amber-500/50 text-amber-300"
                }`}
              >
                END -{formatClock(remaining)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 text-xs font-mono text-zinc-400 tabular-nums">
            <button
              type="button"
              aria-pressed={quantize}
              onClick={() => setQuantize((v) => !v)}
              title={
                quantize
                  ? "Quantize ON — Hot Cues, Beat Loops & Loop Rolls snap to beatgrid"
                  : "Quantize OFF — free manual cue and loop timing"
              }
              className={`px-1.5 py-0.5 rounded border text-[10px] font-mono transition-colors whitespace-nowrap ${
                quantize
                  ? "border-sky-500/50 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25"
                  : "border-white/10 bg-[#0b0b0d] text-zinc-500 hover:text-zinc-200"
              }`}
            >
              Q
            </button>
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
          className={`w-full rounded-lg border border-white/10 bg-[#0b0b0d] px-3 ${
            compactBooth ? "py-1.5 text-xs" : "py-2 text-sm"
          } text-zinc-100 focus:border-zinc-400 focus:outline-none`}
        >
          {tracks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title} ({t.bpm ? `${t.bpm} BPM · ` : ""}{t.duration})
            </option>
          ))}
        </select>

        {/* Interactive Jog / Scrub Platter + Transport + VU */}
        <div className={`flex items-center ${compactBooth ? "gap-3" : "gap-4"}`}>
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
            className={`relative ${
              compactBooth ? "w-14 h-14" : "w-20 h-20"
            } shrink-0 cursor-grab active:cursor-grabbing select-none touch-none`}
          >
            <div
              className={`${compactBooth ? "w-14 h-14" : "w-20 h-20"} rounded-full overflow-hidden border-2 ${
                isA ? "border-white/20 hover:border-zinc-300" : "border-amber-500/40 hover:border-amber-400"
              } bg-zinc-900 ${playing ? "animate-vinyl" : ""} pointer-events-none`}
            >
              <Artwork
                src={track?.imageUrl}
                alt={track?.title || `Deck ${deck} cover`}
                className={compactBooth ? "w-14 h-14" : "w-20 h-20"}
                rounded="rounded-full"
              />
            </div>
            <div
              className={`absolute inset-0 m-auto ${
                compactBooth ? "w-3 h-3" : "w-4 h-4"
              } rounded-full bg-[#0b0b0d] border pointer-events-none ${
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
              <div className="inline-flex items-center gap-1">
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
                {renderMidiOverlayBadge(isA ? "deckA.play" : "deckB.play")}
              </div>
              <div className="inline-flex items-center gap-1">
                <button
                  onClick={() => resetDeck(deck)}
                  className="px-2.5 py-1.5 rounded-lg border border-white/10 text-zinc-300 hover:bg-white/5 transition-colors text-xs flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Cue
                </button>
                {renderMidiOverlayBadge(isA ? "deckA.cue" : "deckB.cue")}
              </div>
              <div className="inline-flex items-center gap-1">
                <button
                  onClick={() => handleSyncDeck(deck)}
                  title={`Beat + Phase Sync to Deck ${isA ? "B" : "A"}`}
                  className="px-2.5 py-1.5 rounded-lg border border-white/15 text-zinc-200 hover:bg-white/10 transition-colors text-xs font-mono whitespace-nowrap shrink-0"
                >
                  Phase Sync
                </button>
                {renderMidiOverlayBadge(isA ? "deckA.sync" : "deckB.sync")}
              </div>
              <button
                type="button"
                onClick={() => handleTapTempo(deck)}
                title="Tap 4+ times to set BPM manually"
                className="px-2.5 py-1.5 rounded-lg border border-white/10 text-zinc-400 hover:text-zinc-100 hover:bg-white/5 transition-colors text-xs font-mono whitespace-nowrap shrink-0"
              >
                Tap
              </button>
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => (isA ? setPflA((v) => !v) : setPflB((v) => !v))}
                  title="Headphone Cue / PFL (pre-fader monitor)"
                  className={`px-2 py-1.5 rounded-lg border text-xs flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    (isA ? pflA : pflB)
                      ? "border-sky-400 bg-sky-500/20 text-sky-200 font-semibold"
                      : "border-white/10 text-zinc-400 hover:text-zinc-100 hover:bg-white/5"
                  }`}
                >
                  <Headphones className="w-3.5 h-3.5" />
                  PFL
                </button>
                {renderMidiOverlayBadge(isA ? "deckA.pfl" : "deckB.pfl")}
              </div>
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
            compact={compactBooth}
            onSeek={(sec) => seekDeck(deck, sec)}
          />
          <div className="flex justify-between text-[11px] font-mono tabular-nums">
            <span className="text-zinc-500">{formatClock(time)}</span>
            <span
              className={
                warningLevel === "critical"
                  ? "text-rose-400 font-semibold animate-pulse"
                  : warningLevel === "warn"
                    ? "text-amber-300 font-semibold"
                    : "text-zinc-500"
              }
            >
              -{formatClock(remaining)}
            </span>
          </div>
        </div>

        {/* Hot Cues (1–4) & Beat Loops */}
        <div className={`grid grid-cols-1 sm:grid-cols-2 ${compactBooth ? "gap-2 pt-1.5" : "gap-3 pt-2"} border-t border-white/[0.06]`}>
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
        <div className={`flex flex-wrap items-center justify-between gap-2 ${compactBooth ? "pt-1.5" : "pt-2"} border-t border-white/[0.06]`}>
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
        <div className={`${compactBooth ? "pt-2 gap-3" : "pt-3 gap-4"} border-t border-white/[0.06] flex flex-wrap items-center justify-between`}>
          <div className={`flex items-center ${compactBooth ? "gap-2.5" : "gap-4"}`}>
            <div className="flex flex-col items-center gap-1">
              <EqBandKnob
                label="Low"
                value={eq.low}
                killed={eqKill.low}
                onChange={(db) => setEq((prev) => ({ ...prev, low: db }))}
                onToggleKill={() => setEqKill((prev) => ({ ...prev, low: !prev.low }))}
                size={compactBooth ? "sm" : "md"}
                accent={accent}
              />
              {renderMidiOverlayBadge(isA ? "deckA.eqLow" : "deckB.eqLow")}
            </div>
            <div className="flex flex-col items-center gap-1">
              <EqBandKnob
                label="Mid"
                value={eq.mid}
                killed={eqKill.mid}
                onChange={(db) => setEq((prev) => ({ ...prev, mid: db }))}
                onToggleKill={() => setEqKill((prev) => ({ ...prev, mid: !prev.mid }))}
                size={compactBooth ? "sm" : "md"}
                accent={accent}
              />
              {renderMidiOverlayBadge(isA ? "deckA.eqMid" : "deckB.eqMid")}
            </div>
            <div className="flex flex-col items-center gap-1">
              <EqBandKnob
                label="High"
                value={eq.high}
                killed={eqKill.high}
                onChange={(db) => setEq((prev) => ({ ...prev, high: db }))}
                onToggleKill={() => setEqKill((prev) => ({ ...prev, high: !prev.high }))}
                size={compactBooth ? "sm" : "md"}
                accent={accent}
              />
              {renderMidiOverlayBadge(isA ? "deckA.eqHigh" : "deckB.eqHigh")}
            </div>
          </div>

          <div className="flex-1 min-w-[150px] max-w-[210px] space-y-2.5">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-zinc-400 tabular-nums">
                <div className="flex items-center gap-1.5">
                  <span>Pitch</span>
                  {renderMidiOverlayBadge(isA ? "deckA.pitch" : "deckB.pitch")}
                </div>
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

        {/* Auto-detected Phrase Markers (IN / DROP / OUT) + Harmonic Key Shift Advisor */}
        {(deckAnalysis || (keyShiftHint && keyShiftHint.semitones !== 0)) && (
          <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono">
            {deckAnalysis && (
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    const el = isA ? audioARef.current : audioBRef.current;
                    if (el) el.currentTime = deckAnalysis.mixInSec;
                    if (isA) setTimeA(deckAnalysis.mixInSec);
                    else setTimeB(deckAnalysis.mixInSec);
                  }}
                  title="Jump to detected Mix-In point"
                  className="px-1.5 py-0.5 rounded border border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                >
                  IN {formatClock(deckAnalysis.mixInSec)}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const el = isA ? audioARef.current : audioBRef.current;
                    if (el) el.currentTime = deckAnalysis.dropSec;
                    if (isA) setTimeA(deckAnalysis.dropSec);
                    else setTimeB(deckAnalysis.dropSec);
                  }}
                  title="Jump to detected energy drop"
                  className="px-1.5 py-0.5 rounded border border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
                >
                  DROP {formatClock(deckAnalysis.dropSec)}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const el = isA ? audioARef.current : audioBRef.current;
                    if (el) el.currentTime = deckAnalysis.outroStartSec;
                    if (isA) setTimeA(deckAnalysis.outroStartSec);
                    else setTimeB(deckAnalysis.outroStartSec);
                  }}
                  title="Jump to detected Auto-DJ Outro trigger"
                  className="px-1.5 py-0.5 rounded border border-sky-500/35 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20"
                >
                  OUT {formatClock(deckAnalysis.outroStartSec)}
                </button>
              </div>
            )}
            {keyShiftHint && keyShiftHint.semitones !== 0 && (
              <button
                type="button"
                onClick={() => {
                  const factor = Math.pow(2, keyShiftHint.semitones / 12);
                  if (isA) setKeyLockA(false);
                  else setKeyLockB(false);
                  setRate(Math.max(0.85, Math.min(1.15, factor)));
                }}
                title={`Transpose ${keyShiftHint.semitones > 0 ? "+" : ""}${keyShiftHint.semitones} semitone(s) to ${keyShiftHint.targetCode} (${keyShiftHint.targetLabel}) for harmonic match`}
                className="px-1.5 py-0.5 rounded border border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
              >
                Key {keyShiftHint.semitones > 0 ? "+" : ""}
                {keyShiftHint.semitones}st → {keyShiftHint.targetCode}
              </button>
            )}
          </div>
        )}

        {/* Xone:92 Resonant Dual Filter + Trim Gain */}
        <div className={`${compactBooth ? "pt-2 gap-3" : "pt-3 gap-4"} border-t border-white/[0.06] flex flex-wrap items-center justify-between`}>
          <div className="flex items-center gap-2.5">
            <FilterKnob
              value={filter}
              enabled={filterEnabled}
              resonance={filterRes}
              sweepStyle={filterStyle}
              onChange={(val) => {
                if (!filterEnabled && Math.abs(val) >= 2) setFilterEnabled(true);
                setFilter(val);
              }}
              onToggleEnabled={() => setFilterEnabled((v) => !v)}
              label={filterStyle === "bpf" ? "Xone BPF" : "LPF / HPF"}
              size={compactBooth ? "sm" : "md"}
              accent={accent}
            />
            <div className="space-y-1 min-w-[78px]">
              <div className="inline-flex rounded border border-white/10 bg-[#0b0b0d] p-0.5">
                <button
                  type="button"
                  onClick={() => setFilterStyle("dual")}
                  className={`px-1.5 py-0.5 rounded text-[9px] font-mono ${
                    filterStyle === "dual"
                      ? activeBtn
                      : "text-zinc-500 hover:text-zinc-200"
                  }`}
                >
                  LP/HP
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFilterStyle("bpf");
                    if (!filterEnabled) setFilterEnabled(true);
                  }}
                  className={`px-1.5 py-0.5 rounded text-[9px] font-mono ${
                    filterStyle === "bpf"
                      ? "bg-purple-500 text-white"
                      : "text-zinc-500 hover:text-zinc-200"
                  }`}
                >
                  BPF
                </button>
              </div>
              <label className="block space-y-0.5">
                <div className="flex justify-between text-[9px] font-mono text-zinc-500">
                  <span>RES Q</span>
                  <span>{filterRes.toFixed(1)}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={12}
                  step={0.5}
                  value={filterRes}
                  onChange={(e) => setFilterRes(Number(e.target.value))}
                  className={`studio-slider w-full ${isA ? "" : "amber"}`}
                />
              </label>
            </div>
            {renderMidiOverlayBadge(isA ? "deckA.filter" : "deckB.filter")}
          </div>
          <label className="flex-1 max-w-[140px] space-y-1">
            <div className="flex items-center justify-between gap-1 text-[11px] font-mono text-zinc-400 tabular-nums">
              <div className="flex items-center gap-1.5">
                <span>Trim Gain</span>
                {renderMidiOverlayBadge(isA ? "deckA.trim" : "deckB.trim")}
              </div>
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

        {/* FX Rack: Analog Dub Echo Send (Tape Damped) + Club Reverb */}
        <div className={`${compactBooth ? "pt-2 gap-2.5" : "pt-3 gap-3"} border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-2`}>
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-mono text-zinc-400">
              <span>Dub Send ({Math.round((fx.echoAmount / 0.75) * 100)}%)</span>
              <div className="inline-flex gap-0.5">
                {(["0.25", "0.375", "0.5", "0.75", "1"] as EchoDivision[]).map((div) => (
                  <button
                    key={div}
                    type="button"
                    onClick={() => setFx((prev) => ({ ...prev, echoDivision: div }))}
                    className={`px-1 py-0.5 rounded text-[9px] border transition-colors ${
                      fx.echoDivision === div
                        ? activeBtn
                        : "border-white/10 text-zinc-500 hover:text-zinc-200"
                    }`}
                  >
                    {div === "0.25"
                      ? "1/4"
                      : div === "0.375"
                        ? "3/8"
                        : div === "0.5"
                          ? "1/2"
                          : div === "0.75"
                            ? "3/4"
                            : "1b"}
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
            <div className="flex items-center gap-2 text-[9px] font-mono text-zinc-500">
              <span className="shrink-0">FB {Math.round((fx.echoFeedback ?? 0.48) * 100)}%</span>
              <input
                type="range"
                min={0.2}
                max={0.78}
                step={0.02}
                value={fx.echoFeedback ?? 0.48}
                onChange={(e) => setFx((prev) => ({ ...prev, echoFeedback: Number(e.target.value) }))}
                className={`studio-slider w-full ${isA ? "" : "amber"}`}
              />
            </div>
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
    <div className={compactBooth ? "space-y-3" : "space-y-5"}>
      <div className={`flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] ${compactBooth ? "pb-2.5" : "pb-4"}`}>
        <div>
          <h1 className={`${compactBooth ? "text-lg" : "text-2xl"} font-semibold tracking-tight text-zinc-100`}>
            {t("deckTitle")}
          </h1>
          {!compactBooth && <p className="mt-0.5 text-sm text-zinc-400">{t("deckSubtitle")}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={compactBooth}
            onClick={toggleCompactBooth}
            title="Compact booth layout for smaller laptop screens"
            className={`px-3 py-2 rounded-lg border text-xs transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              compactBooth
                ? "border-amber-500/50 bg-amber-500/15 text-amber-300"
                : "border-white/10 text-zinc-300 hover:bg-white/5"
            }`}
          >
            {compactBooth ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
            {compactBooth ? "Full Booth" : "Compact Booth"}
          </button>

          <button
            type="button"
            onClick={onOpenHarmonicGuide}
            className="px-3 py-2 rounded-lg border border-white/10 text-xs text-zinc-300 hover:bg-white/5 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Compass className="w-3.5 h-3.5" />
            {t("harmonicGuide")}
          </button>

          <div className="inline-flex items-center rounded-lg border border-white/10 overflow-hidden shrink-0">
            <button
              type="button"
              aria-expanded={showMidiPanel}
              onClick={() => {
                setMidiModalControl(null);
                setShowMidiPanel(true);
                if (midiSupported && midiPermissionState === "idle") {
                  connectMidiAccess();
                }
              }}
              title="Open interactive MIDI Learn & Controller Overlay Studio"
              className={`px-3 py-2 text-xs transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                showMidiPanel || midiPulse
                  ? "bg-amber-500/15 text-amber-300"
                  : midiDevices.length > 0
                    ? "bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                    : "text-zinc-300 hover:bg-white/5"
              }`}
            >
              <Usb className="w-3.5 h-3.5" />
              <span>MIDI</span>
              {midiDevices.length > 0 && (
                <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-[10px] font-mono text-emerald-200 tabular-nums">
                  {midiDevices.length}
                </span>
              )}
            </button>
            <button
              type="button"
              aria-pressed={midiOverlay}
              onClick={toggleMidiOverlay}
              title="Toggle live MIDI CC/Note overlay badges on Deck A, Deck B & Crossfader"
              className={`px-2 py-2 border-l border-white/10 text-xs transition-colors flex items-center gap-1 whitespace-nowrap ${
                midiOverlay
                  ? "bg-amber-500/20 text-amber-200"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5"
              }`}
            >
              {midiOverlay ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            </button>
          </div>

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

      {/* Active MIDI Learn floating status bar when overlay learn is armed */}
      {midiLearnTarget && !showMidiPanel && (
        <div className="rounded-lg border border-amber-400/50 bg-amber-500/10 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
          <span>
            MIDI Learn active for{" "}
            <span className="font-semibold text-amber-100">
              {MIDI_CONTROLS.find((c) => c.id === midiLearnTarget)?.label ?? midiLearnTarget}
            </span>
            {" · "}Move hardware knob/fader or press button (Esc to cancel)
          </span>
          <button
            type="button"
            onClick={() => setMidiLearnTarget(null)}
            className="px-2.5 py-1 rounded bg-amber-400 text-zinc-950 text-[11px] font-semibold"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Interactive MIDI Learn Modal & Physical DJ Controller Visualizer */}
      {showMidiPanel && (
        <MidiPanel
          supported={midiSupported}
          permissionState={midiPermissionState}
          midiError={midiError}
          devices={midiDevices}
          selectedInputId={selectedMidiInputId}
          onSelectInputId={setSelectedMidiInputId}
          onConnectMidi={connectMidiAccess}
          mappings={midiMappings}
          learnTarget={midiLearnTarget}
          initialSelectedControl={midiModalControl}
          onStartLearn={(id) => setMidiLearnTarget(id)}
          onCancelLearn={() => setMidiLearnTarget(null)}
          onSetBinding={(id, binding) => {
            setMidiMappings((prev) => {
              const next = { ...prev, [id]: binding };
              saveMidiMappings(next);
              return next;
            });
          }}
          onClearBinding={(id) => {
            setMidiMappings((prev) => {
              const next = { ...prev };
              delete next[id];
              saveMidiMappings(next);
              return next;
            });
          }}
          onToggleInvert={(id) => {
            setMidiMappings((prev) => {
              const cur = prev[id];
              if (!cur) return prev;
              const next = { ...prev, [id]: { ...cur, invert: !cur.invert } };
              saveMidiMappings(next);
              return next;
            });
          }}
          onApplyPreset={(presetKey) => {
            const preset = MIDI_PRESETS[presetKey];
            if (!preset) return;
            const next = { ...preset.mappings };
            setMidiMappings(next);
            saveMidiMappings(next);
            setMidiLearnTarget(null);
          }}
          onImportMappings={(next) => {
            setMidiMappings(next);
            saveMidiMappings(next);
            setMidiLearnTarget(null);
          }}
          onClearAll={() => {
            setMidiMappings({});
            saveMidiMappings({});
            setMidiLearnTarget(null);
          }}
          midiOverlay={midiOverlay}
          onToggleMidiOverlay={toggleMidiOverlay}
          lastEvent={lastMidiEvent}
          lastMatchedControlId={lastMatchedControlId}
          liveValues={{
            crossfader,
            volA,
            volB,
            playingA,
            playingB,
            pflA,
            pflB,
            eqA,
            eqB,
            filterA,
            filterB,
            rateA,
            rateB,
            trimA,
            trimB,
            hiRes14Bit: hiRes14BitDetected,
          }}
          onClose={() => {
            setMidiLearnTarget(null);
            setShowMidiPanel(false);
          }}
        />
      )}

      {/* Live Recording Tracklist Strip */}
      {isRecording && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/[0.06] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 text-xs text-rose-200 min-w-0">
            <span className="inline-flex items-center gap-1.5 font-semibold text-rose-300">
              <span className="w-2 h-2 rounded-full bg-rose-400 animate-pulse" />
              REC {formatClock(recSeconds)}
            </span>
            <span className="text-rose-200/40">·</span>
            <span className="inline-flex items-center gap-1 text-zinc-300 font-mono text-[11px]">
              <ListMusic className="w-3.5 h-3.5 text-rose-300" />
              {recTracklog.length} {recTracklog.length === 1 ? "track" : "tracks"} captured for .CUE
            </span>
            {recTracklog.length > 0 && (
              <span className="text-[11px] text-zinc-400 truncate max-w-[380px]">
                Latest: <span className="font-mono text-zinc-200">{formatClock(recTracklog[recTracklog.length - 1].startedAtSec)}</span> {recTracklog[recTracklog.length - 1].track.title}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handleManualCueMark}
            disabled={!deckATrack && !deckBTrack}
            title="Stamp active playing track at current recording time into .CUE sheet"
            className="px-2.5 py-1 rounded border border-rose-400/40 text-rose-200 text-[11px] font-medium hover:bg-rose-500/15 transition-colors disabled:opacity-40 inline-flex items-center gap-1"
          >
            <Plus className="w-3 h-3" />
            Mark CUE
          </button>
        </div>
      )}

      {/* Recorded Mix Download & Drive Save Banner */}
      {recordedMix && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/[0.07] px-4 py-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-emerald-200 flex flex-wrap items-center gap-2">
              <span>
                Live recording ready · <span className="font-mono">{recordedMix.mp3Filename}</span> ({recordedMix.sizeMb} MB raw)
              </span>
              <button
                type="button"
                onClick={() => setShowRecTracklist((v) => !v)}
                className="px-2 py-0.5 rounded border border-emerald-400/30 bg-emerald-500/10 text-[11px] font-mono text-emerald-200 hover:bg-emerald-500/20 inline-flex items-center gap-1"
              >
                <ListMusic className="w-3 h-3" />
                {recordedMix.tracklist.length} CUE {recordedMix.tracklist.length === 1 ? "track" : "tracks"}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={convertingRecMp3 || savingRecDrive}
                onClick={handleDownloadRecordingAsMp3}
                className="px-3 py-1.5 rounded-lg bg-amber-400 text-zinc-950 text-xs font-semibold hover:bg-amber-300 transition-colors disabled:opacity-50 flex items-center gap-1.5"
              >
                {convertingRecMp3 ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                {convertingRecMp3 ? "Mastering MP3..." : "Export MP3 320 kbps"}
              </button>
              <button
                type="button"
                onClick={handleDownloadRecordingCue}
                className="px-3 py-1.5 rounded-lg border border-emerald-400/40 text-emerald-200 text-xs font-medium hover:bg-emerald-500/10 transition-colors flex items-center gap-1.5"
              >
                <FileText className="w-3.5 h-3.5" />
                .CUE Sheet
              </button>
              {onSaveRecordingToDrive && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={savingRecDrive || convertingRecMp3}
                    onClick={handleSaveRecordingToDrive}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors disabled:opacity-50 flex items-center gap-1.5 ${
                      recDriveSaved
                        ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-200"
                        : "border-amber-400/50 bg-amber-400/15 text-amber-200 hover:bg-amber-400/25"
                    }`}
                  >
                    {savingRecDrive ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : recDriveSaved ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <HardDrive className="w-3.5 h-3.5" />
                    )}
                    {savingRecDrive
                      ? "Saving MP3 + .CUE..."
                      : recDriveSaved
                      ? "Saved to Drive"
                      : driveConnected
                      ? "Save MP3 + .CUE to Drive"
                      : "Sign in & Save to Drive"}
                  </button>
                  <label
                    className="inline-flex items-center gap-1.5 text-[11px] font-mono text-zinc-400 cursor-pointer"
                    title="Automatically upload future finished recordings to Google Drive"
                  >
                    <input
                      type="checkbox"
                      checked={autoSaveRecDrive}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setAutoSaveRecDrive(checked);
                        try {
                          localStorage.setItem(
                            "flow_studio_live_rec_autosave_drive_v1",
                            checked ? "1" : "0"
                          );
                        } catch {
                          // ignore storage error
                        }
                      }}
                      className="accent-emerald-500"
                    />
                    Auto-save
                  </label>
                </div>
              )}
              <a
                href={recordedMix.url}
                download={recordedMix.filename}
                className="px-3 py-1.5 rounded-lg border border-white/15 text-zinc-300 text-xs font-medium hover:bg-white/5 transition-colors flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Raw Audio
              </a>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(recordedMix.url);
                  setRecordedMix(null);
                  setRecDriveSaved(false);
                }}
                aria-label="Dismiss recorded mix"
                className="p-1 text-emerald-200/70 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {showRecTracklist && (
            <div className="pt-2 border-t border-emerald-500/20 space-y-1 text-[11px]">
              {recordedMix.tracklist.length === 0 ? (
                <p className="text-zinc-400">
                  No active deck tracks were logged during this take. Play a track on Deck A or B (or tap Mark CUE) while recording to populate the .CUE sheet.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                  {recordedMix.tracklist.map((entry, idx) => (
                    <div
                      key={`${entry.deck}-${entry.track.id}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded bg-[#0b0b0d]/80 px-2.5 py-1 border border-white/5"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-emerald-300 shrink-0">
                          {String(idx + 1).padStart(2, "0")}. {formatClock(entry.startedAtSec)}
                        </span>
                        <span className="text-zinc-200 truncate">{entry.track.title}</span>
                      </div>
                      <span className="font-mono text-[10px] text-zinc-500 shrink-0">
                        Deck {entry.deck} · {entry.bpm.toFixed(1)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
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
        compact={compactBooth}
      />

      <div className={`grid grid-cols-1 lg:grid-cols-2 ${compactBooth ? "gap-3" : "gap-5"} items-stretch`}>
        {renderDeck("A")}
        {renderDeck("B")}
      </div>

      {/* Crossfader + Master Bus (Side-by-Side in Compact Booth Mode) */}
      <div className={compactBooth ? "grid grid-cols-1 lg:grid-cols-2 gap-3 items-stretch" : "space-y-5"}>
      {/* Crossfader + Curve + Auto-Mix Console */}
      <section className={`rounded-xl border border-white/[0.08] bg-[#131317] ${compactBooth ? "px-4 py-3 space-y-2" : "px-5 py-4 space-y-3"}`}>
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono text-zinc-400">
          <div className="flex items-center gap-2">
            <span>Deck A ({Math.round(gainAVal * 100)}%)</span>
            {renderMidiOverlayBadge("crossfader")}
          </div>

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

        {/* Deck A & Deck B Channel Volume Faders */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400">
              <span className="flex items-center gap-1.5">
                Deck A Vol ({Math.round(volA * 100)}%)
                {renderMidiOverlayBadge("deckA.volume")}
              </span>
              {volA !== 1 && (
                <button
                  type="button"
                  onClick={() => setVolA(1)}
                  className="text-zinc-500 hover:text-zinc-200"
                >
                  100%
                </button>
              )}
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volA}
              onChange={(e) => setVolA(Number(e.target.value))}
              className="studio-slider w-full"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400">
              <span className="flex items-center gap-1.5 text-amber-400">
                Deck B Vol ({Math.round(volB * 100)}%)
                {renderMidiOverlayBadge("deckB.volume")}
              </span>
              {volB !== 1 && (
                <button
                  type="button"
                  onClick={() => setVolB(1)}
                  className="text-zinc-500 hover:text-zinc-200"
                >
                  100%
                </button>
              )}
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volB}
              onChange={(e) => setVolB(Number(e.target.value))}
              className="studio-slider w-full"
            />
          </div>
        </div>

        {/* Headphone Cue / PFL Monitor Controls */}
        <audio ref={cueAudioRef} hidden />
        <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-zinc-300">
            <Headphones className="w-3.5 h-3.5 text-sky-400" />
            <span className="font-medium">Headphone Cue / PFL</span>
            <button
              type="button"
              onClick={() => setCueSplitMono((v) => !v)}
              title="Split stereo output: Left = Headphone Cue, Right = Master (for TRS DJ splitter cable)"
              className={`px-2 py-0.5 rounded border text-[11px] font-mono transition-colors ${
                cueSplitMono
                  ? "border-sky-400/60 bg-sky-500/20 text-sky-200"
                  : "border-white/10 bg-[#0b0b0d] text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Split L/R: {cueSplitMono ? "ON" : "OFF"}
            </button>
            {audioOutputs.length > 0 && (
              <select
                value={cueSinkId}
                onFocus={() => void refreshAudioOutputs()}
                onChange={(e) => setCueSinkId(e.target.value)}
                aria-label="Headphone Output Device"
                className="rounded border border-white/10 bg-[#0b0b0d] px-2 py-0.5 text-[11px] text-zinc-300 max-w-[200px]"
              >
                <option value="">Default / Split L/R</option>
                {audioOutputs.map((dev, idx) => (
                  <option key={dev.deviceId || idx} value={dev.deviceId}>
                    {dev.label || `Audio Output ${idx + 1}`}
                  </option>
                ))}
              </select>
            )}
            {cueSinkError && (
              <span className="text-[11px] text-amber-300">{cueSinkError}</span>
            )}
          </div>
          <label className="flex items-center gap-2 text-[11px] font-mono text-zinc-400">
            <span className="text-sky-300">CUE</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={cueMix}
              onChange={(e) => setCueMix(Number(e.target.value))}
              className="studio-slider w-24"
            />
            <span className="text-amber-300">MST</span>
          </label>
        </div>

        {/* Auto-Mix Controls */}
        <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
            <ArrowLeftRight className="w-3.5 h-3.5 text-zinc-500" />
            <span>Auto-Mix</span>
            <div className="inline-flex rounded border border-white/10 bg-[#0b0b0d] p-0.5">
              <button
                type="button"
                onClick={() => {
                  setAutoMixStyle("troxler");
                  setAutoMixDuration((d) => Math.max(30, d));
                }}
                className={`px-2 py-0.5 rounded text-[10px] font-mono transition-colors ${
                  autoMixStyle === "troxler"
                    ? "bg-amber-500 text-zinc-950 font-semibold"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Seth Troxler (≥30s)
              </button>
              <button
                type="button"
                onClick={() => setAutoMixStyle("club")}
                className={`px-2 py-0.5 rounded text-[10px] font-mono transition-colors ${
                  autoMixStyle === "club"
                    ? "bg-zinc-200 text-zinc-950 font-semibold"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Club Swap
              </button>
            </div>
            <select
              value={autoMixStyle === "troxler" ? Math.max(30, autoMixDuration) : autoMixDuration}
              onChange={(e) => setAutoMixDuration(Number(e.target.value))}
              className="rounded border border-white/10 bg-[#0b0b0d] px-2 py-1 text-[11px] font-mono text-zinc-200"
            >
              {autoMixStyle === "club" && <option value={8}>8s</option>}
              {autoMixStyle === "club" && <option value={16}>16s</option>}
              <option value={30}>30s</option>
              <option value={32}>32s</option>
              <option value={48}>48s</option>
              <option value={64}>64s</option>
            </select>
            <button
              type="button"
              aria-pressed={autoMixSync}
              onClick={() => setAutoMixSync((v) => !v)}
              title="Beatmatch incoming deck tempo & phase to outgoing deck with Key Lock"
              className={`px-2 py-0.5 rounded border text-[11px] font-mono transition-colors ${
                autoMixSync
                  ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-300"
                  : "border-white/10 bg-[#0b0b0d] text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Sync BPM: {autoMixSync ? "ON" : "OFF"}
            </button>
            <button
              type="button"
              aria-pressed={autoDjEnabled}
              onClick={() => {
                setAutoDjEnabled((prev) => {
                  const next = !prev;
                  if (next) {
                    autoDjTriggeredKeyRef.current = null;
                    setAutoMixSync(true);
                  }
                  return next;
                });
              }}
              title="Automatically trigger 30s+ Seth Troxler transitions and queue the next track hands-free"
              className={`px-2 py-0.5 rounded border text-[11px] font-mono transition-colors ${
                autoDjEnabled
                  ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                  : "border-white/10 bg-[#0b0b0d] text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Auto-DJ: {autoDjEnabled ? "ON" : "OFF"}
            </button>
          </div>

          {autoMixingDir ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-mono text-amber-300">
                {autoMixingDir === "AtoB" ? "A → B" : "B → A"}
                {autoMixPhase ? ` · ${autoMixPhase}` : ""} · {autoMixProgress}% ({autoMixRemainingSec}s)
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
      <section className={`rounded-xl border border-white/[0.08] bg-[#131317] ${compactBooth ? "px-4 py-3 grid grid-cols-1 sm:grid-cols-2 gap-3" : "px-5 py-4 grid grid-cols-1 lg:grid-cols-2 gap-5"} items-center`}>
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
    </div>
  );
}
