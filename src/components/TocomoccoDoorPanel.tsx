import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { User } from "firebase/auth";
import { Timestamp } from "firebase/firestore";
import {
  ADMIN_EMAIL,
  deleteGuestEntry,
  fetchEventMeta,
  isAuthorizedOrganizer,
  listGuestEntries,
  saveEventMeta,
  signInOrganizerWithGoogle,
  signOutOrganizer,
  subscribeEventMeta,
  subscribeOrganizerAuth,
  toggleGuestEntered,
  type EventMetaConfig,
  type GuestEntry,
} from "../utils/guestlistFirebase";

interface TocomoccoDoorPanelProps {
  isOpen: boolean;
  onClose: () => void;
  onMetaUpdated?: (meta: EventMetaConfig) => void;
}

export const TocomoccoDoorPanel: React.FC<TocomoccoDoorPanelProps> = ({
  isOpen,
  onClose,
  onMetaUpdated,
}) => {
  const [user, setUser] = useState<User | null>(null);
  const [authorized, setAuthorized] = useState(false);
  const [authChecking, setAuthChecking] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const [guests, setGuests] = useState<GuestEntry[]>([]);
  const [loadingGuests, setLoadingGuests] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "pending" | "entered">("all");
  const [busyDni, setBusyDni] = useState<string | null>(null);
  const [confirmDeleteDni, setConfirmDeleteDni] = useState<string | null>(null);

  const [showSettings, setShowSettings] = useState(false);
  const [listOpenSetting, setListOpenSetting] = useState(true);
  const [cupoSetting, setCupoSetting] = useState(100);
  const [countSetting, setCountSetting] = useState(0);
  const [appsScriptSetting, setAppsScriptSetting] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const [panelFeedback, setPanelFeedback] = useState<string | null>(null);

  const loadDoorData = useCallback(async () => {
    setLoadingGuests(true);
    setPanelFeedback(null);
    try {
      const [rows, meta] = await Promise.all([listGuestEntries(), fetchEventMeta()]);
      setGuests(rows);
      setListOpenSetting(meta.isOpen);
      setCupoSetting(meta.cupo);
      setCountSetting(meta.count);
      setAppsScriptSetting(meta.appsScriptUrl);
      onMetaUpdated?.(meta);
    } catch (err) {
      setPanelFeedback(
        err instanceof Error ? err.message : "No se pudieron cargar los datos de la lista."
      );
    } finally {
      setLoadingGuests(false);
    }
  }, [onMetaUpdated]);

  useEffect(() => {
    if (!isOpen) return;
    setAuthChecking(true);
    const unsub = subscribeOrganizerAuth(async (nextUser) => {
      setUser(nextUser);
      setAuthError(null);
      if (!nextUser) {
        setAuthorized(false);
        setGuests([]);
        setAuthChecking(false);
        return;
      }
      try {
        const ok = isAuthorizedOrganizer(nextUser);
        setAuthorized(ok);
        if (ok) {
          await loadDoorData();
        }
      } catch {
        setAuthorized(false);
      } finally {
        setAuthChecking(false);
      }
    });
    return unsub;
  }, [isOpen, loadDoorData]);

  // Live remaining-spots counter subscription (1 compact eventMeta doc)
  useEffect(() => {
    if (!isOpen || !authorized) return;
    const unsub = subscribeEventMeta((meta) => {
      setListOpenSetting(meta.isOpen);
      setCupoSetting(meta.cupo);
      setCountSetting(meta.count);
      onMetaUpdated?.(meta);
    });
    return unsub;
  }, [isOpen, authorized, onMetaUpdated]);

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInOrganizerWithGoogle();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : "No se pudo iniciar sesión con Google."
      );
    }
  };

  const handleToggleEntered = async (entry: GuestEntry) => {
    setBusyDni(entry.dni);
    setPanelFeedback(null);
    const nextVal = !entry.entered;
    try {
      await toggleGuestEntered(entry.dni, nextVal);
      const nextTs = nextVal ? Timestamp.now() : null;
      setGuests((prev) =>
        prev.map((item) =>
          item.dni === entry.dni ? { ...item, entered: nextVal, enteredAt: nextTs } : item
        )
      );
    } catch (err) {
      setPanelFeedback(
        err instanceof Error ? err.message : "No se pudo actualizar el estado."
      );
    } finally {
      setBusyDni(null);
    }
  };

  const handleDeleteEntry = async (entry: GuestEntry) => {
    setBusyDni(entry.dni);
    setPanelFeedback(null);
    try {
      const remaining = guests.filter((item) => item.dni !== entry.dni);
      const remainingMaxSlot = remaining.reduce((max, item) => Math.max(max, item.slot || 0), 0);
      await deleteGuestEntry(entry.dni, entry.slot, remainingMaxSlot);
      setGuests(remaining);
      if (entry.slot && entry.slot >= countSetting) {
        setCountSetting(remainingMaxSlot);
      }
      setConfirmDeleteDni(null);
    } catch (err) {
      setPanelFeedback(
        err instanceof Error ? err.message : "No se pudo eliminar el registro."
      );
    } finally {
      setBusyDni(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setPanelFeedback(null);
    try {
      const maxSlot = guests.reduce((max, item) => Math.max(max, item.slot || 0), 0);
      const nextCount = Math.max(countSetting, maxSlot);
      await saveEventMeta({
        isOpen: listOpenSetting,
        cupo: cupoSetting,
        count: nextCount,
        appsScriptUrl: appsScriptSetting,
      });
      setCountSetting(nextCount);
      const updated = await fetchEventMeta();
      onMetaUpdated?.(updated);
      setPanelFeedback("Configuración guardada.");
    } catch (err) {
      setPanelFeedback(
        err instanceof Error ? err.message : "No se pudo guardar la configuración."
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handleExportCsv = () => {
    const header = [
      "DNI",
      "Nombre",
      "Apellido",
      "Acompanante",
      "Estado",
      "Hora ingreso",
      "Fecha registro",
    ];
    const escapeCell = (val: string) => `"${val.replace(/"/g, '""')}"`;
    const rows = guests.map((g) => [
      escapeCell(g.dni),
      escapeCell(g.nombre),
      escapeCell(g.apellido),
      escapeCell(g.acompanante),
      escapeCell(g.entered ? "Ingresó" : "Pendiente"),
      escapeCell(g.enteredAt ? g.enteredAt.toDate().toLocaleString("es-AR") : ""),
      escapeCell(g.createdAt ? g.createdAt.toDate().toLocaleString("es-AR") : ""),
    ]);
    const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "lista-egipcio-3-enero.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const filteredGuests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return guests.filter((g) => {
      if (filterMode === "entered" && !g.entered) return false;
      if (filterMode === "pending" && g.entered) return false;
      if (!q) return true;
      return (
        g.dni.includes(q) ||
        g.nombre.toLowerCase().includes(q) ||
        g.apellido.toLowerCase().includes(q) ||
        g.acompanante.toLowerCase().includes(q)
      );
    });
  }, [guests, searchQuery, filterMode]);

  const enteredCount = useMemo(() => guests.filter((g) => g.entered).length, [guests]);
  const occupiedCount = Math.max(countSetting, guests.length);
  const remainingSlots = Math.max(0, cupoSetting - occupiedCount);
  const occupancyPct = Math.min(100, Math.round((occupiedCount / Math.max(1, cupoSetting)) * 100));

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/95 overflow-y-auto px-2 sm:px-4 py-3 sm:py-6"
      style={{ fontFamily: "'DM Sans', sans-serif" }}
    >
      <div className="max-w-[560px] mx-auto bg-black border border-[#333] p-3.5 sm:p-5 text-white">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#333]">
          <div>
            <p className="text-xs uppercase tracking-widest text-[#e10707] font-semibold">
              tocomocco · Egipcio Bar
            </p>
            <h2
              className="text-[28px] leading-none mt-1"
              style={{ fontFamily: "'Bebas Neue', Impact, sans-serif", letterSpacing: "0.5px" }}
            >
              Control de puerta
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-2 border border-[#444] text-sm text-[#ccc] hover:text-white hover:border-white cursor-pointer"
          >
            Volver
          </button>
        </div>

        {authChecking ? (
          <p className="py-8 text-sm text-[#aaa]">Verificando sesión...</p>
        ) : !user ? (
          <div className="py-6 space-y-4">
            <p className="text-sm text-[#ddd]">
              Iniciá sesión con la cuenta organizadora ({ADMIN_EMAIL}) para buscar por DNI,
              marcar ingresos en la puerta o abrir/cerrar la lista.
            </p>
            {authError && <p className="text-sm text-[#f5acac]">{authError}</p>}
            <button
              type="button"
              onClick={handleSignIn}
              className="w-full py-3.5 px-4 bg-[#e10707] text-white font-semibold text-base cursor-pointer hover:opacity-95"
            >
              Entrar con Google
            </button>
          </div>
        ) : !authorized ? (
          <div className="py-6 space-y-4">
            <p className="text-sm text-[#f5acac]">
              La cuenta <b>{user.email}</b> no tiene permiso para controlar la puerta. Usá{" "}
              <b>{ADMIN_EMAIL}</b>.
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={handleSignIn}
                className="flex-1 py-3 px-4 bg-[#e10707] text-white font-semibold text-sm cursor-pointer"
              >
                Cambiar cuenta
              </button>
              <button
                type="button"
                onClick={() => void signOutOrganizer()}
                className="py-3 px-4 border border-[#444] text-sm text-[#ccc] cursor-pointer"
              >
                Salir
              </button>
            </div>
          </div>
        ) : (
          <div className="pt-4 space-y-4">
            {/* Stats Bar + Live Remaining Spots */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
              <div className="border border-[#333] p-2.5">
                <div className="text-[11px] text-[#aaa]">Anotados x2</div>
                <div className="text-lg font-semibold mt-0.5 tabular-nums">
                  {occupiedCount}/{cupoSetting}
                </div>
                <div className="text-[10px] text-[#777]">{occupiedCount * 2} personas</div>
              </div>
              <div className="border border-[#333] p-2.5">
                <div className="text-[11px] text-[#aaa]">Quedan</div>
                <div
                  className={`text-lg font-semibold mt-0.5 tabular-nums ${
                    remainingSlots === 0
                      ? "text-[#e10707]"
                      : remainingSlots <= 10
                        ? "text-[#f5acac]"
                        : "text-white"
                  }`}
                >
                  {remainingSlots}
                </div>
                <div className="text-[10px] text-[#777]">{remainingSlots * 2} lugares</div>
              </div>
              <div className="border border-[#333] p-2.5">
                <div className="text-[11px] text-[#aaa]">Ingresaron</div>
                <div className="text-lg font-semibold text-[#86efac] mt-0.5 tabular-nums">
                  {enteredCount}
                </div>
                <div className="text-[10px] text-[#777]">{enteredCount * 2} personas</div>
              </div>
              <div className="border border-[#333] p-2.5">
                <div className="text-[11px] text-[#aaa]">Lista</div>
                <div
                  className={`text-lg font-semibold mt-0.5 ${
                    listOpenSetting && remainingSlots > 0 ? "text-white" : "text-[#e10707]"
                  }`}
                >
                  {!listOpenSetting ? "Cerrada" : remainingSlots === 0 ? "Agotada" : "Abierta"}
                </div>
                <div className="text-[10px] text-[#777]">Free x2 &lt;20h</div>
              </div>
            </div>

            <div className="space-y-1">
              <div className="h-1.5 w-full bg-[#1a1a1a] overflow-hidden">
                <div
                  className="h-full bg-[#e10707] transition-all duration-300"
                  style={{ width: `${occupancyPct}%` }}
                />
              </div>
              <div className="flex justify-between text-[10px] text-[#777]">
                <span>Ocupación en vivo: {occupancyPct}%</span>
                <span>
                  {remainingSlots === 0
                    ? "Cupo completo"
                    : `Disponibles ${remainingSlots} x2 (${remainingSlots * 2} personas)`}
                </span>
              </div>
            </div>

            {/* Action Toolbar */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void loadDoorData()}
                disabled={loadingGuests}
                className="px-3 py-2 border border-[#444] text-xs font-semibold text-white hover:border-white cursor-pointer disabled:opacity-50"
              >
                {loadingGuests ? "Actualizando..." : "Actualizar lista"}
              </button>
              <button
                type="button"
                onClick={() => setShowSettings((s) => !s)}
                className="px-3 py-2 border border-[#444] text-xs font-semibold text-white hover:border-white cursor-pointer"
              >
                {showSettings ? "Ocultar ajustes" : "Ajustes / Cupo"}
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={guests.length === 0}
                className="px-3 py-2 border border-[#444] text-xs font-semibold text-white hover:border-white cursor-pointer disabled:opacity-50"
              >
                Exportar CSV
              </button>
              <button
                type="button"
                onClick={() => void signOutOrganizer()}
                className="ml-auto px-3 py-2 text-xs text-[#999] hover:text-white cursor-pointer"
              >
                Salir
              </button>
            </div>

            {panelFeedback && (
              <p className="text-xs font-semibold text-[#f5acac]">{panelFeedback}</p>
            )}

            {/* Organizer Settings Drawer */}
            {showSettings && (
              <form
                onSubmit={handleSaveSettings}
                className="border border-[#333] p-4 space-y-3 bg-[#0a0a0a]"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold">Estado de la lista</span>
                  <button
                    type="button"
                    onClick={() => setListOpenSetting((v) => !v)}
                    className={`px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                      listOpenSetting
                        ? "bg-[#e10707] text-white"
                        : "bg-[#222] text-[#ccc] border border-[#444]"
                    }`}
                  >
                    {listOpenSetting ? "Abierta (tocá para cerrar)" : "Cerrada (tocá para abrir)"}
                  </button>
                </div>

                <label className="block text-xs text-[#ccc]">
                  Cupo máximo (registros x2) ·{" "}
                  <span className="text-[#f5acac] font-semibold">
                    {cupoSetting * 2} personas
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={5000}
                    value={cupoSetting}
                    onChange={(e) => setCupoSetting(Number(e.target.value) || 100)}
                    className="mt-1 w-full p-2.5 bg-white text-black text-sm"
                  />
                </label>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setCupoSetting(50)}
                    className={`flex-1 py-1.5 text-[11px] border cursor-pointer ${
                      cupoSetting === 50
                        ? "border-[#e10707] bg-[#e10707]/20 text-white font-semibold"
                        : "border-[#333] text-[#aaa] hover:text-white"
                    }`}
                  >
                    50 (100 personas)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCupoSetting(100)}
                    className={`flex-1 py-1.5 text-[11px] border cursor-pointer ${
                      cupoSetting === 100
                        ? "border-[#e10707] bg-[#e10707]/20 text-white font-semibold"
                        : "border-[#333] text-[#aaa] hover:text-white"
                    }`}
                  >
                    100 (200 personas)
                  </button>
                </div>

                <label className="block text-xs text-[#ccc]">
                  URL Apps Script opcional (termina en /exec)
                  <input
                    type="url"
                    placeholder="https://script.google.com/macros/s/.../exec"
                    value={appsScriptSetting}
                    onChange={(e) => setAppsScriptSetting(e.target.value)}
                    maxLength={300}
                    className="mt-1 w-full p-2.5 bg-white text-black text-sm"
                  />
                </label>

                <button
                  type="submit"
                  disabled={savingSettings}
                  className="w-full py-2.5 bg-[#e10707] text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingSettings ? "Guardando..." : "Guardar cambios"}
                </button>
              </form>
            )}

            {/* Sticky Search & Filter */}
            <div className="sticky top-0 z-10 bg-black/95 backdrop-blur-sm py-2 space-y-2 border-b border-[#1e1e1e]">
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por DNI, nombre o acompañante..."
                className="w-full p-3 bg-white text-black text-base sm:text-sm placeholder:text-[#666]"
              />
              <div className="grid grid-cols-3 gap-1.5 text-[11px] sm:text-xs">
                {(
                  [
                    ["all", `Todos (${guests.length})`],
                    ["pending", `Pend. (${guests.length - enteredCount})`],
                    ["entered", `Ingres. (${enteredCount})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilterMode(key)}
                    className={`px-2 py-2 cursor-pointer border truncate ${
                      filterMode === key
                        ? "bg-[#e10707] border-[#e10707] text-white font-semibold"
                        : "border-[#333] text-[#aaa] hover:text-white"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Guestlist Rows */}
            <div className="divide-y divide-[#222] max-h-[55vh] overflow-y-auto border-t border-b border-[#222]">
              {filteredGuests.length === 0 ? (
                <p className="py-8 text-center text-sm text-[#888]">
                  {loadingGuests
                    ? "Cargando lista..."
                    : "No hay anotaciones que coincidan con la búsqueda."}
                </p>
              ) : (
                filteredGuests.map((entry) => {
                  const enteredTimeStr = entry.enteredAt
                    ? entry.enteredAt.toDate().toLocaleTimeString("es-AR", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : null;
                  return (
                    <div
                      key={entry.dni}
                      className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs px-1.5 py-0.5 bg-[#1a1a1a] text-[#f5acac] border border-[#333]">
                            {entry.dni}
                          </span>
                          <span className="font-semibold text-sm truncate">
                            {entry.apellido}, {entry.nombre}
                          </span>
                          {entry.entered && enteredTimeStr && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 bg-[#15803d]/25 text-[#86efac] border border-[#15803d]/50">
                              {enteredTimeStr} hs
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#aaa] mt-1 truncate">
                          +1: {entry.acompanante}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyDni === entry.dni}
                          onClick={() => void handleToggleEntered(entry)}
                          className={`flex-1 sm:flex-initial min-h-[42px] sm:min-h-0 px-3.5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                            entry.entered
                              ? "bg-[#15803d] text-white"
                              : "bg-[#e10707] text-white"
                          }`}
                        >
                          {entry.entered
                            ? enteredTimeStr
                              ? `Ingresó · ${enteredTimeStr}`
                              : "Ingresó"
                            : "Marcar ingreso"}
                        </button>
                        {confirmDeleteDni === entry.dni ? (
                          <button
                            type="button"
                            disabled={busyDni === entry.dni}
                            onClick={() => void handleDeleteEntry(entry)}
                            className="min-h-[42px] sm:min-h-0 px-2.5 py-2 text-[11px] bg-[#333] text-[#f5acac] cursor-pointer"
                          >
                            Confirmar
                          </button>
                        ) : (
                          <button
                            type="button"
                            title="Eliminar registro"
                            onClick={() => setConfirmDeleteDni(entry.dni)}
                            className="min-h-[42px] sm:min-h-0 px-2.5 py-2 text-xs text-[#777] hover:text-[#f5acac] cursor-pointer"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
