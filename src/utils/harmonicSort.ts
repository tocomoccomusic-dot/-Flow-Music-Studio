import type { FlowTrack } from "../types";
import { getHarmonicMatch, parseCamelotKey } from "./camelot";

export interface HarmonicSortOptions {
  /** Strictly prioritize minimal BPM jumps (default: true for Seth Troxler-style locked sets). */
  strictBpm?: boolean;
  /** Maximum preferred BPM delta for tight 30s+ blends (default: 2 BPM). */
  maxBpmStep?: number;
}

export interface HarmonicSortResult {
  ordered: FlowTrack[];
  smoothTransitions: number;
  totalTransitions: number;
  smoothPct: number;
  strictBpmTransitions: number;
  strictBpmPct: number;
  maxBpmJump: number;
  avgBpmJump: number;
  targetBpm: number | null;
}

/**
 * Normalizes half-time or double-time BPM detections into the natural club range
 * (90–155 BPM) or closest octave to `referenceBpm`.
 */
export function normalizeClubBpm(
  bpm: number | null | undefined,
  referenceBpm?: number | null
): number | null {
  if (!bpm || !Number.isFinite(bpm) || bpm <= 0) return null;
  let b = bpm;
  if (referenceBpm && Number.isFinite(referenceBpm) && referenceBpm > 0) {
    let best = b;
    for (const cand of [b * 0.5, b, b * 2]) {
      if (
        cand >= 60 &&
        cand <= 200 &&
        Math.abs(Math.log2(referenceBpm / cand)) < Math.abs(Math.log2(referenceBpm / best))
      ) {
        best = cand;
      }
    }
    return Number(best.toFixed(1));
  }
  while (b < 90) b *= 2;
  while (b > 155) b *= 0.5;
  return Number(b.toFixed(1));
}

function computeMedianBpm(tracks: FlowTrack[]): number | null {
  const bpms = tracks
    .map((t) => normalizeClubBpm(t.bpm))
    .filter((b): b is number => b !== null)
    .sort((a, b) => a - b);
  if (bpms.length === 0) return null;
  const mid = Math.floor(bpms.length / 2);
  const raw =
    bpms.length % 2 === 1 ? bpms[mid] : (bpms[mid - 1] + bpms[mid]) / 2;
  return Number(raw.toFixed(1));
}

function isDeepMinimalOpener(track: FlowTrack): boolean {
  const text = `${track.genre} ${track.description}`.toLowerCase();
  return /(minimal|deep|dub|warm|intro|open|ambient|microhouse|hypnotic|after)/i.test(text);
}

function isPeakTrack(track: FlowTrack): boolean {
  const text = `${track.genre} ${track.description}`.toLowerCase();
  return /(peak|warehouse|banger|climax|rave|weapon|acid)/i.test(text);
}

function transitionCost(
  current: FlowTrack,
  candidate: FlowTrack,
  targetBpm: number | null,
  strictBpm: boolean,
  maxBpmStep: number
): number {
  let cost = 0;

  // 1. Harmonic Camelot Wheel compatibility (optimized for 30s+ overlapping blends)
  const match = getHarmonicMatch(current.musicalKey, candidate.musicalKey);
  if (!match) {
    cost += 4.5;
  } else {
    switch (match.relation) {
      case "exact":
        cost += 0;
        break;
      case "adjacent-up":
        cost += 1.0;
        break;
      case "relative":
        cost += 1.5;
        break;
      case "adjacent-down":
        cost += 1.8;
        break;
      case "energy":
        cost += 6.0;
        break;
      case "clash":
        cost += 12.5;
        break;
    }
  }

  // 2. Strict BPM matching (octave-normalized for half/double-time accuracy)
  const curBpm = normalizeClubBpm(current.bpm, targetBpm);
  const candBpm = normalizeClubBpm(candidate.bpm, curBpm ?? targetBpm);

  if (curBpm !== null && candBpm !== null) {
    const diff = candBpm - curBpm;
    const absDiff = Math.abs(diff);

    if (strictBpm) {
      if (absDiff === 0) {
        cost += 0;
      } else if (absDiff <= 1) {
        cost += absDiff * 1.2;
      } else if (absDiff <= maxBpmStep) {
        cost += 1.2 + (absDiff - 1) * 4.5;
      } else if (absDiff <= maxBpmStep + 2) {
        cost += 1.2 + Math.max(0, maxBpmStep - 1) * 4.5 + (absDiff - maxBpmStep) * 10.5;
      } else {
        cost +=
          1.2 +
          Math.max(0, maxBpmStep - 1) * 4.5 +
          21.0 +
          (absDiff - (maxBpmStep + 2)) * 18.0;
      }
      // Reward holding or nudging tempo gently upward in minimal house/techno sets
      if (diff >= 0 && diff <= 1.5) {
        cost -= 0.35;
      } else if (diff < -1.5) {
        cost += 1.8;
      }
    } else {
      cost += absDiff * 1.4;
      if (diff < -2) cost += 0.9;
    }
  } else {
    cost += strictBpm ? 8.0 : 3.5;
  }

  return cost;
}

function sequenceTotalCost(
  seq: FlowTrack[],
  targetBpm: number | null,
  strictBpm: boolean,
  maxBpmStep: number
): number {
  let total = 0;
  for (let i = 1; i < seq.length; i++) {
    total += transitionCost(seq[i - 1], seq[i], targetBpm, strictBpm, maxBpmStep);
  }
  return total;
}

