import { EQ_MAX_DB, EQ_MIN_DB } from "./eqAudio";
import { FILTER_MAX, FILTER_MIN } from "./filterAudio";

export type MidiControlId =
  | "crossfader"
  | "deckA.volume"
  | "deckA.play"
  | "deckA.cue"
  | "deckA.sync"
  | "deckA.eqLow"
  | "deckA.eqMid"
  | "deckA.eqHigh"
  | "deckA.filter"
  | "deckA.pitch"
  | "deckA.trim"
  | "deckA.pfl"
  | "deckA.jogBend"
  | "deckA.jogScratch"
  | "deckA.hotCue1"
  | "deckA.hotCue2"
  | "deckA.hotCue3"
  | "deckA.hotCue4"
  | "deckA.beatJumpBack"
  | "deckA.beatJumpFwd"
  | "deckB.volume"
  | "deckB.play"
  | "deckB.cue"
  | "deckB.sync"
  | "deckB.eqLow"
  | "deckB.eqMid"
  | "deckB.eqHigh"
  | "deckB.filter"
  | "deckB.pitch"
  | "deckB.trim"
  | "deckB.pfl"
  | "deckB.jogBend"
  | "deckB.jogScratch"
  | "deckB.hotCue1"
  | "deckB.hotCue2"
  | "deckB.hotCue3"
  | "deckB.hotCue4"
  | "deckB.beatJumpBack"
  | "deckB.beatJumpFwd";

export interface MidiBinding {
  kind: "cc" | "note";
  channel: number; // 1..16
  number: number; // 0..127
  invert?: boolean;
}

export type MidiMappingMap = Partial<Record<MidiControlId, MidiBinding>>;

export interface MidiControlSpec {
  id: MidiControlId;
  group: "mixer" | "deckA" | "deckB";
  label: string;
  mode: "continuous" | "button" | "relative";
}

export interface MidiDeviceInfo {
  id: string;
  name: string;
  manufacturer: string;
  state: string;
}

export interface MidiEventSnapshot {
  kind: "cc" | "note" | "other";
  channel: number;
  number: number;
  value: number;
  deviceName: string;
  timestamp: number;
}

export interface ParsedMidiMessage {
  msgType: "cc" | "noteon" | "noteoff" | "other";
  channel: number; // 1..16
  number: number; // 0..127
  value: number; // 0..127
}

