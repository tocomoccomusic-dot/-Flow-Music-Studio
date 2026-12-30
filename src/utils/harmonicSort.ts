import type { FlowTrack } from "../types";
import { getHarmonicMatch, parseCamelotKey } from "./camelot";

export interface HarmonicSortResult {
  ordered: FlowTrack[];
  smoothTransitions: number;
  totalTransitions: number;
  smoothPct: number;
}

function transitionCost(current: FlowTrack, candidate: FlowTrack): number {
  let cost = 0;

  const match = getHarmonicMatch(current.musicalKey, candidate.musicalKey);
  if (!match) {
    cost += 5.5;
  } else {
    switch (match.relation) {
      case "exact":
        cost += 0;
        break;
      case "adjacent-up":
        cost += 1.4;
        break;
      case "relative":
        cost += 1.9;
        break;
      case "adjacent-down":
        cost += 2.2;
        break;
      case "energy":
        cost += 6.5;
        break;
      case "clash":
        cost += 14.0;
        break;
    }
  }

  const curBpm = current.bpm;
  const candBpm = candidate.bpm;
  if (curBpm && candBpm && curBpm > 0 && candBpm > 0) {
    const diff = candBpm - curBpm;
    cost += Math.abs(diff) * 1.4;
    // Slight preference for maintaining or gently rising tempo rather than dropping back sharply
    if (diff < -2) {
      cost += 0.9;
    }
  } else {
    cost += 3.5;
  }

  return cost;
}

/**
 * Orders tracks by greedy nearest-neighbor harmonic progression (Camelot Wheel)
 * combined with BPM proximity. If anchorTrack is present in tracks, it is locked
 * as the first element so upcoming tracks flow seamlessly from what is playing.
 */
export function sortTracksHarmonically(
  tracks: FlowTrack[],
  anchorTrack?: FlowTrack | null
): HarmonicSortResult {
  if (tracks.length <= 1) {
    return {
      ordered: [...tracks],
      smoothTransitions: 0,
      totalTransitions: 0,
      smoothPct: 100,
    };
  }

  const remaining = [...tracks];
  let firstIdx = -1;

  if (anchorTrack) {
    firstIdx = remaining.findIndex((t) => t.id === anchorTrack.id);
  }

  if (firstIdx < 0) {
    // Pick a natural opener: lowest BPM among tracks that have a Camelot key
    let bestScore = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const t = remaining[i];
      const hasKey = Boolean(parseCamelotKey(t.musicalKey));
      const bpmScore = t.bpm && t.bpm > 0 ? t.bpm : 140;
      const score = bpmScore + (hasKey ? 0 : 25);
      if (score < bestScore) {
        bestScore = score;
        firstIdx = i;
      }
    }
  }

  const ordered: FlowTrack[] = [remaining.splice(Math.max(0, firstIdx), 1)[0]];

  while (remaining.length > 0) {
    const cur = ordered[ordered.length - 1];
    let bestIdx = 0;
    let bestCost = Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const c = transitionCost(cur, remaining[i]);
      if (c < bestCost) {
        bestCost = c;
        bestIdx = i;
      }
    }

    ordered.push(remaining.splice(bestIdx, 1)[0]);
  }

  let smoothTransitions = 0;
  const totalTransitions = Math.max(0, ordered.length - 1);
  for (let i = 1; i < ordered.length; i++) {
    const match = getHarmonicMatch(ordered[i - 1].musicalKey, ordered[i].musicalKey);
    if (
      match &&
      (match.relation === "exact" ||
        match.relation === "relative" ||
        match.relation === "adjacent-up" ||
        match.relation === "adjacent-down")
    ) {
      smoothTransitions++;
    }
  }

  const smoothPct =
    totalTransitions > 0 ? Math.round((smoothTransitions / totalTransitions) * 100) : 100;

  return {
    ordered,
    smoothTransitions,
    totalTransitions,
    smoothPct,
  };
}
