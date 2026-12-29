import { useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import type { FlowTrack } from "../types";
import { Artwork } from "./Artwork";
import { FilterKnob } from "./FilterKnob";
import { HarmonicBadge } from "./HarmonicBadge";
import { applySweepFilter } from "../utils/filterAudio";
import { getHarmonicMatch } from "../utils/camelot";

interface DeckNodeGraph {
  audio: HTMLAudioElement;
  source: MediaElementAudioSourceNode;
  low: BiquadFilterNode;
  mid: BiquadFilterNode;
  high: BiquadFilterNode;
  sweep: BiquadFilterNode;
  gain: GainNode;
}

interface DjDeckViewProps {
  tracks: FlowTrack[];
  deckATrack: FlowTrack | null;
  deckBTrack: FlowTrack | null;
  onSelectDeckA: (track: FlowTrack) => void;
  onSelectDeckB: (track: FlowTrack) => void;
  onPauseGlobalPlayer: () => void;
}

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function DjDeckView({
  tracks,
  deckATrack,
  deckBTrack,
  onSelectDeckA,
  onSelectDeckB,
  onPauseGlobalPlayer,
}: DjDeckViewProps) {
  const ctxRef = useRef<AudioContext | null>(null);
  const nodeARef = useRef<DeckNodeGraph | null>(null);
  const nodeBRef = useRef<DeckNodeGraph | null>(null);
  const audioARef = useRef<HTMLAudioElement | null>(null);
  const audioBRef = useRef<HTMLAudioElement | null>(null);

  const [playingA, setPlayingA] = useState(false);
  const [playingB, setPlayingB] = useState(false);
  const [timeA, setTimeA] = useState(0);
  const [timeB, setTimeB] = useState(0);
  const [durA, setDurA] = useState(0);
  const [durB, setDurB] = useState(0);

  const [rateA, setRateA] = useState(1);
  const [rateB, setRateB] = useState(1);
  const [crossfader, setCrossfader] = useState(0.5); // 0 = A, 1 = B

  const [eqA, setEqA] = useState({ low: 0, mid: 0, high: 0 });
  const [eqB, setEqB] = useState({ low: 0, mid: 0, high: 0 });
  const [filterA, setFilterA] = useState(0);
  const [filterEnabledA, setFilterEnabledA] = useState(false);
  const [filterB, setFilterB] = useState(0);
  const [filterEnabledB, setFilterEnabledB] = useState(false);
  const [deckError, setDeckError] = useState<string | null>(null);

  const ensureGraph = (deck: "A" | "B"): DeckNodeGraph | null => {
    const audioEl = deck === "A" ? audioARef.current : audioBRef.current;
    if (!audioEl) return null;

    if (!ctxRef.current) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctxRef.current = new AudioCtx();
    }
    const ctx = ctxRef.current;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const ref = deck === "A" ? nodeARef : nodeBRef;
    if (ref.current) return ref.current;

    const source = ctx.createMediaElementSource(audioEl);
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

    const gain = ctx.createGain();

    source.connect(low);
    low.connect(mid);
    mid.connect(high);
    high.connect(sweep);
    sweep.connect(gain);
    gain.connect(ctx.destination);

    ref.current = { audio: audioEl, source, low, mid, high, sweep, gain };
    if (deck === "A") {
      applySweepFilter(sweep, ctx, filterA, filterEnabledA, 5.2);
    } else {
      applySweepFilter(sweep, ctx, filterB, filterEnabledB, 5.2);
    }
    return ref.current;
  };

  // Apply equal-power crossfader gains
  useEffect(() => {
    const gainA = Math.cos(crossfader * Math.PI * 0.5);
    const gainB = Math.sin(crossfader * Math.PI * 0.5);
    if (nodeARef.current && ctxRef.current) {
      nodeARef.current.gain.gain.setTargetAtTime(gainA, ctxRef.current.currentTime, 0.02);
    }
    if (nodeBRef.current && ctxRef.current) {
      nodeBRef.current.gain.gain.setTargetAtTime(gainB, ctxRef.current.currentTime, 0.02);
    }
  }, [crossfader, playingA, playingB]);

  // Apply EQ A
  useEffect(() => {
    if (nodeARef.current && ctxRef.current) {
      const t = ctxRef.current.currentTime;
      nodeARef.current.low.gain.setTargetAtTime(eqA.low, t, 0.03);
      nodeARef.current.mid.gain.setTargetAtTime(eqA.mid, t, 0.03);
      nodeARef.current.high.gain.setTargetAtTime(eqA.high, t, 0.03);
    }
  }, [eqA]);

  // Apply EQ B
  useEffect(() => {
    if (nodeBRef.current && ctxRef.current) {
      const t = ctxRef.current.currentTime;
      nodeBRef.current.low.gain.setTargetAtTime(eqB.low, t, 0.03);
      nodeBRef.current.mid.gain.setTargetAtTime(eqB.mid, t, 0.03);
      nodeBRef.current.high.gain.setTargetAtTime(eqB.high, t, 0.03);
    }
  }, [eqB]);

  // Apply resonant LPF/HPF sweep filters
  useEffect(() => {
    applySweepFilter(nodeARef.current?.sweep ?? null, ctxRef.current, filterA, filterEnabledA, 5.2);
  }, [filterA, filterEnabledA]);

  useEffect(() => {
    applySweepFilter(nodeBRef.current?.sweep ?? null, ctxRef.current, filterB, filterEnabledB, 5.2);
  }, [filterB, filterEnabledB]);

  // Apply playback rates
  useEffect(() => {
    if (audioARef.current) audioARef.current.playbackRate = rateA;
  }, [rateA]);
  useEffect(() => {
    if (audioBRef.current) audioBRef.current.playbackRate = rateB;
  }, [rateB]);

  // Reset play state when track changes
  useEffect(() => {
    setPlayingA(false);
    setTimeA(0);
    setDurA(deckATrack?.durationSec ?? 0);
    if (audioARef.current) {
      audioARef.current.pause();
      audioARef.current.currentTime = 0;
    }
  }, [deckATrack?.id]);

  useEffect(() => {
    setPlayingB(false);
    setTimeB(0);
    setDurB(deckBTrack?.durationSec ?? 0);
    if (audioBRef.current) {
      audioBRef.current.pause();
      audioBRef.current.currentTime = 0;
    }
  }, [deckBTrack?.id]);

  // Pause decks and close AudioContext on unmount
  useEffect(() => {
    return () => {
      audioARef.current?.pause();
      audioBRef.current?.pause();
      ctxRef.current?.close().catch(() => {});
    };
  }, []);

  const toggleDeck = async (deck: "A" | "B") => {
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
      const gainVal = deck === "A" ? Math.cos(crossfader * Math.PI * 0.5) : Math.sin(crossfader * Math.PI * 0.5);
      graph.gain.gain.setValueAtTime(gainVal, ctxRef.current.currentTime);
    }

    try {
      await audio.play();
      deck === "A" ? setPlayingA(true) : setPlayingB(true);
    } catch (err: any) {
      setDeckError(err?.message || `Unable to play Deck ${deck}.`);
    }
  };

  const resetDeck = (deck: "A" | "B") => {
    const audio = deck === "A" ? audioARef.current : audioBRef.current;
    if (audio) {
      audio.currentTime = 0;
      deck === "A" ? setTimeA(0) : setTimeB(0);
    }
  };

  const baseBpmA = deckATrack?.bpm ?? 126;
  const baseBpmB = deckBTrack?.bpm ?? 126;
  const harmonicPair = getHarmonicMatch(deckATrack?.musicalKey, deckBTrack?.musicalKey);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Dual Deck Mixer</h1>
          <p className="mt-1 text-sm text-zinc-400">
            Load two cuts from your session and blend with live 3-band EQ, pitch control, and equal-power crossfader.
          </p>
        </div>
        <div className="text-xs font-mono text-zinc-500">
          {tracks.length} tracks loaded
        </div>
      </div>

      {deckError && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {deckError}
        </div>
      )}

      {/* Hidden real HTML5 audio elements with CORS enabled for Web Audio EQ */}
      <audio
        ref={audioARef}
        src={deckATrack?.audioUrl ?? undefined}
        crossOrigin="anonymous"
        preload="metadata"
        onTimeUpdate={(e) => setTimeA(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDurA(e.currentTarget.duration || deckATrack?.durationSec || 0)}
        onEnded={() => setPlayingA(false)}
      />
      <audio
        ref={audioBRef}
        src={deckBTrack?.audioUrl ?? undefined}
        crossOrigin="anonymous"
        preload="metadata"
        onTimeUpdate={(e) => setTimeB(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDurB(e.currentTarget.duration || deckBTrack?.durationSec || 0)}
        onEnded={() => setPlayingB(false)}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        {/* DECK A */}
        <section className="rounded-xl border border-white/[0.08] bg-[#131317] p-6 flex flex-col gap-5">
          <div className="flex items-center justify-between gap-4">
            <div className="text-xs font-mono uppercase tracking-wider text-zinc-300">Deck A</div>
            <div className="flex items-center gap-2 text-xs font-mono text-zinc-400 tabular-nums">
              <span>{(baseBpmA * rateA).toFixed(1)} BPM</span>
              {deckATrack?.musicalKey && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{deckATrack.musicalKey}</span>
                  <HarmonicBadge
                    trackKey={deckATrack.musicalKey}
                    referenceKey={deckBTrack?.musicalKey}
                    showRelation={Boolean(deckBTrack?.musicalKey)}
                  />
                </>
              )}
            </div>
          </div>

          <select
            value={deckATrack?.id ?? ""}
            onChange={(e) => {
              const found = tracks.find((t) => t.id === e.target.value);
              if (found) onSelectDeckA(found);
            }}
            className="w-full rounded-lg border border-white/10 bg-[#0b0b0d] px-3 py-2 text-sm text-zinc-100 focus:border-zinc-400 focus:outline-none"
          >
            {tracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title} ({t.duration})
              </option>
            ))}
          </select>

          <div className="flex items-center gap-5">
            <div className="relative w-24 h-24 shrink-0">
              <div
                className={`w-24 h-24 rounded-full overflow-hidden border border-white/15 bg-zinc-900 ${
                  playingA ? "animate-vinyl" : ""
                }`}
              >
                <Artwork
                  src={deckATrack?.imageUrl}
                  alt={deckATrack?.title || "Deck A cover"}
                  className="w-24 h-24"
                  rounded="rounded-full"
                />
              </div>
              <div className="absolute inset-0 m-auto w-5 h-5 rounded-full bg-[#0b0b0d] border border-white/20" />
            </div>

            <div className="min-w-0 flex-1 space-y-1">
              <h2 className="text-base font-semibold text-zinc-100 truncate">
                {deckATrack?.title || "Select a track"}
              </h2>
              <p className="text-xs text-zinc-400 truncate">
                {deckATrack?.genre} · {deckATrack?.artist}
              </p>
              <div className="pt-2 flex items-center gap-2">
                <button
                  onClick={() => toggleDeck("A")}
                  disabled={!deckATrack?.audioUrl}
                  className="px-4 py-2 rounded-lg bg-zinc-100 text-zinc-950 text-xs font-semibold hover:bg-white transition-colors disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {playingA ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                  {playingA ? "Pause" : "Play"}
                </button>
                <button
                  onClick={() => resetDeck("A")}
                  className="px-3 py-2 rounded-lg border border-white/10 text-zinc-300 hover:bg-white/5 transition-colors text-xs flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Cue
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <input
              type="range"
              min={0}
              max={durA || 1}
              step={0.1}
              value={timeA}
              onChange={(e) => {
                const val = Number(e.target.value);
                setTimeA(val);
                if (audioARef.current) audioARef.current.currentTime = val;
              }}
              className="studio-slider w-full"
            />
            <div className="flex justify-between text-xs font-mono text-zinc-500">
              <span>{formatClock(timeA)}</span>
              <span>-{formatClock(Math.max(0, durA - timeA))}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t border-white/[0.06]">
            {(["low", "mid", "high"] as const).map((band) => (
              <label key={band} className="space-y-1.5">
                <div className="flex justify-between text-xs font-mono text-zinc-400">
                  <span className="capitalize">{band}</span>
                  <span>{eqA[band] > 0 ? `+${eqA[band]}` : eqA[band]}dB</span>
                </div>
                <input
                  type="range"
                  min={-15}
                  max={6}
                  step={1}
                  value={eqA[band]}
                  onChange={(e) => setEqA((prev) => ({ ...prev, [band]: Number(e.target.value) }))}
                  className="studio-slider w-full"
                />
              </label>
            ))}
            <label className="space-y-1.5">
              <div className="flex justify-between text-xs font-mono text-zinc-400">
                <span>Pitch</span>
                <span>{((rateA - 1) * 100).toFixed(1)}%</span>
              </div>
              <input
                type="range"
                min={0.9}
                max={1.1}
                step={0.005}
                value={rateA}
                onChange={(e) => setRateA(Number(e.target.value))}
                className="studio-slider w-full"
              />
            </label>
          </div>

          <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between gap-4">
            <FilterKnob
              value={filterA}
              enabled={filterEnabledA}
              onChange={(val) => {
                if (!filterEnabledA && Math.abs(val) >= 2) setFilterEnabledA(true);
                setFilterA(val);
              }}
              onToggleEnabled={() => setFilterEnabledA((v) => !v)}
              label="LPF / HPF"
              size="md"
              accent="zinc"
            />
            <span className="text-[11px] font-mono text-zinc-600 hidden sm:inline">
              Double-click knob to center
            </span>
          </div>
        </section>

        {/* DECK B */}
        <section className="rounded-xl border border-white/[0.08] bg-[#131317] p-6 flex flex-col gap-5">
          <div className="flex items-center justify-between gap-4">
            <div className="text-xs font-mono uppercase tracking-wider text-amber-400">Deck B</div>
            <div className="flex items-center gap-2 text-xs font-mono text-zinc-400 tabular-nums">
              <span>{(baseBpmB * rateB).toFixed(1)} BPM</span>
              {deckBTrack?.musicalKey && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{deckBTrack.musicalKey}</span>
                  <HarmonicBadge
                    trackKey={deckBTrack.musicalKey}
                    referenceKey={deckATrack?.musicalKey}
                    showRelation={Boolean(deckATrack?.musicalKey)}
                  />
                </>
              )}
            </div>
          </div>

          <select
            value={deckBTrack?.id ?? ""}
            onChange={(e) => {
              const found = tracks.find((t) => t.id === e.target.value);
              if (found) onSelectDeckB(found);
            }}
            className="w-full rounded-lg border border-white/10 bg-[#0b0b0d] px-3 py-2 text-sm text-zinc-100 focus:border-amber-400 focus:outline-none"
          >
            {tracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title} ({t.duration})
              </option>
            ))}
          </select>

          <div className="flex items-center gap-5">
            <div className="relative w-24 h-24 shrink-0">
              <div
                className={`w-24 h-24 rounded-full overflow-hidden border border-amber-500/30 bg-zinc-900 ${
                  playingB ? "animate-vinyl" : ""
                }`}
              >
                <Artwork
                  src={deckBTrack?.imageUrl}
                  alt={deckBTrack?.title || "Deck B cover"}
                  className="w-24 h-24"
                  rounded="rounded-full"
                />
              </div>
              <div className="absolute inset-0 m-auto w-5 h-5 rounded-full bg-[#0b0b0d] border border-amber-500/40" />
            </div>

            <div className="min-w-0 flex-1 space-y-1">
              <h2 className="text-base font-semibold text-zinc-100 truncate">
                {deckBTrack?.title || "Select a track"}
              </h2>
              <p className="text-xs text-zinc-400 truncate">
                {deckBTrack?.genre} · {deckBTrack?.artist}
              </p>
              <div className="pt-2 flex items-center gap-2">
                <button
                  onClick={() => toggleDeck("B")}
                  disabled={!deckBTrack?.audioUrl}
                  className="px-4 py-2 rounded-lg bg-amber-500 text-zinc-950 text-xs font-semibold hover:bg-amber-400 transition-colors disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {playingB ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                  {playingB ? "Pause" : "Play"}
                </button>
                <button
                  onClick={() => resetDeck("B")}
                  className="px-3 py-2 rounded-lg border border-white/10 text-zinc-300 hover:bg-white/5 transition-colors text-xs flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Cue
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <input
              type="range"
              min={0}
              max={durB || 1}
              step={0.1}
              value={timeB}
              onChange={(e) => {
                const val = Number(e.target.value);
                setTimeB(val);
                if (audioBRef.current) audioBRef.current.currentTime = val;
              }}
              className="studio-slider amber w-full"
            />
            <div className="flex justify-between text-xs font-mono text-zinc-500">
              <span>{formatClock(timeB)}</span>
              <span>-{formatClock(Math.max(0, durB - timeB))}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t border-white/[0.06]">
            {(["low", "mid", "high"] as const).map((band) => (
              <label key={band} className="space-y-1.5">
                <div className="flex justify-between text-xs font-mono text-zinc-400">
                  <span className="capitalize">{band}</span>
                  <span>{eqB[band] > 0 ? `+${eqB[band]}` : eqB[band]}dB</span>
                </div>
                <input
                  type="range"
                  min={-15}
                  max={6}
                  step={1}
                  value={eqB[band]}
                  onChange={(e) => setEqB((prev) => ({ ...prev, [band]: Number(e.target.value) }))}
                  className="studio-slider amber w-full"
                />
              </label>
            ))}
            <label className="space-y-1.5">
              <div className="flex justify-between text-xs font-mono text-zinc-400">
                <span>Pitch</span>
                <span>{((rateB - 1) * 100).toFixed(1)}%</span>
              </div>
              <input
                type="range"
                min={0.9}
                max={1.1}
                step={0.005}
                value={rateB}
                onChange={(e) => setRateB(Number(e.target.value))}
                className="studio-slider amber w-full"
              />
            </label>
          </div>

          <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between gap-4">
            <FilterKnob
              value={filterB}
              enabled={filterEnabledB}
              onChange={(val) => {
                if (!filterEnabledB && Math.abs(val) >= 2) setFilterEnabledB(true);
                setFilterB(val);
              }}
              onToggleEnabled={() => setFilterEnabledB((v) => !v)}
              label="LPF / HPF"
              size="md"
              accent="amber"
            />
            <span className="text-[11px] font-mono text-zinc-600 hidden sm:inline">
              Double-click knob to center
            </span>
          </div>
        </section>
      </div>

      {/* Equal-Power Crossfader Strip */}
      <section className="rounded-xl border border-white/[0.08] bg-[#131317] px-6 py-5">
        <div className="flex items-center justify-between gap-4 text-xs font-mono text-zinc-400 mb-3">
          <span>Deck A ({Math.round(Math.cos(crossfader * Math.PI * 0.5) * 100)}%)</span>
          <div className="flex items-center gap-3">
            {harmonicPair && (
              <span className="hidden sm:inline text-[11px] text-zinc-500" title={harmonicPair.description}>
                Harmony: <span className="text-zinc-200">{harmonicPair.shortLabel}</span>
              </span>
            )}
            <button
              onClick={() => setCrossfader(0.5)}
              className="text-zinc-500 hover:text-zinc-200 transition-colors"
            >
              Center
            </button>
          </div>
          <span className="text-amber-400">Deck B ({Math.round(Math.sin(crossfader * Math.PI * 0.5) * 100)}%)</span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={crossfader}
          onChange={(e) => setCrossfader(Number(e.target.value))}
          className="studio-slider w-full"
        />
      </section>
    </div>
  );
}
