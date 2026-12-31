export interface CamelotKey {
  number: number; // 1–12
  letter: "A" | "B"; // A = Minor, B = Major
  code: string; // e.g. "8A"
  label: string; // e.g. "A Minor"
}

export type HarmonicRelation =
  | "exact"
  | "relative"
  | "adjacent-up"
  | "adjacent-down"
  | "energy"
  | "clash";

export interface HarmonicMatch {
  camelot: CamelotKey;
  relation: HarmonicRelation;
  shortLabel: string;
  description: string;
}

const MINOR_TO_CAMELOT: Record<string, number> = {
  AB: 1, "G#": 1,
  EB: 2, "D#": 2,
  BB: 3, "A#": 3,
  F: 4,
  C: 5,
  G: 6,
  D: 7,
  A: 8,
  E: 9,
  B: 10, CB: 10,
  "F#": 11, GB: 11,
  "C#": 12, DB: 12,
};

const MAJOR_TO_CAMELOT: Record<string, number> = {
  B: 1, CB: 1,
  "F#": 2, GB: 2,
  "C#": 3, DB: 3,
  AB: 4, "G#": 4,
  EB: 5, "D#": 5,
  BB: 6, "A#": 6,
  F: 7,
  C: 8,
  G: 9,
  D: 10,
  A: 11,
  E: 12,
};

const CAMELOT_LABELS: Record<string, string> = {
  "1A": "Ab Minor", "1B": "B Major",
  "2A": "Eb Minor", "2B": "F# Major",
  "3A": "Bb Minor", "3B": "Db Major",
  "4A": "F Minor",  "4B": "Ab Major",
  "5A": "C Minor",  "5B": "Eb Major",
  "6A": "G Minor",  "6B": "Bb Major",
  "7A": "D Minor",  "7B": "F Major",
  "8A": "A Minor",  "8B": "C Major",
  "9A": "E Minor",  "9B": "G Major",
  "10A": "B Minor", "10B": "D Major",
  "11A": "F# Minor","11B": "A Major",
  "12A": "Db Minor","12B": "E Major",
};