export const MIDI_CONTROLS: MidiControlSpec[] = [
  { id: "crossfader", group: "mixer", label: "Crossfader", mode: "continuous" },
  { id: "deckA.volume", group: "mixer", label: "Deck A Volume Fader", mode: "continuous" },
  { id: "deckB.volume", group: "mixer", label: "Deck B Volume Fader", mode: "continuous" },

  { id: "deckA.play", group: "deckA", label: "Deck A Play / Pause", mode: "button" },
  { id: "deckA.cue", group: "deckA", label: "Deck A Cue (Return)", mode: "button" },
  { id: "deckA.sync", group: "deckA", label: "Deck A Phase Sync", mode: "button" },
  { id: "deckA.eqHigh", group: "deckA", label: "Deck A EQ High", mode: "continuous" },
  { id: "deckA.eqMid", group: "deckA", label: "Deck A EQ Mid", mode: "continuous" },
  { id: "deckA.eqLow", group: "deckA", label: "Deck A EQ Low", mode: "continuous" },
  { id: "deckA.filter", group: "deckA", label: "Deck A LPF / HPF Filter", mode: "continuous" },
  { id: "deckA.pitch", group: "deckA", label: "Deck A Tempo / Pitch", mode: "continuous" },
  { id: "deckA.trim", group: "deckA", label: "Deck A Trim Gain", mode: "continuous" },
  { id: "deckA.pfl", group: "deckA", label: "Deck A Headphone Cue (PFL)", mode: "button" },
  { id: "deckA.jogBend", group: "deckA", label: "Deck A Jogwheel Pitch Bend", mode: "relative" },
  { id: "deckA.jogScratch", group: "deckA", label: "Deck A Jogwheel Scratch / Seek", mode: "relative" },
  { id: "deckA.hotCue1", group: "deckA", label: "Deck A Hot Cue 1", mode: "button" },
  { id: "deckA.hotCue2", group: "deckA", label: "Deck A Hot Cue 2", mode: "button" },
  { id: "deckA.hotCue3", group: "deckA", label: "Deck A Hot Cue 3", mode: "button" },
  { id: "deckA.hotCue4", group: "deckA", label: "Deck A Hot Cue 4", mode: "button" },
  { id: "deckA.beatJumpBack", group: "deckA", label: "Deck A Beatjump -4 Beats", mode: "button" },
  { id: "deckA.beatJumpFwd", group: "deckA", label: "Deck A Beatjump +4 Beats", mode: "button" },

  { id: "deckB.play", group: "deckB", label: "Deck B Play / Pause", mode: "button" },
  { id: "deckB.cue", group: "deckB", label: "Deck B Cue (Return)", mode: "button" },
  { id: "deckB.sync", group: "deckB", label: "Deck B Phase Sync", mode: "button" },
  { id: "deckB.eqHigh", group: "deckB", label: "Deck B EQ High", mode: "continuous" },
  { id: "deckB.eqMid", group: "deckB", label: "Deck B EQ Mid", mode: "continuous" },
  { id: "deckB.eqLow", group: "deckB", label: "Deck B EQ Low", mode: "continuous" },
  { id: "deckB.filter", group: "deckB", label: "Deck B LPF / HPF Filter", mode: "continuous" },
  { id: "deckB.pitch", group: "deckB", label: "Deck B Tempo / Pitch", mode: "continuous" },
  { id: "deckB.trim", group: "deckB", label: "Deck B Trim Gain", mode: "continuous" },
  { id: "deckB.pfl", group: "deckB", label: "Deck B Headphone Cue (PFL)", mode: "button" },
  { id: "deckB.jogBend", group: "deckB", label: "Deck B Jogwheel Pitch Bend", mode: "relative" },
  { id: "deckB.jogScratch", group: "deckB", label: "Deck B Jogwheel Scratch / Seek", mode: "relative" },
  { id: "deckB.hotCue1", group: "deckB", label: "Deck B Hot Cue 1", mode: "button" },
  { id: "deckB.hotCue2", group: "deckB", label: "Deck B Hot Cue 2", mode: "button" },
  { id: "deckB.hotCue3", group: "deckB", label: "Deck B Hot Cue 3", mode: "button" },
  { id: "deckB.hotCue4", group: "deckB", label: "Deck B Hot Cue 4", mode: "button" },
  { id: "deckB.beatJumpBack", group: "deckB", label: "Deck B Beatjump -4 Beats", mode: "button" },
  { id: "deckB.beatJumpFwd", group: "deckB", label: "Deck B Beatjump +4 Beats", mode: "button" },
];

export const MIDI_PRESETS: Record<
  string,
  { name: string; description: string; mappings: MidiMappingMap }
