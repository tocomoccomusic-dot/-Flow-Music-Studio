export type EqBandKey = "low" | "mid" | "high";

export interface EqState {
  low: number; // -24 to +6 dB
  mid: number;
  high: number;
}

export interface EqKillState {
  low: boolean;
  mid: boolean;
  high: boolean;
}

export const EQ_MIN_DB = -24;
export const EQ_MAX_DB = 6;
export const EQ_KILL_DB = -40;

export const DEFAULT_EQ_STATE: EqState = { low: 0, mid: 0, high: 0 };
export const DEFAULT_EQ_KILL: EqKillState = { low: false, mid: false, high: false };

export interface EqNodes {
  low: BiquadFilterNode;
  mid: BiquadFilterNode;
  high: BiquadFilterNode;
}

export function createEqNodes(ctx: AudioContext): EqNodes {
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

  return { low, mid, high };
}

export function applyEqNodes(
  nodes: EqNodes | null,
  ctx: AudioContext | null,
  eq: EqState,
  kill: EqKillState
): void {
  if (!nodes || !ctx) return;
  const t = ctx.currentTime;
  nodes.low.gain.setTargetAtTime(kill.low ? EQ_KILL_DB : eq.low, t, 0.025);
  nodes.mid.gain.setTargetAtTime(kill.mid ? EQ_KILL_DB : eq.mid, t, 0.025);
  nodes.high.gain.setTargetAtTime(kill.high ? EQ_KILL_DB : eq.high, t, 0.025);
}

export function formatEqDb(value: number, killed: boolean): string {
  if (killed) return "KILL";
  if (value === 0) return "0dB";
  return `${value > 0 ? "+" : ""}${value}dB`;
}
