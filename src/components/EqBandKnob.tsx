import { useEffect, useRef } from "react";
import { EQ_MAX_DB, EQ_MIN_DB, formatEqDb } from "../utils/eqAudio";

interface EqBandKnobProps {
  label: string;
  value: number; // -24 to +6 dB
  killed: boolean;
  onChange: (db: number) => void;
  onToggleKill: () => void;
  size?: "sm" | "md";
  accent?: "zinc" | "amber";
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

// Map -24..0 -> -135..0 deg and 0..+6 -> 0..+135 deg so 0 dB sits straight at 12 o'clock
function dbToAngle(db: number): number {
  const clamped = Math.max(EQ_MIN_DB, Math.min(EQ_MAX_DB, db));
  if (clamped <= 0) {
    return (clamped / Math.abs(EQ_MIN_DB)) * 135;
  }
  return (clamped / EQ_MAX_DB) * 135;
}

export function EqBandKnob({
  label,
  value,
  killed,
  onChange,
  onToggleKill,
  size = "md",
  accent = "zinc",
}: EqBandKnobProps) {
  const dragRef = useRef<{ startY: number; startVal: number } | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);

  const clamped = Math.max(EQ_MIN_DB, Math.min(EQ_MAX_DB, value));
  const angle = killed ? -135 : dbToAngle(clamped);

  const px = size === "sm" ? 30 : 44;
  const center = px / 2;
  const arcRadius = size === "sm" ? 12.5 : 18.5;
  const dialRadius = size === "sm" ? 8.5 : 13;
  const indicatorTip = polarToCartesian(center, center, dialRadius - 2, angle);

  const strokeColor = killed
    ? "#fb7185"
    : clamped > 0
      ? "#f59e0b"
      : clamped < 0
        ? accent === "amber"
          ? "#fbbf24"
          : "#d4d4d8"
        : "rgba(255,255,255,0.38)";

  const readout = formatEqDb(clamped, killed);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startY: e.clientY, startVal: clamped };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const dy = dragRef.current.startY - e.clientY;
    const next = Math.max(EQ_MIN_DB, Math.min(EQ_MAX_DB, Math.round(dragRef.current.startVal + dy * 0.25)));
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
      const step = e.deltaY < 0 ? 1 : -1;
      onChange(Math.max(EQ_MIN_DB, Math.min(EQ_MAX_DB, clamped + step)));
    };
    el.addEventListener("wheel", onNativeWheel, { passive: false });
    return () => el.removeEventListener("wheel", onNativeWheel);
  }, [clamped, onChange]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowUp" || e.key === "ArrowRight") {
      e.preventDefault();
      onChange(Math.min(EQ_MAX_DB, clamped + 1));
    } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
      e.preventDefault();
      onChange(Math.max(EQ_MIN_DB, clamped - 1));
    } else if (e.key === "Home" || e.key === "0") {
      e.preventDefault();
      onChange(0);
    }
  };

  if (size === "sm") {
    return (
      <div className="flex flex-col items-center gap-0.5 shrink-0">
        <div
          ref={knobRef}
          role="slider"
          tabIndex={0}
          aria-label={`${label} EQ`}
          aria-valuemin={EQ_MIN_DB}
          aria-valuemax={EQ_MAX_DB}
          aria-valuenow={clamped}
          aria-valuetext={readout}
          title={`${label} EQ (${readout}). Drag vertically or scroll; double-click to reset.`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onDoubleClick={() => onChange(0)}
          onKeyDown={handleKeyDown}
          className="cursor-ns-resize select-none touch-none rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
          style={{ width: px, height: px }}
        >
          <svg width={px} height={px} viewBox={`0 0 ${px} ${px}`} className="block">
            <path
              d={describeArc(center, center, arcRadius, -135, 135)}
              fill="none"
              stroke="rgba(255,255,255,0.12)"
              strokeWidth={2}
              strokeLinecap="round"
            />
            {Math.abs(angle) >= 3 && (
              <path
                d={describeArc(center, center, arcRadius, 0, angle)}
                fill="none"
                stroke={strokeColor}
                strokeWidth={2}
                strokeLinecap="round"
              />
            )}
            <circle
              cx={center}
              cy={center}
              r={dialRadius}
              fill="#19191f"
              stroke={killed ? "rgba(251,113,133,0.55)" : "rgba(255,255,255,0.22)"}
              strokeWidth={1.1}
            />
            <line
              x1={center}
              y1={center}
              x2={indicatorTip.x}
              y2={indicatorTip.y}
              stroke={strokeColor}
              strokeWidth={1.8}
              strokeLinecap="round"
            />
          </svg>
        </div>

        <button
          type="button"
          onClick={onToggleKill}
          aria-pressed={killed}
          title={killed ? `Restore ${label} band` : `Kill ${label} frequency band`}
          className={`px-1 rounded text-[9px] font-mono leading-tight transition-colors whitespace-nowrap ${
            killed
              ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
              : "text-zinc-500 hover:text-zinc-200 border border-transparent"
          }`}
        >
          {killed ? "KILL" : label}
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-1.5">
      <div
        ref={knobRef}
        role="slider"
        tabIndex={0}
        aria-label={`${label} EQ`}
        aria-valuemin={EQ_MIN_DB}
        aria-valuemax={EQ_MAX_DB}
        aria-valuenow={clamped}
        aria-valuetext={readout}
        title={`${label} EQ (${readout}). Drag vertically or scroll; double-click to reset 0dB.`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDoubleClick={() => onChange(0)}
        onKeyDown={handleKeyDown}
        className="cursor-ns-resize select-none touch-none rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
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
          {Math.abs(angle) >= 3 && (
            <path
              d={describeArc(center, center, arcRadius, 0, angle)}
              fill="none"
              stroke={strokeColor}
              strokeWidth={2.5}
              strokeLinecap="round"
            />
          )}
          <circle cx={center} cy={center - arcRadius - 2} r={1.1} fill="rgba(255,255,255,0.4)" />
          <circle
            cx={center}
            cy={center}
            r={dialRadius}
            fill="#19191f"
            stroke={killed ? "rgba(251,113,133,0.55)" : "rgba(255,255,255,0.26)"}
            strokeWidth={1.3}
          />
          <line
            x1={center}
            y1={center}
            x2={indicatorTip.x}
            y2={indicatorTip.y}
            stroke={strokeColor}
            strokeWidth={2}
            strokeLinecap="round"
          />
        </svg>
      </div>

      <div className="flex flex-col items-center gap-0.5">
        <span className="text-[10px] font-mono text-zinc-400 tabular-nums">{readout}</span>
        <button
          type="button"
          onClick={onToggleKill}
          aria-pressed={killed}
          className={`px-2 py-0.5 rounded border text-[10px] font-mono transition-colors whitespace-nowrap ${
            killed
              ? "border-rose-500/50 bg-rose-500/20 text-rose-300"
              : "border-white/10 text-zinc-400 hover:text-zinc-100 hover:border-white/25"
          }`}
        >
          {killed ? `${label} Off` : label}
        </button>
      </div>
    </div>
  );
}
