import { getHarmonicMatch, parseCamelotKey } from "../utils/camelot";

interface HarmonicBadgeProps {
  trackKey: string | null | undefined;
  referenceKey?: string | null | undefined;
  isReference?: boolean;
  showRelation?: boolean;
}

const RELATION_STYLES: Record<string, string> = {
  exact: "text-emerald-300 border-emerald-500/30 bg-emerald-500/10",
  relative: "text-sky-300 border-sky-500/30 bg-sky-500/10",
  "adjacent-up": "text-amber-300 border-amber-500/30 bg-amber-500/10",
  "adjacent-down": "text-amber-300 border-amber-500/30 bg-amber-500/10",
  energy: "text-zinc-300 border-white/15 bg-white/[0.05]",
  clash: "text-rose-300 border-rose-500/25 bg-rose-500/10",
};

export function HarmonicBadge({
  trackKey,
  referenceKey,
  isReference = false,
  showRelation = true,
}: HarmonicBadgeProps) {
  const parsed = parseCamelotKey(trackKey);
  if (!parsed) return null;

  if (isReference || !referenceKey) {
    return (
      <span
        title={`${parsed.label} (Camelot ${parsed.code})`}
        className="inline-flex items-center gap-1 rounded border border-white/15 bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-mono leading-none text-zinc-300 whitespace-nowrap shrink-0 tabular-nums"
      >
        {parsed.code}
      </span>
    );
  }

  const match = getHarmonicMatch(referenceKey, trackKey);
  if (!match) return null;

  return (
    <span
      title={match.description}
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-mono leading-none whitespace-nowrap shrink-0 tabular-nums ${
        RELATION_STYLES[match.relation] ?? RELATION_STYLES.energy
      }`}
    >
      <span>{match.camelot.code}</span>
      {showRelation && (
        <>
          <span aria-hidden="true" className="opacity-50">·</span>
          <span>{match.shortLabel}</span>
        </>
      )}
    </span>
  );
}