> = {
  pioneer_ddj: {
    name: "Pioneer DDJ / FLX4",
    description: "Standard Pioneer DDJ-200/400/FLX4 Ch 1 & Ch 2 deck + Ch 7 mixer layout",
    mappings: {
      crossfader: { kind: "cc", channel: 7, number: 31 },
      "deckA.play": { kind: "note", channel: 1, number: 11 },
      "deckA.cue": { kind: "note", channel: 1, number: 12 },
      "deckA.sync": { kind: "note", channel: 1, number: 88 },
      "deckA.eqHigh": { kind: "cc", channel: 1, number: 7 },
      "deckA.eqMid": { kind: "cc", channel: 1, number: 11 },
      "deckA.eqLow": { kind: "cc", channel: 1, number: 15 },
      "deckA.filter": { kind: "cc", channel: 7, number: 23 },
      "deckA.pitch": { kind: "cc", channel: 1, number: 0, invert: true },
      "deckA.trim": { kind: "cc", channel: 1, number: 4 },
      "deckB.play": { kind: "note", channel: 2, number: 11 },
      "deckB.cue": { kind: "note", channel: 2, number: 12 },
      "deckB.sync": { kind: "note", channel: 2, number: 88 },
      "deckB.eqHigh": { kind: "cc", channel: 2, number: 7 },
      "deckB.eqMid": { kind: "cc", channel: 2, number: 11 },
      "deckB.eqLow": { kind: "cc", channel: 2, number: 15 },
      "deckB.filter": { kind: "cc", channel: 7, number: 24 },
      "deckB.pitch": { kind: "cc", channel: 2, number: 0, invert: true },
      "deckB.trim": { kind: "cc", channel: 2, number: 4 },
    },
  },
  hercules_inpulse_200_mk3_corregido: {
    name: "Hercules Inpulse 200 MK3 (corregido)",
    description:
      "DJControl Inpulse 200: Crossfader Ch 1 CC 0, Deck A Ch 2 (Trim Ch 5 CC 5), Deck B Ch 3 (Trim Ch 6 CC 5), Play N7 / Cue N6 / Sync N5, Vol CC 0, Filter CC 1, EQ Low/Mid/High CC 2/4/5, Pitch CC 8 (Inv).",
    mappings: {
      crossfader: { kind: "cc", channel: 1, number: 0 },
      "deckA.volume": { kind: "cc", channel: 2, number: 0 },
      "deckA.filter": { kind: "cc", channel: 2, number: 1 },
      "deckA.eqLow": { kind: "cc", channel: 2, number: 2 },
      "deckA.eqMid": { kind: "cc", channel: 2, number: 4 },
      "deckA.eqHigh": { kind: "cc", channel: 2, number: 5 },
      "deckA.pitch": { kind: "cc", channel: 2, number: 8, invert: true },
      "deckA.trim": { kind: "cc", channel: 5, number: 5 },
      "deckA.play": { kind: "note", channel: 2, number: 7 },
      "deckA.cue": { kind: "note", channel: 2, number: 6 },
      "deckA.sync": { kind: "note", channel: 2, number: 5 },
      "deckB.volume": { kind: "cc", channel: 3, number: 0 },
      "deckB.filter": { kind: "cc", channel: 3, number: 1 },
      "deckB.eqLow": { kind: "cc", channel: 3, number: 2 },
      "deckB.eqMid": { kind: "cc", channel: 3, number: 4 },
      "deckB.eqHigh": { kind: "cc", channel: 3, number: 5 },
      "deckB.pitch": { kind: "cc", channel: 3, number: 8, invert: true },
      "deckB.trim": { kind: "cc", channel: 6, number: 5 },
      "deckB.play": { kind: "note", channel: 3, number: 7 },
      "deckB.cue": { kind: "note", channel: 3, number: 6 },
      "deckB.sync": { kind: "note", channel: 3, number: 5 },
    },
  },
  hercules_instinct_inpulse200: {
    name: "Hercules Inpulse 200 (Traktor TSI oficial)",
    description:
      "Decoded from official DJCInpulse200 Traktor Pro 3 TSI: 14-bit Crossfader Ch 1 CC 0 (+32), Deck A Ch 2 / B Ch 3 — Vol CC 0, Filter CC 1, EQ Low CC 2, EQ High CC 4, Trim/Gain CC 5, Pitch CC 8 (Inv), Play N7, Cue N6, Sync N5, PFL N12, Jog Bend CC 9, Jog Scratch CC 10, Hot Cues Ch 7/8 N0–N3, Beatjump Ch 5/6 N9–N10.",
    mappings: {
      crossfader: { kind: "cc", channel: 1, number: 0 },
      "deckA.volume": { kind: "cc", channel: 2, number: 0 },
      "deckA.filter": { kind: "cc", channel: 2, number: 1 },
      "deckA.eqLow": { kind: "cc", channel: 2, number: 2 },
      "deckA.eqHigh": { kind: "cc", channel: 2, number: 4 },
      "deckA.trim": { kind: "cc", channel: 2, number: 5 },
      "deckA.pitch": { kind: "cc", channel: 2, number: 8, invert: true },
      "deckA.play": { kind: "note", channel: 2, number: 7 },
      "deckA.cue": { kind: "note", channel: 2, number: 6 },
      "deckA.sync": { kind: "note", channel: 2, number: 5 },
      "deckA.pfl": { kind: "note", channel: 2, number: 12 },
      "deckA.jogBend": { kind: "cc", channel: 2, number: 9 },
      "deckA.jogScratch": { kind: "cc", channel: 2, number: 10 },
      "deckA.hotCue1": { kind: "note", channel: 7, number: 0 },
      "deckA.hotCue2": { kind: "note", channel: 7, number: 1 },
      "deckA.hotCue3": { kind: "note", channel: 7, number: 2 },
      "deckA.hotCue4": { kind: "note", channel: 7, number: 3 },
      "deckA.beatJumpBack": { kind: "note", channel: 5, number: 9 },
      "deckA.beatJumpFwd": { kind: "note", channel: 5, number: 10 },
      "deckB.volume": { kind: "cc", channel: 3, number: 0 },
      "deckB.filter": { kind: "cc", channel: 3, number: 1 },
      "deckB.eqLow": { kind: "cc", channel: 3, number: 2 },
      "deckB.eqHigh": { kind: "cc", channel: 3, number: 4 },
      "deckB.trim": { kind: "cc", channel: 3, number: 5 },
      "deckB.pitch": { kind: "cc", channel: 3, number: 8, invert: true },
      "deckB.play": { kind: "note", channel: 3, number: 7 },
      "deckB.cue": { kind: "note", channel: 3, number: 6 },
      "deckB.sync": { kind: "note", channel: 3, number: 5 },
      "deckB.pfl": { kind: "note", channel: 3, number: 12 },
      "deckB.jogBend": { kind: "cc", channel: 3, number: 9 },
      "deckB.jogScratch": { kind: "cc", channel: 3, number: 10 },
      "deckB.hotCue1": { kind: "note", channel: 8, number: 0 },
      "deckB.hotCue2": { kind: "note", channel: 8, number: 1 },
      "deckB.hotCue3": { kind: "note", channel: 8, number: 2 },
      "deckB.hotCue4": { kind: "note", channel: 8, number: 3 },
      "deckB.beatJumpBack": { kind: "note", channel: 6, number: 9 },
      "deckB.beatJumpFwd": { kind: "note", channel: 6, number: 10 },
    },
  },
  hercules_instinct_cc8: {
    name: "Hercules Instinct / Inpulse 200 (CC 8)",
    description:
      "Alternative template: Crossfader Ch 1 CC 8, Deck A/B volume faders (Ch 1/2 CC 7), 3-band EQ knobs (CC 12/13/14), Filter (CC 15), Trim (CC 10), Pitch (CC 9 Inv), and Play/Cue/Sync (Notes 48/49/50). For Inpulse 200 factory hardware, prefer 'Hercules Inpulse 200 (Traktor TSI oficial)'.",
    mappings: {
      crossfader: { kind: "cc", channel: 1, number: 8 },
      "deckA.volume": { kind: "cc", channel: 1, number: 7 },
      "deckA.play": { kind: "note", channel: 1, number: 48 },
      "deckA.cue": { kind: "note", channel: 1, number: 49 },
      "deckA.sync": { kind: "note", channel: 1, number: 50 },
      "deckA.eqHigh": { kind: "cc", channel: 1, number: 12 },
      "deckA.eqMid": { kind: "cc", channel: 1, number: 13 },
      "deckA.eqLow": { kind: "cc", channel: 1, number: 14 },
      "deckA.filter": { kind: "cc", channel: 1, number: 15 },
      "deckA.pitch": { kind: "cc", channel: 1, number: 9, invert: true },
      "deckA.trim": { kind: "cc", channel: 1, number: 10 },
      "deckB.volume": { kind: "cc", channel: 2, number: 7 },
      "deckB.play": { kind: "note", channel: 2, number: 48 },
      "deckB.cue": { kind: "note", channel: 2, number: 49 },
      "deckB.sync": { kind: "note", channel: 2, number: 50 },
      "deckB.eqHigh": { kind: "cc", channel: 2, number: 12 },
      "deckB.eqMid": { kind: "cc", channel: 2, number: 13 },
      "deckB.eqLow": { kind: "cc", channel: 2, number: 14 },
      "deckB.filter": { kind: "cc", channel: 2, number: 15 },
      "deckB.pitch": { kind: "cc", channel: 2, number: 9, invert: true },
      "deckB.trim": { kind: "cc", channel: 2, number: 10 },
    },
  },
  generic_2deck: {
    name: "Generic Dual-Deck",
    description: "Clean Ch 1 / Ch 2 general-purpose MIDI controller template",
    mappings: {
      crossfader: { kind: "cc", channel: 1, number: 8 },
      "deckA.play": { kind: "note", channel: 1, number: 60 },
      "deckA.cue": { kind: "note", channel: 1, number: 61 },
      "deckA.sync": { kind: "note", channel: 1, number: 62 },
      "deckA.eqHigh": { kind: "cc", channel: 1, number: 18 },
      "deckA.eqMid": { kind: "cc", channel: 1, number: 17 },
      "deckA.eqLow": { kind: "cc", channel: 1, number: 16 },
      "deckA.filter": { kind: "cc", channel: 1, number: 19 },
      "deckA.pitch": { kind: "cc", channel: 1, number: 20 },
      "deckA.trim": { kind: "cc", channel: 1, number: 21 },
      "deckB.play": { kind: "note", channel: 2, number: 60 },
      "deckB.cue": { kind: "note", channel: 2, number: 61 },
      "deckB.sync": { kind: "note", channel: 2, number: 62 },
      "deckB.eqHigh": { kind: "cc", channel: 2, number: 18 },
      "deckB.eqMid": { kind: "cc", channel: 2, number: 17 },
      "deckB.eqLow": { kind: "cc", channel: 2, number: 16 },
      "deckB.filter": { kind: "cc", channel: 2, number: 19 },
      "deckB.pitch": { kind: "cc", channel: 2, number: 20 },
      "deckB.trim": { kind: "cc", channel: 2, number: 21 },
    },
  },
};

