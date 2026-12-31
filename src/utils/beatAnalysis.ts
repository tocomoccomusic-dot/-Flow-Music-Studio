export interface TrackAudioAnalysis {
  bpm: number;
  firstBeatSec: number;
  mixInSec: number;
  mixOutSec: number;
  introEndSec: number;
  dropSec: number;
  outroStartSec: number;
  durationSec: number;
  overviewPeaks: number[]; // 140 bars
  hiResPeaks: number[]; // 480 bars for zoomed beatmatch view
}

const analysisCache = new Map<string, TrackAudioAnalysis>();
const pendingAnalysis = new Map<string, Promise<TrackAudioAnalysis>>();

function createFallbackAnalysis(seedStr: string, hintBpm?: number | null, hintDur?: number): TrackAudioAnalysis {
  let hash = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    hash ^= seedStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const makePeaks = (bars: number) => {
    const arr: number[] = [];
    let h = hash;
    for (let i = 0; i < bars; i++) {
      h ^= i * 2654435761;
      h = Math.imul(h, 1597334677);
      const rand = ((h >>> 0) % 1000) / 1000;
      const p = i / bars;
      const env = Math.max(0.18, Math.min(1, p / 0.12) * Math.min(1, (1 - p) / 0.12));
      arr.push(Math.max(0.12, Math.min(1, env * (0.45 + rand * 0.55))));
    }
    return arr;
  };
  const dur = hintDur && hintDur > 0 ? hintDur : 240;
  return {
    bpm: hintBpm && hintBpm >= 70 && hintBpm <= 180 ? hintBpm : 126,
    firstBeatSec: 0,
    mixInSec: 0,
    mixOutSec: Math.max(0, dur - 8),
    introEndSec: Math.min(dur * 0.25, 32),
    dropSec: Math.min(dur * 0.3, 45),
    outroStartSec: Math.max(0, dur - 38),
    durationSec: dur,
    overviewPeaks: makePeaks(140),
    hiResPeaks: makePeaks(480),
  };
}

