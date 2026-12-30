import { analyzeTrackAudio, getCachedTrackAnalysis } from "./beatAnalysis";

export function getCachedWaveform(url: string | null | undefined): number[] | null {
  return getCachedTrackAnalysis(url)?.overviewPeaks ?? null;
}

export async function decodeTrackWaveform(
  url: string | null | undefined,
  seedId: string,
  _bars = 140
): Promise<number[]> {
  const analysis = await analyzeTrackAudio(url, seedId);
  return analysis.overviewPeaks;
}