const MIDI_MAPPINGS_KEY = "flow_studio_midi_mappings_v1";
const MIDI_INPUT_FILTER_KEY = "flow_studio_midi_input_v1";
const MIDI_OVERLAY_KEY = "flow_studio_midi_overlay_v1";

export function isWebMidiSupported(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.requestMIDIAccess === "function";
}

export function loadMidiMappings(): MidiMappingMap {
  try {
    const raw = localStorage.getItem(MIDI_MAPPINGS_KEY);
    if (!raw) return { ...MIDI_PRESETS.pioneer_ddj.mappings };
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as MidiMappingMap) : {};
  } catch {
    return { ...MIDI_PRESETS.pioneer_ddj.mappings };
  }
}

export function saveMidiMappings(mappings: MidiMappingMap): void {
  try {
    localStorage.setItem(MIDI_MAPPINGS_KEY, JSON.stringify(mappings));
  } catch {
    // Ignore storage errors
  }
}

export function loadMidiInputFilter(): string {
  try {
    return localStorage.getItem(MIDI_INPUT_FILTER_KEY) || "all";
  } catch {
    return "all";
  }
}

export function saveMidiInputFilter(inputId: string): void {
  try {
    localStorage.setItem(MIDI_INPUT_FILTER_KEY, inputId);
  } catch {
    // Ignore storage errors
  }
}

