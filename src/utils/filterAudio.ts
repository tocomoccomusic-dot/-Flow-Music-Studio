export const FILTER_MIN = -100;
export const FILTER_MAX = 100;
const DEAD_ZONE = 2;

export type FilterSweepStyle = "dual" | "bpf";

export interface FilterParams {
  type: BiquadFilterType;
  frequency: number;
  q: number;
  mode: "bypass" | "flat" | "lpf" | "hpf" | "bpf";
}

export function computeFilterParams(
  value: number,
  enabled: boolean,
  resonance = 4.5,
  sweepStyle: FilterSweepStyle = "dual"
): FilterParams {
  if (!enabled) {
    return { type: "lowpass", frequency: 20000, q: 0.0001, mode: "bypass" };
  }

  const clamped = Math.max(FILTER_MIN, Math.min(FILTER_MAX, value));
  if (Math.abs(clamped) < DEAD_ZONE) {
    return { type: "lowpass", frequency: 20000, q: 0.0001, mode: "flat" };
  }

  // Xone:92-style resonant bandpass sweep across the full knob range (-100..+100)
  if (sweepStyle === "bpf") {
    const t = (clamped + 100) / 200; // 0..1
    const minFreq = 120;
    const maxFreq = 6800;
    const freq = minFreq * Math.pow(maxFreq / minFreq, t);
    const q = Math.max(0.8, Math.min(12, resonance * 0.75 + 1.2));
    return { type: "bandpass", frequency: freq, q, mode: "bpf" };
  }

  if (clamped < 0) {
    // Low-pass sweep: 18000 Hz (near center) -> 120 Hz (full left)
    const norm = Math.abs(clamped) / 100;
    const minFreq = 120;
    const maxFreq = 18000;
    const freq = maxFreq * Math.pow(minFreq / maxFreq, norm);
    // Gentle Q rise as sweep deepens for classic Xone:92 resonant color
    const q = 0.7 + norm * Math.max(0.5, resonance);
    return { type: "lowpass", frequency: freq, q, mode: "lpf" };
  }

  // High-pass sweep: 25 Hz (near center) -> 6800 Hz (full right)
  const norm = clamped / 100;
  const minFreq = 25;
  const maxFreq = 6800;
  const freq = minFreq * Math.pow(maxFreq / minFreq, norm);
  const q = 0.7 + norm * Math.max(0.5, resonance);
  return { type: "highpass", frequency: freq, q, mode: "hpf" };
}

export function applySweepFilter(
  node: BiquadFilterNode | null,
  ctx: AudioContext | null,
  value: number,
  enabled: boolean,
  resonance = 4.5,
  sweepStyle: FilterSweepStyle = "dual"
): void {
  if (!node || !ctx) return;
  const params = computeFilterParams(value, enabled, resonance, sweepStyle);
  const t = ctx.currentTime;
  if (node.type !== params.type) {
    node.type = params.type;
  }
  node.frequency.setTargetAtTime(params.frequency, t, 0.025);
  node.Q.setTargetAtTime(params.q, t, 0.025);
}

export function formatFrequency(hz: number): string {
  if (hz >= 1000) {
    return `${(hz / 1000).toFixed(hz >= 10000 ? 0 : 1)}kHz`;
  }
  return `${Math.round(hz)}Hz`;
}

export function formatFilterReadout(
  value: number,
  enabled: boolean,
  resonance = 4.5,
  sweepStyle: FilterSweepStyle = "dual"
): string {
  const params = computeFilterParams(value, enabled, resonance, sweepStyle);
  if (params.mode === "bypass") return "Off";
  if (params.mode === "flat") return "Flat";
  const prefix = params.mode === "lpf" ? "LPF" : params.mode === "bpf" ? "BPF" : "HPF";
  return `${prefix} ${formatFrequency(params.frequency)}`;
}