/**
 * Orders tracks for seamless, long-blend (30s+) minimal house & techno sets inspired by
 * Seth Troxler: strictly minimizes BPM jumps (octave-aware) while locking Camelot Wheel
 * harmonic transitions, followed by 2-opt path refinement to avoid end-of-set jumps.
 * If `anchorTrack` is present, it is locked at index 0.
 */
export function sortTracksHarmonically(
  tracks: FlowTrack[],
  anchorTrack?: FlowTrack | null,
  options?: HarmonicSortOptions
): HarmonicSortResult {
  const strictBpm = options?.strictBpm !== false;
  const maxBpmStep = options?.maxBpmStep ?? 2;

  if (tracks.length <= 1) {
    const soloBpm = tracks[0] ? normalizeClubBpm(tracks[0].bpm) : null;
    return {
      ordered: [...tracks],
      smoothTransitions: 0,
      totalTransitions: 0,
      smoothPct: 100,
      strictBpmTransitions: 0,
      strictBpmPct: 100,
      maxBpmJump: 0,
      avgBpmJump: 0,
      targetBpm: soloBpm,
    };
  }

  const targetBpm = computeMedianBpm(tracks);
  const remaining = [...tracks];
  let firstIdx = -1;

  if (anchorTrack) {
    firstIdx = remaining.findIndex((t) => t.id === anchorTrack.id);
  }

  if (firstIdx < 0) {
    // Pick a natural Seth Troxler minimal/deep opener inside or slightly below the main BPM pocket
    let bestScore = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const t = remaining[i];
      const hasKey = Boolean(parseCamelotKey(t.musicalKey));
      const normBpm = normalizeClubBpm(t.bpm, targetBpm);
      const bpmDist =
        normBpm !== null && targetBpm !== null
          ? Math.abs(normBpm - (targetBpm - 1))
          : 12;
      const openerBonus = isDeepMinimalOpener(t) ? -3.5 : 0;
      const peakPenalty = isPeakTrack(t) ? 6.0 : 0;
      const keyPenalty = hasKey ? 0 : 8.0;
      const score = bpmDist * 1.8 + openerBonus + peakPenalty + keyPenalty;
      if (score < bestScore) {
        bestScore = score;
        firstIdx = i;
      }
    }
  }

  const ordered: FlowTrack[] = [remaining.splice(Math.max(0, firstIdx), 1)[0]];

  // Greedy nearest-neighbor pass
  while (remaining.length > 0) {
    const cur = ordered[ordered.length - 1];
    let bestIdx = 0;
    let bestCost = Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const c = transitionCost(cur, remaining[i], targetBpm, strictBpm, maxBpmStep);
      if (c < bestCost) {
        bestCost = c;
        bestIdx = i;
      }
    }

    ordered.push(remaining.splice(bestIdx, 1)[0]);
  }

  // 2-opt local refinement to eliminate stranded BPM jumps or harmonic clashes
  if (ordered.length >= 4 && ordered.length <= 120) {
    let improved = true;
    let passes = 0;
    const minStart = 1; // keep opener/anchor locked at index 0
    while (improved && passes < 6) {
      improved = false;
      passes++;
      for (let i = minStart; i < ordered.length - 2; i++) {
        for (let j = i + 1; j < ordered.length; j++) {
          const prevCost = sequenceTotalCost(ordered, targetBpm, strictBpm, maxBpmStep);
          // Reverse segment [i..j]
          const candidate = [
            ...ordered.slice(0, i),
            ...ordered.slice(i, j + 1).reverse(),
            ...ordered.slice(j + 1),
          ];
          const nextCost = sequenceTotalCost(candidate, targetBpm, strictBpm, maxBpmStep);
          if (nextCost + 0.01 < prevCost) {
            for (let k = i; k <= j; k++) {
              ordered[k] = candidate[k];
            }
            improved = true;
          }
        }
      }
    }
  }

  // Compute transition quality metrics
  let smoothTransitions = 0;
  let strictBpmTransitions = 0;
  let maxBpmJump = 0;
  let sumBpmJump = 0;
  let bpmPairs = 0;
  const totalTransitions = Math.max(0, ordered.length - 1);

  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1];
    const cur = ordered[i];
    const match = getHarmonicMatch(prev.musicalKey, cur.musicalKey);
    if (
      match &&
      (match.relation === "exact" ||
        match.relation === "relative" ||
        match.relation === "adjacent-up" ||
        match.relation === "adjacent-down")
    ) {
      smoothTransitions++;
    }

    const bpmA = normalizeClubBpm(prev.bpm, targetBpm);
    const bpmB = normalizeClubBpm(cur.bpm, bpmA ?? targetBpm);
    if (bpmA !== null && bpmB !== null) {
      const jump = Math.abs(bpmB - bpmA);
      bpmPairs++;
      sumBpmJump += jump;
      if (jump > maxBpmJump) maxBpmJump = jump;
      if (jump <= maxBpmStep) strictBpmTransitions++;
    }
  }

  const smoothPct =
    totalTransitions > 0 ? Math.round((smoothTransitions / totalTransitions) * 100) : 100;
  const strictBpmPct =
    bpmPairs > 0 ? Math.round((strictBpmTransitions / bpmPairs) * 100) : 100;
  const avgBpmJump = bpmPairs > 0 ? Number((sumBpmJump / bpmPairs).toFixed(1)) : 0;

  return {
    ordered,
    smoothTransitions,
    totalTransitions,
    smoothPct,
    strictBpmTransitions,
    strictBpmPct,
    maxBpmJump: Number(maxBpmJump.toFixed(1)),
    avgBpmJump,
    targetBpm,
  };
}
