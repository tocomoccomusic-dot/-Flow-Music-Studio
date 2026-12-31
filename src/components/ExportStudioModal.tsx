import { useState } from "react";
import { Download, Loader2, X } from "lucide-react";
import type { FlowPlaylist, FlowTrack } from "../types";
import { slugifyFilename } from "../utils/exportSetOrder";

export interface Mp3ExportOptions {
  mixMode: "pro" | "simple";
  transitionBeats: 16 | 32;
  timeStretchBpm: boolean;
  crossfadeSec: number;
  normalizeLufs: boolean;
  embedCover: boolean;
  alsoDownloadCue: boolean;
  autoSaveToDrive: boolean;
}

const AUTO_SAVE_DRIVE_KEY = "flow_studio_mp3_autosave_drive_v1";

function loadAutoSaveDriveDefault(): boolean {
  try {
    return localStorage.getItem(AUTO_SAVE_DRIVE_KEY) === "1";
  } catch {
    return false;
  }
}

interface ExportStudioModalProps {
  playlist: FlowPlaylist;
  tracks: FlowTrack[];
  defaultCrossfadeSec?: number;
  isDriveConnected?: boolean;
  onClose: () => void;
  onStartExport: (options: Mp3ExportOptions) => void;
}

export function ExportStudioModal({
  playlist,
  tracks,
  defaultCrossfadeSec = 4,
  isDriveConnected = false,
  onClose,
  onStartExport,
}: ExportStudioModalProps) {
  const [mixMode, setMixMode] = useState<"pro" | "simple">("pro");
  const [transitionBeats, setTransitionBeats] = useState<16 | 32>(16);
  const [timeStretchBpm, setTimeStretchBpm] = useState(true);
  const [crossfadeSec, setCrossfadeSec] = useState(defaultCrossfadeSec);
  const [normalizeLufs, setNormalizeLufs] = useState(true);
  const [embedCover, setEmbedCover] = useState(true);
  const [alsoDownloadCue, setAlsoDownloadCue] = useState(true);
  const [autoSaveToDrive, setAutoSaveToDrive] = useState<boolean>(() => loadAutoSaveDriveDefault());

  const handleToggleAutoSaveDrive = (checked: boolean) => {
    setAutoSaveToDrive(checked);
    try {
      localStorage.setItem(AUTO_SAVE_DRIVE_KEY, checked ? "1" : "0");
    } catch {
      // Ignore storage errors
    }
  };

  const playableCount = tracks.filter((t) => Boolean(t.audioUrl)).length;
  const avgBpm = playlist.avgBpm || 126;
  const estOverlapSec =
    mixMode === "pro" ? transitionBeats * (60 / avgBpm) : crossfadeSec;
  const rawDuration = tracks.reduce((sum, t) => sum + (t.durationSec || 0), 0);
  const estDuration = Math.max(
    0,
    rawDuration - estOverlapSec * Math.max(0, playableCount - 1)
  );
  const estMb = Math.max(0.5, (estDuration * 320_000) / 8 / (1024 * 1024));
  const estMin = Math.floor(estDuration / 60);
  const estSec = Math.floor(estDuration % 60);
  const mp3Filename = `${slugifyFilename(playlist.name)}-dj-set-final-320kbps.mp3`;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-white/10 bg-[#131317] p-6 space-y-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">
              Export MP3 320 kbps Master
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5 truncate max-w-sm">
              {playlist.name} · {playableCount} cuts · ~{estMin}:
              {String(estSec).padStart(2, "0")} ({estMb.toFixed(1)} MB)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export studio"
            className="p-1 text-zinc-500 hover:text-zinc-200 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mix Engine Mode Selector */}
        <div className="grid grid-cols-2 gap-2 p-1 rounded-lg border border-white/10 bg-[#0b0b0d]">
          <button
            type="button"
            onClick={() => setMixMode("pro")}
            className={`py-2 px-3 rounded-md text-xs font-medium transition-colors text-left ${
              mixMode === "pro"
                ? "bg-amber-500 text-zinc-950 font-semibold"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <div>Pro Club Auto-Mix</div>
            <div
              className={`text-[10px] ${
                mixMode === "pro" ? "text-zinc-900/80" : "text-zinc-500"
              }`}
            >
              Beatmatch, Mix-In/Out &amp; Bass Swap
            </div>
          </button>
          <button
            type="button"
            onClick={() => setMixMode("simple")}
            className={`py-2 px-3 rounded-md text-xs font-medium transition-colors text-left ${
              mixMode === "simple"
                ? "bg-zinc-100 text-zinc-950 font-semibold"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <div>Simple Crossfade</div>
            <div
              className={`text-[10px] ${
                mixMode === "simple" ? "text-zinc-700" : "text-zinc-500"
              }`}
            >
              Fixed fade or gapless back-to-back
            </div>
          </button>
        </div>

        {mixMode === "pro" ? (
          <div className="space-y-3.5 rounded-lg border border-white/[0.08] bg-[#0b0b0d] p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-zinc-200">
                  Beat-locked phrase length
                </div>
                <div className="text-[11px] text-zinc-500">
                  Aligns outgoing groove with incoming bar downbeat &amp; swaps bass at 220 Hz.
                </div>
              </div>
              <div className="inline-flex rounded-md border border-white/10 bg-[#131317] p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setTransitionBeats(16)}
                  className={`px-2.5 py-1 text-[11px] font-mono rounded transition-colors ${
                    transitionBeats === 16
                      ? "bg-amber-500 text-zinc-950 font-semibold"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  16 beats
                </button>
                <button
                  type="button"
                  onClick={() => setTransitionBeats(32)}
                  className={`px-2.5 py-1 text-[11px] font-mono rounded transition-colors ${
                    transitionBeats === 32
                      ? "bg-amber-500 text-zinc-950 font-semibold"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  32 beats
                </button>
              </div>
            </div>

            <label className="flex items-start gap-3 cursor-pointer pt-2 border-t border-white/[0.06]">
              <input
                type="checkbox"
                checked={timeStretchBpm}
                onChange={(e) => setTimeStretchBpm(e.target.checked)}
                className="mt-0.5 accent-amber-500"
              />
              <div>
                <div className="text-xs font-medium text-zinc-200">
                  Time-stretch BPM lock (pitch preserved)
                </div>
                <div className="text-[11px] text-zinc-500">
                  Analyzes real BPM and locks tracks to the set tempo via Rubberband without changing key.
                </div>
              </div>
            </label>
          </div>
        ) : (
          <div className="space-y-2 rounded-lg border border-white/[0.08] bg-[#0b0b0d] p-4">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-zinc-200">Crossfade duration</span>
              <span className="font-mono text-amber-400 tabular-nums">
                {crossfadeSec === 0 ? "0s (Gapless)" : `${crossfadeSec}s`}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={12}
              step={1}
              value={crossfadeSec}
              onChange={(e) => setCrossfadeSec(Number(e.target.value))}
              className="studio-slider amber w-full"
            />
            <div className="flex justify-between text-[10px] font-mono text-zinc-500">
              <span>Gapless</span>
              <span>4s Club</span>
              <span>8s Smooth</span>
              <span>12s Long</span>
            </div>
          </div>
        )}

        {/* Mastering & Metadata Options */}
        <div className="space-y-3">
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={normalizeLufs}
              onChange={(e) => setNormalizeLufs(e.target.checked)}
              className="mt-0.5 accent-amber-500"
            />
            <div>
              <div className="text-xs font-medium text-zinc-200">
                Normalize loudness (-14 LUFS)
              </div>
              <div className="text-[11px] text-zinc-500">
                Levels each track before mixing so volume stays balanced across the entire set.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={embedCover}
              onChange={(e) => setEmbedCover(e.target.checked)}
              className="mt-0.5 accent-amber-500"
            />
            <div>
              <div className="text-xs font-medium text-zinc-200">
                Embed cover artwork (ID3v2)
              </div>
              <div className="text-[11px] text-zinc-500">
                Attaches playlist artwork directly inside the MP3 file tags.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={alsoDownloadCue}
              onChange={(e) => setAlsoDownloadCue(e.target.checked)}
              className="mt-0.5 accent-amber-500"
            />
            <div>
              <div className="text-xs font-medium text-zinc-200">
                Also download exact Cue Sheet (.cue)
              </div>
              <div className="text-[11px] text-zinc-500">
                Generated from the exact analyzed transition timestamps for {mp3Filename}.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-3 cursor-pointer pt-2 border-t border-white/[0.06]">
            <input
              type="checkbox"
              checked={autoSaveToDrive}
              onChange={(e) => handleToggleAutoSaveDrive(e.target.checked)}
              className="mt-0.5 accent-emerald-500"
            />
            <div>
              <div className="text-xs font-medium text-zinc-200">
                Auto-save finished MP3 to Google Drive
              </div>
              <div className="text-[11px] text-zinc-500">
                {isDriveConnected
                  ? "Uploads automatically to Flow Studio in your Google Drive when encoding completes."
                  : "Sign in to Google Drive first to enable automatic cloud backups (setting remembered)."}
              </div>
            </div>
          </label>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.08]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-zinc-400 hover:text-zinc-200 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={playableCount === 0}
            onClick={() =>
              onStartExport({
                mixMode,
                transitionBeats,
                timeStretchBpm,
                crossfadeSec,
                normalizeLufs,
                embedCover,
                alsoDownloadCue,
                autoSaveToDrive,
              })
            }
            className="px-5 py-2 rounded-lg bg-amber-500 text-zinc-950 text-xs font-semibold hover:bg-amber-400 transition-colors disabled:opacity-40 flex items-center gap-1.5"
          >
            {playableCount === 0 ? (
              <Loader2 className="w-3.5 h-3.5" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            Start MP3 Export
          </button>
        </div>
      </div>
    </div>
  );
}
