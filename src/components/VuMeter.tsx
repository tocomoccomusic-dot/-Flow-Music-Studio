import { useEffect, useRef } from "react";

interface VuMeterProps {
  analyser: AnalyserNode | null;
  isPlaying: boolean;
  accent?: "zinc" | "amber";
  orientation?: "horizontal" | "vertical";
}

export function VuMeter({
  analyser,
  isPlaying,
  accent = "zinc",
  orientation = "horizontal",
}: VuMeterProps) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const peakRef = useRef(0);

  useEffect(() => {
    let rafId = 0;
    const buffer = analyser ? new Uint8Array(analyser.fftSize) : null;

    const tick = () => {
      let level = 0;
      if (analyser && buffer && isPlaying) {
        analyser.getByteTimeDomainData(buffer);
        let sumSq = 0;
        for (let i = 0; i < buffer.length; i++) {
          const v = (buffer[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / buffer.length);
        level = Math.min(1, rms * 3.1);
      }
      // Smooth decay
      peakRef.current = level > peakRef.current ? level : peakRef.current * 0.86;
      const pct = Math.max(0, Math.min(100, peakRef.current * 100));

      const el = barRef.current;
      if (el) {
        if (orientation === "vertical") {
          el.style.transform = `scaleY(${pct / 100})`;
        } else {
          el.style.transform = `scaleX(${pct / 100})`;
        }
        el.style.backgroundColor =
          pct > 86 ? "#f43f5e" : accent === "amber" ? "#f59e0b" : "#10b981";
      }

      if (isPlaying || peakRef.current > 0.01) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [analyser, isPlaying, accent, orientation]);

  if (orientation === "vertical") {
    return (
      <div className="w-1.5 h-20 rounded-full bg-white/[0.08] overflow-hidden flex items-end" aria-hidden="true">
        <div
          ref={barRef}
          className="w-full h-full origin-bottom rounded-full"
          style={{ transform: "scaleY(0)", backgroundColor: accent === "amber" ? "#f59e0b" : "#10b981" }}
        />
      </div>
    );
  }

  return (
    <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden" aria-hidden="true">
      <div
        ref={barRef}
        className="h-full w-full origin-left rounded-full"
        style={{ transform: "scaleX(0)", backgroundColor: accent === "amber" ? "#f59e0b" : "#10b981" }}
      />
    </div>
  );
}