export function loadMidiOverlayEnabled(): boolean {
  try {
    return localStorage.getItem(MIDI_OVERLAY_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveMidiOverlayEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(MIDI_OVERLAY_KEY, enabled ? "1" : "0");
  } catch {
    // Ignore storage errors
  }
}

export function parseMidiMessage(data: Uint8Array | null | undefined): ParsedMidiMessage | null {
  if (!data || data.length < 2) return null;
  const status = data[0];
  const type = status & 0xf0;
  const channel = (status & 0x0f) + 1;
  const number = data[1] & 0x7f;
  const value = data.length > 2 ? data[2] & 0x7f : 0;

  if (type === 0xb0) {
    return { msgType: "cc", channel, number, value };
  }
  if (type === 0x90) {
    return {
      msgType: value > 0 ? "noteon" : "noteoff",
      channel,
      number,
      value,
    };
  }
  if (type === 0x80) {
    return { msgType: "noteoff", channel, number, value };
  }
  return { msgType: "other", channel, number, value };
}

export function bindingMatchesMessage(binding: MidiBinding, msg: ParsedMidiMessage): boolean {
  if (binding.channel !== msg.channel || binding.number !== msg.number) return false;
  if (binding.kind === "cc") return msg.msgType === "cc";
  return msg.msgType === "noteon" || msg.msgType === "noteoff";
}

export function isButtonPressMessage(binding: MidiBinding, msg: ParsedMidiMessage): boolean {
  if (binding.kind === "note") {
    return msg.msgType === "noteon" && msg.value > 0;
  }
  return msg.msgType === "cc" && msg.value >= 64;
}

export function formatMidiBinding(b?: MidiBinding): string {
  if (!b) return "Unmapped";
  const prefix = b.kind === "cc" ? `CC ${b.number}` : `Note ${b.number}`;
  return `Ch ${b.channel} · ${prefix}${b.invert ? " (Inv)" : ""}`;
}

export function formatMidiBindingCompact(b?: MidiBinding): string {
  if (!b) return "—";
  const prefix = b.kind === "cc" ? `CC${b.number}` : `N${b.number}`;
  return `${b.channel}:${prefix}${b.invert ? "!" : ""}`;
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export function formatMidiNoteName(noteNumber: number): string {
  const n = Math.max(0, Math.min(127, Math.round(noteNumber)));
  const octave = Math.floor(n / 12) - 1;
  return `${NOTE_NAMES[n % 12]}${octave}`;
}

export function findMidiBindingConflicts(
  mappings: MidiMappingMap
): Set<MidiControlId> {
  const seen = new Map<string, MidiControlId[]>();
  (Object.keys(mappings) as MidiControlId[]).forEach((id) => {
    const b = mappings[id];
    if (!b) return;
    const key = `${b.kind}:${b.channel}:${b.number}`;
    const list = seen.get(key) ?? [];
    list.push(id);
    seen.set(key, list);
  });
  const conflicts = new Set<MidiControlId>();
  for (const ids of seen.values()) {
    if (ids.length > 1) {
      for (const id of ids) conflicts.add(id);
    }
  }
  return conflicts;
}

function applyInvert(value: number, invert?: boolean): number {
  const clamped = Math.max(0, Math.min(127, value));
  return invert ? 127 - clamped : clamped;
}

export function ccToUnit(value: number, snapCenter = false, invert = false): number {
  const v = applyInvert(value, invert);
  if (snapCenter && v === 64) return 0.5;
  return v / 127;
}

export function ccToEqDb(value: number, invert = false): number {
  const v = applyInvert(value, invert);
  if (v === 64) return 0;
  if (v < 64) {
    const db = EQ_MIN_DB * (1 - v / 64);
    return Math.round(db * 2) / 2;
  }
  const db = EQ_MAX_DB * ((v - 64) / 63);
  return Math.round(db * 2) / 2;
}

export function ccToFilter(value: number, invert = false): number {
  const v = applyInvert(value, invert);
  if (v === 64) return 0;
  if (v < 64) {
    return Math.round(FILTER_MIN * (1 - v / 64));
  }
  return Math.round(FILTER_MAX * ((v - 64) / 63));
}

export function ccToPitchRate(value: number, invert = false): number {
  const v = applyInvert(value, invert);
  if (v === 64) return 1;
  if (v < 64) {
    return Number((0.85 + 0.15 * (v / 64)).toFixed(3));
  }
  return Number((1 + 0.15 * ((v - 64) / 63)).toFixed(3));
}

export function ccToTrim(value: number, invert = false): number {
  const v = applyInvert(value, invert);
  if (v === 64) return 1;
  if (v < 64) {
    return Number((0.2 + 0.8 * (v / 64)).toFixed(2));
  }
  return Number((1 + 0.5 * ((v - 64) / 63)).toFixed(2));
}

// 14-bit high-resolution CC helpers (MSB CC 0..31 paired with LSB CC 32..63 -> 0..16383)
export const CC14_MAX = 16383;
export const CC14_CENTER = 8192;

export function combine14BitCc(msb: number, lsb: number): number {
  const m = Math.max(0, Math.min(127, Math.round(msb)));
  const l = Math.max(0, Math.min(127, Math.round(lsb)));
  return (m << 7) | l;
}

function applyInvert14(raw14: number, invert?: boolean): number {
  const clamped = Math.max(0, Math.min(CC14_MAX, raw14));
  return invert ? CC14_MAX - clamped : clamped;
}

export function cc14ToUnit(raw14: number, snapCenter = false, invert = false): number {
  const v = applyInvert14(raw14, invert);
  if (snapCenter && Math.abs(v - CC14_CENTER) <= 48) return 0.5;
  return v / CC14_MAX;
}

export function cc14ToEqDb(raw14: number, invert = false): number {
  const v = applyInvert14(raw14, invert);
  if (Math.abs(v - CC14_CENTER) <= 48) return 0;
  if (v < CC14_CENTER) {
    const db = EQ_MIN_DB * (1 - v / CC14_CENTER);
    return Math.round(db * 10) / 10;
  }
  const db = EQ_MAX_DB * ((v - CC14_CENTER) / (CC14_MAX - CC14_CENTER));
  return Math.round(db * 10) / 10;
}

export function cc14ToFilter(raw14: number, invert = false): number {
  const v = applyInvert14(raw14, invert);
  if (Math.abs(v - CC14_CENTER) <= 48) return 0;
  if (v < CC14_CENTER) {
    return Math.round(FILTER_MIN * (1 - v / CC14_CENTER));
  }
  return Math.round(FILTER_MAX * ((v - CC14_CENTER) / (CC14_MAX - CC14_CENTER)));
}

export function cc14ToPitchRate(raw14: number, invert = false): number {
  const v = applyInvert14(raw14, invert);
  if (Math.abs(v - CC14_CENTER) <= 24) return 1;
  if (v < CC14_CENTER) {
    return Number((0.85 + 0.15 * (v / CC14_CENTER)).toFixed(4));
  }
  return Number((1 + 0.15 * ((v - CC14_CENTER) / (CC14_MAX - CC14_CENTER))).toFixed(4));
}

export function cc14ToTrim(raw14: number, invert = false): number {
  const v = applyInvert14(raw14, invert);
  if (Math.abs(v - CC14_CENTER) <= 48) return 1;
  if (v < CC14_CENTER) {
    return Number((0.2 + 0.8 * (v / CC14_CENTER)).toFixed(3));
  }
  return Number((1 + 0.5 * ((v - CC14_CENTER) / (CC14_MAX - CC14_CENTER))).toFixed(3));
}

// Relative jogwheel encoder decoder (7Fh/-1, 01h/+1 two's-complement / Hercules Inpulse 200)
export function decodeRelativeJog(value: number, invert = false): number {
  const v = value & 0x7f;
  if (v === 0 || v === 64) return 0;
  // Standard Hercules/Traktor 7Fh = -1, 7Eh = -2, 01h = +1, 02h = +2
  const delta = v < 64 ? v : v - 128;
  return invert ? -delta : delta;
}

export function sendMidiLedFeedback(
  access: MIDIAccess | null,
  binding: MidiBinding | undefined,
  active: boolean
): void {
  if (!access || !binding) return;
  const statusBase = binding.kind === "note" ? 0x90 : 0xb0;
  const status = statusBase | ((binding.channel - 1) & 0x0f);
  const vel = active ? 127 : 0;
  try {
    access.outputs.forEach((output) => {
      if (output.state === "connected") {
        output.send([status, binding.number & 0x7f, vel]);
      }
    });
  } catch {
    // Ignore hardware LED write failures on read-only devices
  }
}

export const MIDI_PRESET_SCHEMA = "flow-studio-midi-preset/v1" as const;

export interface MidiPresetExportPayload {
  schema: typeof MIDI_PRESET_SCHEMA;
  name: string;
  description?: string;
  controllerName?: string;
  exportedAt: string;
  mappings: MidiMappingMap;
}

const VALID_CONTROL_IDS = new Set<MidiControlId>(MIDI_CONTROLS.map((c) => c.id));

export function sanitizeMidiMappings(raw: unknown): {
  mappings: MidiMappingMap;
  mappedCount: number;
  skippedKeys: string[];
} {
  const mappings: MidiMappingMap = {};
  const skippedKeys: string[] = [];

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { mappings, mappedCount: 0, skippedKeys };
  }

  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!VALID_CONTROL_IDS.has(key as MidiControlId)) {
      skippedKeys.push(key);
      continue;
    }
    if (!val || typeof val !== "object" || Array.isArray(val)) {
      skippedKeys.push(key);
      continue;
    }
    const obj = val as Record<string, unknown>;
    const kind = obj.kind === "cc" || obj.kind === "note" ? obj.kind : null;
    const rawChannel = Number(obj.channel);
    const rawNumber = Number(obj.number);
    if (!kind || !Number.isFinite(rawChannel) || !Number.isFinite(rawNumber)) {
      skippedKeys.push(key);
      continue;
    }
    const channel = Math.max(1, Math.min(16, Math.round(rawChannel)));
    const number = Math.max(0, Math.min(127, Math.round(rawNumber)));
    const binding: MidiBinding = {
      kind,
      channel,
      number,
      ...(obj.invert === true ? { invert: true } : {}),
    };
    mappings[key as MidiControlId] = binding;
  }

  return {
    mappings,
    mappedCount: Object.keys(mappings).length,
    skippedKeys,
  };
}

