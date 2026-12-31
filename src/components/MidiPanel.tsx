import { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Minus,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Sliders,
  Trash2,
  Upload,
  Usb,
  Wand2,
  X,
} from "lucide-react";
import {
  findMidiBindingConflicts,
  formatMidiBinding,
  formatMidiBindingCompact,
  formatMidiNoteName,
  MIDI_CONTROLS,
  MIDI_PRESETS,
  parseMidiPresetJson,
  serializeMidiPresetJson,
  slugifyPresetFilename,
  type MidiBinding,
  type MidiControlId,
  type MidiDeviceInfo,
  type MidiEventSnapshot,
  type MidiMappingMap,
} from "../utils/webMidi";
import type { EqState } from "../utils/eqAudio";
import { useI18n } from "../utils/i18n";

export interface MidiDeckLiveValues {
  crossfader: number; // 0..1
  volA: number; // 0..1
  volB: number; // 0..1
  playingA: boolean;
  playingB: boolean;
  pflA?: boolean;
  pflB?: boolean;
  eqA: EqState;
  eqB: EqState;
  filterA: number;
  filterB: number;
  rateA: number;
  rateB: number;
  trimA: number;
  trimB: number;
  hiRes14Bit?: boolean;
}

interface MidiPanelProps {
  supported: boolean;
  permissionState: "idle" | "granted" | "denied" | "unsupported";
  midiError: string | null;
  devices: MidiDeviceInfo[];
  selectedInputId: string;
  onSelectInputId: (id: string) => void;
  onConnectMidi: () => void;
  mappings: MidiMappingMap;
  learnTarget: MidiControlId | null;
  initialSelectedControl?: MidiControlId | null;
  onStartLearn: (id: MidiControlId) => void;
  onCancelLearn: () => void;
  onSetBinding: (id: MidiControlId, binding: MidiBinding) => void;
  onClearBinding: (id: MidiControlId) => void;
  onToggleInvert: (id: MidiControlId) => void;
  onApplyPreset: (presetKey: string) => void;
  onImportMappings: (next: MidiMappingMap) => void;
  onClearAll: () => void;
  midiOverlay: boolean;
  onToggleMidiOverlay: () => void;
  lastEvent: MidiEventSnapshot | null;
  lastMatchedControlId: MidiControlId | null;
  liveValues: MidiDeckLiveValues;
  onClose: () => void;
}

type GroupFilter = "all" | "mixer" | "deckA" | "deckB" | "unmapped";

function normalizeKnobAngle(normalized01: number): number {
  const clamped = Math.max(0, Math.min(1, normalized01));
  return -135 + clamped * 270;
}

