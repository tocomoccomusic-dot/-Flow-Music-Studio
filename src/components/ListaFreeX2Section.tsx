import React, { useEffect, useState } from "react";
import {
  fetchEventMeta,
  registerGuestFreeX2,
  type EventMetaConfig,
} from "../utils/guestlistFirebase";
import { TocomoccoDoorPanel } from "./TocomoccoDoorPanel";

const TOCOMOCCO_LOGO_DATA_URI =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAKEAAACiCAYAAAApxa0YAAAAAXNSR0IArs4c6QAACjRJREFUeF7tnV+oZVUdx79rr7P3KJgpqdlYUWmU1gRBZA/WPEiWBmFlRjRzA0kmR2zmZhoWUw8lKD1kDyH50MM4EIJpaZo+pKRJSJlgoFAJITVZRH90Ku/+t5rf4dy645xz7lpn/9Ze55z73TBPs85vr/X5fe5a+99aywBw4EECCQkYSpiQPk89JEAJKUJyApQweQpYAUpIB5IToITJU8AKUEI6kJwAJUyeAlaAEtKB5AQoYfIUsAKUkA4kJ0AJk6eAFaCEdCA5AUqYPAWsACWkA8kJUMLkKWAFKCEdSE6AEiZPAStACelAcgKUMHkKWAFKSAeSE6CEyVPAClBCOpCcACVMngJWgBLSgeQEKGHyFLACvUm4HcDbswwZmUcj8C8Aj7ctymhniBM4uoQDALusxZesxTYjp+MRk8BzzmFPVeFptziru0SXcIcxOJTnOIUCxnTvuNgXl+XCiBhdwvcZg4NFMVxvhEd/BP466hF/uQA9YnQJd44k7A8/z7RO4HnncGVV4ak5FzGZhP92jmvSdfh7kcSdKCtabXKZs+YcLp3za8RkEl5Ulnhxzv9COzgS/aenGYPv5TlO8rjW/odzuKKq8MSc8k4m4Y61NbwQPVXLe4JXA/hJUeAVHhIKhT85h6uqCk/OoYiUcEE9nSThM22Lc7PxT2OPOIePz+HQTAmXTMLrqgoyVH9xIE9ojz9ExF1z1iNSwiWTcLWqcFfb4vPWYt8EEWVovnqOrhEp4ZJKKM1atRb7J4goNyufnJOhmRIusYRyZfhZaycOzfL45rI5eI5ICZdYQmmaiLhvSo8oD7RlaE75ZoUSLrmE682bdo0or/h2JxyaKeEWkVCauXfK0Cz/n+qjB0q4hSS0AK6xFqsTblb+4hz2VhV+0fMDbUq4hST0GZpFxE/3PDRTwi0ooTT5amvxBWuRTXjt1+fQTAm3qITyPuUqEXHC0Nzn94iUcItK6DM09/U9IiXc4hJK8+VmRR7hjBua+/gekRJSQsjQvMdaXD/lFV/M7xEpISX8H4Fp75pjfo9ICSnhMQQ+Zy2unfIZWIzvESkhJTyGgDzQvtJa3NDj94iUkBKOJbDZ0CxvVn6l9GaFEi6ZhLfWNR5tW5VW7RkMsHPCVIHDzuEjZYnnFc5ECRUgpggROtFJu47N6MubxxR6Q0qonZ2e4qWWUFa6WSlLPEIJe8r4HJ7mdAAPFQVO9pzyqd0ESqhNdAHj5QAeLgq8jhJunr1Ja9Fw8vvm7DYrcdbRpUBuznO8d8LNw2a/7/L/7Am70FvC324Dhq/eYh2vBPDzbXKW/x+UMBZtxh1LQCR8ihLSjpQEKGFK+jz3kAAlpAjJCVDC5ClgBSghHUhOgBImTwErQAnpQHIClDB5ClgBSkgHkhOghMlTwApQQjqQnAAlTJ4CVoAS0oHkBChh8hSwApTwZQ6cZwyusBZnK35RLPvs3d+2uLNtsZbIufONwYq12K7Yrn86h++37bBtTYd2UcIN8E4ezas4XTFRG3NzoK5xsOmSrtkyLX9QD+Q5igjtap3DSlXh0Q4Tkijhhry+yxjcGXHv5CfaFh+tqtlM6vCrT1mLGweDaHtC39M0uKauZ64hJdyA7m3G4N48h43QY8hpnmzb4basfR+XZhluyfNoEt7XNNhLCYvj8jrLRKcTANyV5zgvy6Ik7O6mwf4OyZpV3jMA3FcUkMsMmQiufXyzrnFLh8sM9oQvy4hcF16YZZBecVzCPmwtzpixp7y2qoY3JymOV8kWDtbijRNO/glrvbeV3RhCVkqQlbS67HVMCQON2J1l+Hous3LDjpeOzuPdubamsrZK2Jn9Sh+wFp+ZsFLWtAiy5O+FZYkjfqcZW4oSBsKTnlI2ow7pDWvnsFrXuCdRL+jTxO0AflwUOCWgl39ptIli19WzKKFPhsYM2Q8Whfczt9ubBvJ4RubSzvPxZmNwd557D8s3VhVuU/jDooQzWiHXVl/Oc7x/yuoELzqHm+sah9p27gVcx7DDGHxlMMC7p7RLtn/4al3jRwoCynkp4YwSrv/sgtEbltcbgxONGb45kDcJP2tbfLtpOl0rdazazD+XG7JLsgy75CYMwAnGQJ4C/t05PNi2uO1oz675yJ0SzpyqY38oy2TIUrgy5ErC0twDKzVmQxi5BZPtZGO2ixLq540RAwlQwkBgLK5PgBLqM2XEQAKUMBAYi+sToIT6TBkxkAAlDATG4voEKKE+U0YMJEAJA4GxuD4BSqjPlBEDCVDCQGAsrk+AEuozZcRAApQwEBiL6xOghPpMGTGQACUMBMbi+gQooT5TRgwkQAkDgbG4PgFKqM+UEQMJUMJAYCyuT4AS6jNlxEAClDAQWMziMsHoLGNwrjGQ6ZdvMAanHd1zWCZQyUasModFDplkJEvM/QeAzHz7vXP4nXN4pm3xh9F8kJj11I5NCbWJBsYT8WTdQJk6KtMtQyafjzuVzPT7tXN4uG3x3aZZiAlXlDBQGu3iMpPth3mOdyjvrv5s2+KiqhrO/Jv3gxImzpBIKCuBvVNZwt+2LT5QVarzg2OhooSxyAbE/c5ggA/a9Su+gB9OKfrTpsFKgmXoZqk9JZyFmvJvLs8yfGOGlb6mVeP6qsIdSst0KDf3uHCUMDZhj/hy5/t4UeDUgBWxpoX9m3N4T1kmW6Tdo8nHFKGEocQild9vLVZnWB9wXHVurWvc1GHl1EhNnBiWEvZNfML5ZN1DWR/wtR16Q1kv5o/O4eKyxAtz0i6falBCH0o9lZEVsO4tCpw5o4gyDH+oLHG4p/pqnYYSapFUinMmgOsGA3zMWu9FzqUH/EHT4Ka6ntvliKfhoYRK8miHeasx2Gct3pJlkEXPT5LXdqMeUl7bHXEO0vP9xjl8q2nwdIfNbLTrHhqPEoYS67m8rA8o/+QpomxxIYcswi4iyo4o/e+Kog+AEuozZcRAApQwEBiL6xOghPpMGTGQACUMBMbi+gQooT5TRgwkQAkDgbG4PgFKqM+UEQMJUMJAYCyuT4AS6jNlxEAClDAQGIvrE6CE+kwZMZAAJQwExuL6BCihPlNGDCRACQOBsbg+AUqoz5QRAwksrYS3Nw3KQBgsnoaAzDaUDb43HvK1+EpZ4hGFj3VlqRWJF+3YaQwOFkW0+AychgAlTMOdZ91AYKEkvGDUE+ouokEfUhOQ6Qu7yxKPLcJw/BoAh/Ic5ygvKJQ6CVv9/M85h8vKEn9WABH9mlDq+CZjcMDa4QKTPBafwGHn8LWmwbMKvaDQ6EXCxcfOFsQkQAlj0mVsLwKU0AsTC8UkQAlj0mVsLwKU0AsTC8UkQAlj0mVsLwKU0AsTC8UkQAlj0mVsLwKU0AsTC8UkQAlj0mVsLwKU0AsTC8UkQAlj0mVsLwKU0AsTC8UkQAlj0mVsLwKU0AsTC8UkQAlj0mVsLwKU0AsTC8UkQAlj0mVsLwKU0AsTC8UkQAlj0mVsLwKU0AsTC8UkQAlj0mVsLwL/BcQ8IWomoKt0AAAAAElFTkSuQmCC";

