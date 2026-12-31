import { useEffect, useRef } from "react";
import {
  FILTER_MAX,
  FILTER_MIN,
  formatFilterReadout,
  type FilterSweepStyle,
} from "../utils/filterAudio";

interface FilterKnobProps {
  value: number; // -100 (LPF) to 0 (flat) to +100 (HPF)
  enabled: boolean;
  onChange: (value: number) => void;
  onToggleEnabled: () => void;
  label?: string;
  size?: "sm" | "md";
  accent?: "zinc" | "amber";
  resonance?: number;
  sweepStyle?: FilterSweepStyle;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const low = Math.min(startAngle, endAngle);
  const high = Math.max(startAngle, endAngle);
  const start = polarToCartesian(cx, cy, r, low);
  const end = polarToCartesian(cx, cy, r, high);
  const largeArc = high - low <= 180 ? "0" : "1";
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 1 ${end.x} ${end.y}`;
}

export function FilterKnob({
  value,
  enabled,
  onChange,
  onToggleEnabled,
  label = "Filter",
  size = "md",
  accent = "zinc",
  resonance = 4.5,
  sweepStyle = "dual",
}: FilterKnobProps) {
  const dragRef = useRef<{ startY: number; startVal: number } | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const clamped = Math.max(FILTER_MIN, Math.min(FILTER_MAX, value));
  // Angle maps -100 -> -135deg, 0 -> 0deg (12 o'clock), +100 -> +135deg
  const angle = (clamped / 100) * 135;

  const px = size === "sm" ? 36 : 52;
  const center = px / 2;
  const arcRadius = size === "sm" ? 15 : 22;
  const dialRadius = size === "sm" ? 10 : 15;

  const indicatorTip = polarToCartesian(center, center, dialRadius - 2, angle);
  const isLpf = clamped <= -2;
  const isHpf = clamped >= 2;
  const activeStroke = !enabled
    ? "rgba(255,255,255,0.18)"
    : sweepStyle === "bpf"
      ? "#a855f7"
      : isLpf
        ? "#38bdf8"
        : isHpf
          ? accent === "amber"
            ? "#f59e0b"
            : "#f59e0b"
          : "rgba(255,255,255,0.35)";

  const readout = formatFilterReadout(clamped, enabled, resonance, sweepStyle);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startY: e.clientY, startVal: clamped };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const dy = dragRef.current.startY - e.clientY;
    const next = Math.max(FILTER_MIN, Math.min(FILTER_MAX, Math.round(dragRef.current.startVal + dy * 1.15)));
    onChange(next);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
  };

  useEffect(() => {
    const el = knobRef.current;
    if (!el) return;
    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const step = e.deltaY < 0 ? 5 : -5;
      onChange(Math.max(FILTER_MIN, Math.min(FILTER_MAX, clamped + step)));
    };
    el.addEventListener("wheel", onNativeWheel, { passive: false });
    return () => el.removeEventListener("wheel", onNativeWheel);
  }, [clamped, onChange]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowUp" || e.key === "ArrowRight") {
      e.preventDefault();
      onChange(Math.min(FILTER_MAX, clamped + 5));
    } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
      e.preventDefault();
      onChange(Math.max(FILTER_MIN, clamped - 5));
    } else if (e.key === "Home" || e.key === "0") {
      e.preventDefault();
      onChange(0);
    }
  };

  if (size === "sm") {
    return (
      <div className="flex items-center gap-2 shrink-0">
        <div
          ref={knobRef}
          role="slider"
          tabIndex={0}
          aria-label="Filter sweep (left low-pass, right high-pass)"
          aria-valuemin={FILTER_MIN}
          aria-valuemax={FILTER_MAX}
          aria-valuenow={clamped}
          aria-valuetext={readout}
          title="Drag vertically or scroll to sweep LPF / HPF. Double-click to center."
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onDoubleClick={() => onChange(0)}
          onKeyDown={handleKeyDown}
          className="relative cursor-ns-resize select-none touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 rounded-full"
          style={{ width: px, height: px }}
        >
          <svg width={px} height={px} viewBox={`0 0 ${px} ${px}`} className="block">
            <path
              d={describeArc(center, center, arcRadius, -135, 135)}
              fill="none"
              stroke="rgba(255,255,255,0.12)"
              strokeWidth={2.5}
              strokeLinecap="round"
            />
            {Math.abs(angle) >= 2 && (
              <path
                d={describeArc(center, center, arcRadius, 0, angle)}
                fill="none"
                stroke={activeStroke}
                strokeWidth={2.5}
                strokeLinecap="round"
              />
            )}
            <circle
              cx={center}
              cy={center}
              r={dialRadius}
              fill="#19191f"
              stroke={enabled ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.1)"}
              strokeWidth={1.2}
            />
            <line
              x1={center}
              y1={center}
              x2={indicatorTip.x}
              y2={indicatorTip.y}
              stroke={activeStroke}
              strokeWidth={2}
              strokeLinecap="round"
            />
          </svg>
        </div>

        <button
          type="button"
          onClick={onToggleEnabled}
          aria-pressed={enabled}
          title={enabled ? "Bypass resonant filter" : "Enable resonant filter"}
          className={`px-2 py-1 rounded border text-[10px] font-mono leading-tight transition-colors whitespace-nowrap shrink-0 ${
            enabled
              ? isLpf
                ? "border-sky-400/40 bg-sky-500/15 text-sky-300"
                : isHpf
                  ? "border-amber-400/40 bg-amber-500/15 text-amber-300"
                  : "border-white/25 bg-white/10 text-zinc-100"
              : "border-white/10 bg-transparent text-zinc-500 hover:text-zinc-300"
          }`}
        >
          {readout}
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3">
      <div
        ref={knobRef}
        role="slider"
        tabIndex={0}
        aria-label={`${label} sweep (left low-pass, right high-pass)`}
        aria-valuemin={FILTER_MIN}
        aria-valuemax={FILTER_MAX}
        aria-valuenow={clamped}
        aria-valuetext={readout}
        title="Drag vertically or scroll to sweep LPF / HPF. Double-click to reset."
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDoubleClick={() => onChange(0)}
        onKeyDown={handleKeyDown}
        className="relative cursor-ns-resize select-none touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 rounded-full shrink-0"
        style={{ width: px, height: px }}
      >
        <svg width={px} height={px} viewBox={`0 0 ${px} ${px}`} className="block">
          <path
            d={describeArc(center, center, arcRadius, -135, 135)}
            fill="none"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth={3}
            strokeLinecap="round"
          />
          {Math.abs(angle) >= 2 && (
            <path
              d={describeArc(center, center, arcRadius, 0, angle)}
              fill="none"
              stroke={activeStroke}
              strokeWidth={3}
              strokeLinecap="round"
            />
          )}
          {/* Center notch tick */}
          <circle cx={center} cy={center - arcRadius - 2} r={1.2} fill="rgba(255,255,255,0.4)" />
          <circle
            cx={center}
            cy={center}
            r={dialRadius}
            fill="#19191f"
            stroke={enabled ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.1)"}
            strokeWidth={1.4}
          />
          <line
            x1={center}
            y1={center}
            x2={indicatorTip.x}
            y2={indicatorTip.y}
            stroke={activeStroke}
            strokeWidth={2.2}
            strokeLinecap="round"
          />
        </svg>
      </div>

      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono text-zinc-400">{label}</span>
          <button
            type="button"
            onClick={onToggleEnabled}
            aria-pressed={enabled}
            className={`px-2 py-0.5 rounded border text-[10px] font-mono transition-colors whitespace-nowrap shrink-0 ${
              enabled
                ? accent === "amber"
                  ? "border-amber-400/50 bg-amber-500/15 text-amber-300"
                  : "border-white/30 bg-white/10 text-zinc-100"
                : "border-white/10 text-zinc-500 hover:text-zinc-300"
            }`}
          >
            {enabled ? "On" : "Off"}
          </button>
        </div>
        <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
          <span className={enabled && isLpf ? "text-sky-300" : enabled && isHpf ? "text-amber-300" : "text-zinc-500"}>
            {readout}
          </span>
          {clamped !== 0 && (
            <button
              type="button"
              onClick={() => onChange(0)}
              className="text-zinc-600 hover:text-zinc-300 transition-colors"
            >
              Reset
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