export function MidiPanel({
  supported,
  permissionState,
  midiError,
  devices,
  selectedInputId,
  onSelectInputId,
  onConnectMidi,
  mappings,
  learnTarget,
  initialSelectedControl,
  onStartLearn,
  onCancelLearn,
  onSetBinding,
  onClearBinding,
  onToggleInvert,
  onApplyPreset,
  onImportMappings,
  onClearAll,
  midiOverlay,
  onToggleMidiOverlay,
  lastEvent,
  lastMatchedControlId,
  liveValues,
  onClose,
}: MidiPanelProps) {
  const { lang } = useI18n();
  const isEs = lang === "es";

  const [selectedControl, setSelectedControl] = useState<MidiControlId>(
    initialSelectedControl ?? learnTarget ?? "crossfader"
  );
  const [quickLearnOnClick, setQuickLearnOnClick] = useState(false);
  const [groupFilter, setGroupFilter] = useState<GroupFilter>("all");

  const activeDeviceName = useMemo(() => {
    if (selectedInputId !== "all") {
      return devices.find((d) => d.id === selectedInputId)?.name ?? "";
    }
    return devices[0]?.name ?? "";
  }, [devices, selectedInputId]);

  const [presetName, setPresetName] = useState<string>(() =>
    isEs ? "Mi Controlador DJ" : "My DJ Controller"
  );
  const [importMergeMode, setImportMergeMode] = useState(false);
  const [undoMappings, setUndoMappings] = useState<MidiMappingMap | null>(null);
  const [presetNotice, setPresetNotice] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const conflicts = useMemo(() => findMidiBindingConflicts(mappings), [mappings]);
  const mappedCount = useMemo(
    () => MIDI_CONTROLS.filter((c) => Boolean(mappings[c.id])).length,
    [mappings]
  );

  const resolvedExportName =
    presetName.trim() || activeDeviceName || (isEs ? "Controlador DJ" : "Custom DJ Controller");

  const handleExportJson = () => {
    if (mappedCount === 0) {
      setPresetNotice({
        type: "error",
        text: isEs
          ? "Asigna al menos un control antes de exportar el preset."
          : "Map at least one control before exporting a preset.",
      });
      return;
    }
    const json = serializeMidiPresetJson({
      name: resolvedExportName,
      controllerName: activeDeviceName || undefined,
      mappings,
    });
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = slugifyPresetFilename(resolvedExportName);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setUndoMappings(null);
    setPresetNotice({
      type: "success",
      text: isEs
        ? `Exportado "${resolvedExportName}" (${mappedCount} controles).`
        : `Exported "${resolvedExportName}" (${mappedCount} controls).`,
    });
  };

  const handleCopyJson = async () => {
    if (mappedCount === 0) {
      setPresetNotice({
        type: "error",
        text: isEs
          ? "No hay controles asignados para copiar."
          : "No mapped controls to copy.",
      });
      return;
    }
    const json = serializeMidiPresetJson({
      name: resolvedExportName,
      controllerName: activeDeviceName || undefined,
      mappings,
    });
    try {
      await navigator.clipboard.writeText(json);
      setUndoMappings(null);
      setPresetNotice({
        type: "success",
        text: isEs
          ? `JSON de "${resolvedExportName}" copiado al portapapeles.`
          : `Copied "${resolvedExportName}" JSON to clipboard.`,
      });
    } catch {
      setPresetNotice({
        type: "error",
        text: isEs
          ? "No se pudo copiar al portapapeles. Usá Exportar .json."
          : "Clipboard access denied. Use Export .json instead.",
      });
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseMidiPresetJson(text);
      if (!parsed.ok) {
        setPresetNotice({ type: "error", text: parsed.error });
        return;
      }
      setUndoMappings({ ...mappings });
      const nextMappings: MidiMappingMap = importMergeMode
        ? { ...mappings, ...parsed.mappings }
        : parsed.mappings;
      onImportMappings(nextMappings);
      setPresetName(parsed.name);
      const skippedNote =
        parsed.skippedKeys.length > 0
          ? isEs
            ? ` (${parsed.skippedKeys.length} claves ignoradas)`
            : ` (${parsed.skippedKeys.length} unknown keys skipped)`
          : "";
      setPresetNotice({
        type: "success",
        text: isEs
          ? `Importado "${parsed.name}": ${parsed.mappedCount} controles cargados${skippedNote}.`
          : `Imported "${parsed.name}": ${parsed.mappedCount} controls loaded${skippedNote}.`,
      });
    } catch {
      setPresetNotice({
        type: "error",
        text: isEs
          ? "No se pudo leer el archivo JSON seleccionado."
          : "Could not read the selected JSON file.",
      });
    }
  };

  const handleUndoImport = () => {
    if (!undoMappings) return;
    onImportMappings(undoMappings);
    setUndoMappings(null);
    setPresetNotice({
      type: "success",
      text: isEs ? "Se restauró el mapeo anterior." : "Restored previous controller mappings.",
    });
  };

  const selectedSpec =
    MIDI_CONTROLS.find((c) => c.id === selectedControl) ?? MIDI_CONTROLS[0];
  const selectedBinding = mappings[selectedControl];
  const isSelectedLearning = learnTarget === selectedControl;
  const hasSelectedConflict = conflicts.has(selectedControl);

  const handleSelectControl = (id: MidiControlId) => {
    setSelectedControl(id);
    if (quickLearnOnClick && permissionState === "granted") {
      onStartLearn(id);
    }
  };

  const updateManualBinding = (patch: Partial<MidiBinding>) => {
    const base: MidiBinding = selectedBinding ?? {
      kind: selectedSpec.mode === "button" ? "note" : "cc",
      channel: selectedSpec.group === "deckB" ? 2 : 1,
      number: selectedSpec.mode === "button" ? 60 : 16,
      invert: false,
    };
    const nextChannel = Math.max(1, Math.min(16, Math.round(patch.channel ?? base.channel)));
    const nextNumber = Math.max(0, Math.min(127, Math.round(patch.number ?? base.number)));
    onSetBinding(selectedControl, {
      ...base,
      ...patch,
      channel: nextChannel,
      number: nextNumber,
    });
  };

  const filteredControls = useMemo(() => {
    return MIDI_CONTROLS.filter((c) => {
      if (groupFilter === "all") return true;
      if (groupFilter === "unmapped") return !mappings[c.id];
      return c.group === groupFilter;
    });
  }, [groupFilter, mappings]);

  // Render an interactive rotary knob on the physical controller schematic
  const renderHardwareKnob = (
    id: MidiControlId,
    shortLabel: string,
    normValue01: number,
    accent: "zinc" | "amber"
  ) => {
    const b = mappings[id];
    const isSel = selectedControl === id;
    const isLearn = learnTarget === id;
    const isFlash = lastMatchedControlId === id;
    const isConflict = conflicts.has(id);
    const angle = normalizeKnobAngle(normValue01);

    return (
      <button
        key={id}
        type="button"
        onClick={() => handleSelectControl(id)}
        title={`${MIDI_CONTROLS.find((c) => c.id === id)?.label ?? shortLabel} · ${formatMidiBinding(b)}`}
        className={`group flex flex-col items-center gap-1 p-1.5 rounded-lg border transition-colors ${
          isLearn
            ? "border-amber-400 bg-amber-500/15"
            : isFlash
              ? "border-emerald-400 bg-emerald-500/15"
              : isSel
                ? "border-zinc-200 bg-white/[0.06]"
                : isConflict
                  ? "border-rose-500/60 bg-rose-500/10"
                  : "border-white/[0.06] bg-[#0b0b0d]/80 hover:border-white/25"
        }`}
      >
        <div className="relative w-9 h-9 rounded-full border border-white/15 bg-[#16161b] flex items-center justify-center shadow-inner">
          <div
            style={{ transform: `rotate(${angle}deg)` }}
            className="w-full h-full flex items-start justify-center pt-1 transition-transform duration-75"
          >
            <span
              className={`w-1 h-2.5 rounded-full ${
                isLearn
                  ? "bg-amber-300"
                  : isFlash
                    ? "bg-emerald-300"
                    : accent === "amber"
                      ? "bg-amber-400"
                      : "bg-zinc-100"
              }`}
            />
          </div>
        </div>
        <span className="text-[9px] font-medium text-zinc-300 leading-none">{shortLabel}</span>
        <span
          className={`text-[9px] font-mono tabular-nums leading-none ${
            isLearn
              ? "text-amber-300 font-semibold"
              : isConflict
                ? "text-rose-300"
                : b
                  ? "text-emerald-300/90"
                  : "text-zinc-600"
          }`}
        >
          {isLearn ? "LEARN" : formatMidiBindingCompact(b)}
        </span>
      </button>
    );
  };

  // Render an interactive pad button on the physical controller schematic
  const renderHardwarePad = (
    id: MidiControlId,
    shortLabel: string,
    activeLed: boolean,
    accent: "zinc" | "amber"
  ) => {
    const b = mappings[id];
    const isSel = selectedControl === id;
    const isLearn = learnTarget === id;
    const isFlash = lastMatchedControlId === id;
    const isConflict = conflicts.has(id);

    return (
      <button
        key={id}
        type="button"
        onClick={() => handleSelectControl(id)}
        title={`${MIDI_CONTROLS.find((c) => c.id === id)?.label ?? shortLabel} · ${formatMidiBinding(b)}`}
        className={`flex flex-col items-center justify-center gap-0.5 px-2 py-2 rounded-lg border transition-colors ${
          isLearn
            ? "border-amber-400 bg-amber-500/20 text-amber-200"
            : isFlash
              ? "border-emerald-400 bg-emerald-500/20 text-emerald-100"
              : isSel
                ? "border-zinc-200 bg-white/[0.08] text-zinc-100"
                : activeLed
                  ? accent === "amber"
                    ? "border-amber-400/60 bg-amber-500/15 text-amber-200"
                    : "border-emerald-400/60 bg-emerald-500/15 text-emerald-200"
                  : isConflict
                    ? "border-rose-500/60 bg-rose-500/10 text-rose-200"
                    : "border-white/10 bg-[#0b0b0d] text-zinc-300 hover:border-white/25"
        }`}
      >
        <span className="text-[10px] font-semibold leading-none">{shortLabel}</span>
        <span
          className={`text-[9px] font-mono tabular-nums leading-none mt-0.5 ${
            isLearn
              ? "text-amber-300"
              : isConflict
                ? "text-rose-300"
                : b
                  ? "text-emerald-300/90"
                  : "text-zinc-600"
          }`}
        >
          {isLearn ? "LEARN" : formatMidiBindingCompact(b)}
        </span>
      </button>
    );
  };

  // Render pitch fader on deck edge
  const renderPitchSlider = (id: MidiControlId, rateVal: number, accent: "zinc" | "amber") => {
    const b = mappings[id];
    const isSel = selectedControl === id;
    const isLearn = learnTarget === id;
    const isFlash = lastMatchedControlId === id;
    const pct = Math.max(0, Math.min(100, ((rateVal - 0.85) / 0.3) * 100));

    return (
      <button
        type="button"
        onClick={() => handleSelectControl(id)}
        title={`Tempo / Pitch · ${formatMidiBinding(b)}`}
        className={`flex flex-col items-center justify-between gap-1.5 p-2 rounded-lg border transition-colors h-full min-h-[152px] w-[58px] shrink-0 ${
          isLearn
            ? "border-amber-400 bg-amber-500/15"
            : isFlash
              ? "border-emerald-400 bg-emerald-500/15"
              : isSel
                ? "border-zinc-200 bg-white/[0.06]"
                : "border-white/[0.06] bg-[#0b0b0d]/80 hover:border-white/25"
        }`}
      >
        <span className="text-[9px] font-medium text-zinc-400">PITCH</span>
        <div className="relative w-1.5 flex-1 min-h-[76px] rounded-full bg-white/10">
          <div className="absolute inset-x-0 top-1/2 h-px bg-white/25 -translate-y-1/2" />
          <div
            style={{ top: `${100 - pct}%` }}
            className={`absolute left-1/2 -translate-x-1/2 -translate-y-1/2 w-5 h-2.5 rounded-sm border ${
              accent === "amber"
                ? "bg-amber-400 border-amber-200"
                : "bg-zinc-200 border-white"
            }`}
          />
        </div>
        <span
          className={`text-[9px] font-mono tabular-nums leading-none ${
            isLearn ? "text-amber-300" : b ? "text-emerald-300/90" : "text-zinc-600"
          }`}
        >
          {isLearn ? "LEARN" : formatMidiBindingCompact(b)}
        </span>
      </button>
    );
  };

  const xfBinding = mappings.crossfader;
  const xfSelected = selectedControl === "crossfader";
  const xfLearning = learnTarget === "crossfader";
  const xfFlash = lastMatchedControlId === "crossfader";

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label={isEs ? "Estudio MIDI Learn y Overlay" : "MIDI Learn & Overlay Studio"}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onCancelLearn();
          onClose();
        }
      }}
    >
      <div className="w-full max-w-6xl max-h-[92vh] overflow-y-auto rounded-2xl border border-white/15 bg-[#131317] shadow-2xl p-4 sm:p-6 space-y-5">
        {/* Modal Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.08] pb-4">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300 shrink-0">
              <Usb className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-semibold text-zinc-100">
                {isEs
                  ? "Controlador MIDI, Learn Interactivo y Overlay"
                  : "Interactive MIDI Learn & Controller Overlay"}
              </h2>
              <p className="text-xs text-zinc-400">
                {isEs
                  ? "Haz clic en cualquier perilla, fader o pad del controlador para asignar CC, Nota o Canal (1–16)."
                  : "Click any knob, fader, or transport pad on the controller below to map via MIDI Learn or assign custom CC, Note, and Channel."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {lastEvent && (
              <div className="px-2.5 py-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 text-[11px] font-mono text-emerald-200 flex items-center gap-1.5 tabular-nums">
                <Radio className="w-3 h-3 text-emerald-400" />
                <span>
                  Ch {lastEvent.channel} ·{" "}
                  {lastEvent.kind === "cc" ? `CC ${lastEvent.number}` : `Note ${lastEvent.number}`}{" "}
                  · {lastEvent.value}
                </span>
              </div>
            )}

            <button
              type="button"
              aria-pressed={midiOverlay}
              onClick={onToggleMidiOverlay}
              title={
                isEs
                  ? "Mostrar etiquetas CC/Nota directamente sobre los controles del DJ Deck"
                  : "Show live CC/Note mapping badges directly over the DJ Deck controls"
              }
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                midiOverlay
                  ? "border-amber-400/60 bg-amber-500/15 text-amber-200"
                  : "border-white/15 bg-[#0b0b0d] text-zinc-300 hover:bg-white/5"
              }`}
            >
              {midiOverlay ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              {isEs ? "Overlay Decks" : "Deck Overlay"}: {midiOverlay ? "ON" : "OFF"}
            </button>

            {supported && permissionState !== "granted" && (
              <button
                type="button"
                onClick={onConnectMidi}
                className="px-3 py-1.5 rounded-lg bg-amber-400 text-zinc-950 text-xs font-semibold hover:bg-amber-300 transition-colors flex items-center gap-1.5 whitespace-nowrap"
              >
                <Usb className="w-3.5 h-3.5" />
                {isEs ? "Activar MIDI" : "Enable MIDI"}
              </button>
            )}

            {permissionState === "granted" && (
              <button
                type="button"
                onClick={onConnectMidi}
                className="px-2.5 py-1.5 rounded-lg border border-white/10 text-xs text-zinc-300 hover:bg-white/5 transition-colors flex items-center gap-1.5 whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {isEs ? "Reescanear" : "Rescan"}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                onCancelLearn();
                onClose();
              }}
              aria-label="Close MIDI modal"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/5"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Browser / Permission Alerts */}
        {!supported && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
            {isEs
              ? "Web MIDI API no está disponible en este navegador, pero puedes configurar canales, CC y Notas manualmente abajo."
              : "Web MIDI API is not available in this browser context. You can still configure custom CC, Note, and Channel bindings manually below."}
          </div>
        )}
        {midiError && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200">
            {midiError}
          </div>
        )}

        {/* Hardware Input + Presets + JSON Sharing Toolbar */}
        <div className="rounded-xl border border-white/[0.08] bg-[#0b0b0d] px-3.5 py-2.5 text-xs space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-zinc-400">{isEs ? "Entrada MIDI:" : "MIDI Input:"}</span>
              <select
                value={selectedInputId}
                onChange={(e) => onSelectInputId(e.target.value)}
                disabled={permissionState !== "granted"}
                className="rounded-md border border-white/15 bg-[#131317] px-2.5 py-1 text-xs text-zinc-200 disabled:opacity-50"
              >
                <option value="all">
                  {isEs
                    ? `Todas las entradas (${devices.length})`
                    : `All MIDI Inputs (${devices.length})`}
                </option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} {d.manufacturer ? `(${d.manufacturer})` : ""}
                  </option>
                ))}
              </select>

              {permissionState === "granted" && devices.length > 0 && (
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                  <Check className="w-3.5 h-3.5" />
                  {isEs ? "Conectado" : "Ready"}
                </span>
              )}

              <button
                type="button"
                aria-pressed={quickLearnOnClick}
                disabled={permissionState !== "granted"}
                onClick={() => setQuickLearnOnClick((v) => !v)}
                title={
                  isEs
                    ? "Al activar, hacer clic en cualquier control inicia MIDI Learn automáticamente"
                    : "When enabled, clicking any hardware control immediately arms MIDI Learn"
                }
                className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors flex items-center gap-1.5 disabled:opacity-40 ${
                  quickLearnOnClick
                    ? "border-amber-400/60 bg-amber-500/15 text-amber-200"
                    : "border-white/10 bg-[#131317] text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Wand2 className="w-3 h-3" />
                {isEs ? "Auto-Learn al clic" : "Auto-Learn on Click"}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-zinc-500 flex items-center gap-1">
                <Sliders className="w-3.5 h-3.5" />
                {isEs ? "Plantillas:" : "Presets:"}
              </span>
              {Object.entries(MIDI_PRESETS).map(([key, preset]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    onApplyPreset(key);
                    setPresetName(preset.name);
                    setUndoMappings(null);
                    setPresetNotice({
                      type: "success",
                      text:
                        key === "hercules_inpulse_200_mk3_corregido"
                          ? isEs
                            ? 'Plantilla "Hercules Inpulse 200 MK3 (corregido)" cargada: 21 controles (Crossfader Ch 1 CC 0, Deck A Ch 2 / Trim Ch 5 CC 5, Deck B Ch 3 / Trim Ch 6 CC 5, Play N7 / Cue N6 / Sync N5, Vol CC 0, Filter CC 1, EQs CC 2/4/5, Pitch CC 8 Inv).'
                            : 'Loaded "Hercules Inpulse 200 MK3 (corregido)": 21 controls (Crossfader Ch 1 CC 0, Deck A Ch 2 / Trim Ch 5 CC 5, Deck B Ch 3 / Trim Ch 6 CC 5, Play N7 / Cue N6 / Sync N5, Vol CC 0, Filter CC 1, EQs CC 2/4/5, Pitch CC 8 Inv).'
                          : key === "hercules_instinct_inpulse200"
                            ? isEs
                              ? 'Plantilla "Hercules Inpulse 200 (Traktor TSI oficial)" cargada: 37 controles (14-bit Crossfader Ch 1 CC 0, Deck A Ch 2 / B Ch 3: Vol CC 0, Filter CC 1, EQ Low CC 2, EQ High CC 4, Trim CC 5, Pitch CC 8 Inv, Play N7, Cue N6, Sync N5, PFL N12, Jog CC 9/10, Hot Cues Ch 7/8 N0–N3, Beatjump Ch 5/6 N9–N10).'
                              : 'Loaded "Hercules Inpulse 200 (Traktor TSI oficial)": 37 controls (14-bit Crossfader Ch 1 CC 0, Deck A Ch 2 / B Ch 3: Vol CC 0, Filter CC 1, EQ Low CC 2, EQ High CC 4, Trim CC 5, Pitch CC 8 Inv, Play N7, Cue N6, Sync N5, PFL N12, Jog CC 9/10, Hot Cues Ch 7/8 N0–N3, Beatjump Ch 5/6 N9–N10).'
                            : key === "hercules_instinct_cc8"
                              ? isEs
                                ? 'Plantilla "Hercules Instinct / Inpulse 200 (CC 8)" cargada: Crossfader Ch 1 CC 8, Volumen Ch 1/2 CC 7, EQs CC 12–14, Filter CC 15, Trim CC 10, Pitch CC 9 Inv y Play/Cue/Sync Notas 48–50. Para el mapeo de fábrica Inpulse 200 usá "Traktor TSI oficial".'
                                : 'Loaded "Hercules Instinct / Inpulse 200 (CC 8)": Crossfader Ch 1 CC 8, Volume Ch 1/2 CC 7, EQs CC 12–14, Filter CC 15, Trim CC 10, Pitch CC 9 Inv, and Play/Cue/Sync Notes 48–50. For factory Inpulse 200 hardware, use "Traktor TSI oficial".'
                              : isEs
                                ? `Plantilla "${preset.name}" aplicada.`
                                : `Applied preset "${preset.name}".`,
                    });
                  }}
                  title={preset.description}
                  className="px-2.5 py-1 rounded-md border border-white/10 bg-[#131317] text-[11px] text-zinc-300 hover:border-white/25 hover:text-zinc-100 transition-colors"
                >
                  {preset.name}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setUndoMappings({ ...mappings });
                  onClearAll();
                  setPresetNotice(null);
                }}
                className="px-2.5 py-1 rounded-md border border-white/10 text-[11px] text-zinc-400 hover:text-rose-300 hover:border-rose-500/40 transition-colors flex items-center gap-1"
              >
                <Trash2 className="w-3 h-3" />
                {isEs ? "Limpiar" : "Clear All"}
              </button>
            </div>
          </div>

          {/* Preset JSON Sharing Bar (Export & Import) */}
          <div className="border-t border-white/[0.06] pt-2.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <span className="text-[11px] text-zinc-400 whitespace-nowrap">
                {isEs ? "Compartir Preset (JSON):" : "Share Preset (JSON):"}
              </span>
              <input
                type="text"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                maxLength={80}
                placeholder={activeDeviceName || (isEs ? "Nombre del preset..." : "Preset name...")}
                aria-label={isEs ? "Nombre del preset MIDI" : "MIDI preset name"}
                className="flex-1 min-w-[160px] max-w-[260px] rounded-md border border-white/15 bg-[#131317] px-2.5 py-1 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-400/60"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportJson}
                className="px-2.5 py-1 rounded-md border border-amber-400/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 text-[11px] font-medium transition-colors flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                {isEs ? "Exportar .json" : "Export .json"}
              </button>

              <button
                type="button"
                onClick={() => void handleCopyJson()}
                title={isEs ? "Copiar configuración JSON al portapapeles" : "Copy JSON preset to clipboard"}
                className="px-2.5 py-1 rounded-md border border-white/10 bg-[#131317] text-zinc-300 hover:border-white/25 hover:text-zinc-100 text-[11px] font-medium transition-colors flex items-center gap-1.5"
              >
                <Copy className="w-3 h-3" />
                {isEs ? "Copiar JSON" : "Copy JSON"}
              </button>

              <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer select-none px-1.5">
                <input
                  type="checkbox"
                  checked={importMergeMode}
                  onChange={(e) => setImportMergeMode(e.target.checked)}
                  className="accent-amber-400 rounded"
                />
                {isEs ? "Combinar al importar" : "Merge on import"}
              </label>

              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-2.5 py-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20 text-[11px] font-medium transition-colors flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                {isEs ? "Importar .json" : "Import .json"}
              </button>
            </div>
          </div>

          {presetNotice && (
            <div
              className={`rounded-lg border px-3 py-1.5 text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                presetNotice.type === "error"
                  ? "border-rose-500/40 bg-rose-500/10 text-rose-200"
                  : "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
              }`}
            >
              <span>{presetNotice.text}</span>
              <div className="flex items-center gap-2">
                {undoMappings && presetNotice.type === "success" && (
                  <button
                    type="button"
                    onClick={handleUndoImport}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-400/40 bg-emerald-500/15 text-emerald-100 hover:bg-emerald-500/25 font-medium"
                  >
                    <RotateCcw className="w-3 h-3" />
                    {isEs ? "Deshacer" : "Undo"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPresetNotice(null)}
                  aria-label="Dismiss notice"
                  className="text-zinc-400 hover:text-zinc-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* MAIN VISUALIZER + CUSTOM INSPECTOR */}
        <div className="grid grid-cols-1 xl:grid-cols-[1.45fr_1fr] gap-4 items-start">
          {/* Interactive Physical Dual-Deck DJ Controller Schematic */}
          <div className="rounded-xl border border-white/10 bg-[#0b0b0d] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
              <span className="font-medium text-zinc-200">
                {isEs
                  ? "Esquema Interactivo del Controlador Dual-Deck"
                  : "Interactive Physical DJ Controller Map"}
              </span>
              <span className="font-mono tabular-nums text-zinc-500 flex items-center gap-2">
                {liveValues.hiRes14Bit && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-[10px]">
                    14-bit
                  </span>
                )}
                <span>
                  {mappedCount}/{MIDI_CONTROLS.length} {isEs ? "asignados" : "mapped"}
                  {conflicts.size > 0
                    ? ` · ${conflicts.size} ${isEs ? "conflictos" : "conflicts"}`
                    : ""}
                </span>
              </span>
            </div>

            {/* Hardware Chassis: Deck A | Center Mixer | Deck B */}
            <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3 items-stretch">
              {/* DECK A HARDWARE */}
              <div className="rounded-xl border border-white/[0.08] bg-[#131317] p-3 flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="font-semibold text-zinc-200">DECK A</span>
                  <span className="text-zinc-500">{isEs ? "Canal Izquierdo" : "Left Channel"}</span>
                </div>

                <div className="flex items-center justify-between gap-2.5">
                  {renderPitchSlider("deckA.pitch", liveValues.rateA, "zinc")}

                  <div className="flex-1 flex flex-col items-center gap-3">
                    <div className="flex items-center gap-2">
                      {renderHardwareKnob(
                        "deckA.trim",
                        "TRIM",
                        (liveValues.trimA - 0.2) / 1.3,
                        "zinc"
                      )}
                      {renderHardwareKnob(
                        "deckA.filter",
                        "FILTER",
                        (liveValues.filterA + 100) / 200,
                        "zinc"
                      )}
                    </div>

                    {/* Jog Platter (Bend / Scratch) */}
                    <div className="flex flex-col items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleSelectControl("deckA.jogScratch")}
                        title="Jogwheel Scratch / Seek"
                        className={`w-16 h-16 rounded-full border-2 bg-gradient-to-b from-zinc-800/70 to-zinc-950 flex flex-col items-center justify-center shadow-inner transition-colors ${
                          learnTarget === "deckA.jogScratch"
                            ? "border-amber-400"
                            : selectedControl === "deckA.jogScratch"
                              ? "border-zinc-200"
                              : "border-white/15 hover:border-white/35"
                        }`}
                      >
                        <div className="w-6 h-6 rounded-full border border-white/20 bg-[#0b0b0d]" />
                      </button>
                      <div className="flex gap-1">
                        {renderHardwarePad("deckA.jogBend", "BEND", false, "zinc")}
                        {renderHardwarePad("deckA.jogScratch", "SCR", false, "zinc")}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-1">
                  {renderHardwarePad("deckA.play", "PLAY", liveValues.playingA, "zinc")}
                  {renderHardwarePad("deckA.cue", "CUE", false, "zinc")}
                  {renderHardwarePad("deckA.sync", "SYNC", false, "zinc")}
                  {renderHardwarePad("deckA.pfl", "PFL", Boolean(liveValues.pflA), "zinc")}
                </div>

                <div className="grid grid-cols-4 gap-1">
                  {renderHardwarePad("deckA.hotCue1", "HC1", false, "zinc")}
                  {renderHardwarePad("deckA.hotCue2", "HC2", false, "zinc")}
                  {renderHardwarePad("deckA.hotCue3", "HC3", false, "zinc")}
                  {renderHardwarePad("deckA.hotCue4", "HC4", false, "zinc")}
                </div>

                <div className="grid grid-cols-2 gap-1">
                  {renderHardwarePad("deckA.beatJumpBack", "JUMP -4", false, "zinc")}
                  {renderHardwarePad("deckA.beatJumpFwd", "JUMP +4", false, "zinc")}
                </div>
              </div>

              {/* CENTER 2-CHANNEL MIXER (EQs + CROSSFADER) */}
              <div className="rounded-xl border border-white/[0.08] bg-[#131317] p-3 flex flex-col justify-between gap-3 min-w-[205px]">
                <div className="text-center text-[11px] font-mono font-semibold text-zinc-300">
                  {isEs ? "MEZCLADOR 2-CH" : "2-CH MIXER"}
                </div>

                <div className="grid grid-cols-2 gap-2.5 justify-items-center">
                  {/* Channel A EQ Strip */}
                  <div className="flex flex-col gap-1.5">
                    {renderHardwareKnob(
                      "deckA.eqHigh",
                      "A HIGH",
                      (liveValues.eqA.high + 24) / 30,
                      "zinc"
                    )}
                    {renderHardwareKnob(
                      "deckA.eqMid",
                      "A MID",
                      (liveValues.eqA.mid + 24) / 30,
                      "zinc"
                    )}
                    {renderHardwareKnob(
                      "deckA.eqLow",
                      "A LOW",
                      (liveValues.eqA.low + 24) / 30,
                      "zinc"
                    )}
                  </div>

                  {/* Channel B EQ Strip */}
                  <div className="flex flex-col gap-1.5">
                    {renderHardwareKnob(
                      "deckB.eqHigh",
                      "B HIGH",
                      (liveValues.eqB.high + 24) / 30,
                      "amber"
                    )}
                    {renderHardwareKnob(
                      "deckB.eqMid",
                      "B MID",
                      (liveValues.eqB.mid + 24) / 30,
                      "amber"
                    )}
                    {renderHardwareKnob(
                      "deckB.eqLow",
                      "B LOW",
                      (liveValues.eqB.low + 24) / 30,
                      "amber"
                    )}
                  </div>
                </div>

                {/* Channel A / B Volume Faders */}
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: "deckA.volume" as MidiControlId, label: "VOL A", val: liveValues.volA, accent: "zinc" as const },
                      { id: "deckB.volume" as MidiControlId, label: "VOL B", val: liveValues.volB, accent: "amber" as const },
                    ]
                  ).map((vf) => {
                    const b = mappings[vf.id];
                    const isSel = selectedControl === vf.id;
                    const isLearn = learnTarget === vf.id;
                    const isFlash = lastMatchedControlId === vf.id;
                    const isConflict = conflicts.has(vf.id);
                    const pct = Math.max(0, Math.min(100, vf.val * 100));
                    return (
                      <button
                        key={vf.id}
                        type="button"
                        onClick={() => handleSelectControl(vf.id)}
                        title={`${vf.label} · ${formatMidiBinding(b)}`}
                        className={`flex flex-col items-center gap-1 p-1.5 rounded-lg border transition-colors ${
                          isLearn
                            ? "border-amber-400 bg-amber-500/15"
                            : isFlash
                              ? "border-emerald-400 bg-emerald-500/15"
                              : isSel
                                ? "border-zinc-200 bg-white/[0.06]"
                                : isConflict
                                  ? "border-rose-500/60 bg-rose-500/10"
                                  : "border-white/[0.08] bg-[#0b0b0d] hover:border-white/25"
                        }`}
                      >
                        <span className="text-[9px] font-medium text-zinc-400">{vf.label}</span>
                        <div className="relative w-1.5 h-12 rounded-full bg-white/10">
                          <div
                            style={{ top: `${100 - pct}%` }}
                            className={`absolute left-1/2 -translate-x-1/2 -translate-y-1/2 w-5 h-2.5 rounded-sm border ${
                              vf.accent === "amber"
                                ? "bg-amber-400 border-amber-200"
                                : "bg-zinc-200 border-white"
                            }`}
                          />
                        </div>
                        <span
                          className={`text-[9px] font-mono tabular-nums leading-none ${
                            isLearn
                              ? "text-amber-300 font-semibold"
                              : isConflict
                                ? "text-rose-300"
                                : b
                                  ? "text-emerald-300/90"
                                  : "text-zinc-600"
                          }`}
                        >
                          {isLearn ? "LEARN" : formatMidiBindingCompact(b)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Crossfader Rail */}
                <button
                  type="button"
                  onClick={() => handleSelectControl("crossfader")}
                  className={`w-full rounded-lg border p-2.5 space-y-1.5 transition-colors text-left ${
                    xfLearning
                      ? "border-amber-400 bg-amber-500/15"
                      : xfFlash
                        ? "border-emerald-400 bg-emerald-500/15"
                        : xfSelected
                          ? "border-zinc-200 bg-white/[0.06]"
                          : "border-white/[0.08] bg-[#0b0b0d] hover:border-white/25"
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="font-semibold text-zinc-200">CROSSFADER</span>
                    <span
                      className={`font-mono tabular-nums ${
                        xfLearning
                          ? "text-amber-300"
                          : xfBinding
                            ? "text-emerald-300"
                            : "text-zinc-500"
                      }`}
                    >
                      {xfLearning ? "LEARN" : formatMidiBindingCompact(xfBinding)}
                    </span>
                  </div>
                  <div className="relative h-2 rounded-full bg-white/10">
                    <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/25" />
                    <div
                      style={{ left: `${Math.max(4, Math.min(96, liveValues.crossfader * 100))}%` }}
                      className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3.5 h-5 rounded-sm bg-zinc-100 border border-zinc-400 shadow"
                    />
                  </div>
                </button>
              </div>

              {/* DECK B HARDWARE */}
              <div className="rounded-xl border border-amber-500/20 bg-[#131317] p-3 flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="font-semibold text-amber-400">DECK B</span>
                  <span className="text-zinc-500">{isEs ? "Canal Derecho" : "Right Channel"}</span>
                </div>

                <div className="flex items-center justify-between gap-2.5">
                  <div className="flex-1 flex flex-col items-center gap-3">
                    <div className="flex items-center gap-2">
                      {renderHardwareKnob(
                        "deckB.trim",
                        "TRIM",
                        (liveValues.trimB - 0.2) / 1.3,
                        "amber"
                      )}
                      {renderHardwareKnob(
                        "deckB.filter",
                        "FILTER",
                        (liveValues.filterB + 100) / 200,
                        "amber"
                      )}
                    </div>

                    {/* Jog Platter (Bend / Scratch) */}
                    <div className="flex flex-col items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleSelectControl("deckB.jogScratch")}
                        title="Jogwheel Scratch / Seek"
                        className={`w-16 h-16 rounded-full border-2 bg-gradient-to-b from-zinc-800/70 to-zinc-950 flex flex-col items-center justify-center shadow-inner transition-colors ${
                          learnTarget === "deckB.jogScratch"
                            ? "border-amber-400"
                            : selectedControl === "deckB.jogScratch"
                              ? "border-amber-200"
                              : "border-amber-500/35 hover:border-amber-400/70"
                        }`}
                      >
                        <div className="w-6 h-6 rounded-full border border-amber-500/40 bg-[#0b0b0d]" />
                      </button>
                      <div className="flex gap-1">
                        {renderHardwarePad("deckB.jogBend", "BEND", false, "amber")}
                        {renderHardwarePad("deckB.jogScratch", "SCR", false, "amber")}
                      </div>
                    </div>
                  </div>

                  {renderPitchSlider("deckB.pitch", liveValues.rateB, "amber")}
                </div>

                <div className="grid grid-cols-4 gap-1">
                  {renderHardwarePad("deckB.play", "PLAY", liveValues.playingB, "amber")}
                  {renderHardwarePad("deckB.cue", "CUE", false, "amber")}
                  {renderHardwarePad("deckB.sync", "SYNC", false, "amber")}
                  {renderHardwarePad("deckB.pfl", "PFL", Boolean(liveValues.pflB), "amber")}
                </div>

                <div className="grid grid-cols-4 gap-1">
                  {renderHardwarePad("deckB.hotCue1", "HC1", false, "amber")}
                  {renderHardwarePad("deckB.hotCue2", "HC2", false, "amber")}
                  {renderHardwarePad("deckB.hotCue3", "HC3", false, "amber")}
                  {renderHardwarePad("deckB.hotCue4", "HC4", false, "amber")}
                </div>

                <div className="grid grid-cols-2 gap-1">
                  {renderHardwarePad("deckB.beatJumpBack", "JUMP -4", false, "amber")}
                  {renderHardwarePad("deckB.beatJumpFwd", "JUMP +4", false, "amber")}
                </div>
              </div>
            </div>
          </div>

          {/* RIGHT SIDE: CUSTOM CC / NOTE / CHANNEL ASSIGNMENT + LIST */}
          <div className="space-y-3">
            {/* Selected Control Custom Editor */}
            <div className="rounded-xl border border-white/10 bg-[#0b0b0d] p-4 space-y-3.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                    {selectedSpec.group === "mixer"
                      ? isEs
                        ? "Mezclador Central"
                        : "Center Mixer"
                      : selectedSpec.group === "deckA"
                        ? "Deck A"
                        : "Deck B"}{" "}
                    ·{" "}
                    {selectedSpec.mode === "continuous"
                      ? isEs
                        ? "Control Continuo"
                        : "Continuous Fader / Knob"
                      : isEs
                        ? "Botón / Pad"
                        : "Trigger Pad / Button"}
                  </div>
                  <h3 className="text-sm font-semibold text-zinc-100 mt-0.5">
                    {selectedSpec.label}
                  </h3>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {isSelectedLearning ? (
                    <button
                      type="button"
                      onClick={onCancelLearn}
                      className="px-3 py-1.5 rounded-lg bg-amber-400 text-zinc-950 text-xs font-semibold hover:bg-amber-300"
                    >
                      {isEs ? "Cancelar Learn" : "Cancel Learn"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={permissionState !== "granted"}
                      onClick={() => onStartLearn(selectedControl)}
                      title={
                        permissionState === "granted"
                          ? isEs
                            ? "Escuchar el siguiente movimiento del controlador MIDI"
                            : "Listen for next hardware MIDI movement or press"
                          : isEs
                            ? "Activa el acceso MIDI primero"
                            : "Enable MIDI access first"
                      }
                      className="px-3 py-1.5 rounded-lg border border-amber-400/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 text-xs font-medium disabled:opacity-40 transition-colors"
                    >
                      {isEs ? "MIDI Learn" : "MIDI Learn"}
                    </button>
                  )}

                  {selectedBinding && (
                    <button
                      type="button"
                      onClick={() => onClearBinding(selectedControl)}
                      title={isEs ? "Quitar asignación" : "Clear binding"}
                      className="p-1.5 rounded-lg border border-white/10 text-zinc-400 hover:text-rose-300 hover:border-rose-500/40 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {isSelectedLearning && (
                <div className="rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  {isEs
                    ? "Escuchando MIDI... mueve una perilla/fader o presiona un pad físico (Esc para cancelar)."
                    : "Listening for MIDI input... move a hardware knob/fader or press a button (Esc to cancel)."}
                </div>
              )}

              {hasSelectedConflict && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200 flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  <span>
                    {isEs
                      ? "Conflicto: otro control ya usa este mismo Canal + CC/Nota."
                      : "Duplicate mapping: another control shares this same Channel + CC/Note."}
                  </span>
                </div>
              )}

              {/* Manual Assignment Grid: Type (CC/Note), Channel (1-16), Number (0-127), Invert */}
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="space-y-1">
                  <span className="text-[10px] font-mono text-zinc-500">
                    {isEs ? "Tipo de Mensaje" : "Message Type"}
                  </span>
                  <div className="grid grid-cols-2 p-0.5 rounded-lg border border-white/10 bg-[#131317]">
                    <button
                      type="button"
                      onClick={() => updateManualBinding({ kind: "cc" })}
                      className={`py-1 rounded-md text-[11px] font-mono transition-colors ${
                        (selectedBinding?.kind ?? (selectedSpec.mode === "button" ? "note" : "cc")) ===
                        "cc"
                          ? "bg-zinc-100 text-zinc-950 font-semibold"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      CC
                    </button>
                    <button
                      type="button"
                      onClick={() => updateManualBinding({ kind: "note" })}
                      className={`py-1 rounded-md text-[11px] font-mono transition-colors ${
                        selectedBinding?.kind === "note"
                          ? "bg-zinc-100 text-zinc-950 font-semibold"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      Note
                    </button>
                  </div>
                </div>

                <label className="space-y-1">
                  <span className="text-[10px] font-mono text-zinc-500 block">
                    {isEs ? "Canal MIDI (1–16)" : "MIDI Channel (1–16)"}
                  </span>
                  <select
                    value={selectedBinding?.channel ?? (selectedSpec.group === "deckB" ? 2 : 1)}
                    onChange={(e) => updateManualBinding({ channel: Number(e.target.value) })}
                    className="w-full rounded-lg border border-white/10 bg-[#131317] px-2.5 py-1.5 text-xs font-mono text-zinc-100"
                  >
                    {Array.from({ length: 16 }, (_, i) => i + 1).map((ch) => (
                      <option key={ch} value={ch}>
                        Channel {ch}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="space-y-1">
                  <span className="text-[10px] font-mono text-zinc-500 flex items-center justify-between">
                    <span>
                      {(selectedBinding?.kind ?? "cc") === "note"
                        ? isEs
                          ? "Nota (0–127)"
                          : "Note # (0–127)"
                        : isEs
                          ? "CC # (0–127)"
                          : "CC # (0–127)"}
                    </span>
                    {selectedBinding?.kind === "note" && (
                      <span className="text-emerald-300">
                        {formatMidiNoteName(selectedBinding.number)}
                      </span>
                    )}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        updateManualBinding({
                          number: Math.max(0, (selectedBinding?.number ?? 16) - 1),
                        })
                      }
                      aria-label="Decrease MIDI number"
                      className="p-1.5 rounded-md border border-white/10 bg-[#131317] text-zinc-300 hover:bg-white/5"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <input
                      type="number"
                      min={0}
                      max={127}
                      value={selectedBinding?.number ?? (selectedSpec.mode === "button" ? 60 : 16)}
                      onChange={(e) => updateManualBinding({ number: Number(e.target.value) })}
                      className="w-full rounded-md border border-white/10 bg-[#131317] px-2 py-1 text-center text-xs font-mono text-zinc-100 tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateManualBinding({
                          number: Math.min(127, (selectedBinding?.number ?? 16) + 1),
                        })
                      }
                      aria-label="Increase MIDI number"
                      className="p-1.5 rounded-md border border-white/10 bg-[#131317] text-zinc-300 hover:bg-white/5"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-[10px] font-mono text-zinc-500 block">
                    {isEs ? "Polaridad / Rango" : "Polarity / Curve"}
                  </span>
                  <button
                    type="button"
                    disabled={selectedSpec.mode !== "continuous" || !selectedBinding}
                    onClick={() => onToggleInvert(selectedControl)}
                    className={`w-full py-1.5 px-2.5 rounded-lg border text-xs font-mono transition-colors disabled:opacity-40 ${
                      selectedBinding?.invert
                        ? "border-amber-400/50 bg-amber-500/15 text-amber-200"
                        : "border-white/10 bg-[#131317] text-zinc-300 hover:border-white/25"
                    }`}
                  >
                    {selectedBinding?.invert
                      ? isEs
                        ? "Invertido (127→0)"
                        : "Inverted (127→0)"
                      : isEs
                        ? "Normal (0→127)"
                        : "Normal (0→127)"}
                  </button>
                </div>
              </div>
            </div>

            {/* Filterable Control Matrix List */}
            <div className="rounded-xl border border-white/10 bg-[#0b0b0d] p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center p-0.5 rounded-lg border border-white/10 bg-[#131317] text-[10px]">
                  {(
                    [
                      { id: "all", label: isEs ? "Todos" : "All" },
                      { id: "mixer", label: "Mixer" },
                      { id: "deckA", label: "Deck A" },
                      { id: "deckB", label: "Deck B" },
                      { id: "unmapped", label: isEs ? "Libres" : "Unmapped" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setGroupFilter(tab.id)}
                      className={`px-2 py-1 rounded-md transition-colors ${
                        groupFilter === tab.id
                          ? "bg-zinc-100 text-zinc-950 font-semibold"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="max-h-52 overflow-y-auto space-y-1 pr-1">
                {filteredControls.length === 0 ? (
                  <div className="py-4 text-center text-xs text-zinc-500">
                    {isEs ? "Todos los controles están asignados." : "All controls are mapped."}
                  </div>
                ) : (
                  filteredControls.map((ctrl) => {
                    const b = mappings[ctrl.id];
                    const isSel = selectedControl === ctrl.id;
                    const isLearn = learnTarget === ctrl.id;
                    const isConflict = conflicts.has(ctrl.id);
                    return (
                      <button
                        key={ctrl.id}
                        type="button"
                        onClick={() => handleSelectControl(ctrl.id)}
                        className={`w-full flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                          isLearn
                            ? "border-amber-400/70 bg-amber-500/15"
                            : isSel
                              ? "border-white/30 bg-white/[0.06]"
                              : isConflict
                                ? "border-rose-500/40 bg-rose-500/[0.07]"
                                : "border-white/[0.05] bg-[#131317]/80 hover:border-white/20"
                        }`}
                      >
                        <span className="text-zinc-200 truncate">{ctrl.label}</span>
                        <span
                          className={`text-[10px] font-mono tabular-nums shrink-0 ${
                            isLearn
                              ? "text-amber-300 font-semibold"
                              : isConflict
                                ? "text-rose-300"
                                : b
                                  ? "text-emerald-300"
                                  : "text-zinc-600"
                          }`}
                        >
                          {isLearn
                            ? isEs
                              ? "Escuchando..."
                              : "Listening..."
                            : formatMidiBinding(b)}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
