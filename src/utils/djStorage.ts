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

export type TransitionCurveType = "troxler" | "bass-swap" | "smooth" | "filter-cut" | "drop";

export interface TransitionOverride {
  beats: 8 | 16 | 32 | 64 | 96;
  curve: TransitionCurveType;
}

export interface TransitionTemplate {
  id: string;
  name: string;
  nameEs?: string;
  description: string;
  descriptionEs?: string;
  beats: 8 | 16 | 32 | 64 | 96;
  curve: TransitionCurveType;
  builtIn?: boolean;
}

export const BUILT_IN_TRANSITION_TEMPLATES: TransitionTemplate[] = [
  {
    id: "tpl-seth-troxler-rotary",
    name: "Seth Troxler Rotary (≥30s)",
    nameEs: "Seth Troxler Rotativo (≥30s)",
    description: "64-beat warm 3-band rotary blend with airy percussion intro and ghostly tail",
    descriptionEs: "Mezcla rotativa de 64 beats (≥30s) con entrada aérea, swap de bajos cálido y cola larga",
    beats: 64,
    curve: "troxler",
    builtIn: true,
  },
  {
    id: "tpl-club-bass-swap",
    name: "Club Bass Swap",
    nameEs: "Swap de Bajos Club",
    description: "16-beat blend with 220 Hz low-end switch at midpoint",
    descriptionEs: "Mezcla de 16 beats con corte limpio de graves al medio",
    beats: 16,
    curve: "bass-swap",
    builtIn: true,
  },
  {
    id: "tpl-hypnotic-long",
    name: "Hypnotic Long Blend",
    nameEs: "Blend Largo Hipnótico",
    description: "32-beat equal-power progressive groove layer",
    descriptionEs: "Solape progresivo de 32 beats suave de rango completo",
    beats: 32,
    curve: "smooth",
    builtIn: true,
  },
  {
    id: "tpl-dub-marathon",
    name: "Dub Marathon 64b",
    nameEs: "Maratón Dub 64b",
    description: "64-beat deep minimal/microhouse seamless overlay",
    descriptionEs: "Capa extensa de 64 beats ideal para minimal y dub",
    beats: 64,
    curve: "smooth",
    builtIn: true,
  },
  {
    id: "tpl-hpf-tension",
    name: "HPF Tension Sweep",
    nameEs: "Barrido HPF Tensión",
    description: "16-beat high-pass filter wash into incoming groove",
    descriptionEs: "Filtro pasa-altos saliente de 16 beats hacia el drop",
    beats: 16,
    curve: "filter-cut",
    builtIn: true,
  },
  {
    id: "tpl-tight-phrase",
    name: "Tight Phrase Swap",
    nameEs: "Cambio Rápido 8b",
    description: "8-beat high-energy bass swap for peak hour sets",
    descriptionEs: "Swap enérgico de 8 beats para hora punta",
    beats: 8,
    curve: "bass-swap",
    builtIn: true,
  },
  {
    id: "tpl-hard-drop",
    name: "Hard Slam Drop",
    nameEs: "Corte Directo Drop",
    description: "Instant beat-locked cut on the one",
    descriptionEs: "Corte directo en el tiempo fuerte sin solape largo",
    beats: 8,
    curve: "drop",
    builtIn: true,
  },
];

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
const CUSTOM_TRANSITION_TEMPLATES_KEY = "flow_studio_transition_templates_v1";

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

export function loadCustomTransitionTemplates(): TransitionTemplate[] {
  return safeRead<TransitionTemplate[]>(CUSTOM_TRANSITION_TEMPLATES_KEY, []);
}

export function saveCustomTransitionTemplates(templates: TransitionTemplate[]): void {
  safeWrite(CUSTOM_TRANSITION_TEMPLATES_KEY, templates);
}

export function transitionPairKey(fromTrackId: string, toTrackId: string): string {
  return `${fromTrackId}::${toTrackId}`;
}
