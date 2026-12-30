export type SamplerPadId = "airhorn" | "riser" | "subdrop" | "clap";

export interface SamplerPadDef {
  id: SamplerPadId;
  label: string;
  keyHint: string;
}

export const SAMPLER_PADS: SamplerPadDef[] = [
  { id: "airhorn", label: "Horn", keyHint: "Z" },
  { id: "riser", label: "Riser", keyHint: "X" },
  { id: "subdrop", label: "Sub Drop", keyHint: "C" },
  { id: "clap", label: "Clap FX", keyHint: "V" },
];

const bufferCache = new WeakMap<AudioContext, Map<SamplerPadId, AudioBuffer>>();

function getOrCreateBuffer(ctx: AudioContext, id: SamplerPadId): AudioBuffer {
  let map = bufferCache.get(ctx);
  if (!map) {
    map = new Map();
    bufferCache.set(ctx, map);
  }
  const existing = map.get(id);
  if (existing) return existing;

  const sr = ctx.sampleRate;
  let buffer: AudioBuffer;

  if (id === "airhorn") {
    const dur = 0.95;
    const len = Math.floor(sr * dur);
    buffer = ctx.createBuffer(2, len, sr);
    const freqs = [440, 554.37, 659.25, 880];
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const env =
          t < 0.015 ? t / 0.015 : t > dur - 0.14 ? Math.max(0, (dur - t) / 0.14) : 1;
        let sample = 0;
        for (let f = 0; f < freqs.length; f++) {
          const detune = ch === 0 ? 0.997 : 1.003;
          const phase = 2 * Math.PI * freqs[f] * detune * t;
          // Saw-ish brassy stack
          sample += Math.sin(phase) * 0.55 + Math.sin(phase * 2) * 0.25 + Math.sin(phase * 3) * 0.12;
        }
        data[i] = Math.tanh(sample * 0.45) * env * 0.55;
      }
    }
  } else if (id === "riser") {
    const dur = 2.6;
    const len = Math.floor(sr * dur);
    buffer = ctx.createBuffer(2, len, sr);
    let lpStateL = 0;
    let lpStateR = 0;
    for (let i = 0; i < len; i++) {
      const t = i / dur / sr;
      const noiseL = Math.random() * 2 - 1;
      const noiseR = Math.random() * 2 - 1;
      // Rising filter sweep coefficient
      const alpha = Math.min(0.85, 0.02 + Math.pow(t, 2.2) * 0.78);
      lpStateL += alpha * (noiseL - lpStateL);
      lpStateR += alpha * (noiseR - lpStateR);
      const hpL = noiseL - lpStateL * 0.6;
      const hpR = noiseR - lpStateR * 0.6;
      const env = Math.pow(t, 1.8) * (t > 0.95 ? (1 - t) / 0.05 : 1);
      const sweep = Math.sin(2 * Math.PI * (180 + Math.pow(t, 2.1) * 1400) * (i / sr)) * 0.22;
      buffer.getChannelData(0)[i] = (hpL * 0.55 + sweep) * env * 0.5;
      buffer.getChannelData(1)[i] = (hpR * 0.55 + sweep) * env * 0.5;
    }
  } else if (id === "subdrop") {
    const dur = 1.6;
    const len = Math.floor(sr * dur);
    buffer = ctx.createBuffer(2, len, sr);
    let phase = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const norm = t / dur;
      const freq = 145 * Math.pow(0.24, Math.pow(norm, 0.65));
      phase += (2 * Math.PI * freq) / sr;
      const env = t < 0.01 ? t / 0.01 : Math.exp(-norm * 3.1);
      const val = Math.tanh(Math.sin(phase) * 1.4) * env * 0.85;
      buffer.getChannelData(0)[i] = val;
      buffer.getChannelData(1)[i] = val;
    }
  } else {
    // Tight club reverb clap shot
    const dur = 0.55;
    const len = Math.floor(sr * dur);
    buffer = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const burst =
          (t < 0.012 ? 1 : 0) +
          (t > 0.014 && t < 0.026 ? 0.85 : 0) +
          (t > 0.028 && t < 0.042 ? 0.75 : 0);
        const tail = Math.exp(-t * 8.5) * 0.45;
        data[i] = (Math.random() * 2 - 1) * (burst * 0.5 + tail) * 0.55;
      }
    }
  }

  map.set(id, buffer);
  return buffer;
}

export function triggerSamplerPad(
  ctx: AudioContext,
  destination: AudioNode,
  id: SamplerPadId,
  volume = 0.75
): void {
  const buf = getOrCreateBuffer(ctx, id);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const gain = ctx.createGain();
  gain.gain.value = Math.max(0, Math.min(1, volume));
  src.connect(gain);
  gain.connect(destination);
  src.start(ctx.currentTime);
}
