import { useEffect, useRef } from "react";

interface SpectrumBarProps {
  analyser: AnalyserNode | null;
  isPlaying: boolean;
  height?: number;
  barCount?: number;
  accentColor?: string;
}

export function SpectrumBar({
  analyser,
  isPlaying,
  height = 28,
  barCount = 32,
  accentColor = "#e4e4e7",
}: SpectrumBarProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    const dataArray = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;

    const render = () => {
      const width = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, width, h);

      const gap = 2;
      const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);

      if (analyser && dataArray && isPlaying) {
        analyser.getByteFrequencyData(dataArray);
        for (let i = 0; i < barCount; i++) {
          const binIndex = Math.min(
            dataArray.length - 1,
            Math.floor((i / barCount) * (dataArray.length * 0.65))
          );
          const norm = dataArray[binIndex] / 255;
          const barH = Math.max(2, norm * h);
          const x = i * (barWidth + gap);
          const y = h - barH;
          ctx.fillStyle = norm > 0.72 ? "#f59e0b" : accentColor;
          ctx.globalAlpha = 0.35 + norm * 0.65;
          ctx.fillRect(x, y, barWidth, barH);
        }
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = "rgba(255,255,255,0.12)";
        for (let i = 0; i < barCount; i++) {
          const x = i * (barWidth + gap);
          ctx.fillRect(x, h - 2, barWidth, 2);
        }
      }

      if (isPlaying) {
        rafId = requestAnimationFrame(render);
      }
    };

    render();
    return () => cancelAnimationFrame(rafId);
  }, [analyser, isPlaying, barCount, accentColor]);

  return (
    <canvas
      ref={canvasRef}
      width={160}
      height={height}
      className="block w-full max-w-[160px] shrink-0"
      style={{ height: `${height}px` }}
      aria-hidden="true"
    />
  );
}
