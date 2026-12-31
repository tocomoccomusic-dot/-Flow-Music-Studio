import type { FlowTrack } from "../types";
import type { AnalyzedTrackMeta } from "./djStorage";

export interface BatchAnalyzeProgress {
  total: number;
  done: number;
  updated: number;
  failed: number;
  currentTitle: string;
}

// Krumhansl-Schmuckler tonal key profiles (C=0 .. B=11)
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

// Camelot wheel codes indexed by chromatic pitch class (0=C, 1=C#/Db, ..., 11=B)
const MAJOR_CAMELOT = ["8B", "3B", "10B", "5B", "12B", "7B", "2B", "9B", "4B", "11B", "6B", "1B"];
const MINOR_CAMELOT = ["5A", "12A", "7A", "2A", "9A", "4A", "11A", "6A", "1A", "8A", "3A", "10A"];

function pearsonCorrelation(a: number[], b: number[]): number {
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < 12; i++) {
    sumA += a[i];
    sumB += b[i];
  }
  const meanA = sumA / 12;
  const meanB = sumB / 12;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < 12; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  return den > 0 ? num / den : -1;
}

// Fast Goertzel-based 12-bin chromagram across harmonic mid-range (C2..B4)
function detectCamelotKey(audioBuf: AudioBuffer): string | null {
  const ch0 = audioBuf.getChannelData(0);
  const ch1 = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : null;
  const sr = audioBuf.sampleRate;
  const totalSamples = ch0.length;
  if (totalSamples < sr * 2) return null;

  // Downsample stride to keep analysis snappy even on 8-minute tracks
  const downsample = Math.max(1, Math.round(sr / 11025));
  const effSr = sr / downsample;
  const windowSize = 4096;
  const numWindows = 10;
  const chroma = new Array<number>(12).fill(0);

  // Sample evenly across the musical body (15% .. 85% of duration)
  const bodyStart = Math.floor(totalSamples * 0.15);
  const bodyEnd = Math.floor(totalSamples * 0.85);
  const span = Math.max(1, bodyEnd - bodyStart - windowSize * downsample);

  // Precompute frequencies & Goertzel coefficients for octaves 2, 3, and 4
  const freqs: Array<{ pc: number; coeff: number }> = [];
  for (let midi = 36; midi <= 71; midi++) {
    const f = 440 * Math.pow(2, (midi - 69) / 12);
    if (f >= effSr * 0.45) continue;
    const omega = (2 * Math.PI * f) / effSr;
    freqs.push({ pc: midi % 12, coeff: 2 * Math.cos(omega) });
  }

  for (let w = 0; w < numWindows; w++) {
    const startIdx = bodyStart + Math.floor((span * w) / Math.max(1, numWindows - 1));
    const buf = new Float32Array(windowSize);
    for (let i = 0; i < windowSize; i++) {
      const srcIdx = startIdx + i * downsample;
      if (srcIdx >= totalSamples) break;
      const sample = ch1 ? (ch0[srcIdx] + ch1[srcIdx]) * 0.5 : ch0[srcIdx];
      // Hann window reduces spectral leakage
      const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (windowSize - 1));
      buf[i] = sample * hann;
    }

    for (const { pc, coeff } of freqs) {
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      for (let i = 0; i < windowSize; i++) {
        s0 = buf[i] + coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
      if (power > 0) chroma[pc] += Math.sqrt(power);
    }
  }

  const maxVal = Math.max(...chroma);
  if (maxVal <= 1e-6) return null;
  const normChroma = chroma.map((v) => v / maxVal);

  let bestScore = -2;
  let bestKey: string | null = null;
  for (let root = 0; root < 12; root++) {
    const rotated = normChroma.slice(root).concat(normChroma.slice(0, root));
    const majScore = pearsonCorrelation(rotated, MAJOR_PROFILE);
    if (majScore > bestScore) {
      bestScore = majScore;
      bestKey = MAJOR_CAMELOT[root];
    }
    const minScore = pearsonCorrelation(rotated, MINOR_PROFILE);
    if (minScore > bestScore) {
      bestScore = minScore;
      bestKey = MINOR_CAMELOT[root];
    }
  }

  return bestKey;
}