export interface ListaFreeX2SectionProps {
  standalone?: boolean;
  onOpenStudio?: () => void;
}

export const ListaFreeX2Section: React.FC<ListaFreeX2SectionProps> = ({
  standalone = false,
  onOpenStudio,
}) => {
  const [nombre, setNombre] = useState("");
  const [apellido, setApellido] = useState("");
  const [dni, setDni] = useState("");
  const [acompanante, setAcompanante] = useState("");
  const [web, setWeb] = useState("");
  const [mayor18, setMayor18] = useState(false);

  const [sending, setSending] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [statusKind, setStatusKind] = useState<"idle" | "ok" | "error">("idle");

  const [meta, setMeta] = useState<EventMetaConfig | null>(null);
  const [doorOpen, setDoorOpen] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const path = window.location.pathname.toLowerCase();
    if (params.get("view") === "puerta" || path.startsWith("/puerta")) {
      setDoorOpen(true);
    }

    let cancelled = false;
    void fetchEventMeta()
      .then((nextMeta) => {
        if (!cancelled) {
          setMeta(nextMeta);
        }
      })
      .catch(() => {
        // Leave meta null; transaction validates authoritatively server-side on submit
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const isListClosed = meta !== null && (!meta.isOpen || meta.count >= meta.cupo);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending || confirmed) return;

    const cleanDni = dni.replace(/\D/g, "");
    if (!/^[0-9]{7,9}$/.test(cleanDni)) {
      setStatusKind("error");
      setStatusMessage("Ingresá un DNI válido de 7 a 9 dígitos, sin puntos.");
      return;
    }

    if (!mayor18) {
      setStatusKind("error");
      setStatusMessage("Confirmá que los dos son mayores de 18.");
      return;
    }

    setSending(true);
    setStatusKind("idle");
    setStatusMessage("Anotando...");

    try {
      const result = await registerGuestFreeX2({
        nombre,
        apellido,
        dni: cleanDni,
        acompanante,
        mayor18,
        honeypot: web,
      });

      if (result.ok) {
        setConfirmed(true);
        setStatusKind("ok");
        setStatusMessage(
          "Estás en la lista. Llegá antes de las 20:00 y mostrá tu DNI en la puerta."
        );
        return;
      }

      setStatusKind("error");
      setStatusMessage(result.error || "No pudimos confirmar tu lugar. Probá de nuevo.");
    } catch {
      setStatusKind("error");
      setStatusMessage("No pudimos confirmar tu lugar. Probá de nuevo.");
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <section
        id="lista-free-x2"
        aria-labelledby="lista-free-x2-title"
        className={`w-full bg-black text-white ${
          standalone
            ? "min-h-screen flex flex-col justify-between px-5 py-8 sm:py-12"
            : "border-b border-[#222]"
        }`}
        style={{ fontFamily: "'DM Sans', sans-serif" }}
      >
        <div
          className={`w-full mx-auto ${
            standalone ? "max-w-[460px] my-auto" : "max-w-6xl px-5 py-6"
          }`}
        >
          <div
            className={
              standalone
                ? "flex flex-col gap-6"
                : "flex flex-col lg:flex-row lg:items-start gap-6"
            }
          >
            {/* Event Header & Rule */}
            <div
              className={
                standalone ? "w-full space-y-3" : "lg:w-[360px] shrink-0 space-y-3"
              }
            >
              <div className="flex items-center justify-between gap-3">
                <div
                  className="flex items-center gap-2 text-[22px] leading-none"
                  style={{ fontFamily: "'Bebas Neue', Impact, sans-serif", letterSpacing: "0.5px" }}
                >
                  <img src={TOCOMOCCO_LOGO_DATA_URI} alt="" className="w-7 h-auto" />
                  <span>tocomocco</span>
                </div>

                <button
                  type="button"
                  onClick={() => setDoorOpen(true)}
                  className="text-[11px] uppercase tracking-wider text-[#888] hover:text-white underline underline-offset-4 cursor-pointer"
                >
                  Control de puerta
                </button>
              </div>

              <div>
                <h2
                  id="lista-free-x2-title"
                  className="text-[40px] leading-none text-white"
                  style={{ fontFamily: "'Bebas Neue', Impact, sans-serif", letterSpacing: "0.5px" }}
                >
                  Lista <span className="text-[#e10707]">Free x2</span>
                </h2>
                <p className="text-sm text-[#e5e5e5] mt-1.5">
                  Egipcio Bar, España 1962, General Roca. Desde las 18 hs.
                </p>
              </div>

              <p className="bg-[#e10707] px-3.5 py-3 text-sm font-semibold text-white">
                Free x2 si entrás antes de las 20:00 del domingo 3 de enero, hasta agotar cupo.
                Después, $10.000. Solo mayores de 18.
              </p>
            </div>

            {/* Registration Form */}
            <form onSubmit={handleSubmit} className="flex-1 relative space-y-3">
              <div
                className={
                  standalone
                    ? "grid grid-cols-1 sm:grid-cols-2 gap-3 items-end"
                    : "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end"
                }
              >
                <label className="block text-xs text-[#ddd]">
                  <span className="block whitespace-nowrap">Nombre</span>
                  <input
                    name="nombre"
                    value={nombre}
                    onChange={(e) => setNombre(e.target.value)}
                    required
                    autoComplete="given-name"
                    maxLength={50}
                    className="block w-full mt-1 px-3 py-2.5 bg-white text-black text-sm border-0 focus-visible:outline-[3px] focus-visible:outline-[#f5acac] focus-visible:outline-offset-2"
                  />
                </label>

                <label className="block text-xs text-[#ddd]">
                  <span className="block whitespace-nowrap">Apellido</span>
                  <input
                    name="apellido"
                    value={apellido}
                    onChange={(e) => setApellido(e.target.value)}
                    required
                    autoComplete="family-name"
                    maxLength={50}
                    className="block w-full mt-1 px-3 py-2.5 bg-white text-black text-sm border-0 focus-visible:outline-[3px] focus-visible:outline-[#f5acac] focus-visible:outline-offset-2"
                  />
                </label>

                <label className="block text-xs text-[#ddd]">
                  <span className="block whitespace-nowrap">DNI (sin puntos)</span>
                  <input
                    name="dni"
                    value={dni}
                    onChange={(e) => setDni(e.target.value.replace(/\D/g, ""))}
                    required
                    inputMode="numeric"
                    pattern="[0-9]{7,9}"
                    minLength={7}
                    maxLength={9}
                    className="block w-full mt-1 px-3 py-2.5 bg-white text-black text-sm border-0 focus-visible:outline-[3px] focus-visible:outline-[#f5acac] focus-visible:outline-offset-2"
                  />
                </label>

                <label className="block text-xs text-[#ddd]">
                  <span className="block whitespace-nowrap">Acompañante</span>
                  <input
                    name="acompanante"
                    value={acompanante}
                    onChange={(e) => setAcompanante(e.target.value)}
                    required
                    placeholder="Nombre y apellido"
                    maxLength={100}
                    className="block w-full mt-1 px-3 py-2.5 bg-white text-black text-sm placeholder:text-[#777] border-0 focus-visible:outline-[3px] focus-visible:outline-[#f5acac] focus-visible:outline-offset-2"
                  />
                </label>
              </div>

              {/* Anti-bot off-screen field (not required) */}
              <label className="absolute -left-[9999px]" aria-hidden="true">
                No completar
                <input
                  name="web"
                  value={web}
                  onChange={(e) => setWeb(e.target.value)}
                  tabIndex={-1}
                  autoComplete="off"
                />
              </label>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center text-sm text-white cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={mayor18}
                    onChange={(e) => setMayor18(e.target.checked)}
                    required
                    className="mr-2 w-4 h-4"
                    style={{ accentColor: "#e10707" }}
                  />
                  Los dos somos mayores de 18
                </label>

                <button
                  type="submit"
                  disabled={sending || confirmed || isListClosed}
                  className="sm:w-auto w-full px-7 py-3 bg-[#e10707] text-white border-0 font-semibold text-sm cursor-pointer disabled:opacity-50 focus-visible:outline-[3px] focus-visible:outline-[#f5acac] focus-visible:outline-offset-2"
                >
                  {confirmed
                    ? "Anotado"
                    : isListClosed
                      ? meta?.isOpen
                        ? "Cupo agotado"
                        : "Lista cerrada"
                      : sending
                        ? "Anotando..."
                        : "Anotarme"}
                </button>
              </div>

              {statusMessage ? (
                <p
                  role="status"
                  className={`text-sm font-semibold ${
                    statusKind === "error"
                      ? "text-[#f5acac]"
                      : statusKind === "ok"
                        ? "text-white"
                        : "text-[#ccc]"
                  }`}
                >
                  {statusMessage}
                </p>
              ) : isListClosed ? (
                <p role="status" className="text-sm font-semibold text-[#f5acac]">
                  {meta?.isOpen ? "Se agotó el cupo Free x2." : "La lista está cerrada."}
                </p>
              ) : null}

              <small className="block text-xs text-[#aaa]">
                Usamos estos datos solo para el control de ingreso de este evento.
              </small>
            </form>
          </div>
        </div>

        {standalone && (
          <footer className="max-w-[460px] w-full mx-auto pt-8 mt-8 border-t border-[#1e1e1e] flex items-center justify-between text-[11px] text-[#666]">
            <span>tocomocco · General Roca</span>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setDoorOpen(true)}
                className="hover:text-white underline underline-offset-4 cursor-pointer"
              >
                Control de puerta
              </button>
              {onOpenStudio && (
                <button
                  type="button"
                  onClick={onOpenStudio}
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  DJ Studio
                </button>
              )}
            </div>
          </footer>
        )}
      </section>

      <TocomoccoDoorPanel
        isOpen={doorOpen}
        onClose={() => setDoorOpen(false)}
        onMetaUpdated={(nextMeta) => setMeta(nextMeta)}
      />
    </>
  );
};
