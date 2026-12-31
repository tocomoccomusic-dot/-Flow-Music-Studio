import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { analyzeAudioFileOnServer, type ServerTrackAnalysis } from "./serverAudioAnalysis.ts";
import { getFfmpegPath } from "./serverFfmpegBin.ts";

export type TransitionCurveType = "troxler" | "bass-swap" | "smooth" | "filter-cut" | "drop";

export interface Mp3TrackInput {
  title: string;
  artist?: string;
  audioUrl: string;
  durationSec?: number;
  bpm?: number | null;
  mixInSec?: number;
  mixOutSec?: number;
  transitionBeatsOut?: 8 | 16 | 32 | 64 | 96;
  transitionCurveOut?: TransitionCurveType;
}

export interface MixPlanEntry {
  title: string;
  artist: string;
  startOutSec: number;
  bpm: number;
  mixInSec: number;
  mixOutSec: number;
  tempoRatio: number;
  transitionCurve?: TransitionCurveType;
  transitionBeats?: number;
}

export interface Mp3ExportJob {
  id: string;
  name: string;
  artist: string;
  status: "downloading" | "analyzing" | "encoding" | "ready" | "error";
  progress: number; // 0–100
  message: string;
  filename: string;
  outPath: string;
  tempDir: string;
  sizeBytes?: number;
  mixPlan?: MixPlanEntry[];
  error?: string;
  createdAt: number;
  completedAt?: number;
}

const jobs = new Map<string, Mp3ExportJob>();
const JOB_ROOT_DIR = path.join(os.tmpdir(), "flow-mp3-jobs");
const JOB_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours after completion
const JOB_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_MEDIA_HOST = "media.flowmusic.app";

function ensureJobRootDir(): void {
  try {
    fs.mkdirSync(JOB_ROOT_DIR, { recursive: true });
  } catch {
    // Ignore mkdir errors
  }
}

function persistJobMeta(job: Mp3ExportJob): void {
  try {
    fs.mkdirSync(job.tempDir, { recursive: true });
    const metaPath = path.join(job.tempDir, "job.json");
    fs.writeFileSync(metaPath, JSON.stringify(job), "utf8");
  } catch {
    // Ignore disk persistence errors
  }
}

function loadJobsFromDisk(): void {
  try {
    if (!fs.existsSync(JOB_ROOT_DIR)) return;
    const now = Date.now();
    for (const entry of fs.readdirSync(JOB_ROOT_DIR)) {
      if (!JOB_UUID_REGEX.test(entry)) continue;
      const dir = path.join(JOB_ROOT_DIR, entry);
      const metaPath = path.join(dir, "job.json");
      if (!fs.existsSync(metaPath)) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(metaPath, "utf8")) as Mp3ExportJob;
        if (!parsed?.id || parsed.id !== entry) continue;
        if (now - (parsed.completedAt ?? parsed.createdAt) > JOB_TTL_MS) {
          fs.rmSync(dir, { recursive: true, force: true });
          continue;
        }
        if (
          parsed.status === "downloading" ||
          parsed.status === "analyzing" ||
          parsed.status === "encoding"
        ) {
          parsed.status = "error";
          parsed.error =
            "Export was interrupted by a server restart. Please start the export again.";
          parsed.message = parsed.error;
          persistJobMeta(parsed);
        } else if (parsed.status === "ready" && !fs.existsSync(parsed.outPath)) {
          fs.rmSync(dir, { recursive: true, force: true });
          continue;
        }
        jobs.set(parsed.id, parsed);
      } catch {
        // Ignore corrupt metadata
      }
    }
  } catch {
    // Ignore scan errors
  }
}

ensureJobRootDir();
loadJobsFromDisk();

function slugify(name: string): string {
  const s = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || "flow-dj-set";
}

function validateFlowAudioUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return null;
    if (parsed.hostname !== ALLOWED_MEDIA_HOST) return null;
    if (!parsed.pathname.startsWith("/clips/")) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function validateCoverImageUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    const isAllowedHost =
      host === "media.flowmusic.app" ||
      host.endsWith(".flowmusic.app") ||
      host === "flowmusic.app" ||
      host.endsWith(".googleusercontent.com");
    if (!isAllowedHost) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function parseFfmpegTimeSec(line: string): number | null {
  const m = line.match(/time=(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (!m) return null;
  const h = Number.parseInt(m[1], 10);
  const min = Number.parseInt(m[2], 10);
  const sec = Number.parseFloat(m[3]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || !Number.isFinite(sec)) return null;
  return h * 3600 + min * 60 + sec;
}

function formatCueTime(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const totalFrames = Math.round(safe * 75);
  const frames = totalFrames % 75;
  const totalSecs = Math.floor(totalFrames / 75);
  const secs = totalSecs % 60;
  const mins = Math.floor(totalSecs / 60);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}:${String(frames).padStart(2, "0")}`;
}

function sanitizeCueText(value: string): string {
  return value.replace(/["\r\n]+/g, " ").trim();
}

function cleanupJobFiles(job: Mp3ExportJob): void {
  try {
    fs.rmSync(job.tempDir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [id, job] of jobs.entries()) {
    const refTime = job.completedAt ?? job.createdAt;
    if (now - refTime > JOB_TTL_MS && (job.status === "ready" || job.status === "error")) {
      cleanupJobFiles(job);
      jobs.delete(id);
    }
  }
}, 60 * 1000).unref();

async function downloadFile(url: string, destPath: string): Promise<void> {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; FlowMusicStudio/1.0)" },
  });
  if (!res.ok) {
    throw new Error(`Download failed (${res.status}) for ${path.basename(url)}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.promises.writeFile(destPath, buf);
}

export function getMp3Job(jobId: string): Mp3ExportJob | undefined {
  if (!JOB_UUID_REGEX.test(jobId)) return undefined;
  return jobs.get(jobId);
}

export function buildCueSheetForJob(job: Mp3ExportJob): string {
  const plan = job.mixPlan ?? [];
  const lines: string[] = [
    `REM GENRE "Electronic"`,
    `REM DATE "${new Date().getFullYear()}"`,
    `REM COMMENT "Generated by Flow Studio Pro Mix Engine"`,
    `PERFORMER "${sanitizeCueText(job.artist || "Flow Studio")}"`,
    `TITLE "${sanitizeCueText(job.name)}"`,
    `FILE "${sanitizeCueText(job.filename)}" MP3`,
  ];

  plan.forEach((entry, idx) => {
    const num = String(idx + 1).padStart(2, "0");
    lines.push(`  TRACK ${num} AUDIO`);
    lines.push(`    TITLE "${sanitizeCueText(entry.title)}"`);
    lines.push(`    PERFORMER "${sanitizeCueText(entry.artist || job.artist || "Flow Studio")}"`);
    lines.push(`    INDEX 01 ${formatCueTime(entry.startOutSec)}`);
  });

  return lines.join("\r\n") + "\r\n";
}

function snapToNearestBeat(
  targetSec: number,
  firstBeatSec: number,
  beatSec: number,
  minSec: number,
  maxSec: number
): number {
  const k = Math.round((targetSec - firstBeatSec) / beatSec);
  let snapped = firstBeatSec + k * beatSec;
  if (snapped < minSec) snapped += Math.ceil((minSec - snapped) / beatSec) * beatSec;
  if (snapped > maxSec) snapped -= Math.ceil((snapped - maxSec) / beatSec) * beatSec;
  return Math.max(minSec, Math.min(maxSec, snapped));
}

function normalizeBpmToTarget(bpm: number, targetBpm: number): number {
  let best = Math.max(40, bpm);
  for (const cand of [best * 0.5, best, best * 2]) {
    if (
      cand >= 60 &&
      cand <= 200 &&
      Math.abs(Math.log2(targetBpm / cand)) < Math.abs(Math.log2(targetBpm / best))
    ) {
      best = cand;
    }
  }
  return best;
}

function buildAtempoChain(ratio: number): string {
  if (!Number.isFinite(ratio) || Math.abs(ratio - 1) <= 0.0005) return "";
  const stages: string[] = [];
  let rem = ratio;
  while (rem > 2.0) {
    stages.push("atempo=2.00000");
    rem /= 2.0;
  }
  while (rem < 0.5) {
    stages.push("atempo=0.50000");
    rem /= 0.5;
  }
  if (Math.abs(rem - 1) > 0.0005) {
    stages.push(`atempo=${rem.toFixed(5)}`);
  }
  return stages.length > 0 ? `,${stages.join(",")}` : "";
}

function buildProClubFilterGraph(
  tracks: Array<{
    title: string;
    artist: string;
    mixInSec?: number;
    mixOutSec?: number;
    transitionBeatsOut?: 8 | 16 | 32 | 64 | 96;
    transitionCurveOut?: TransitionCurveType;
  }>,
  analyses: ServerTrackAnalysis[],
  defaultTransitionBeats: 16 | 32 | 64 | 96,
  timeStretchBpm: boolean,
  normalizeLufs: boolean,
  defaultCurve: TransitionCurveType = "troxler",
  minTransitionSec = 30,
  targetBpmOverride?: number | null
): { filterComplex: string; estTotalSec: number; mixPlan: MixPlanEntry[] } {
  const n = analyses.length;

  const tempoRatios = new Array<number>(n).fill(1);
  const effBpms = analyses.map((a) => a.bpm);
  if (timeStretchBpm && n > 1) {
    let targetSetBpm: number;
    if (
      typeof targetBpmOverride === "number" &&
      Number.isFinite(targetBpmOverride) &&
      targetBpmOverride >= 85 &&
      targetBpmOverride <= 165
    ) {
      targetSetBpm = Number(targetBpmOverride.toFixed(1));
    } else {
      // Compute median BPM normalized to club range so minimal time-stretching strictly locks the whole set
      const normalizedForMedian = analyses
        .map((a) => {
          let b = Math.max(40, a.bpm || 126);
          while (b < 90) b *= 2;
          while (b > 155) b *= 0.5;
          return b;
        })
        .sort((a, b) => a - b);
      const mid = Math.floor(normalizedForMedian.length / 2);
      const rawMedian =
        normalizedForMedian.length % 2 === 1
          ? normalizedForMedian[mid]
          : (normalizedForMedian[mid - 1] + normalizedForMedian[mid]) / 2;
      targetSetBpm = Number(rawMedian.toFixed(1));
    }

    for (let i = 0; i < n; i++) {
      const normBpm = normalizeBpmToTarget(analyses[i].bpm || targetSetBpm, targetSetBpm);
      const rawRatio = targetSetBpm / Math.max(40, normBpm);
      // Strictly lock every track to targetSetBpm (clamping only extreme bad detections)
      const clampedRatio = Math.max(0.65, Math.min(1.55, rawRatio));
      tempoRatios[i] = clampedRatio;
      effBpms[i] = Number((normBpm * clampedRatio).toFixed(2));
    }
  }

  const scaled = analyses.map((a, i) => {
    const r = tempoRatios[i];
    const dur = a.durationSec / r;
    const beatSec = 60 / effBpms[i];
    const firstBeat = a.firstBeatSec / r;
    const customIn = tracks[i].mixInSec;
    const customOut = tracks[i].mixOutSec;
    const mixIn =
      typeof customIn === "number" && Number.isFinite(customIn) && customIn >= 0
        ? Math.min(dur - 8, customIn / r)
        : a.mixInSec / r;
    const mixOut =
      typeof customOut === "number" && Number.isFinite(customOut) && customOut > 0
        ? Math.min(dur, customOut / r)
        : a.mixOutSec / r;

    const startTrim = snapToNearestBeat(mixIn, firstBeat, beatSec, 0, Math.max(0, dur - 10));
    const endTrim = snapToNearestBeat(mixOut, firstBeat, beatSec, Math.min(dur, startTrim + 8), dur);
    return { dur, beatSec, firstBeat, startTrim, endTrim };
  });

  const overlaps: number[] = [];
  const usedBeats: number[] = [];
  const usedCurves: TransitionCurveType[] = [];

  for (let i = 0; i < n - 1; i++) {
    const avgBeat = 60 / effBpms[i];
    const curveType: TransitionCurveType = tracks[i].transitionCurveOut ?? defaultCurve;
    usedCurves.push(curveType);

    const requestedBeats =
      curveType === "drop" ? 1 : tracks[i].transitionBeatsOut ?? defaultTransitionBeats;
    const minBeatsForSec =
      minTransitionSec > 0 && curveType !== "drop"
        ? Math.ceil(minTransitionSec / avgBeat / 4) * 4
        : 0;
    const targetBeats = Math.max(requestedBeats, minBeatsForSec);
    const maxSafe = Math.min(
      (scaled[i].endTrim - scaled[i].startTrim) * 0.45,
      (scaled[i + 1].endTrim - scaled[i + 1].startTrim) * 0.45
    );
    if (curveType === "drop") {
      usedBeats.push(1);
      overlaps.push(Number(Math.max(0.18, Math.min(0.45, avgBeat * 0.5)).toFixed(4)));
    } else {
      const maxBeats = Math.max(4, Math.floor(maxSafe / (avgBeat * 4)) * 4);
      const beatsUsed = Math.min(targetBeats, maxBeats);
      usedBeats.push(beatsUsed);
      overlaps.push(Number(Math.max(1.5, beatsUsed * avgBeat).toFixed(4)));
    }
  }

  const parts: string[] = [];
  const concatLabels: string[] = [];
  const mixPlan: MixPlanEntry[] = [];
  let estTotalSec = 0;

  for (let i = 0; i < n; i++) {
    const s = scaled[i];
    const r = tempoRatios[i];
    const tempoFilter = buildAtempoChain(r);
    const inOv = i > 0 ? overlaps[i - 1] : 0;
    const outOv = i < n - 1 ? overlaps[i] : 0;

    const rawStart = (s.startTrim * r).toFixed(4);
    const rawEnd = (s.endTrim * r).toFixed(4);
    const trackLen = Math.max(0.5, s.endTrim - s.startTrim);
    const bodyStart = inOv;
    const bodyEnd = Math.max(bodyStart + 0.1, trackLen - outOv);

    const perTrackNorm = normalizeLufs ? ",loudnorm=I=-14:TP=-1.5:LRA=11" : "";
    parts.push(
      `[${i}:a]atrim=start=${rawStart}:end=${rawEnd},asetpts=PTS-STARTPTS${tempoFilter},aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo${perTrackNorm}[tr${i}]`
    );

    const splits: string[] = [];
    if (inOv > 0) splits.push(`[in${i}]`);
    splits.push(`[body${i}]`);
    if (outOv > 0) splits.push(`[out${i}]`);

    if (splits.length > 1) {
      parts.push(`[tr${i}]asplit=${splits.length}${splits.join("")}`);
    } else {
      parts.push(`[tr${i}]anull[body${i}]`);
    }

    if (inOv > 0) {
      parts.push(`[in${i}]atrim=start=0:end=${inOv.toFixed(4)},asetpts=PTS-STARTPTS[ovB${i - 1}]`);
    }
    parts.push(
      `[body${i}]atrim=start=${bodyStart.toFixed(4)}:end=${bodyEnd.toFixed(4)},asetpts=PTS-STARTPTS[segB${i}]`
    );

    if (outOv > 0) {
      const tailStart = Math.max(0, trackLen - outOv);
      parts.push(
        `[out${i}]atrim=start=${tailStart.toFixed(4)}:end=${trackLen.toFixed(4)},asetpts=PTS-STARTPTS[ovA${i}]`
      );
    }
  }

  let runningSec = 0;
  for (let i = 0; i < n; i++) {
    const s = scaled[i];
    const inOv = i > 0 ? overlaps[i - 1] : 0;
    const outOv = i < n - 1 ? overlaps[i] : 0;
    const trackLen = Math.max(0.5, s.endTrim - s.startTrim);
    const bodyLen = Math.max(0.1, trackLen - outOv - inOv);

    mixPlan.push({
      title: tracks[i].title,
      artist: tracks[i].artist,
      startOutSec: Math.max(0, runningSec - inOv),
      bpm: Number(effBpms[i].toFixed(1)),
      mixInSec: Number(s.startTrim.toFixed(2)),
      mixOutSec: Number(s.endTrim.toFixed(2)),
      tempoRatio: Number(tempoRatios[i].toFixed(4)),
      transitionCurve: i < n - 1 ? usedCurves[i] : undefined,
      transitionBeats: i < n - 1 ? usedBeats[i] : undefined,
    });

    concatLabels.push(`[segB${i}]`);
    runningSec += bodyLen;
    estTotalSec += bodyLen;

    if (i < n - 1) {
      const d = overlaps[i];
      const curveType = usedCurves[i];
      const mid = Number((d * 0.5).toFixed(4));
      const dStr = d.toFixed(4);
      const midStr = mid.toFixed(4);

      if (curveType === "troxler") {
        // Seth Troxler signature phase-coherent Linkwitz-Riley 4th-order 3-band rotary blend (≥30s)
        const airInDur = (d * 0.48).toFixed(4);
        const midInStart = (d * 0.14).toFixed(4);
        const midInDur = (d * 0.56).toFixed(4);
        const bassInStart = (d * 0.42).toFixed(4);
        const bassInDur = (d * 0.30).toFixed(4);

        const bassOutStart = (d * 0.36).toFixed(4);
        const bassOutDur = (d * 0.32).toFixed(4);
        const midOutStart = (d * 0.40).toFixed(4);
        const midOutDur = (d * 0.50).toFixed(4);
        const hiOutStart = (d * 0.62).toFixed(4);
        const hiOutDur = (d * 0.38).toFixed(4);

        // Outgoing A: warm sub holds into midpoint, mids step back smoothly, airy highs ghost out last
        parts.push(
          `[ovA${i}]acrossover=split=180 2200:order=4th[a_tr_lo_in${i}][a_tr_mid_in${i}][a_tr_hi_in${i}]`
        );
        parts.push(
          `[a_tr_hi_in${i}]afade=t=out:st=${hiOutStart}:d=${hiOutDur}:curve=qsin[a_tr_hi${i}]`
        );
        parts.push(
          `[a_tr_mid_in${i}]afade=t=out:st=${midOutStart}:d=${midOutDur}:curve=qsin[a_tr_mid${i}]`
        );
        parts.push(
          `[a_tr_lo_in${i}]afade=t=out:st=${bassOutStart}:d=${bassOutDur}:curve=qsin[a_tr_lo${i}]`
        );

        // Incoming B: crisp hats/percussion glide in first, mids warm up behind, rounded bass blooms at 42%–72%
        parts.push(
          `[ovB${i}]acrossover=split=180 2200:order=4th[b_tr_lo_in${i}][b_tr_mid_in${i}][b_tr_hi_in${i}]`
        );
        parts.push(
          `[b_tr_hi_in${i}]afade=t=in:st=0:d=${airInDur}:curve=qsin[b_tr_hi${i}]`
        );
        parts.push(
          `[b_tr_mid_in${i}]afade=t=in:st=${midInStart}:d=${midInDur}:curve=qsin[b_tr_mid${i}]`
        );
        parts.push(
          `[b_tr_lo_in${i}]afade=t=in:st=${bassInStart}:d=${bassInDur}:curve=qsin[b_tr_lo${i}]`
        );

        parts.push(
          `[a_tr_hi${i}][a_tr_mid${i}][a_tr_lo${i}][b_tr_hi${i}][b_tr_mid${i}][b_tr_lo${i}]amix=inputs=6:duration=longest:normalize=0,alimiter=limit=0.95:attack=8:release=120[mix${i}]`
        );
      } else if (curveType === "smooth") {
        parts.push(`[ovA${i}]afade=t=out:st=0:d=${dStr}:curve=qsin[a_sm${i}]`);
        parts.push(`[ovB${i}]afade=t=in:st=0:d=${dStr}:curve=qsin[b_sm${i}]`);
        parts.push(`[a_sm${i}][b_sm${i}]amix=inputs=2:duration=longest:normalize=0[mix${i}]`);
      } else if (curveType === "filter-cut") {
        parts.push(`[ovA${i}]highpass=f=680,afade=t=out:st=0:d=${dStr}:curve=qsin[a_fc${i}]`);
        parts.push(`[ovB${i}]afade=t=in:st=0:d=${midStr}:curve=qsin[b_fc${i}]`);
        parts.push(`[a_fc${i}][b_fc${i}]amix=inputs=2:duration=longest:normalize=0[mix${i}]`);
      } else if (curveType === "drop") {
        parts.push(`[ovA${i}]afade=t=out:st=0:d=${dStr}:curve=tri[a_dr${i}]`);
        parts.push(`[ovB${i}]afade=t=in:st=0:d=${Math.min(0.08, d).toFixed(4)}:curve=tri[b_dr${i}]`);
        parts.push(`[a_dr${i}][b_dr${i}]amix=inputs=2:duration=longest:normalize=0[mix${i}]`);
      } else {
        // Classic club 220 Hz Bass Swap
        parts.push(`[ovA${i}]asplit=2[a_hi_in${i}][a_lo_in${i}]`);
        parts.push(`[a_hi_in${i}]highpass=f=220,afade=t=out:st=0:d=${dStr}:curve=qsin[a_hi${i}]`);
        parts.push(`[a_lo_in${i}]lowpass=f=220,afade=t=out:st=0:d=${midStr}:curve=qsin[a_lo${i}]`);

        parts.push(`[ovB${i}]asplit=2[b_hi_in${i}][b_lo_in${i}]`);
        parts.push(`[b_hi_in${i}]highpass=f=220,afade=t=in:st=0:d=${dStr}:curve=qsin[b_hi${i}]`);
        parts.push(`[b_lo_in${i}]lowpass=f=220,afade=t=in:st=${midStr}:d=${midStr}:curve=qsin[b_lo${i}]`);

        parts.push(
          `[a_hi${i}][a_lo${i}][b_hi${i}][b_lo${i}]amix=inputs=4:duration=longest:normalize=0[mix${i}]`
        );
      }
      concatLabels.push(`[mix${i}]`);
      runningSec += d;
      estTotalSec += d;
    }
  }

  const concatFilter = normalizeLufs
    ? `${concatLabels.join("")}concat=n=${concatLabels.length}:v=0:a=1[raw_out];[raw_out]alimiter=limit=0.92:attack=8:release=120[outa]`
    : `${concatLabels.join("")}concat=n=${concatLabels.length}:v=0:a=1[outa]`;
  const filterComplex = `${parts.join(";")};${concatFilter}`;
  return { filterComplex, estTotalSec: Math.max(1, estTotalSec), mixPlan };
}

function runFfmpegEncode(
  args: string[],
  estTotalSec: number,
  job: Mp3ExportJob
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const proc = spawn(getFfmpegPath(), args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderrTail = "";
    let lastPersistAt = 0;

    proc.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      stderrTail = (stderrTail + text).slice(-2500);
      const secs = parseFfmpegTimeSec(text);
      if (secs !== null) {
        const ratio = Math.min(1, secs / Math.max(1, estTotalSec));
        job.progress = Math.min(99, Math.max(job.progress, 44 + Math.round(ratio * 55)));
        const mm = Math.floor(secs / 60);
        const ss = Math.floor(secs % 60).toString().padStart(2, "0");
        job.message = `Encoding MP3 320 kbps · ${mm}:${ss} processed`;
        const now = Date.now();
        if (now - lastPersistAt > 5000) {
          lastPersistAt = now;
          persistJobMeta(job);
        }
      }
    });

    proc.on("error", (err) => reject(err));
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderrTail.slice(-300)}`));
    });
  });
}

export function startMp3ExportJob(options: {
  name: string;
  artist?: string;
  tracks: Mp3TrackInput[];
  mixMode?: "pro" | "simple";
  transitionBeats?: 16 | 32 | 64 | 96;
  defaultCurve?: TransitionCurveType;
  minTransitionSec?: number;
  targetBpm?: number | null;
  timeStretchBpm?: boolean;
  crossfadeSec?: number;
  normalizeLufs?: boolean;
  coverImageUrl?: string;
}): Mp3ExportJob {
  const validCurves = new Set<TransitionCurveType>([
    "troxler",
    "bass-swap",
    "smooth",
    "filter-cut",
    "drop",
  ]);
  const validBeats = new Set([8, 16, 32, 64, 96]);

  const cleanTracks = options.tracks
    .map((t) => {
      const validUrl = validateFlowAudioUrl(t.audioUrl);
      if (!validUrl) return null;
      const mixInSec =
        typeof t.mixInSec === "number" && Number.isFinite(t.mixInSec) && t.mixInSec >= 0
          ? t.mixInSec
          : undefined;
      const mixOutSec =
        typeof t.mixOutSec === "number" && Number.isFinite(t.mixOutSec) && t.mixOutSec > 0
          ? t.mixOutSec
          : undefined;
      const transitionBeatsOut =
        typeof t.transitionBeatsOut === "number" && validBeats.has(t.transitionBeatsOut)
          ? (t.transitionBeatsOut as 8 | 16 | 32 | 64 | 96)
          : undefined;
      const transitionCurveOut =
        t.transitionCurveOut && validCurves.has(t.transitionCurveOut)
          ? t.transitionCurveOut
          : undefined;
      return {
        title: String(t.title || "Track"),
        artist: String(t.artist || options.artist || "Flow Studio"),
        audioUrl: validUrl,
        durationSec: Number.isFinite(Number(t.durationSec)) ? Number(t.durationSec) : 0,
        bpm: typeof t.bpm === "number" && Number.isFinite(t.bpm) ? t.bpm : null,
        mixInSec,
        mixOutSec,
        transitionBeatsOut,
        transitionCurveOut,
      };
    })
    .filter(
      (
        t
      ): t is {
        title: string;
        artist: string;
        audioUrl: string;
        durationSec: number;
        bpm: number | null;
        mixInSec: number | undefined;
        mixOutSec: number | undefined;
        transitionBeatsOut: (8 | 16 | 32 | 64 | 96) | undefined;
        transitionCurveOut: TransitionCurveType | undefined;
      } => t !== null
    );

  if (cleanTracks.length === 0) {
    throw new Error("No valid Flow Music audio streams found for export.");
  }
  if (cleanTracks.length > 40) {
    throw new Error("Maximum 40 tracks per MP3 export.");
  }

  const mixMode = options.mixMode === "simple" ? "simple" : "pro";
  const rawBeats = Number(options.transitionBeats);
  const transitionBeats: 16 | 32 | 64 | 96 =
    rawBeats === 96 ? 96 : rawBeats === 64 ? 64 : rawBeats === 32 ? 32 : rawBeats === 16 ? 16 : 64;
  const defaultCurve: TransitionCurveType =
    options.defaultCurve && validCurves.has(options.defaultCurve)
      ? options.defaultCurve
      : "troxler";
  const rawMinSec = Number(options.minTransitionSec);
  const minTransitionSec = Number.isFinite(rawMinSec)
    ? Math.max(0, Math.min(90, rawMinSec))
    : 30;
  const rawTargetBpm = Number(options.targetBpm);
  const targetBpm =
    options.targetBpm !== null &&
    options.targetBpm !== undefined &&
    Number.isFinite(rawTargetBpm) &&
    rawTargetBpm >= 85 &&
    rawTargetBpm <= 165
      ? Number(rawTargetBpm.toFixed(1))
      : null;
  const timeStretchBpm = options.timeStretchBpm !== false;
  const crossfade = Math.max(0, Math.min(90, Number(options.crossfadeSec ?? 0) || 0));
  const normalizeLufs = Boolean(options.normalizeLufs);
  const validCoverUrl = validateCoverImageUrl(options.coverImageUrl);
  const id = crypto.randomUUID();
  ensureJobRootDir();
  const tempDir = path.join(JOB_ROOT_DIR, id);
  fs.mkdirSync(tempDir, { recursive: true });
  const filename = `${slugify(options.name)}-dj-set-final-320kbps.mp3`;
  const outPath = path.join(tempDir, filename);

  const job: Mp3ExportJob = {
    id,
    name: options.name,
    artist: options.artist || "Flow Studio",
    status: "downloading",
    progress: 2,
    message: `Downloading 0 / ${cleanTracks.length} cuts...`,
    filename,
    outPath,
    tempDir,
    createdAt: Date.now(),
  };

  jobs.set(id, job);
  persistJobMeta(job);

  void (async () => {
    try {
      const localFiles: string[] = new Array(cleanTracks.length);
      let completed = 0;
      const concurrency = 4;
      let cursor = 0;

      const worker = async () => {
        while (cursor < cleanTracks.length) {
          const idx = cursor++;
          const track = cleanTracks[idx];
          const ext = path.extname(new URL(track.audioUrl).pathname) || ".m4a";
          const localPath = path.join(tempDir, `cut-${String(idx).padStart(3, "0")}${ext}`);
          await downloadFile(track.audioUrl, localPath);
          localFiles[idx] = localPath;
          completed++;
          job.progress = Math.round((completed / cleanTracks.length) * 30);
          job.message = `Downloading ${completed} / ${cleanTracks.length} cuts...`;
        }
      };

      await Promise.all(Array.from({ length: Math.min(concurrency, cleanTracks.length) }, () => worker()));

      let localCoverPath: string | null = null;
      if (validCoverUrl) {
        try {
          const ext = path.extname(new URL(validCoverUrl).pathname).toLowerCase();
          const safeExt = ext === ".png" || ext === ".jpg" || ext === ".jpeg" ? ext : ".jpg";
          const candidateCover = path.join(tempDir, `cover${safeExt}`);
          await downloadFile(validCoverUrl, candidateCover);
          const stat = await fs.promises.stat(candidateCover);
          if (stat.size > 0 && stat.size < 8 * 1024 * 1024) {
            localCoverPath = candidateCover;
          }
        } catch {
          localCoverPath = null;
        }
      }

      const useProClub = mixMode === "pro" && localFiles.length > 1;
      let proAnalyses: ServerTrackAnalysis[] | null = null;

      if (useProClub) {
        job.status = "analyzing";
        job.progress = 34;
        job.message = "Analyzing beatgrids, BPM & mix points...";
        persistJobMeta(job);
        proAnalyses = await Promise.all(
          localFiles.map((file, i) =>
            analyzeAudioFileOnServer(file, cleanTracks[i].bpm, cleanTracks[i].durationSec)
          )
        );
      }

      job.status = "encoding";
      job.progress = 44;
      persistJobMeta(job);
      const optsDesc = [
        useProClub
          ? `${defaultCurve === "troxler" ? "Seth Troxler Rotary" : "Pro Club"} · ${transitionBeats}b${minTransitionSec > 0 ? ` (≥${minTransitionSec}s)` : ""}`
          : crossfade > 0
            ? `${crossfade}s crossfade`
            : "gapless",
        useProClub && timeStretchBpm
          ? targetBpm
            ? `BPM lock ${targetBpm}`
            : "BPM lock (median)"
          : null,
        normalizeLufs ? "LUFS -14" : null,
        localCoverPath ? "cover art" : null,
      ]
        .filter(Boolean)
        .join(" · ");
      job.message = `Encoding MP3 320 kbps (${optsDesc})...`;

      let estTotalSec = Math.max(
        1,
        cleanTracks.reduce((sum, t) => sum + (t.durationSec || 240), 0) -
          crossfade * Math.max(0, cleanTracks.length - 1)
      );

      const args: string[] = ["-y", "-hide_banner", "-nostdin"];
      for (const file of localFiles) {
        args.push("-i", file);
      }
      const coverInputIdx = localCoverPath ? localFiles.length : -1;
      if (localCoverPath) {
        args.push("-i", localCoverPath);
      }

      const normFilter = normalizeLufs ? ",loudnorm=I=-14:TP=-1.0:LRA=11" : "";

      if (localFiles.length === 1) {
        if (normalizeLufs) {
          args.push(
            "-filter_complex",
            `[0:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo${normFilter}[outa]`,
            "-map",
            "[outa]"
          );
        } else {
          args.push("-map", "0:a:0");
        }
        job.mixPlan = [
          {
            title: cleanTracks[0].title,
            artist: cleanTracks[0].artist,
            startOutSec: 0,
            bpm: cleanTracks[0].bpm ?? 126,
            mixInSec: 0,
            mixOutSec: cleanTracks[0].durationSec || 0,
            tempoRatio: 1,
          },
        ];
      } else if (proAnalyses) {
        const proGraph = buildProClubFilterGraph(
          cleanTracks,
          proAnalyses,
          transitionBeats,
          timeStretchBpm,
          normalizeLufs,
          defaultCurve,
          minTransitionSec,
          targetBpm
        );
        estTotalSec = proGraph.estTotalSec;
        job.mixPlan = proGraph.mixPlan;
        args.push("-filter_complex", proGraph.filterComplex, "-map", "[outa]");
      } else {
        // Simple crossfade / gapless mode
        const simplePlan: MixPlanEntry[] = [];
        let elapsed = 0;
        cleanTracks.forEach((t, idx) => {
          simplePlan.push({
            title: t.title,
            artist: t.artist,
            startOutSec: elapsed,
            bpm: t.bpm ?? 126,
            mixInSec: 0,
            mixOutSec: t.durationSec || 0,
            tempoRatio: 1,
          });
          elapsed += Math.max(0, (t.durationSec || 0) - (idx < cleanTracks.length - 1 ? crossfade : 0));
        });
        job.mixPlan = simplePlan;

        if (crossfade > 0) {
          const filterParts: string[] = [];
          for (let i = 0; i < localFiles.length; i++) {
            filterParts.push(
              `[${i}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[a${i}]`
            );
          }
          let prevLabel = "a0";
          for (let i = 1; i < localFiles.length; i++) {
            const isLast = i === localFiles.length - 1;
            const outLabel = isLast && !normalizeLufs ? "outa" : `cf${i}`;
            filterParts.push(
              `[${prevLabel}][a${i}]acrossfade=d=${crossfade}:c1=qsin:c2=qsin[${outLabel}]`
            );
            prevLabel = outLabel;
          }
          if (normalizeLufs) {
            filterParts.push(`[${prevLabel}]loudnorm=I=-14:TP=-1.0:LRA=11[outa]`);
          }
          args.push("-filter_complex", filterParts.join(";"), "-map", "[outa]");
        } else {
          const normParts: string[] = [];
          const concatInputs: string[] = [];
          for (let i = 0; i < localFiles.length; i++) {
            normParts.push(
              `[${i}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[a${i}]`
            );
            concatInputs.push(`[a${i}]`);
          }
          const concatTail = normalizeLufs
            ? `${concatInputs.join("")}concat=n=${localFiles.length}:v=0:a=1[raw_out];[raw_out]loudnorm=I=-14:TP=-1.0:LRA=11[outa]`
            : `${concatInputs.join("")}concat=n=${localFiles.length}:v=0:a=1[outa]`;
          args.push("-filter_complex", `${normParts.join(";")};${concatTail}`, "-map", "[outa]");
        }
      }

      if (coverInputIdx >= 0) {
        args.push(
          "-map",
          `${coverInputIdx}:v:0`,
          "-c:v",
          "mjpeg",
          "-disposition:v:0",
          "attached_pic",
          "-metadata:s:v",
          "title=Album cover",
          "-metadata:s:v",
          "comment=Cover (front)"
        );
      } else {
        args.push("-vn");
      }

      args.push(
        "-threads",
        "0",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "320k",
        "-compression_level",
        "7",
        "-ar",
        "44100",
        "-ac",
        "2",
        "-id3v2_version",
        "3",
        "-metadata",
        `title=${options.name}`,
        "-metadata",
        `artist=${options.artist || "Flow Studio"}`,
        "-metadata",
        `album=DJ Set Final (320 kbps)`,
        outPath
      );

      await runFfmpegEncode(args, estTotalSec, job);

      const stat = await fs.promises.stat(outPath);
      job.sizeBytes = stat.size;
      job.status = "ready";
      job.progress = 100;
      job.completedAt = Date.now();
      job.message = `Ready (${(stat.size / (1024 * 1024)).toFixed(1)} MB · 320 kbps CBR · kept 2h)`;
      persistJobMeta(job);

      for (const f of localFiles) {
        fs.promises.unlink(f).catch(() => {});
      }
    } catch (err: any) {
      cleanupJobFiles(job);
      job.status = "error";
      job.completedAt = Date.now();
      job.error = err?.message || "Failed to encode MP3 320 kbps set.";
      job.message = job.error ?? "Encoding failed.";
      persistJobMeta(job);
    }
  })();

  return job;
}

// Convert a browser-recorded WebM/Ogg/M4A live mix buffer into a mastered MP3 320 kbps file
export async function transcodeRecordingToMp3(options: {
  audioBuffer: Buffer;
  title?: string;
  normalizeLufs?: boolean;
}): Promise<{ outPath: string; tempDir: string; filename: string }> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-live-mp3-"));
  const inPath = path.join(tempDir, "recording.webm");
  const ts = new Date().toISOString().slice(11, 19).replace(/:/g, "-");
  const filename = `${slugify(options.title || "flow-live-mix")}-${ts}-320kbps.mp3`;
  const outPath = path.join(tempDir, filename);

  await fs.promises.writeFile(inPath, options.audioBuffer);

  const args: string[] = ["-y", "-hide_banner", "-nostdin", "-i", inPath, "-vn"];
  if (options.normalizeLufs) {
    args.push("-af", "loudnorm=I=-14:TP=-1.0:LRA=11");
  }
  args.push(
    "-c:a",
    "libmp3lame",
    "-b:a",
    "320k",
    "-ar",
    "44100",
    "-ac",
    "2",
    "-id3v2_version",
    "3",
    "-metadata",
    `title=${options.title || "Flow Studio Live Mix"}`,
    "-metadata",
    "artist=Flow Studio Live Booth",
    "-metadata",
    "album=Live DJ Mix (320 kbps)",
    outPath
  );

  await new Promise<void>((resolve, reject) => {
    const proc = spawn(getFfmpegPath(), args, { stdio: ["ignore", "ignore", "pipe"] });
    let errTail = "";
    proc.stderr.on("data", (c: Buffer) => {
      errTail = (errTail + c.toString()).slice(-1000);
    });
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Transcode failed (${code}): ${errTail}`));
    });
  });

  return { outPath, tempDir, filename };
}