export function parseCamelotKey(raw: string | null | undefined): CamelotKey | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Direct Camelot code (e.g. "8A", "12b")
  const codeMatch = trimmed.match(/^(1[0-2]|[1-9])\s*([AB])$/i);
  if (codeMatch) {
    const number = Number.parseInt(codeMatch[1], 10);
    const letter = codeMatch[2].toUpperCase() as "A" | "B";
    const code = `${number}${letter}`;
    return { number, letter, code, label: CAMELOT_LABELS[code] ?? code };
  }

  // Standard musical key (e.g. "A Minor", "F#m", "Bb Maj", "C# minor", "Db Major")
  const keyMatch = trimmed.match(/^([A-Ga-g])([#b]?)\s*(minor|min|major|maj|m|M)?$/i);
  if (!keyMatch) return null;

  const root = keyMatch[1].toUpperCase() + (keyMatch[2] ? keyMatch[2].toLowerCase() : "");
  const modeToken = keyMatch[3] ?? "major";
  const modeLower = modeToken.toLowerCase();
  const isMinor =
    modeLower === "minor" ||
    modeLower === "min" ||
    modeToken === "m";

  const lookup = isMinor ? MINOR_TO_CAMELOT : MAJOR_TO_CAMELOT;
  const number = lookup[root.toUpperCase()];
  if (!number) return null;

  const letter: "A" | "B" = isMinor ? "A" : "B";
  const code = `${number}${letter}`;
  return { number, letter, code, label: CAMELOT_LABELS[code] ?? trimmed };
}

function circularDelta(from: number, to: number): number {
  let diff = (to - from) % 12;
  if (diff > 6) diff -= 12;
  if (diff <= -6) diff += 12;
  return diff;
}

export function getHarmonicMatch(
  referenceKey: string | null | undefined,
  candidateKey: string | null | undefined
): HarmonicMatch | null {
  const ref = parseCamelotKey(referenceKey);
  const cand = parseCamelotKey(candidateKey);
  if (!cand) return null;
  if (!ref) {
    return {
      camelot: cand,
      relation: "exact",
      shortLabel: cand.code,
      description: `${cand.label} (${cand.code})`,
    };
  }

  const diff = circularDelta(ref.number, cand.number);
  const sameMode = ref.letter === cand.letter;

  if (sameMode && diff === 0) {
    return {
      camelot: cand,
      relation: "exact",
      shortLabel: "Match",
      description: `Exact key match (${ref.code} -> ${cand.code}): seamless harmonic blend.`,
    };
  }

  if (!sameMode && diff === 0) {
    return {
      camelot: cand,
      relation: "relative",
      shortLabel: "Rel",
      description: `Relative ${cand.letter === "B" ? "major" : "minor"} (${ref.code} -> ${cand.code}): natural mood shift.`,
    };
  }

  if (sameMode && diff === 1) {
    return {
      camelot: cand,
      relation: "adjacent-up",
      shortLabel: "+1",
      description: `Camelot +1 lift (${ref.code} -> ${cand.code}): smooth energy increase.`,
    };
  }

  if (sameMode && diff === -1) {
    return {
      camelot: cand,
      relation: "adjacent-down",
      shortLabel: "-1",
      description: `Camelot -1 drop (${ref.code} -> ${cand.code}): smooth energy release.`,
    };
  }

  if (sameMode && Math.abs(diff) === 2) {
    return {
      camelot: cand,
      relation: "energy",
      shortLabel: diff > 0 ? "+2" : "-2",
      description: `Energy jump (${ref.code} -> ${cand.code}): use percussion or filter sweep to bridge.`,
    };
  }

  return {
    camelot: cand,
    relation: "clash",
    shortLabel: "Clash",
    description: `Non-adjacent key (${ref.code} -> ${cand.code}): mix over drums or apply HPF/LPF transition.`,
  };
}

export interface KeyShiftSuggestion {
  semitones: number; // -2..+2 (0 = already harmonic)
  targetCode: string;
  targetLabel: string;
  relation: HarmonicRelation;
}

/**
 * Computes the smallest semitone transpose (-2..+2) on `candidateKey` so it blends
 * harmonically with `referenceKey` on the Camelot Wheel.
 * (+1 semitone = +7 steps mod 12 on the Circle of Fifths)
 */
export function suggestKeyShiftSemitones(
  referenceKey: string | null | undefined,
  candidateKey: string | null | undefined
): KeyShiftSuggestion | null {
  const ref = parseCamelotKey(referenceKey);
  const cand = parseCamelotKey(candidateKey);
  if (!ref || !cand) return null;

  const baseMatch = getHarmonicMatch(ref.code, cand.code);
  if (
    baseMatch &&
    (baseMatch.relation === "exact" ||
      baseMatch.relation === "relative" ||
      baseMatch.relation === "adjacent-up" ||
      baseMatch.relation === "adjacent-down")
  ) {
    return {
      semitones: 0,
      targetCode: cand.code,
      targetLabel: cand.label,
      relation: baseMatch.relation,
    };
  }

  const order = [0, 1, -1, 2, -2];
  let best: KeyShiftSuggestion | null = null;
  const rank = (rel: HarmonicRelation) => {
    if (rel === "exact") return 0;
    if (rel === "relative") return 1;
    if (rel === "adjacent-up" || rel === "adjacent-down") return 2;
    if (rel === "energy") return 3;
    return 4;
  };

  for (const st of order) {
    const shiftedNum = (((cand.number - 1 + st * 7) % 12) + 12) % 12 + 1;
    const shiftedCode = `${shiftedNum}${cand.letter}`;
    const match = getHarmonicMatch(ref.code, shiftedCode);
    if (!match) continue;
    if (!best || rank(match.relation) < rank(best.relation)) {
      best = {
        semitones: st,
        targetCode: shiftedCode,
        targetLabel: CAMELOT_LABELS[shiftedCode] ?? shiftedCode,
        relation: match.relation,
      };
      if (match.relation === "exact") break;
    }
  }

  return best;
}

