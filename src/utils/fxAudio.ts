export type EchoDivision = "0.25" | "0.375" | "0.5" | "0.75" | "1";

export interface DeckFxState {
  echoAmount: number; // 0..0.75 dub send level
  echoDivision: EchoDivision;
  echoFeedback: number; // 0.2..0.78 feedback regeneration
  reverbAmount: number; // 0..0.75
}

export const DEFAULT_FX_STATE: DeckFxState = {
  echoAmount: 0,
  echoDivision: "0.75",
  echoFeedback: 0.48,
  reverbAmount: 0,
};

export interface DeckFxNodes {
  input: GainNode;
  output: GainNode;
  delay: DelayNode;
  delayFeedback: GainNode;
  delayTone: BiquadFilterNode;
  delayToneLp: BiquadFilterNode;
  delayWet: GainNode;
  convolver: ConvolverNode;
  reverbWet: GainNode;
}

let sharedImpulseCache: AudioBuffer | null = null;

function getOrCreateReverbImpulse(ctx: AudioContext): AudioBuffer {
  if (sharedImpulseCache && sharedImpulseCache.sampleRate === ctx.sampleRate) {
    return sharedImpulseCache;
  }
  const duration = 2.1;
  const length = Math.floor(ctx.sampleRate * duration);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const decay = Math.pow(1 - t, 2.8);
      const noise = Math.random() * 2 - 1;
      // Warm club-room damping
      lp += 0.25 * (noise - lp);
      data[i] = lp * decay * 0.65;
    }
  }
  sharedImpulseCache = impulse;
  return impulse;
}

export function createDeckFxNodes(ctx: AudioContext): DeckFxNodes {
  const input = ctx.createGain();
  const output = ctx.createGain();

  // Dry pass-through
  input.connect(output);

  // BPM-synced Analog Dub Echo branch (HPF 300 Hz + Tape LPF 2.4 kHz damping in feedback loop)
  const delay = ctx.createDelay(2.5);
  delay.delayTime.value = 0.357;

  const delayFeedback = ctx.createGain();
  delayFeedback.gain.value = 0.48;

  const delayTone = ctx.createBiquadFilter();
  delayTone.type = "highpass";
  delayTone.frequency.value = 300; // Keep sub-bass out of delay tail

  const delayToneLp = ctx.createBiquadFilter();
  delayToneLp.type = "lowpass";
  delayToneLp.frequency.value = 2400; // Warm tape/dub darkening on each repeat
  delayToneLp.Q.value = 0.7;

  const delayWet = ctx.createGain();
  delayWet.gain.value = 0;

  input.connect(delay);
  delay.connect(delayTone);
  delayTone.connect(delayToneLp);
  delayToneLp.connect(delayFeedback);
  delayFeedback.connect(delay);
  delayToneLp.connect(delayWet);
  delayWet.connect(output);

  // Club Reverb branch
  const convolver = ctx.createConvolver();
  convolver.buffer = getOrCreateReverbImpulse(ctx);

  const reverbTone = ctx.createBiquadFilter();
  reverbTone.type = "highpass";
  reverbTone.frequency.value = 240;

  const reverbWet = ctx.createGain();
  reverbWet.gain.value = 0;

  input.connect(reverbTone);
  reverbTone.connect(convolver);
  convolver.connect(reverbWet);
  reverbWet.connect(output);

  return {
    input,
    output,
    delay,
    delayFeedback,
    delayTone,
    delayToneLp,
    delayWet,
    convolver,
    reverbWet,
  };
}

export function applyDeckFx(
  nodes: DeckFxNodes | null,
  ctx: AudioContext | null,
  fx: DeckFxState,
  effectiveBpm: number
): void {
  if (!nodes || !ctx) return;
  const now = ctx.currentTime;
  const safeBpm = Math.max(50, Math.min(200, effectiveBpm || 126));
  const beatSec = 60 / safeBpm;
  const div = Number.parseFloat(fx.echoDivision) || 0.75;
  const delaySec = Math.max(0.05, Math.min(2.0, beatSec * div));
  const fbTarget = Math.max(0, Math.min(0.78, fx.echoFeedback ?? 0.48));

  nodes.delay.delayTime.setTargetAtTime(delaySec, now, 0.03);
  nodes.delayWet.gain.setTargetAtTime(Math.max(0, Math.min(0.85, fx.echoAmount)), now, 0.02);
  nodes.delayFeedback.gain.setTargetAtTime(fx.echoAmount > 0.015 ? fbTarget : Math.min(0.45, fbTarget), now, 0.04);
  nodes.reverbWet.gain.setTargetAtTime(Math.max(0, Math.min(0.85, fx.reverbAmount)), now, 0.02);
}
