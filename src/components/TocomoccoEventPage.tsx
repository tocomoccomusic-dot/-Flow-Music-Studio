import React, { useEffect, useState } from "react";
import {
  fetchEventMeta,
  registerGuestFreeX2,
  type EventMetaConfig,
} from "../utils/guestlistFirebase";
import { TocomoccoDoorPanel } from "./TocomoccoDoorPanel";

const TOCOMOCCO_LOGO_DATA_URI =
  "data:image/png;base64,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";

interface TocomoccoEventPageProps {
  onOpenStudio: () => void;
}

export const TocomoccoEventPage: React.FC<TocomoccoEventPageProps> = ({
  onOpenStudio,
}) => {
  const [nombre, setNombre] = useState("");
  const [apellido, setApellido] = useState("");
  const [dni, setDni] = useState("");
  const [acompanante, setAcompanante] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [mayor18, setMayor18] = useState(false);

  const [eventMeta, setEventMeta] = useState<EventMetaConfig | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");

  const [doorOpen, setDoorOpen] = useState(() => {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("view") === "puerta";
  });

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const meta = await fetchEventMeta();
        if (!active) return;
        setEventMeta(meta);
        if (!meta.isOpen) {
          setStatusMessage("La lista está cerrada.");
        } else if (meta.count >= meta.cupo) {
          setStatusMessage("Se agotó el cupo Free x2.");
        }
      } catch {
        // Default open fallback if network hasn't initialized meta doc yet
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const listClosed =
    eventMeta !== null && (!eventMeta.isOpen || eventMeta.count >= eventMeta.cupo);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (listClosed || confirmed || submitting) return;

    setSubmitting(true);
    setStatusMessage("Anotando...");

    try {
      const result = await registerGuestFreeX2({
        nombre,
        apellido,
        dni,
        acompanante,
        mayor18,
        honeypot,
      });

      if (result.ok) {
        setConfirmed(true);
        setStatusMessage(
          "Estás en la lista. Llegá antes de las 20:00 y mostrá tu DNI en la puerta."
        );
        return;
      }

      setStatusMessage(result.error);
    } catch {
      setStatusMessage(
        "No pudimos confirmar tu lugar. Revisá la conexión y probá de nuevo."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const resetForAnotherPerson = () => {
    setNombre("");
    setApellido("");
    setDni("");
    setAcompanante("");
    setMayor18(false);
    setConfirmed(false);
    setStatusMessage("");
  };

  return (
    <div
      className="min-h-screen bg-[#000000] text-[#ffffff]"
      style={{ fontFamily: "'DM Sans', sans-serif", fontSize: "16px", lineHeight: 1.5 }}
    >
      <main className="max-w-[460px] mx-auto px-[20px] pt-[24px] pb-[48px]">
        <div
          className="flex items-center gap-[10px] text-[28px]"
          style={{
            fontFamily: "'Bebas Neue', Impact, sans-serif",
            fontWeight: 400,
            letterSpacing: "0.5px",
            lineHeight: 1,
          }}
        >
          <img src={TOCOMOCCO_LOGO_DATA_URI} alt="" className="w-[36px] h-auto" />
          <span>tocomocco</span>
        </div>

        <h1
          className="mt-[32px] mb-[8px]"
          style={{
            fontFamily: "'Bebas Neue', Impact, sans-serif",
            fontWeight: 400,
            letterSpacing: "0.5px",
            lineHeight: 1,
            fontSize: "clamp(56px, 17vw, 82px)",
          }}
        >
          Domingo{" "}
          <b className="block text-[#e10707] font-normal">3 de enero</b>
        </h1>

        <p>Desde las 18 hs en Egipcio Bar, España 1962, General Roca.</p>

        <p className="bg-[#e10707] p-[16px] my-[24px] font-semibold text-white">
          Free x2 si entrás antes de las 20:00, hasta agotar cupo. Después, $10.000. Solo
          mayores de 18.
        </p>

        <dl>
          <div className="flex justify-between gap-[12px] py-[8px] border-b border-[#333]">
            <dt className="text-[#f5acac]">Warmup</dt>
            <dd>Mixter Byot</dd>
          </div>
          <div className="flex justify-between gap-[12px] py-[8px] border-b border-[#333]">
            <dt className="text-[#f5acac]">Main</dt>
            <dd>Animalia</dd>
          </div>
          <div className="flex justify-between gap-[12px] py-[8px] border-b border-[#333]">
            <dt className="text-[#f5acac]">Closing</dt>
            <dd>Jonathan Ledantes</dd>
          </div>
        </dl>

        <h2
          className="text-[30px] mt-[40px] mb-[12px]"
          style={{
            fontFamily: "'Bebas Neue', Impact, sans-serif",
            fontWeight: 400,
            letterSpacing: "0.5px",
            lineHeight: 1,
          }}
        >
          Anotate Free x2
        </h2>

        <form onSubmit={handleSubmit} className="relative">
          <label className="block mb-[12px]">
            Nombre
            <input
              name="nombre"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              required
              autoComplete="given-name"
              maxLength={50}
              className="block w-full mt-[4px] p-[13px] bg-white text-black border-0 focus-visible:outline-[3px] focus-visible:outline-[#f5acac] focus-visible:outline-offset-2"
            />
          </label>

          <label className="block mb-[12px]">
            Apellido
            <input
              name="apellido"
              value={apellido}
              onChange={(e) => setApellido(e.target.value)}
              required
              autoComplete="family-name"
              maxLength={50}
              className="block w-full mt-[4px] p-[13px] bg-white text-black border-0 focus-visible:outline-[3px] focus-visible:outline-[#f5acac] focus-visible:outline-offset-2"
            />
          </label>

          <label className="block mb-[12px]">
            DNI (sin puntos)
            <input
              name="dni"
              value={dni}
              onChange={(e) => setDni(e.target.value.replace(/\D/g, ""))}
              required
              inputMode="numeric"
              pattern="[0-9]{7,9}"
              maxLength={9}
              className="block w-full mt-[4px] p-[13px] bg-white text-black border-0 focus-visible:outline-[3px] focus-visible:outline-[#f5acac] focus-visible:outline-offset-2"
            />
          </label>

          <label className="block mb-[12px]">
            Nombre y apellido de tu acompañante
            <input
              name="acompanante"
              value={acompanante}
              onChange={(e) => setAcompanante(e.target.value)}
              required
              maxLength={100}
              className="block w-full mt-[4px] p-[13px] bg-white text-black border-0 focus-visible:outline-[3px] focus-visible:outline-[#f5acac] focus-visible:outline-offset-2"
            />
          </label>

          <label className="absolute -left-[9999px]">
            No completar
            <input
              name="web"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
              tabIndex={-1}
              autoComplete="off"
            />
          </label>

          <label className="block mb-[12px] cursor-pointer">
            <input
              type="checkbox"
              checked={mayor18}
              onChange={(e) => setMayor18(e.target.checked)}
              required
              className="mr-[8px]"
              style={{ accentColor: "#e10707" }}
            />
            Los dos somos mayores de 18
          </label>

          <button
            type="submit"
            disabled={listClosed || submitting || confirmed}
            className="w-full p-[16px] bg-[#e10707] text-white border-0 font-semibold text-[17px] cursor-pointer disabled:opacity-50 focus-visible:outline-[3px] focus-visible:outline-[#f5acac] focus-visible:outline-offset-2"
          >
            {confirmed ? "Anotado" : "Anotarme"}
          </button>

          {statusMessage && (
            <p id="estado" role="status" className="mt-[14px] font-semibold">
              {statusMessage}
            </p>
          )}

          {confirmed && (
            <button
              type="button"
              onClick={resetForAnotherPerson}
              className="mt-[10px] w-auto p-0 bg-transparent border-0 text-[13px] text-[#f5acac] underline cursor-pointer"
            >
              Anotar a otra persona
            </button>
          )}

          <small className="block text-[#aaa] mt-[12px] text-[13.33px]">
            Usamos estos datos solo para el control de ingreso de este evento.
          </small>
        </form>

        <h2
          className="text-[30px] mt-[40px] mb-[12px]"
          style={{
            fontFamily: "'Bebas Neue', Impact, sans-serif",
            fontWeight: 400,
            letterSpacing: "0.5px",
            lineHeight: 1,
          }}
        >
          Barra tocomocco
        </h2>

        <dl>
          <div className="flex justify-between gap-[12px] py-[8px] border-b border-[#333]">
            <dt className="text-[#f5acac]">Fernet 750 cc</dt>
            <dd>$10.000</dd>
          </div>
          <div className="flex justify-between gap-[12px] py-[8px] border-b border-[#333]">
            <dt className="text-[#f5acac]">Gin tonic</dt>
            <dd>$10.000</dd>
          </div>
          <div className="flex justify-between gap-[12px] py-[8px] border-b border-[#333]">
            <dt className="text-[#f5acac]">Campari tonic u orange</dt>
            <dd>$10.000</dd>
          </div>
          <div className="flex justify-between gap-[12px] py-[8px] border-b border-[#333]">
            <dt className="text-[#f5acac]">Negroni</dt>
            <dd>$10.000</dd>
          </div>
          <div className="flex justify-between gap-[12px] py-[8px] border-b border-[#333]">
            <dt className="text-[#f5acac]">2 tragos a elección</dt>
            <dd>$18.000</dd>
          </div>
        </dl>

        <small className="block text-[#aaa] mt-[12px] text-[13.33px]">
          Se paga en la barra. Consultas:{" "}
          <a
            href="https://www.instagram.com/tocomocco.app/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#f5acac] underline"
          >
            @tocomocco.app
          </a>
        </small>

        <div className="mt-[32px] pt-[14px] border-t border-[#222] flex items-center justify-between text-[13px] text-[#777]">
          <button
            type="button"
            onClick={() => setDoorOpen(true)}
            className="bg-transparent border-0 p-0 text-[#777] hover:text-[#f5acac] cursor-pointer"
          >
            Control de puerta
          </button>
          <button
            type="button"
            onClick={onOpenStudio}
            className="bg-transparent border-0 p-0 text-[#777] hover:text-white cursor-pointer"
          >
            Flow Studio
          </button>
        </div>
      </main>

      <TocomoccoDoorPanel
        isOpen={doorOpen}
        onClose={() => setDoorOpen(false)}
        onMetaUpdated={(nextMeta) => {
          setEventMeta(nextMeta);
          if (!nextMeta.isOpen && !confirmed) {
            setStatusMessage("La lista está cerrada.");
          } else if (nextMeta.count >= nextMeta.cupo && !confirmed) {
            setStatusMessage("Se agotó el cupo Free x2.");
          } else if (
            nextMeta.isOpen &&
            nextMeta.count < nextMeta.cupo &&
            (statusMessage === "Se agotó el cupo Free x2." || statusMessage === "La lista está cerrada.")
          ) {
            setStatusMessage("");
          }
        }}
      />
    </div>
  );
};
