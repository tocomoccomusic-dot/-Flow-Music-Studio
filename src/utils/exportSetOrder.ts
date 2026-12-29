import type { FlowPlaylist, FlowTrack, SequenceResult } from "../types";
import { parseCamelotKey } from "./camelot";

export interface SequencedEntry {
  track: FlowTrack;
  meta: {
    id: string;
    phase: string;
    note: string;
  } | null;
}

function slugifyFilename(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "flow-set-order";
}

function formatCumulativeTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${hours}:${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  }
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

function csvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const escaped = raw.replace(/"/g, '""');
  return `"${escaped}"`;
}

function triggerDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportSetOrderAsText(
  playlist: FlowPlaylist,
  entries: SequencedEntry[],
  sequenceResult: SequenceResult | null,
  trackNotes: Record<string, string>,
  directionPrompt?: string
): string {
  const totalSec = entries.reduce((sum, e) => sum + (e.track.durationSec || 0), 0);
  const dateStr = new Date().toISOString().slice(0, 10);
  const divider = "------------------------------------------------------------------------";

  const lines: string[] = [
    `DJ SET FINAL — ${playlist.name}`,
    divider,
    `Curator:       ${playlist.creator}`,
    `Source:        ${playlist.sourceUrl}`,
    `Tracks:        ${entries.length}`,
    `Total Runtime: ${formatCumulativeTime(totalSec)}`,
    `Exported:      ${dateStr}`,
  ];

  if (playlist.avgBpm) {
    lines.push(`Average Tempo: ${playlist.avgBpm} BPM`);
  }

  if (directionPrompt?.trim()) {
    lines.push("", "SET DIRECTION", directionPrompt.trim());
  }

  if (sequenceResult?.arcSummary?.trim()) {
    lines.push("", "ENERGY ARC", sequenceResult.arcSummary.trim());
  }

  lines.push("", "RUNNING ORDER", divider);

  let elapsed = 0;
  entries.forEach(({ track, meta }, index) => {
    const pos = String(index + 1).padStart(2, "0");
    const startAt = formatCumulativeTime(elapsed);
    const camelot = parseCamelotKey(track.musicalKey);
    const keyText = track.musicalKey
      ? camelot
        ? `${track.musicalKey} (${camelot.code})`
        : track.musicalKey
      : null;

    const metaParts = [
      track.bpm ? `${track.bpm} BPM` : null,
      keyText,
      track.genre || null,
      track.duration || null,
    ].filter(Boolean);

    lines.push(
      `${pos}. [${startAt}] ${track.title}${meta?.phase ? ` — ${meta.phase}` : ""}`
    );
    if (metaParts.length > 0) {
      lines.push(`    ${metaParts.join(" · ")}`);
    }
    if (meta?.note) {
      lines.push(`    Transition: ${meta.note}`);
    }
    const boothNote = trackNotes[track.id];
    if (boothNote) {
      lines.push(`    Booth note: ${boothNote}`);
    }
    if (track.audioUrl) {
      lines.push(`    Stream: ${track.audioUrl}`);
    }
    lines.push(`    Link: ${track.flowUrl}`);
    lines.push("");

    elapsed += track.durationSec || 0;
  });

  const filename = `${slugifyFilename(playlist.name)}-dj-set-final.txt`;
  triggerDownload(lines.join("\n"), filename, "text/plain;charset=utf-8");
  return filename;
}

export function exportSetOrderAsCsv(
  playlist: FlowPlaylist,
  entries: SequencedEntry[],
  trackNotes: Record<string, string>
): string {
  const headers = [
    "Position",
    "Start Time",
    "Title",
    "Artist",
    "BPM",
    "Key",
    "Camelot",
    "Style",
    "Duration",
    "Phase",
    "Transition Note",
    "Booth Note",
    "Audio Stream URL",
    "WAV URL",
    "Flow URL",
  ];

  const rows: string[] = [headers.map(csvCell).join(",")];
  let elapsed = 0;

  entries.forEach(({ track, meta }, index) => {
    const camelot = parseCamelotKey(track.musicalKey);
    rows.push(
      [
        index + 1,
        formatCumulativeTime(elapsed),
        track.title,
        track.artist,
        track.bpm ?? "",
        track.musicalKey ?? "",
        camelot?.code ?? "",
        track.genre,
        track.duration,
        meta?.phase ?? "",
        meta?.note ?? "",
        trackNotes[track.id] ?? "",
        track.audioUrl ?? "",
        track.wavUrl ?? "",
        track.flowUrl,
      ]
        .map(csvCell)
        .join(",")
    );
    elapsed += track.durationSec || 0;
  });

  // Prefix UTF-8 BOM so Excel preserves em-dashes and accented characters cleanly.
  const filename = `${slugifyFilename(playlist.name)}-dj-set-final.csv`;
  triggerDownload("\uFEFF" + rows.join("\r\n"), filename, "text/csv;charset=utf-8");
  return filename;
}

export function exportSetOrderAsM3u(
  playlist: FlowPlaylist,
  entries: SequencedEntry[]
): string {
  const lines: string[] = [
    "#EXTM3U",
    `#PLAYLIST:${playlist.name}`,
  ];

  entries.forEach(({ track }) => {
    if (!track.audioUrl) return;
    const secs = Math.max(0, Math.round(track.durationSec || 0));
    lines.push(`#EXTINF:${secs},${track.artist} - ${track.title}`);
    lines.push(track.audioUrl);
  });

  const filename = `${slugifyFilename(playlist.name)}-dj-set-final.m3u`;
  triggerDownload(lines.join("\n"), filename, "audio/x-mpegurl;charset=utf-8");
  return filename;
}
