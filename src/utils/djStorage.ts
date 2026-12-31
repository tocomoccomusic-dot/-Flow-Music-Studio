export interface HotCue {
  slot: number; // 1–4
  timeSec: number;
  label?: string;
}

export interface TrackUserMeta {
  note: string;
  tags: string[];
}

export interface TrackMixPoints {
  mixInSec?: number;
  mixOutSec?: number;
}

export type TransitionCurveType = "bass-swap" | "smooth" | "filter-cut" | "drop";

export interface TransitionOverride {
  beats: 8 | 16 | 32 | 64;
  curve: TransitionCurveType;
}

export interface DriveCrateTrackRef {
  driveFileId: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  bpm?: number | null;
  musicalKey?: string | null;
}

export interface CustomCrate {
  id: string;
  name: string;
  description: string;
  trackIds: string[];
  createdAt: string;
}

export interface SavedSet {
  id: string;
  name: string;
  sourcePlaylistId: string;
  sourcePlaylistName: string;
  prompt: string;
  arcSummary: string;
  orderedIds: string[];
  transitionNotes: Record<string, { phase: string; note: string }>;
  createdAt: string;
}

export interface AnalyzedTrackMeta {
  bpm: number | null;
  musicalKey: string | null;
  energy?: number;
  mixInSec?: number;
  mixOutSec?: number;
  durationSec?: number;
  analyzedAt: string;
}

export interface StudioCloudSnapshot {
  version: number;
  updatedAt: string;
  hotCuesMap: Record<string, HotCue[]>;
  userMeta: Record<string, TrackUserMeta>;
  customCrates: CustomCrate[];
  savedSets: SavedSet[];
  mixPointsMap: Record<string, TrackMixPoints>;
  transitionOverrides: Record<string, TransitionOverride>;
  driveCrateTracks: DriveCrateTrackRef[];
  analyzedMeta?: Record<string, AnalyzedTrackMeta>;
}

export const PRESET_TRACK_TAGS = [
  "Warm-up",
  "Peak",
  "Hypnotic",
  "Dub",
  "Vocal",
  "Afterhours",
  "Weapon",
] as const;

const HOT_CUES_KEY = "flow_studio_hot_cues_v1";
const USER_META_KEY = "flow_studio_track_user_meta_v1";
const CRATES_KEY = "flow_studio_custom_crates_v1";
const SAVED_SETS_KEY = "flow_studio_saved_sets_v1";
const MIX_POINTS_KEY = "flow_studio_mix_points_v1";
const TRANSITION_OVERRIDES_KEY = "flow_studio_transition_overrides_v1";
const DRIVE_CRATE_TRACKS_KEY = "flow_studio_drive_crate_tracks_v1";
const ANALYZED_META_KEY = "flow_studio_analyzed_meta_v1";

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadAllHotCues(): Record<string, HotCue[]> {
  return safeRead<Record<string, HotCue[]>>(HOT_CUES_KEY, {});
}

export function saveAllHotCues(map: Record<string, HotCue[]>): void {
  safeWrite(HOT_CUES_KEY, map);
}

export function loadAllTrackUserMeta(): Record<string, TrackUserMeta> {
  return safeRead<Record<string, TrackUserMeta>>(USER_META_KEY, {});
}

export function saveAllTrackUserMeta(map: Record<string, TrackUserMeta>): void {
  safeWrite(USER_META_KEY, map);
}

export function loadCustomCrates(): CustomCrate[] {
  return safeRead<CustomCrate[]>(CRATES_KEY, []);
}

export function saveCustomCrates(crates: CustomCrate[]): void {
  safeWrite(CRATES_KEY, crates);
}

export function loadSavedSets(): SavedSet[] {
  return safeRead<SavedSet[]>(SAVED_SETS_KEY, []);
}

export function saveSavedSets(sets: SavedSet[]): void {
  safeWrite(SAVED_SETS_KEY, sets);
}

export function loadAllMixPoints(): Record<string, TrackMixPoints> {
  return safeRead<Record<string, TrackMixPoints>>(MIX_POINTS_KEY, {});
}

export function saveAllMixPoints(map: Record<string, TrackMixPoints>): void {
  safeWrite(MIX_POINTS_KEY, map);
}

export function loadTransitionOverrides(): Record<string, TransitionOverride> {
  return safeRead<Record<string, TransitionOverride>>(TRANSITION_OVERRIDES_KEY, {});
}

export function saveTransitionOverrides(map: Record<string, TransitionOverride>): void {
  safeWrite(TRANSITION_OVERRIDES_KEY, map);
}

export function loadDriveCrateTracks(): DriveCrateTrackRef[] {
  return safeRead<DriveCrateTrackRef[]>(DRIVE_CRATE_TRACKS_KEY, []);
}

export function saveDriveCrateTracks(tracks: DriveCrateTrackRef[]): void {
  safeWrite(DRIVE_CRATE_TRACKS_KEY, tracks);
}

export function loadAllAnalyzedMeta(): Record<string, AnalyzedTrackMeta> {
  return safeRead<Record<string, AnalyzedTrackMeta>>(ANALYZED_META_KEY, {});
}

export function saveAllAnalyzedMeta(map: Record<string, AnalyzedTrackMeta>): void {
  safeWrite(ANALYZED_META_KEY, map);
}

export function transitionPairKey(fromTrackId: string, toTrackId: string): string {
  return `${fromTrackId}::${toTrackId}`;
}
