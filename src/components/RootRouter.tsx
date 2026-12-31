import React, { Component, useEffect, useState } from "react";
import App from "../App";
import { I18nProvider } from "../utils/i18n";
import { ListaFreeX2Section } from "./ListaFreeX2Section";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class RootErrorBoundary extends Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || "Ocurrió un error inesperado.",
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="min-h-screen bg-black text-white flex items-center justify-center p-6"
          style={{ fontFamily: "'DM Sans', sans-serif" }}
        >
          <div className="max-w-[440px] w-full border border-[#333] p-6 space-y-4">
            <h2
              className="text-2xl text-[#e10707]"
              style={{ fontFamily: "'Bebas Neue', Impact, sans-serif" }}
            >
              Algo salió mal
            </h2>
            <p className="text-sm text-[#ccc]">
              Recargá la página para volver a intentar.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full py-3 bg-[#e10707] text-white font-semibold cursor-pointer"
            >
              Recargar
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

type AppRoute = "guestlist" | "studio";

function resolveRoute(): AppRoute {
  if (typeof window === "undefined") return "guestlist";
  const path = window.location.pathname.toLowerCase();
  const hash = window.location.hash.toLowerCase();
  const params = new URLSearchParams(window.location.search);
  if (
    path.startsWith("/studio") ||
    path.startsWith("/dj") ||
    hash.startsWith("#/studio") ||
    hash.startsWith("#/dj") ||
    params.get("view") === "studio" ||
    params.get("view") === "dj"
  ) {
    return "studio";
  }
  return "guestlist";
}

export const RootRouter: React.FC = () => {
  const [route, setRoute] = useState<AppRoute>(() => resolveRoute());

  useEffect(() => {
    const sync = () => setRoute(resolveRoute());
    window.addEventListener("popstate", sync);
    window.addEventListener("hashchange", sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener("hashchange", sync);
    };
  }, []);

  const navigate = (next: AppRoute) => {
    const targetPath = next === "studio" ? "/studio" : "/";
    if (window.location.pathname !== targetPath || window.location.search) {
      window.history.pushState({}, "", targetPath);
    }
    setRoute(next);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  return (
    <RootErrorBoundary>
      <I18nProvider>
        {route === "studio" ? (
          <div className="min-h-screen bg-[#0a0a0c]">
            <div
              className="w-full bg-black border-b border-white/10 px-4 py-1.5 flex items-center justify-between text-[11px] text-zinc-400"
              style={{ fontFamily: "'DM Sans', sans-serif" }}
            >
              <button
                type="button"
                onClick={() => navigate("guestlist")}
                className="hover:text-white transition-colors cursor-pointer"
              >
                ← Lista Free x2 (página del evento)
              </button>
              <span className="text-zinc-600 hidden sm:inline">
                tocomocco · Flow Studio
              </span>
            </div>
            <App />
          </div>
        ) : (
          <ListaFreeX2Section
            standalone
            onOpenStudio={() => navigate("studio")}
          />
        )}
      </I18nProvider>
    </RootErrorBoundary>
  );
};
