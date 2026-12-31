import { useEffect, useRef, useState } from "react";
import type { HotCue } from "../utils/djStorage";
import { decodeTrackWaveform, getCachedWaveform } from "../utils/waveform";

interface WaveformViewProps {
  trackId: string | null | undefined;
  audioUrl: string | null | undefined;
  currentTime: number;
  duration: number;
  bpm: number | null | undefined;
  hotCues: HotCue[];
  loopStart: number | null;
  loopEnd: number | null;
  loopActive: boolean;
  accent?: "zinc" | "amber";
  compact?: boolean;
  onSeek: (timeSec: number) => void;
}

const CUE_COLORS = ["#f59e0b", "#10b981", "#38bdf8", "#f43f5e"];

export function WaveformView({
  trackId,
  audioUrl,
  currentTime,
  duration,
  bpm,
  hotCues,
  loopStart,
  loopEnd,
  loopActive,
  accent = "zinc",
  compact = false,
  onSeek,
}: WaveformViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [peaks, setPeaks] = useState<number[]>(() => getCachedWaveform(audioUrl) ?? []);
  const [loading, setLoading] = useState(false);
  const draggingRef = useRef(false);

  useEffect(() => {
    let active = true;
    const cached = getCachedWaveform(audioUrl);
    if (cached) {
      setPeaks(cached);
      setLoading(false);
      return;
    }
    if (!trackId) {
      setPeaks([]);
      return;
    }
    setLoading(true);
    decodeTrackWaveform(audioUrl, trackId, 140).then((data) => {
      if (!active) return;
      setPeaks(data);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [audioUrl, trackId]);

  // Draw waveform canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(120, container.clientWidth);
    const height = compact ? 44 : 64;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const safeDur = duration > 0 ? duration : 1;
    const progressRatio = Math.max(0, Math.min(1, currentTime / safeDur));
    const playheadX = progressRatio * width;

    // Loop region highlight
    if (loopStart !== null && loopEnd !== null && loopEnd > loopStart) {
      const lx1 = Math.max(0, (loopStart / safeDur) * width);
      const lx2 = Math.min(width, (loopEnd / safeDur) * width);
      ctx.fillStyle = loopActive
        ? accent === "amber"
          ? "rgba(245, 158, 11, 0.20)"
          : "rgba(16, 185, 129, 0.18)"
        : "rgba(255, 255, 255, 0.06)";
      ctx.fillRect(lx1, 0, Math.max(2, lx2 - lx1), height);
      ctx.strokeStyle = loopActive
        ? accent === "amber"
          ? "rgba(245, 158, 11, 0.75)"
          : "rgba(16, 185, 129, 0.75)"
        : "rgba(255, 255, 255, 0.25)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(lx1 + 0.5, 0);
      ctx.lineTo(lx1 + 0.5, height);
      ctx.moveTo(lx2 - 0.5, 0);
      ctx.lineTo(lx2 - 0.5, height);
      ctx.stroke();
    }

    // Subtle phrase/bar ticks (every 16 bars)
    if (bpm && bpm > 40 && duration > 10) {
      const bar16Sec = (60 / bpm) * 4 * 16;
      ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
      for (let t = bar16Sec; t < duration; t += bar16Sec) {
        const bx = (t / safeDur) * width;
        ctx.fillRect(Math.round(bx), height - 6, 1, 6);
      }
    }

    // Center hairline
    ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
    ctx.fillRect(0, height / 2 - 0.5, width, 1);

    // Waveform bars
    const count = peaks.length || 80;
    const step = width / count;
    const barW = Math.max(1.2, step * 0.62);
    const maxBarH = height - 12;

    for (let i = 0; i < count; i++) {
      const val = peaks.length > 0 ? peaks[i] : 0.22;
      const x = i * step + (step - barW) * 0.5;
      const h = Math.max(3, val * maxBarH);
      const y = (height - h) * 0.5;
      const played = x + barW <= playheadX;

      if (played) {
        ctx.fillStyle = accent === "amber" ? "#f59e0b" : "#e4e4e7";
      } else {
        ctx.fillStyle = loading ? "rgba(255,255,255,0.09)" : "rgba(255,255,255,0.22)";
      }
      ctx.fillRect(x, y, barW, h);
    }

    // Hot cue vertical markers
    for (const cue of hotCues) {
      const cx = Math.max(1, Math.min(width - 1, (cue.timeSec / safeDur) * width));
      const color = CUE_COLORS[(cue.slot - 1) % CUE_COLORS.length];
      ctx.fillStyle = color;
      ctx.fillRect(Math.round(cx), 0, 1.5, height);
      ctx.fillRect(Math.round(cx) - 1, 0, 11, 11);
      ctx.fillStyle = "#0b0b0d";
      ctx.font = "bold 8px JetBrains Mono, monospace";
      ctx.fillText(String(cue.slot), Math.round(cx) + 2, 8.5);
    }

    // Playhead cursor
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(Math.round(playheadX) - 0.5, 0, 1.5, height);
  }, [peaks, currentTime, duration, hotCues, loopStart, loopEnd, loopActive, accent, loading, bpm, compact]);

  const seekFromClientX = (clientX: number) => {
    const container = containerRef.current;
    if (!container || duration <= 0) return;
    const rect = container.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    onSeek(ratio * duration);
  };

  return (
    <div
      ref={containerRef}
      role="slider"
      tabIndex={0}
      aria-label="Track waveform seeker"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(currentTime)}
      onPointerDown={(e) => {
        draggingRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        seekFromClientX(e.clientX);
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current) return;
        seekFromClientX(e.clientX);
      }}
      onPointerUp={(e) => {
        draggingRef.current = false;
        e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          onSeek(Math.min(duration, currentTime + 5));
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          onSeek(Math.max(0, currentTime - 5));
        }
      }}
      className={`relative ${compact ? "h-11" : "h-16"} w-full rounded-lg border border-white/[0.08] bg-[#0b0b0d] overflow-hidden cursor-ew-resize select-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400`}
    >
      <canvas ref={canvasRef} className={`block w-full ${compact ? "h-11" : "h-16"}`} />
    </div>
  );
}
