import type { FlowTrack } from "../types";
import { getHarmonicMatch, type HarmonicRelation } from "./camelot";
import { normalizeClubBpm } from "./harmonicSort";

export interface RecommendedTrack {
  track: FlowTrack;
  score: number;
  bpmDiff: number | null;
  harmonicRelation: HarmonicRelation | null;
  harmonicShortLabel: string | null;
  reason: string;
}

const HARMONIC_SCORES: Record<HarmonicRelation, number> = {
  exact: 55,
  relative: 48,
  "adjacent-up": 45,
  "adjacent-down": 42,
  energy: 20,
  clash: 4,
};

export function getNextTrackRecommendations(
  reference: FlowTrack | null | undefined,
  candidates: FlowTrack[],
  excludeIds: Set<string>,
  limit = 6
): RecommendedTrack[] {
  if (!reference) return [];
  const refBpm = normalizeClubBpm(reference.bpm);

  const scored: RecommendedTrack[] = [];

  for (const track of candidates) {
    if (track.id === reference.id || excludeIds.has(track.id)) continue;

    let score = 0;
    let bpmDiff: number | null = null;
    let harmonicRelation: HarmonicRelation | null = null;
    let harmonicShortLabel: string | null = null;
    const reasons: string[] = [];

    if (reference.musicalKey && track.musicalKey) {
      const match = getHarmonicMatch(reference.musicalKey, track.musicalKey);
      if (match) {
        harmonicRelation = match.relation;
        harmonicShortLabel = match.shortLabel;
        score += HARMONIC_SCORES[match.relation];
        if (match.relation === "exact") reasons.push(`Same key (${match.camelot.code})`);
        else if (match.relation === "relative") reasons.push(`Relative (${match.camelot.code})`);
        else if (match.relation === "adjacent-up") reasons.push(`Camelot +1 lift`);
        else if (match.relation === "adjacent-down") reasons.push(`Camelot -1 drop`);
        else if (match.relation === "energy") reasons.push(`Energy jump`);
      }
    } else if (track.musicalKey) {
      score += 8;
    }

    const candBpm = normalizeClubBpm(track.bpm, refBpm);
    if (refBpm !== null && candBpm !== null) {
      bpmDiff = Number((candBpm - refBpm).toFixed(1));
      const absDiff = Math.abs(bpmDiff);
      if (absDiff === 0) {
        score += 50;
        reasons.push("Exact BPM lock");
      } else if (absDiff <= 1) {
        score += 44;
        reasons.push(`${bpmDiff > 0 ? "+" : ""}${bpmDiff} BPM`);
      } else if (absDiff <= 2) {
        score += 36;
        reasons.push(`${bpmDiff > 0 ? "+" : ""}${bpmDiff} BPM`);
      } else if (absDiff <= 4) {
        score += 14;
        reasons.push(`${bpmDiff > 0 ? "+" : ""}${bpmDiff} BPM`);
      } else if (absDiff > 6) {
        score -= 12;
      }
    }

    if (track.genre && reference.genre && track.genre.toLowerCase() === reference.genre.toLowerCase()) {
      score += 8;
    }

    scored.push({
      track,
      score,
      bpmDiff,
      harmonicRelation,
      harmonicShortLabel,
      reason: reasons.length > 0 ? reasons.join(" · ") : "Compatible library cut",
    });
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

export function estimateTrackEnergy(track: FlowTrack, phaseHint?: string | null): number {
  const text = `${phaseHint ?? ""} ${track.genre} ${track.description}`.toLowerCase();
  if (/(peak|warehouse|driving|acid|rave|weapon|climax|pressure|banger)/i.test(text)) return 88;
  if (/(build|groove|lift|tension|push|roll)/i.test(text)) return 68;
  if (/(after|dub|close|outro|ambient|deep|minimal|open|warm|intro|strip)/i.test(text)) return 36;
  if (track.bpm) {
    return Math.max(25, Math.min(92, Math.round((track.bpm - 110) * 2.5 + 30)));
  }
  return 55;
}
