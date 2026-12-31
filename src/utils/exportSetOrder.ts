import type { FlowPlaylist, FlowTrack, SequenceResult } from "../types";
import { parseCamelotKey } from "./camelot";
import type { HotCue, TrackMixPoints, TrackUserMeta } from "./djStorage";

export interface SequencedEntry {
  track: FlowTrack;
  meta: {
    id: string;
    phase: string;
    note: string;
  } | null;
}

export function slugifyFilename(name: string): string {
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

function formatCueTime(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const totalFrames = Math.round(safe * 75);
  const frames = totalFrames % 75;
  const totalSecs = Math.floor(totalFrames / 75);
  const secs = totalSecs % 60;
  const mins = Math.floor(totalSecs / 60);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}:${String(frames).padStart(2, "0")}`;
}

function csvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const escaped = raw.replace(/"/g, '""');
  return `"${escaped}"`;
}

function sanitizeCueText(value: string): string {
  return value.replace(/["\r\n]+/g, " ").trim();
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
  directionPrompt?: string,
  userMeta?: Record<string, TrackUserMeta>,
  crossfadeSec = 0
): string {
  const rawTotal = entries.reduce((sum, e) => sum + (e.track.durationSec || 0), 0);
  const overlap = Math.max(0, crossfadeSec) * Math.max(0, entries.length - 1);
  const totalSec = Math.max(0, rawTotal - overlap);
  const dateStr = new Date().toISOString().slice(0, 10);
  const divider = "------------------------------------------------------------------------";

  const lines: string[] = [
    `DJ SET FINAL — ${playlist.name}`,
    divider,
    `Curator:       ${playlist.creator}`,
    `Source:        ${playlist.sourceUrl}`,
    `Tracks:        ${entries.length}`,
    `Total Runtime: ${formatCumulativeTime(totalSec)}${crossfadeSec > 0 ? ` (${crossfadeSec}s crossfade)` : ""}`,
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

    const uMeta = userMeta?.[track.id];
    const metaParts = [
      track.bpm ? `${track.bpm} BPM` : null,
      keyText,
      track.genre || null,
      track.duration || null,
      uMeta?.tags?.length ? `[${uMeta.tags.join(", ")}]` : null,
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
      lines.push(`    AI note: ${boothNote}`);
    }
    if (uMeta?.note?.trim()) {
      lines.push(`    My note: ${uMeta.note.trim()}`);
    }
    if (track.audioUrl) {
      lines.push(`    Stream: ${track.audioUrl}`);
    }
    lines.push(`    Link: ${track.flowUrl}`);
    lines.push("");

    elapsed += Math.max(0, (track.durationSec || 0) - (index < entries.length - 1 ? crossfadeSec : 0));
  });

  const filename = `${slugifyFilename(playlist.name)}-dj-set-final.txt`;
  triggerDownload(lines.join("\n"), filename, "text/plain;charset=utf-8");
  return filename;
}

export function exportSetOrderAsCsv(
  playlist: FlowPlaylist,
  entries: SequencedEntry[],
  trackNotes: Record<string, string>,
  userMeta?: Record<string, TrackUserMeta>,
  crossfadeSec = 0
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
    "Tags",
    "Duration",
    "Phase",
    "Transition Note",
    "AI Booth Note",
    "Personal Note",
    "Audio Stream URL",
    "WAV URL",
    "Flow URL",
  ];

  const rows: string[] = [headers.map(csvCell).join(",")];
  let elapsed = 0;

  entries.forEach(({ track, meta }, index) => {
    const camelot = parseCamelotKey(track.musicalKey);
    const uMeta = userMeta?.[track.id];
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
        uMeta?.tags?.join("; ") ?? "",
        track.duration,
        meta?.phase ?? "",
        meta?.note ?? "",
        trackNotes[track.id] ?? "",
        uMeta?.note ?? "",
        track.audioUrl ?? "",
        track.wavUrl ?? "",
        track.flowUrl,
      ]
        .map(csvCell)
        .join(",")
    );
    elapsed += Math.max(0, (track.durationSec || 0) - (index < entries.length - 1 ? crossfadeSec : 0));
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

export function exportSetOrderAsCue(
  playlist: FlowPlaylist,
  entries: SequencedEntry[],
  crossfadeSec = 0,
  targetMp3Filename?: string
): string {
  const mp3Name =
    targetMp3Filename || `${slugifyFilename(playlist.name)}-dj-set-final-320kbps.mp3`;
  const lines: string[] = [
    `REM GENRE "Electronic"`,
    `REM DATE "${new Date().getFullYear()}"`,
    `REM COMMENT "Generated by Flow Studio (${crossfadeSec}s crossfade)"`,
    `PERFORMER "${sanitizeCueText(playlist.creator || "Flow Studio")}"`,
    `TITLE "${sanitizeCueText(playlist.name)}"`,
    `FILE "${sanitizeCueText(mp3Name)}" MP3`,
  ];

  let elapsed = 0;
  entries.forEach(({ track }, idx) => {
    const num = String(idx + 1).padStart(2, "0");
    lines.push(`  TRACK ${num} AUDIO`);
    lines.push(`    TITLE "${sanitizeCueText(track.title)}"`);
    lines.push(`    PERFORMER "${sanitizeCueText(track.artist || playlist.creator)}"`);
    lines.push(`    INDEX 01 ${formatCueTime(elapsed)}`);
    elapsed += Math.max(0, (track.durationSec || 0) - (idx < entries.length - 1 ? crossfadeSec : 0));
  });

  const filename = `${slugifyFilename(playlist.name)}-dj-set-final.cue`;
  triggerDownload(lines.join("\r\n") + "\r\n", filename, "text/plain;charset=utf-8");
  return filename;
}

export interface LiveMixCueEntry {
  track: FlowTrack;
  deck: "A" | "B";
  startedAtSec: number;
  bpm: number;
  keyLabel?: string | null;
}

export function buildLiveMixCueString(
  entries: LiveMixCueEntry[],
  mp3Filename: string,
  mixTitle = "Flow Studio Live Mix"
): string {
  const lines: string[] = [
    `REM GENRE "Electronic"`,
    `REM DATE "${new Date().getFullYear()}"`,
    `REM COMMENT "Recorded live in Flow Studio"`,
    `PERFORMER "Flow Studio"`,
    `TITLE "${sanitizeCueText(mixTitle)}"`,
    `FILE "${sanitizeCueText(mp3Filename)}" MP3`,
  ];

  const sorted = [...entries].sort((a, b) => a.startedAtSec - b.startedAtSec);
  sorted.forEach((entry, idx) => {
    const num = String(idx + 1).padStart(2, "0");
    lines.push(`  TRACK ${num} AUDIO`);
    lines.push(`    TITLE "${sanitizeCueText(entry.track.title)}"`);
    lines.push(`    PERFORMER "${sanitizeCueText(entry.track.artist || "Flow Studio")}"`);
    lines.push(`    REM DECK "${entry.deck}"`);
    lines.push(`    REM BPM "${entry.bpm.toFixed(1)}"`);
    if (entry.keyLabel) {
      lines.push(`    REM KEY "${sanitizeCueText(entry.keyLabel)}"`);
    }
    lines.push(`    INDEX 01 ${formatCueTime(entry.startedAtSec)}`);
  });

  return lines.join("\r\n") + "\r\n";
}

export function downloadTextFile(content: string, filename: string): void {
  triggerDownload(content, filename, "text/plain;charset=utf-8");
}

function escapeXml(raw: string | number | null | undefined): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildRekordboxXmlString(
  playlist: FlowPlaylist,
  entries: SequencedEntry[],
  hotCuesMap: Record<string, HotCue[]> = {},
  mixPointsMap: Record<string, TrackMixPoints> = {}
): { xml: string; filename: string } {
  const collectionXml = entries
    .map(({ track }, idx) => {
      const trackId = idx + 1;
      const camelot = parseCamelotKey(track.musicalKey);
      const tonality = camelot?.code || track.musicalKey || "";
      const bpm = track.bpm ?? 126;
      const totalSec = Math.max(0, Math.round(track.durationSec || 0));
      const cues = hotCuesMap[track.id] ?? [];
      const mixPts = mixPointsMap[track.id];
      const marks: string[] = cues.map(
        (c) =>
          `      <POSITION_MARK Name="Cue ${c.slot}" Type="0" Start="${c.timeSec.toFixed(3)}" Num="${c.slot - 1}" />`
      );
      if (mixPts && typeof mixPts.mixInSec === "number" && mixPts.mixInSec >= 0) {
        marks.push(
          `      <POSITION_MARK Name="MIX IN" Type="0" Start="${mixPts.mixInSec.toFixed(3)}" Num="-1" />`
        );
      }
      if (mixPts && typeof mixPts.mixOutSec === "number" && mixPts.mixOutSec > 0) {
        marks.push(
          `      <POSITION_MARK Name="MIX OUT" Type="0" Start="${mixPts.mixOutSec.toFixed(3)}" Num="-1" />`
        );
      }
      const cueXml = marks.join("\n");
      const tempoXml = `      <TEMPO Inizio="0.000" Bpm="${bpm.toFixed(2)}" Metro="4/4" Battito="1" />`;

      return [
        `    <TRACK TrackID="${trackId}" Name="${escapeXml(track.title)}" Artist="${escapeXml(track.artist || playlist.creator)}" Genre="${escapeXml(track.genre)}" TotalTime="${totalSec}" AverageBpm="${bpm.toFixed(2)}" Tonality="${escapeXml(tonality)}" Location="${escapeXml(track.audioUrl || track.flowUrl)}">`,
        tempoXml,
        cueXml,
        `    </TRACK>`,
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  const playlistTracksXml = entries
    .map((_, idx) => `        <TRACK Key="${idx + 1}" />`)
    .join("\n");

  const xml = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<DJ_PLAYLISTS Version="1.0.0">`,
    `  <PRODUCT Name="Flow Studio" Version="1.0.0" Company="Flow Music Studio" />`,
    `  <COLLECTION Entries="${entries.length}">`,
    collectionXml,
    `  </COLLECTION>`,
    `  <PLAYLISTS>`,
    `    <NODE Type="0" Name="ROOT" Count="1">`,
    `      <NODE Name="${escapeXml(playlist.name)}" Type="1" KeyType="0" Entries="${entries.length}">`,
    playlistTracksXml,
    `      </NODE>`,
    `    </NODE>`,
    `  </PLAYLISTS>`,
    `</DJ_PLAYLISTS>`,
  ].join("\n");

  return { xml, filename: `${slugifyFilename(playlist.name)}-rekordbox.xml` };
}

export function exportSetOrderAsRekordboxXml(
  playlist: FlowPlaylist,
  entries: SequencedEntry[],
  hotCuesMap: Record<string, HotCue[]> = {},
  mixPointsMap: Record<string, TrackMixPoints> = {}
): string {
  const { xml, filename } = buildRekordboxXmlString(playlist, entries, hotCuesMap, mixPointsMap);
  triggerDownload(xml, filename, "application/xml;charset=utf-8");
  return filename;
}