function buildPeakArray(ch0: Float32Array, ch1: Float32Array | null, bars: number): number[] {
  const blockSize = Math.max(1, Math.floor(ch0.length / bars));
  const peaks = new Array<number>(bars).fill(0);
  let maxPeak = 0.001;

  for (let i = 0; i < bars; i++) {
    const start = i * blockSize;
    const end = Math.min(ch0.length, start + blockSize);
    const stride = Math.max(1, Math.floor((end - start) / 200));
    let sumSq = 0;
    let count = 0;
    for (let j = start; j < end; j += stride) {
      const s = ch1 ? (ch0[j] + ch1[j]) * 0.5 : ch0[j];
      sumSq += s * s;
      count++;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    peaks[i] = rms;
    if (rms > maxPeak) maxPeak = rms;
  }

  return peaks.map((p) => Math.max(0.08, Math.min(1, p / maxPeak)));
}

function analyzeAudioBuffer(
  audioBuf: AudioBuffer,
  hintBpm?: number | null
): TrackAudioAnalysis {
  const ch0 = audioBuf.getChannelData(0);
  const ch1 = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : null;
  const sr = audioBuf.sampleRate;
  const durationSec = audioBuf.duration;

  const overviewPeaks = buildPeakArray(ch0, ch1, 140);
  const hiResPeaks = buildPeakArray(ch0, ch1, 480);

  // Build 100 Hz onset/low-end energy envelope from the middle section (up to 150s)
  const frameRate = 100;
  const hop = Math.max(1, Math.floor(sr / frameRate));
  const totalFrames = Math.floor(ch0.length / hop);
  const env = new Float32Array(totalFrames);

  // Simple 1-pole lowpass (~150Hz) to isolate kick energy
  const alpha = Math.min(0.95, (2 * Math.PI * 150) / sr);
  let lp = 0;
  for (let f = 0; f < totalFrames; f++) {
    const start = f * hop;
    const end = Math.min(ch0.length, start + hop);
    let sumSq = 0;
    for (let i = start; i < end; i += 2) {
      const s = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
      lp += alpha * (s - lp);
      sumSq += lp * lp;
    }
    env[f] = Math.sqrt(sumSq / Math.max(1, (end - start) / 2));
  }

  // Positive first-difference onset flux
  const onset = new Float32Array(totalFrames);
  for (let f = 1; f < totalFrames; f++) {
    const diff = env[f] - env[f - 1];
    onset[f] = diff > 0 ? diff : 0;
  }

  // Analyze BPM via onset autocorrelation in [92, 155] BPM using middle 90s
  const startFrame = Math.min(totalFrames - 1, Math.floor(totalFrames * 0.15));
  const endFrame = Math.min(totalFrames, startFrame + frameRate * 90);
  const minLag = Math.floor((60 / 155) * frameRate);
  const maxLag = Math.ceil((60 / 92) * frameRate);

  let bestBpm = hintBpm && hintBpm >= 80 && hintBpm <= 165 ? hintBpm : 126;
  let bestScore = -1;

  for (let bpmTenths = 920; bpmTenths <= 1550; bpmTenths += 5) {
    const candBpm = bpmTenths / 10;
    const lag = (60 / candBpm) * frameRate;
    if (lag < minLag || lag > maxLag) continue;

    let corr = 0;
    const lagInt = Math.round(lag);
    const lag2 = Math.round(lag * 2);
    for (let i = startFrame; i < endFrame - lag2; i++) {
      corr += onset[i] * (onset[i + lagInt] + 0.65 * onset[i + lag2]);
    }

    // Gentle prior toward metadata BPM if provided (avoids half/double time)
    if (hintBpm && hintBpm >= 75 && hintBpm <= 165) {
      const dist = Math.abs(candBpm - hintBpm);
      const prior = dist < 3 ? 1.28 : dist < 6 ? 1.12 : 0.92;
      corr *= prior;
    }

    if (corr > bestScore) {
      bestScore = corr;
      bestBpm = Math.round(candBpm * 10) / 10;
    }
  }

  // Find exact firstBeatSec phase offset [0, beatPeriod)
  const beatSec = 60 / bestBpm;
  const phaseSteps = 48;
  let bestPhase = 0;
  let bestPhaseScore = -1;

  for (let p = 0; p < phaseSteps; p++) {
    const offsetSec = (p / phaseSteps) * beatSec;
    let score = 0;
    for (let t = Math.max(2, durationSec * 0.15); t < Math.min(durationSec - 2, durationSec * 0.85); t += beatSec) {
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

  // Detect mixInSec & mixOutSec from RMS envelope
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

  // Detect structural phrase markers (introEndSec, dropSec, outroStartSec) using 2-second smoothed low-end windows
  const winSec = 2;
  const numWins = Math.max(1, Math.floor(totalFrames / (frameRate * winSec)));
  const winEnergy = new Float32Array(numWins);
  let maxWinEnergy = 0.001;
  for (let w = 0; w < numWins; w++) {
    const f0 = w * frameRate * winSec;
    const f1 = Math.min(totalFrames, f0 + frameRate * winSec);
    let s = 0;
    for (let f = f0; f < f1; f++) s += env[f];
    const avg = s / Math.max(1, f1 - f0);
    winEnergy[w] = avg;
    if (avg > maxWinEnergy) maxWinEnergy = avg;
  }

  // First sustained high-energy kick entry (intro end / groove drop)
  let introEndSec = Math.min(durationSec * 0.25, 32);
  for (let w = 0; w < Math.floor(numWins * 0.55); w++) {
    if (winEnergy[w] >= maxWinEnergy * 0.72) {
      introEndSec = snapToBarSimple(w * winSec, bestPhase, bestBpm, durationSec);
      break;
    }
  }

  // Main energy drop (biggest upward energy jump in the first 60% of the track)
  let dropSec = introEndSec;
  let bestJump = 0;
  for (let w = 1; w < Math.floor(numWins * 0.6); w++) {
    const jump = winEnergy[w] - winEnergy[w - 1];
    if (jump > bestJump && winEnergy[w] >= maxWinEnergy * 0.65) {
      bestJump = jump;
      dropSec = snapToBarSimple(w * winSec, bestPhase, bestBpm, durationSec);
    }
  }

  // Outro groove strip point (where sustained body energy tapers off in the last 35% of the track,
  // ensuring at least 30s room for a long Seth Troxler blend when track length allows)
  let outroStartSec = Math.max(mixInSec + 16, durationSec - 36);
  const searchStartW = Math.floor(numWins * 0.55);
  for (let w = numWins - 1; w >= searchStartW; w--) {
    if (winEnergy[w] >= maxWinEnergy * 0.70) {
      const candidate = snapToBarSimple(w * winSec, bestPhase, bestBpm, durationSec);
      // Guarantee >=30s before end on tracks longer than 75s
      outroStartSec =
        durationSec > 75
          ? Math.max(mixInSec + 16, Math.min(durationSec - 32, candidate))
          : Math.max(mixInSec + 8, candidate);
      break;
    }
  }

  return {
    bpm: bestBpm,
    firstBeatSec: bestPhase,
    mixInSec,
    mixOutSec,
    introEndSec,
    dropSec,
    outroStartSec,
    durationSec,
    overviewPeaks,
    hiResPeaks,
  };
}

function snapToBarSimple(sec: number, firstBeat: number, bpm: number, durationSec: number): number {
  const barSec = (60 / Math.max(40, bpm || 126)) * 4;
  const k = Math.round((sec - firstBeat) / barSec);
  return Math.max(0, Math.min(durationSec, firstBeat + k * barSec));
}

export function getCachedTrackAnalysis(url: string | null | undefined): TrackAudioAnalysis | null {
  if (!url) return null;
  return analysisCache.get(url) ?? null;
}

export async function analyzeTrackAudio(
  url: string | null | undefined,
  seedId: string,
  hintBpm?: number | null,
  hintDur?: number
): Promise<TrackAudioAnalysis> {
  if (!url) return createFallbackAnalysis(seedId, hintBpm, hintDur);

  const cached = analysisCache.get(url);
  if (cached) return cached;

  const existing = pendingAnalysis.get(url);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const res = await fetch(url, { mode: "cors" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const arrayBuf = await res.arrayBuffer();

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const tempCtx = new AudioCtx();
      try {
        const audioBuf = await tempCtx.decodeAudioData(arrayBuf.slice(0));
        const result = analyzeAudioBuffer(audioBuf, hintBpm);
        analysisCache.set(url, result);
        return result;
      } finally {
        tempCtx.close().catch(() => {});
      }
    } catch {
      const fallback = createFallbackAnalysis(seedId, hintBpm, hintDur);
      analysisCache.set(url, fallback);
      return fallback;
    } finally {
      pendingAnalysis.delete(url);
    }
  })();

  pendingAnalysis.set(url, promise);
  return promise;
}

// Compute nearest seek adjustment on target deck so its beat aligns with reference deck's current beat phase
export function computePhaseAlignedTime(
  targetTime: number,
  targetBpm: number,
  targetFirstBeat: number,
  refTime: number,
  refBpm: number,
  refFirstBeat: number,
  targetDuration: number
): number {
  const refBeatSec = 60 / Math.max(40, refBpm);
  const targetBeatSec = 60 / Math.max(40, targetBpm);

  const refPhase = (((refTime - refFirstBeat) % refBeatSec) + refBeatSec) % refBeatSec / refBeatSec; // 0..1
  const targetPhase = (((targetTime - targetFirstBeat) % targetBeatSec) + targetBeatSec) % targetBeatSec / targetBeatSec; // 0..1

  let phaseDiff = refPhase - targetPhase;
  if (phaseDiff > 0.5) phaseDiff -= 1;
  if (phaseDiff < -0.5) phaseDiff += 1;

  const aligned = targetTime + phaseDiff * targetBeatSec;
  if (aligned < 0) return aligned + targetBeatSec;
  if (targetDuration > 0 && aligned >= targetDuration) return Math.max(0, aligned - targetBeatSec);
  return aligned;
}

// Snap any timestamp to the nearest beat on the track's detected beatgrid
export function snapTimeToBeatGrid(
  timeSec: number,
  firstBeatSec: number,
  bpm: number,
  durationSec: number
): number {
  const safeBpm = Math.max(40, bpm || 126);
  const beatSec = 60 / safeBpm;
  const n = Math.round((timeSec - firstBeatSec) / beatSec);
  const snapped = firstBeatSec + n * beatSec;
  const maxDur = durationSec > 0 ? durationSec : Math.max(timeSec, snapped);
  return Math.max(0, Math.min(maxDur, snapped));
}