function detectBpmEnergyAndMixPoints(
  audioBuf: AudioBuffer,
  hintBpm?: number | null
): { bpm: number; energy: number; mixInSec: number; mixOutSec: number; durationSec: number } {
  const ch0 = audioBuf.getChannelData(0);
  const ch1 = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : null;
  const sr = audioBuf.sampleRate;
  const durationSec = audioBuf.duration;

  const frameRate = 100;
  const hop = Math.max(1, Math.floor(sr / frameRate));
  const totalFrames = Math.floor(ch0.length / hop);
  const env = new Float32Array(totalFrames);
  const fullRms = new Float32Array(totalFrames);

  const alpha = Math.min(0.95, (2 * Math.PI * 150) / sr);
  let lp = 0;
  let rmsSum = 0;

  for (let f = 0; f < totalFrames; f++) {
    const start = f * hop;
    const end = Math.min(ch0.length, start + hop);
    let sumSqLp = 0;
    let sumSqFull = 0;
    let count = 0;
    for (let i = start; i < end; i += 2) {
      const s = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
      lp += alpha * (s - lp);
      sumSqLp += lp * lp;
      sumSqFull += s * s;
      count++;
    }
    env[f] = Math.sqrt(sumSqLp / Math.max(1, count));
    const r = Math.sqrt(sumSqFull / Math.max(1, count));
    fullRms[f] = r;
    rmsSum += r;
  }

  const onset = new Float32Array(totalFrames);
  let onsetSum = 0;
  for (let f = 1; f < totalFrames; f++) {
    const diff = env[f] - env[f - 1];
    const v = diff > 0 ? diff : 0;
    onset[f] = v;
    onsetSum += v;
  }

  const startFrame = Math.min(totalFrames - 1, Math.floor(totalFrames * 0.15));
  const endFrame = Math.min(totalFrames, startFrame + frameRate * 90);
  let bestBpm = hintBpm && hintBpm >= 75 && hintBpm <= 165 ? hintBpm : 126;
  let bestScore = -1;

  for (let bpmTenths = 920; bpmTenths <= 1550; bpmTenths += 5) {
    const candBpm = bpmTenths / 10;
    const lag = (60 / candBpm) * frameRate;
    const lagInt = Math.round(lag);
    const lag2 = Math.round(lag * 2);
    let corr = 0;
    for (let i = startFrame; i < endFrame - lag2; i++) {
      corr += onset[i] * (onset[i + lagInt] + 0.65 * onset[i + lag2]);
    }
    if (hintBpm && hintBpm >= 75 && hintBpm <= 165) {
      const dist = Math.abs(candBpm - hintBpm);
      corr *= dist < 3 ? 1.28 : dist < 6 ? 1.12 : 0.92;
    }
    if (corr > bestScore) {
      bestScore = corr;
      bestBpm = Math.round(candBpm * 10) / 10;
    }
  }

  let avgEnv = 0;
  for (let i = 0; i < totalFrames; i++) avgEnv += env[i];
  avgEnv /= Math.max(1, totalFrames);
  const threshold = avgEnv * 0.35;

  let mixInSec = 0;
  for (let i = 0; i < Math.min(totalFrames, frameRate * 35); i++) {
    if (env[i] > threshold) {
      mixInSec = Math.max(0, i / frameRate - 0.15);
      break;
    }
  }

  let mixOutSec = durationSec;
  for (let i = totalFrames - 1; i >= Math.max(0, totalFrames - frameRate * 40); i--) {
    if (env[i] > threshold) {
      mixOutSec = Math.min(durationSec, i / frameRate + 0.25);
      break;
    }
  }
  if (mixOutSec <= mixInSec + 10) mixOutSec = durationSec;

  // Normalized club energy score (1–10) from loudness & rhythmic punch
  const avgRms = rmsSum / Math.max(1, totalFrames);
  const avgOnset = onsetSum / Math.max(1, totalFrames);
  const loudnessFactor = Math.min(1, avgRms / 0.26);
  const punchFactor = Math.min(1, avgOnset / 0.018);
  const tempoFactor = Math.min(1, Math.max(0, (bestBpm - 108) / 34));
  const energyRaw = 1 + (loudnessFactor * 0.5 + punchFactor * 0.35 + tempoFactor * 0.15) * 9;
  const energy = Math.max(1, Math.min(10, Math.round(energyRaw)));

  return { bpm: Math.round(bestBpm), energy, mixInSec, mixOutSec, durationSec };
}

export async function analyzeSingleTrackMeta(
  track: FlowTrack,
  signal?: AbortSignal
): Promise<AnalyzedTrackMeta> {
  if (!track.audioUrl) {
    throw new Error("Track has no playable audio stream.");
  }

  const res = await fetch(track.audioUrl, { mode: "cors", signal });
  if (!res.ok) {
    throw new Error(`Audio fetch failed (${res.status}).`);
  }
  const arrayBuf = await res.arrayBuffer();
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0));
    const musicalKey = track.musicalKey || detectCamelotKey(audioBuf);
    const { bpm, energy, mixInSec, mixOutSec, durationSec } = detectBpmEnergyAndMixPoints(
      audioBuf,
      track.bpm
    );
    return {
      bpm: track.bpm ?? bpm,
      musicalKey,
      energy,
      mixInSec,
      mixOutSec,
      durationSec,
      analyzedAt: new Date().toISOString(),
    };
  } finally {
    ctx.close().catch(() => {});
  }
}

export async function batchAnalyzeTracks(params: {
  tracks: FlowTrack[];
  concurrency?: number;
  signal?: AbortSignal;
  onResult: (trackId: string, meta: AnalyzedTrackMeta) => void;
  onProgress: (progress: BatchAnalyzeProgress) => void;
}): Promise<BatchAnalyzeProgress> {
  const { tracks, concurrency = 2, signal, onResult, onProgress } = params;
  const total = tracks.length;
  let done = 0;
  let updated = 0;
  let failed = 0;
  let cursor = 0;

  const emit = (currentTitle: string) => {
    onProgress({ total, done, updated, failed, currentTitle });
  };

  if (total === 0) {
    const empty = { total: 0, done: 0, updated: 0, failed: 0, currentTitle: "" };
    onProgress(empty);
    return empty;
  }

  const worker = async () => {
    while (cursor < total && !signal?.aborted) {
      const idx = cursor++;
      const track = tracks[idx];
      emit(track.title);
      try {
        const meta = await analyzeSingleTrackMeta(track, signal);
        if (signal?.aborted) break;
        onResult(track.id, meta);
        updated++;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") break;
        failed++;
      } finally {
        if (!signal?.aborted) {
          done++;
          emit(track.title);
        }
      }
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, total) }, () => worker());
  await Promise.all(workers);

  const summary = { total, done, updated, failed, currentTitle: "" };
  onProgress(summary);
  return summary;
}