export function serializeMidiPresetJson(params: {
  name: string;
  description?: string;
  controllerName?: string;
  mappings: MidiMappingMap;
}): string {
  const { mappings } = sanitizeMidiMappings(params.mappings);
  const payload: MidiPresetExportPayload = {
    schema: MIDI_PRESET_SCHEMA,
    name: params.name.trim() || "Custom DJ Controller",
    ...(params.description?.trim() ? { description: params.description.trim() } : {}),
    ...(params.controllerName?.trim() ? { controllerName: params.controllerName.trim() } : {}),
    exportedAt: new Date().toISOString(),
    mappings,
  };
  return JSON.stringify(payload, null, 2);
}

export type ParsedMidiPresetResult =
  | {
      ok: true;
      name: string;
      description?: string;
      controllerName?: string;
      mappings: MidiMappingMap;
      mappedCount: number;
      skippedKeys: string[];
    }
  | { ok: false; error: string };

export function parseMidiPresetJson(rawText: string): ParsedMidiPresetResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: "Invalid JSON syntax." };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "Preset JSON must be an object." };
  }

  const obj = parsed as Record<string, unknown>;
  const rawMappings =
    obj.mappings && typeof obj.mappings === "object" && !Array.isArray(obj.mappings)
      ? obj.mappings
      : obj;

  const { mappings, mappedCount, skippedKeys } = sanitizeMidiMappings(rawMappings);
  if (mappedCount === 0) {
    return {
      ok: false,
      error: "No valid MIDI controller bindings were found in this JSON file.",
    };
  }

  const name =
    typeof obj.name === "string" && obj.name.trim()
      ? obj.name.trim().slice(0, 80)
      : "Imported MIDI Preset";
  const description =
    typeof obj.description === "string" && obj.description.trim()
      ? obj.description.trim().slice(0, 200)
      : undefined;
  const controllerName =
    typeof obj.controllerName === "string" && obj.controllerName.trim()
      ? obj.controllerName.trim().slice(0, 100)
      : undefined;

  return {
    ok: true,
    name,
    description,
    controllerName,
    mappings,
    mappedCount,
    skippedKeys,
  };
}

export function slugifyPresetFilename(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${slug || "flow-studio-midi"}-midi-preset.json`;
}

