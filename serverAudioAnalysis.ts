import { spawn } from "child_process";
import { getFfmpegPath } from "./serverFfmpegBin.ts";

export interface ServerTrackAnalysis {
  bpm: number;
  firstBeatSec: number;
  mixInSec: number;
  mixOutSec: number;
  durationSec: number;
}

const SAMPLE_RATE = 11025;

export async function analyzeAudioFileOnServer(
  filePath: string,
  hintBpm?: number | null,
  hintDurationSec?: number
): Promise<ServerTrackAnalysis> {
  const pcmBuffer = await new Promise<Buffer>((resolve, reject) => {
    const proc = spawn(
      getFfmpegPath(),
      ["-hide_banner", "-nostdin", "-i", filePath, "-ac", "1", "-ar", String(SAMPLE_RATE), "-f", "f32le", "-vn", "pipe:1"],
      { stdio: ["ignore", "pipe", "ignore"] }
    );
    const chunks: Buffer[] = [];
    proc.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(`PCM decode failed with code ${code}`));
    });
  });

  const sampleCount = Math.floor(pcmBuffer.byteLength / 4);
  if (sampleCount < SAMPLE_RATE * 5) {
    const dur = hintDurationSec && hintDurationSec > 0 ? hintDurationSec : sampleCount / SAMPLE_RATE;
    return {
      bpm: hintBpm && hintBpm >= 70 && hintBpm <= 180 ? hintBpm : 126,
      firstBeatSec: 0,
      mixInSec: 0,
      mixOutSec: Math.max(0, dur),
      durationSec: dur,
    };
  }

  const samples = new Float32Array(
    pcmBuffer.buffer,
    pcmBuffer.byteOffset,
    sampleCount
  );
  const durationSec = sampleCount / SAMPLE_RATE;

  // Build 100 Hz low-end kick energy envelope
  const frameRate = 100;
  const hop = Math.floor(SAMPLE_RATE / frameRate);
  const totalFrames = Math.floor(sampleCount / hop);
  const env = new Float32Array(totalFrames);

  const alpha = Math.min(0.95, (2 * Math.PI * 150) / SAMPLE_RATE);
  let lp = 0;
  for (let f = 0; f < totalFrames; f++) {
    const start = f * hop;
    const end = Math.min(sampleCount, start + hop);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      lp += alpha * (samples[i] - lp);
      sumSq += lp * lp;
    }
    env[f] = Math.sqrt(sumSq / Math.max(1, end - start));
  }

  const onset = new Float32Array(totalFrames);
  for (let f = 1; f < totalFrames; f++) {
    const diff = env[f] - env[f - 1];
    onset[f] = diff > 0 ? diff : 0;
  }

  // Detect BPM via onset autocorrelation in [92, 155] BPM
  const startFrame = Math.min(totalFrames - 1, Math.floor(totalFrames * 0.15));
  const endFrame = Math.min(totalFrames, startFrame + frameRate * 90);
  let bestBpm = hintBpm && hintBpm >= 80 && hintBpm <= 165 ? hintBpm : 126;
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

  // Detect beat grid phase offset [0, beatSec)
  const beatSec = 60 / bestBpm;
  const phaseSteps = 48;
  let bestPhase = 0;
  let bestPhaseScore = -1;
  for (let p = 0; p < phaseSteps; p++) {
    const offsetSec = (p / phaseSteps) * beatSec;
    let score = 0;
    for (
      let t = Math.max(2, durationSec * 0.15);
      t < Math.min(durationSec - 2, durationSec * 0.85);
      t += beatSec
    ) {
      const idx = Math.floor((t + offsetSec) * frameRate);
      if (idx >= 0 && idx < totalFrames) {
        score += onset[idx] + (idx + 1 < totalFrames ? onset[idx + 1] * 0.6 : 0);
      }
    }
    if (score > bestPhaseScore) {
      bestPhaseScore = score;
      bestPhase = offsetSec;
    }
  }

  // Detect mix-in and mix-out points (skip dead silence / soft ambient tails)
  let avgEnv = 0;
  for (let i = 0; i < totalFrames; i++) avgEnv += env[i];
  avgEnv /= Math.max(1, totalFrames);
  const threshold = avgEnv * 0.36;

  let mixInSec = 0;
  for (let i = 0; i < Math.min(totalFrames, frameRate * 30); i++) {
    if (env[i] > threshold) {
      mixInSec = Math.max(0, i / frameRate - 0.1);
      break;
    }
  }

  let mixOutSec = durationSec;
  for (let i = totalFrames - 1; i >= Math.max(0, totalFrames - frameRate * 35); i--) {
    if (env[i] > threshold) {
      mixOutSec = Math.min(durationSec, i / frameRate + 0.2);
      break;
    }
  }
  if (mixOutSec <= mixInSec + 12) {
    mixInSec = 0;
    mixOutSec = durationSec;
  }

  return {
    bpm: bestBpm,
    firstBeatSec: bestPhase,
    mixInSec,
    mixOutSec,
    durationSec,
  };
}
