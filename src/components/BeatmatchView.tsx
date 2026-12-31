import { useEffect, useRef } from "react";
import type { TrackAudioAnalysis } from "../utils/beatAnalysis";

interface BeatmatchViewProps {
  analysisA: TrackAudioAnalysis | null;
  analysisB: TrackAudioAnalysis | null;
  timeA: number;
  timeB: number;
  rateA: number;
  rateB: number;
  titleA: string;
  titleB: string;
  compact?: boolean;
}

export function BeatmatchView({
  analysisA,
  analysisB,
  timeA,
  timeB,
  rateA,
  rateB,
  titleA,
  titleB,
  compact = false,
}: BeatmatchViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const bpmA = (analysisA?.bpm ?? 126) * rateA;
  const bpmB = (analysisB?.bpm ?? 126) * rateB;
  const beatA = 60 / Math.max(40, bpmA);
  const beatB = 60 / Math.max(40, bpmB);
  const firstA = analysisA?.firstBeatSec ?? 0;
  const firstB = analysisB?.firstBeatSec ?? 0;

  // Compute live phase difference in milliseconds (-beat/2 .. +beat/2)
  const phaseA = ((((timeA - firstA) % beatA) + beatA) % beatA) / beatA;
  const phaseB = ((((timeB - firstB) % beatB) + beatB) % beatB) / beatB;
  let phaseDiff = phaseB - phaseA;
  if (phaseDiff > 0.5) phaseDiff -= 1;
  if (phaseDiff < -0.5) phaseDiff += 1;
  const phaseMs = Math.round(phaseDiff * beatA * 1000);
  const isLocked = Math.abs(phaseMs) <= 22 && Math.abs(bpmA - bpmB) <= 0.6;

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(240, container.clientWidth);
    const height = compact ? 68 : 96;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const halfWinSec = 5.5; // ±5.5 seconds around playhead
    const centerX = width * 0.5;
    const laneH = compact ? 28 : 40;

    const drawLane = (
      yTop: number,
      analysis: TrackAudioAnalysis | null,
      curTime: number,
      rate: number,
      color: string,
      dimColor: string
    ) => {
      if (!analysis || analysis.durationSec <= 0) return;
      const peaks = analysis.hiResPeaks;
      const dur = analysis.durationSec;
      const effBeat = 60 / Math.max(40, analysis.bpm * rate);
      const firstBeat = analysis.firstBeatSec;

      // Draw zoomed waveform bars in [-halfWinSec, +halfWinSec]
      const barStepPx = 3;
      for (let px = 0; px < width; px += barStepPx) {
        const dtReal = ((px - centerX) / width) * (halfWinSec * 2) * rate;
        const t = curTime + dtReal;
        if (t < 0 || t > dur) continue;
        const peakIdx = Math.min(peaks.length - 1, Math.max(0, Math.floor((t / dur) * peaks.length)));
        const val = peaks[peakIdx] ?? 0.2;
        const h = Math.max(2, val * (laneH - 8));
        const y = yTop + (laneH - h) * 0.5;
        ctx.fillStyle = px < centerX ? dimColor : color;
        ctx.fillRect(px, y, 2, h);
      }

      // Draw beatgrid lines aligned to detected firstBeatSec
      const minT = Math.max(0, curTime - halfWinSec * rate);
      const maxT = Math.min(dur, curTime + halfWinSec * rate);
      const beatPeriodOrig = 60 / Math.max(40, analysis.bpm);
      const firstK = Math.floor((minT - firstBeat) / beatPeriodOrig);
      const lastK = Math.ceil((maxT - firstBeat) / beatPeriodOrig);

      for (let k = firstK; k <= lastK; k++) {
        const beatT = firstBeat + k * beatPeriodOrig;
        if (beatT < 0 || beatT > dur) continue;
        const dtPlayed = (beatT - curTime) / rate;
        const bx = centerX + (dtPlayed / (halfWinSec * 2)) * width;
        if (bx < 0 || bx > width) continue;
        const isDownbeat = ((k % 4) + 4) % 4 === 0;
        ctx.fillStyle = isDownbeat ? "rgba(255,255,255,0.65)" : "rgba(255,255,255,0.18)";
        ctx.fillRect(Math.round(bx), yTop + (isDownbeat ? 1 : 6), isDownbeat ? 1.5 : 1, laneH - (isDownbeat ? 2 : 12));
      }
      void effBeat;
    };

    // Lane divider
    const midY = height * 0.5;
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(0, midY - 0.5, width, 1);

    drawLane(3, analysisA, timeA, rateA, "#e4e4e7", "rgba(228, 228, 231, 0.45)");
    drawLane(midY + 3, analysisB, timeB, rateB, "#f59e0b", "rgba(245, 158, 11, 0.45)");

    // Center playhead crosshair
    ctx.fillStyle = isLocked ? "#10b981" : "#ffffff";
    ctx.fillRect(Math.round(centerX) - 1, 0, 2, height);
  }, [analysisA, analysisB, timeA, timeB, rateA, rateB, isLocked, compact]);

  return (
    <section className={`rounded-xl border border-white/[0.08] bg-[#131317] ${compact ? "px-3.5 py-2.5 space-y-1.5" : "p-4 space-y-2.5"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-medium text-zinc-200">Beatmatch Parallel Grid</span>
          <span className="hidden sm:inline text-zinc-500 truncate max-w-[200px]">A: {titleA || "—"}</span>
          <span className="hidden sm:inline text-amber-400/80 truncate max-w-[200px]">B: {titleB || "—"}</span>
        </div>
        <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
          <span className="text-zinc-400">
            ΔBPM {(bpmB - bpmA >= 0 ? "+" : "")}{(bpmB - bpmA).toFixed(1)}
          </span>
          <span className={isLocked ? "text-emerald-400 font-semibold" : "text-zinc-400"}>
            {isLocked ? "Phase Locked" : `Phase ${phaseMs >= 0 ? "+" : ""}${phaseMs} ms`}
          </span>
        </div>
      </div>

      <div
        ref={containerRef}
        className={`w-full ${compact ? "h-[68px]" : "h-24"} rounded-lg border border-white/[0.08] bg-[#0b0b0d] overflow-hidden`}
      >
        <canvas ref={canvasRef} className={`block w-full ${compact ? "h-[68px]" : "h-24"}`} />
      </div>
    </section>
  );
}
