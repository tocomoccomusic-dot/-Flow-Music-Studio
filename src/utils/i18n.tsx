import { createContext, useContext, useState, type ReactNode } from "react";

export type AppLang = "en" | "es";

const LANG_KEY = "flow_studio_lang_v1";

const DICT = {
  en: {
    navPlaylists: "Playlists",
    navDjDeck: "DJ Deck",
    navSetOrder: "Set Order",
    navDrive: "Drive",
    importLink: "Import Link",
    playPlaylist: "Play Playlist",
    copyLink: "Copy Link",
    sync: "Sync",
    exportSet: "Export Set",
    openOnFlow: "Open on Flow Music",
    newCrate: "New Crate",
    searchPlaceholder: "Filter title, style, or prompt",
    allTags: "All Tags",
    // DJ Deck
    deckTitle: "Dual Deck Mixer",
    deckSubtitle: "Waveforms, beat loops, slip rolls, sampler FX, hot cues, limiter & live recording.",
    shortcuts: "Shortcuts",
    recordMix: "Record Mix",
    stopRec: "Stop",
    masterBus: "Master Bus & Sampler",
    clipGuard: "Clip Guard",
    recGain: "Rec Gain",
    samplerPads: "FX Sampler",
    slipMode: "Slip",
    loopRoll: "Loop Roll",
    autoMixLabel: "Auto-Mix with bass swap",
    // Set Order
    setOrderTitle: "Set Order Sequencer",
    editTransitions: "Edit Transitions",
    loadCurrentPlaylist: "Load Current Playlist",
    saveSet: "Save Set",
    playOrder: "Play Order",
    export: "Export",
    sequenceWithAi: "Sequence with AI",
    // Transition Editor
    transEditorTitle: "Transition Editor & Preview",
    previewTransition: "Preview Transition",
    stopPreview: "Stop Preview",
    overlapBeats: "Overlap Length",
    curveStyle: "EQ / Mix Curve",
    mixOutHandle: "Mix Out",
    mixInHandle: "Mix In",
    applyClose: "Done",
    transitionTemplates: "Transition Templates",
    applyToEntireSet: "Apply to Entire Set",
    saveTemplate: "Save Template",
    // Drive
    driveTitle: "Google Drive",
    driveConnectTitle: "Connect Google Drive",
    syncToDrive: "Sync Studio Data",
    pullFromDrive: "Restore from Drive",
    addToCrate: "+ Crate",
    inCrate: "In Crate",
    importFolderAudio: "Import Audio to Crate",
    savePlaylistXml: "Save Playlist XML",
    uploadFile: "Upload File",
    newFolder: "New Folder",
    signOut: "Sign out",
    saveToDrive: "Save to Drive",
    downloadMp3: "Download MP3",
    harmonicGuide: "Camelot Matrix",
  },
  es: {
    navPlaylists: "Playlists",
    navDjDeck: "DJ Deck",
    navSetOrder: "Orden del Set",
    navDrive: "Drive",
    importLink: "Importar Enlace",
    playPlaylist: "Reproducir Lista",
    copyLink: "Copiar Enlace",
    sync: "Sincronizar",
    exportSet: "Exportar Set",
    openOnFlow: "Abrir en Flow Music",
    newCrate: "Nuevo Crate",
    searchPlaceholder: "Filtrar título, estilo o prompt",
    allTags: "Todas las Etiquetas",
    // DJ Deck
    deckTitle: "Mezclador Dual Deck",
    deckSubtitle: "Formas de onda, loops, slip rolls, sampler FX, hot cues, limitador y grabación en vivo.",
    shortcuts: "Atajos",
    recordMix: "Grabar Mix",
    stopRec: "Detener",
    masterBus: "Bus Máster y Sampler",
    clipGuard: "Limitador",
    recGain: "Ganancia Rec",
    samplerPads: "Sampler FX",
    slipMode: "Slip",
    loopRoll: "Loop Roll",
    autoMixLabel: "Auto-Mix con swap de bajos",
    // Set Order
    setOrderTitle: "Secuenciador de Set",
    editTransitions: "Editar Transiciones",
    loadCurrentPlaylist: "Cargar Lista Actual",
    saveSet: "Guardar Set",
    playOrder: "Reproducir Orden",
    export: "Exportar",
    sequenceWithAi: "Ordenar con IA",
    // Transition Editor
    transEditorTitle: "Editor y Preescucha de Transición",
    previewTransition: "Preescuchar Transición",
    stopPreview: "Detener Preescucha",
    overlapBeats: "Duración del Solape",
    curveStyle: "Curva EQ / Mezcla",
    mixOutHandle: "Salida",
    mixInHandle: "Entrada",
    applyClose: "Listo",
    transitionTemplates: "Plantillas de Transición",
    applyToEntireSet: "Aplicar a todo el set",
    saveTemplate: "Guardar plantilla",
    // Drive
    driveTitle: "Google Drive",
    driveConnectTitle: "Conectar Google Drive",
    syncToDrive: "Sincronizar Estudio",
    pullFromDrive: "Restaurar de Drive",
    addToCrate: "+ Crate",
    inCrate: "En Crate",
    importFolderAudio: "Importar Audios al Crate",
    savePlaylistXml: "Guardar XML Lista",
    uploadFile: "Subir Archivo",
    newFolder: "Nueva Carpeta",
    signOut: "Cerrar sesión",
    saveToDrive: "Guardar en Drive",
    downloadMp3: "Descargar MP3",
    harmonicGuide: "Matriz Camelot",
  },
} as const;

export type TranslationKey = keyof typeof DICT.en;

interface I18nContextValue {
  lang: AppLang;
  setLang: (lang: AppLang) => void;
  t: (key: TranslationKey) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: "en",
  setLang: () => {},
  t: (key) => DICT.en[key],
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLang>(() => {
    try {
      const saved = localStorage.getItem(LANG_KEY);
      return saved === "es" ? "es" : "en";
    } catch {
      return "en";
    }
  });

  const setLang = (next: AppLang) => {
    setLangState(next);
    try {
      localStorage.setItem(LANG_KEY, next);
    } catch {
      // Ignore storage errors
    }
  };

  const t = (key: TranslationKey): string => DICT[lang][key] ?? DICT.en[key];

  return (
    <I18nContext.Provider value={{ lang, setLang, t }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
