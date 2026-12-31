import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import {
  buildCueSheetForJob,
  getMp3Job,
  startMp3ExportJob,
  transcodeRecordingToMp3,
} from "./serverMp3Export.ts";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const FLOW_HEADERS: Record<string, string> = {
  Origin: "https://www.flowmusic.app",
  Referer: "https://www.flowmusic.app/",
  "User-Agent": "Mozilla/5.0 (compatible; FlowMusicStudio/1.0)",
  "Content-Type": "application/json",
};

const UUID_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

interface CachedPlaylist {
  data: NormalizedPlaylist;
  fetchedAt: number;
}

interface NormalizedTrack {
  id: string;
  orderNumber: number | null;
  title: string;
  artist: string;
  durationSec: number;
  duration: string;
  bpm: number | null;
  musicalKey: string | null;
  genre: string;
  description: string;
  soundPrompt: string | null;
  audioUrl: string | null;
  wavUrl: string | null;
  imageUrl: string | null;
  playCount: number;
  favoriteCount: number;
  createdAt: string | null;
  opType: string | null;
  flowUrl: string;
  hasVocals: boolean;
}

interface NormalizedPlaylist {
  id: string;
  name: string;
  description: string;
  creator: string;
  privacy: string;
  createdAt: string | null;
  numSongs: number;
  totalDurationSec: number;
  avgBpm: number | null;
  previewImageUrls: string[];
  sourceUrl: string;
  tracks: NormalizedTrack[];
}

const playlistCache = new Map<string, CachedPlaylist>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

function extractPlaylistId(input: string): string | null {
  const match = input.trim().match(UUID_REGEX);
  return match ? match[0].toLowerCase() : null;
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function extractOrderNumber(title: string): number | null {
  const match = title.trim().match(/^(\d{1,3})\s*[—–\-.\)]/);
  if (!match) return null;
  const num = Number.parseInt(match[1], 10);
  return Number.isFinite(num) ? num : null;
}

function extractBpm(...texts: Array<string | null | undefined>): number | null {
  for (const t of texts) {
    if (!t) continue;
    const match = t.match(/\b(7\d|8\d|9\d|1\d\d|200)\s*BPM\b/i);
    if (match) {
      const bpm = Number.parseInt(match[1], 10);
      if (bpm >= 60 && bpm <= 210) return bpm;
    }
  }
  return null;
}

function extractKey(...texts: Array<string | null | undefined>): string | null {
  for (const t of texts) {
    if (!t) continue;
    const match = t.match(/\b([A-G](?:#|b)?)\s*(minor|major|min|maj|m)\b/i);
    if (match) {
      const root = match[1].toUpperCase();
      const modeRaw = match[2].toLowerCase();
      const isMinor = modeRaw === "minor" || modeRaw === "min" || modeRaw === "m";
      return `${root} ${isMinor ? "Minor" : "Major"}`;
    }
  }
  return null;
}

async function fetchCreatorUsername(playlistId: string): Promise<string> {
  try {
    const res = await fetch(`https://www.flowmusic.app/playlist/${playlistId}`, {
      headers: { "User-Agent": FLOW_HEADERS["User-Agent"] },
    });
    if (!res.ok) return "Flow Music Creator";
    const html = await res.text();
    const metaMatch = html.match(/<meta\s+property="music:creator"\s+content="([^"]+)"/i);
    if (metaMatch?.[1]) return metaMatch[1];
    const titleMatch = html.match(/<title[^>]*>[^<]*\bby\s+([^|<]+)\|/i);
    if (titleMatch?.[1]) return titleMatch[1].trim();
  } catch {
    // Non-fatal fallback
  }
  return "Flow Music Creator";
}

async function fetchFlowPlaylist(playlistId: string, forceRefresh = false): Promise<NormalizedPlaylist> {
  if (!forceRefresh) {
    const cached = playlistCache.get(playlistId);
    if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
      return cached.data;
    }
  }

  const [metaRes, entriesRes, creator] = await Promise.all([
    fetch(`https://www.flowmusic.app/__api/playlists?playlist_ids=${encodeURIComponent(playlistId)}`, {
      headers: FLOW_HEADERS,
    }),
    fetch(`https://www.flowmusic.app/__api/playlists/${encodeURIComponent(playlistId)}?limit=100`, {
      headers: FLOW_HEADERS,
    }),
    fetchCreatorUsername(playlistId),
  ]);

  if (!metaRes.ok) {
    throw new Error(`Flow Music API returned ${metaRes.status} while loading playlist metadata.`);
  }
  const metaJson = (await metaRes.json()) as { playlists?: any[] };
  const pl = metaJson.playlists?.[0];
  if (!pl) {
    throw new Error("Playlist not found or is set to private on Google Flow Music.");
  }

  if (!entriesRes.ok) {
    throw new Error(`Flow Music API returned ${entriesRes.status} while loading playlist tracks.`);
  }
  const entriesJson = (await entriesRes.json()) as { clips?: Array<{ clip_id: string; sort_index: number | null; created_at?: string }> };
  const entries = entriesJson.clips ?? [];

  // Preserve Flow Music order if sort_index is populated
  const orderedEntries = [...entries].sort((a, b) => {
    if (a.sort_index !== null && b.sort_index !== null) return a.sort_index - b.sort_index;
    return 0;
  });

  const clipIds = orderedEntries.map((e) => e.clip_id).filter(Boolean);
  const clipMap: Record<string, any> = {};

  // Batch clip lookups in chunks of 25
  for (let i = 0; i < clipIds.length; i += 25) {
    const batch = clipIds.slice(i, i + 25);
    const clipsRes = await fetch("https://www.flowmusic.app/__api/clips", {
      method: "POST",
      headers: FLOW_HEADERS,
      body: JSON.stringify({ clip_ids: batch }),
    });
    if (clipsRes.ok) {
      const clipsJson = (await clipsRes.json()) as { clips?: Record<string, any> };
      Object.assign(clipMap, clipsJson.clips ?? {});
    }
  }

  const defaultBpm = extractBpm(pl.name, pl.description);
  const defaultKey = extractKey(pl.name, pl.description);

  const tracks: NormalizedTrack[] = orderedEntries
    .map((entry) => {
      const clip = clipMap[entry.clip_id];
      if (!clip) return null;
      const durationSec = Number(clip.duration?.value ?? 0) || 0;
      const title = String(clip.title || "Untitled Cut");
      const soundPrompt = clip.operation?.sound_prompt ? String(clip.operation.sound_prompt) : null;
      const shortDesc = clip.short_description ? String(clip.short_description) : "";
      const medDesc = clip.medium_description ? String(clip.medium_description) : "";
      const lyricsText = clip.lyrics?.value?.text ? String(clip.lyrics.value.text) : "";
      const isInstrumental = !lyricsText || /^\[instrumental\]$/i.test(lyricsText.trim());

      return {
        id: String(clip.id),
        orderNumber: extractOrderNumber(title),
        title,
        artist: creator,
        durationSec,
        duration: formatDuration(durationSec),
        bpm: extractBpm(soundPrompt, medDesc, shortDesc, title) ?? defaultBpm,
        musicalKey: extractKey(soundPrompt, medDesc, pl.description) ?? defaultKey,
        genre: shortDesc || "Electronic",
        description: medDesc || shortDesc || "Generated on Google Flow Music.",
        soundPrompt,
        audioUrl: clip.audio_url ? String(clip.audio_url) : null,
        wavUrl: clip.wav_url ? String(clip.wav_url) : null,
        imageUrl: clip.image_url ? String(clip.image_url) : null,
        playCount: Number(clip.play_count ?? 0),
        favoriteCount: Number(clip.favorite_count ?? 0),
        createdAt: clip.created_at ? String(clip.created_at) : null,
        opType: clip.op_type ? String(clip.op_type) : null,
        flowUrl: `https://www.flowmusic.app/song/${clip.id}`,
        hasVocals: clip.has_vocals === true || (!isInstrumental && clip.has_vocals !== false),
      } satisfies NormalizedTrack;
    })
    .filter((t): t is NormalizedTrack => t !== null);

  const totalDurationSec = tracks.reduce((sum, t) => sum + t.durationSec, 0);
  const bpms = tracks.map((t) => t.bpm).filter((b): b is number => b !== null);
  const avgBpm = bpms.length > 0 ? Math.round(bpms.reduce((a, b) => a + b, 0) / bpms.length) : defaultBpm;

  const previewImageUrls: string[] = Array.isArray(pl.preview_clip_image_urls)
    ? pl.preview_clip_image_urls.filter((u: unknown): u is string => typeof u === "string")
    : tracks.slice(0, 4).map((t) => t.imageUrl).filter((u): u is string => Boolean(u));

  const rawPlaylistName = String(pl.name || "Untitled Playlist").trim();
  const cleanPlaylistName = rawPlaylistName.startsWith("1:03:08.219 Backend Error")
    ? "Flow Underground Master"
    : rawPlaylistName;

  const normalized: NormalizedPlaylist = {
    id: playlistId,
    name: cleanPlaylistName,
    description: String(pl.description || ""),
    creator,
    privacy: String(pl.privacy || "public"),
    createdAt: pl.created_at ? String(pl.created_at) : null,
    numSongs: Number(pl.num_songs ?? tracks.length),
    totalDurationSec,
    avgBpm,
    previewImageUrls,
    sourceUrl: `https://www.flowmusic.app/playlist/${playlistId}`,
    tracks,
  };

  playlistCache.set(playlistId, { data: normalized, fetchedAt: Date.now() });
  return normalized;
}

async function startServer() {
  const app = express();
  app.use(express.json());

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY || "",
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });

  // Live Google Flow Music playlist endpoint
  app.get("/api/flowmusic/playlist/:id", async (req, res) => {
    try {
      const id = extractPlaylistId(req.params.id);
      if (!id) {
        return res.status(400).json({ error: "Invalid Flow Music playlist UUID." });
      }
      const forceRefresh = req.query.refresh === "1";
      const data = await fetchFlowPlaylist(id, forceRefresh);
      res.json(data);
    } catch (error: any) {
      console.error("Flow Music fetch error:", error);
      res.status(502).json({ error: error?.message || "Failed to load Flow Music playlist." });
    }
  });

  // Import any Flow Music playlist URL or UUID
  app.post("/api/flowmusic/import", async (req, res) => {
    try {
      const rawUrl = String(req.body?.url || "");
      const id = extractPlaylistId(rawUrl);
      if (!id) {
        if (/flowmusic\.app\/library\//i.test(rawUrl)) {
          return res.status(400).json({
            error:
              "Private Flow Music library pages (like /library/my-songs or /library/playlists) require login and cannot be imported directly. Add your songs to a public or unlisted playlist and paste its flowmusic.app/playlist/<uuid> link, or upload the audio files to Google Drive.",
          });
        }
        return res.status(400).json({ error: "Please paste a valid flowmusic.app playlist link or UUID." });
      }
      const data = await fetchFlowPlaylist(id, true);
      res.json(data);
    } catch (error: any) {
      console.error("Flow Music import error:", error);
      res.status(502).json({ error: error?.message || "Failed to import Flow Music playlist." });
    }
  });

  const isTransientGeminiError = (err: any): boolean => {
    const status = err?.statusCode ?? err?.status ?? err?.data$?.httpMeta?.response?.status;
    const msg = String(err?.message || err?.body || "").toLowerCase();
    return (
      status === 503 ||
      status === 429 ||
      status === 500 ||
      msg.includes("503") ||
      msg.includes("429") ||
      msg.includes("service_unavailable") ||
      msg.includes("high demand") ||
      msg.includes("overloaded")
    );
  };

  const cleanGeminiErrorMessage = (err: any, fallback: string): string => {
    if (typeof err?.body === "string") {
      try {
        const parsed = JSON.parse(err.body);
        if (parsed?.error?.message) return String(parsed.error.message);
      } catch {
        // Ignore parse error
      }
    }
    return String(err?.message || fallback);
  };

  const runInteractionWithFallback = async (
    params: Omit<Parameters<typeof ai.interactions.create>[0], "model">
  ) => {
    const candidates = ["gemini-helium", "gemini-3.5-flash-lite"] as const;
    let lastError: unknown = null;

    for (let i = 0; i < candidates.length; i++) {
      const model = candidates[i];
      try {
        return await ai.interactions.create({
          ...(params as any),
          model,
        });
      } catch (err) {
        lastError = err;
        if (!isTransientGeminiError(err) || i === candidates.length - 1) {
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
    }
    throw lastError;
  };

  // Gemini DJ Transition & Track Notes
  app.post("/api/gemini/track-insights", async (req, res) => {
    try {
      const { title, genre, bpm, musicalKey, description, soundPrompt, nextTitle, nextGenre, nextBpm } = req.body ?? {};
      if (!title) {
        return res.status(400).json({ error: "Track title is required." });
      }
      const prompt = [
        `Track: "${title}"`,
        genre ? `Style: ${genre}` : null,
        bpm ? `Tempo: ${bpm} BPM` : null,
        musicalKey ? `Key: ${musicalKey}` : null,
        description ? `Description: ${description}` : null,
        soundPrompt ? `Production prompt: ${soundPrompt}` : null,
        nextTitle ? `Next track in queue: "${nextTitle}" (${nextGenre || "electronic"}, ${nextBpm || "similar"} BPM)` : null,
        "",
        "Write concise DJ crate notes (2-3 crisp sentences): describe the groove/texture and give one practical transition tip (EQ swap, filter sweep, loop length, or phrasing) for mixing this cut in a club set. Plain text only, no markdown headers.",
      ]
        .filter(Boolean)
        .join("\n");

      const interaction = await runInteractionWithFallback({
        input: prompt,
        system_instruction: "You are an experienced minimal and tech house DJ writing terse, practical booth notes. Stay grounded in the provided audio attributes.",
        store: false,
      });

      res.json({ insights: interaction.output_text?.trim() || "Keep the low end tight on the swap and blend the hi-hat phrasing across 16 bars." });
    } catch (error: any) {
      const msg = cleanGeminiErrorMessage(error, "Failed to generate DJ note.");
      const status = isTransientGeminiError(error) ? 503 : 500;
      console.error("Gemini Track Insights Error:", msg);
      res.status(status).json({ error: msg });
    }
  });

  // Gemini Prompt-to-Set-Order helper (works on the user's real tracks)
  app.post("/api/gemini/sequence-set", async (req, res) => {
    try {
      const { prompt, tracks } = req.body ?? {};
      if (!Array.isArray(tracks) || tracks.length === 0) {
        return res.status(400).json({ error: "Provide at least one track to sequence." });
      }
      const trackListText = tracks
        .map(
          (t: any, i: number) =>
            `${i + 1}. id="${t.id}" | "${t.title}" | ${t.duration} | ${t.bpm ?? "?"} BPM | Key: ${t.musicalKey ?? "?"} | ${t.genre} | ${t.description}`
        )
        .join("\n");

      const interaction = await runInteractionWithFallback({
        input: `Goal / energy curve: "${prompt || "Seth Troxler minimal house & Detroit techno set: strictly matched BPM progression (minimal ΔBPM, half/double-time aware), smooth Camelot wheel moves, and patient 30+ second rotary EQ transitions."}"\n\nAvailable cuts:\n${trackListText}\n\nRules:\n1. Strictly minimize BPM jumps between consecutive tracks (prefer 0–2 BPM deltas).\n2. Within tightly matched BPM groups, favor harmonic Camelot continuity (same key, relative A↔B, or ±1).\n3. Write concise transitionNotes for patient 30s+ smooth 3-band EQ blends (airy percussion intro, rounded low-end exchange, long hypnotic tail-out).\n\nReturn JSON with the recommended running order using exact track IDs from the list, plus a short arc note explaining the BPM lock and energy flow.`,
        system_instruction:
          "You are a veteran minimal house and techno selector sequencing a deep, hypnotic set inspired by Seth Troxler's rotary-mixer vinyl marathons. Strictly match BPMs across adjacent tracks and only use IDs present in the provided track list.",
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              arcSummary: { type: "string" },
              orderedIds: {
                type: "array",
                items: { type: "string" },
              },
              transitionNotes: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    id: { type: "string" },
                    phase: { type: "string" },
                    note: { type: "string" },
                  },
                  required: ["id", "phase", "note"],
                },
              },
            },
            required: ["arcSummary", "orderedIds"],
          },
        },
      });

      const parsed = JSON.parse(interaction.output_text?.trim() || "{}");
      res.json(parsed);
    } catch (error: any) {
      const msg = cleanGeminiErrorMessage(error, "Failed to sequence set.");
      const status = isTransientGeminiError(error) ? 503 : 500;
      console.error("Gemini Sequence Error:", msg);
      res.status(status).json({ error: msg });
    }
  });

  // Real server-side MP3 320 kbps CBR DJ set export (ffmpeg + libmp3lame)
  app.post("/api/export/mp3", (req, res) => {
    try {
      const {
        name,
        artist,
        tracks,
        mixMode,
        transitionBeats,
        defaultCurve,
        minTransitionSec,
        targetBpm,
        timeStretchBpm,
        crossfadeSec,
        normalizeLufs,
        coverImageUrl,
      } = req.body ?? {};
      if (!Array.isArray(tracks) || tracks.length === 0) {
        return res.status(400).json({ error: "Provide at least one track with an audio URL." });
      }
      const parsedBeats = Number(transitionBeats);
      const validTransitionBeats: 16 | 32 | 64 | 96 =
        parsedBeats === 96
          ? 96
          : parsedBeats === 64
            ? 64
            : parsedBeats === 32
              ? 32
              : parsedBeats === 16
                ? 16
                : 64;
      const validDefaultCurve =
        defaultCurve === "bass-swap" ||
        defaultCurve === "smooth" ||
        defaultCurve === "filter-cut" ||
        defaultCurve === "drop" ||
        defaultCurve === "troxler"
          ? defaultCurve
          : "troxler";
      const parsedMinSec =
        minTransitionSec !== undefined ? Number(minTransitionSec) : 30;
      const parsedTargetBpm =
        targetBpm !== undefined && targetBpm !== null && targetBpm !== ""
          ? Number(targetBpm)
          : NaN;
      const job = startMp3ExportJob({
        name: String(name || "DJ Set Final"),
        artist: artist ? String(artist) : undefined,
        tracks,
        mixMode: mixMode === "simple" ? "simple" : "pro",
        transitionBeats: validTransitionBeats,
        defaultCurve: validDefaultCurve,
        minTransitionSec: Number.isFinite(parsedMinSec) ? parsedMinSec : 30,
        targetBpm:
          Number.isFinite(parsedTargetBpm) && parsedTargetBpm >= 85 && parsedTargetBpm <= 165
            ? parsedTargetBpm
            : null,
        timeStretchBpm: timeStretchBpm !== false,
        crossfadeSec: Number(crossfadeSec ?? 0) || 0,
        normalizeLufs: Boolean(normalizeLufs),
        coverImageUrl: typeof coverImageUrl === "string" ? coverImageUrl : undefined,
      });
      res.status(202).json({
        jobId: job.id,
        status: job.status,
        progress: job.progress,
        message: job.message,
        filename: job.filename,
      });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || "Could not start MP3 320 kbps export." });
    }
  });

  app.get("/api/export/mp3/:jobId", (req, res) => {
    const job = getMp3Job(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: "Export job not found or expired." });
    }
    res.json({
      jobId: job.id,
      status: job.status,
      progress: job.progress,
      message: job.message,
      filename: job.filename,
      sizeBytes: job.sizeBytes,
      mixPlan: job.mixPlan,
      error: job.error,
    });
  });

  app.get("/api/export/mp3/:jobId/cue", (req, res) => {
    const job = getMp3Job(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: "Export job not found or expired." });
    }
    if (!job.mixPlan || job.mixPlan.length === 0) {
      return res.status(409).json({ error: "Mix timestamps are not ready yet." });
    }
    const cueFilename = job.filename.replace(/\.mp3$/i, ".cue");
    const cueContent = buildCueSheetForJob(job);
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${cueFilename}"`);
    res.send(cueContent);
  });

  app.get("/api/export/mp3/:jobId/download", (req, res) => {
    const job = getMp3Job(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: "Export job not found or expired." });
    }
    if (job.status !== "ready" || !fs.existsSync(job.outPath)) {
      return res.status(409).json({ error: "Export is not ready yet." });
    }
    const stat = fs.statSync(job.outPath);
    const totalSize = stat.size;
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Disposition", `attachment; filename="${job.filename}"`);

    const rangeHeader = req.headers.range;
    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (!match) {
        return res.status(416).setHeader("Content-Range", `bytes */${totalSize}`).end();
      }
      const start = match[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match[2] ? Number.parseInt(match[2], 10) : totalSize - 1;
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < 0 ||
        start > end ||
        start >= totalSize
      ) {
        return res.status(416).setHeader("Content-Range", `bytes */${totalSize}`).end();
      }
      const clampedEnd = Math.min(end, totalSize - 1);
      res.status(206);
      res.setHeader("Content-Range", `bytes ${start}-${clampedEnd}/${totalSize}`);
      res.setHeader("Content-Length", String(clampedEnd - start + 1));
      fs.createReadStream(job.outPath, { start, end: clampedEnd }).pipe(res);
      return;
    }

    res.setHeader("Content-Length", String(totalSize));
    fs.createReadStream(job.outPath).pipe(res);
  });

  // Transcode browser-recorded live Dual Deck mix to MP3 320 kbps
  app.post(
    "/api/export/recording-mp3",
    express.raw({ type: ["audio/*", "application/octet-stream"], limit: "150mb" }),
    async (req, res) => {
      let tempDirToClean: string | null = null;
      try {
        const buf = req.body as Buffer;
        if (!Buffer.isBuffer(buf) || buf.byteLength < 512) {
          return res.status(400).json({ error: "Empty recording payload." });
        }
        const titleHeader = typeof req.headers["x-mix-title"] === "string" ? req.headers["x-mix-title"] : "Flow Studio Live Mix";
        const normalize = req.headers["x-normalize-lufs"] === "1";
        const result = await transcodeRecordingToMp3({
          audioBuffer: buf,
          title: titleHeader,
          normalizeLufs: normalize,
        });
        tempDirToClean = result.tempDir;
        const stat = await fs.promises.stat(result.outPath);
        res.setHeader("Content-Type", "audio/mpeg");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Content-Disposition", `attachment; filename="${result.filename}"`);
        res.setHeader("Content-Length", String(stat.size));
        const stream = fs.createReadStream(result.outPath);
        stream.on("close", () => {
          if (tempDirToClean) fs.rmSync(tempDirToClean, { recursive: true, force: true });
        });
        stream.pipe(res);
      } catch (err: any) {
        if (tempDirToClean) fs.rmSync(tempDirToClean, { recursive: true, force: true });
        res.status(500).json({ error: err?.message || "Could not convert live recording to MP3." });
      }
    }
  );

  // Vite middleware for dev / static serving for production
  const isProduction = process.env.NODE_ENV === "production" || process.argv.includes("--production");

  if (isProduction) {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  } else {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: "spa",
    });

    // Vite 8 still emits a port 24678 WebSocket connect inside /@vite/client even
    // when hmr: false and ws: false in middlewareMode. Skip the connect call
    // while keeping Vite's real exports (updateStyle, removeStyle, etc.).
    app.get("/@vite/client", async (_req, res, next) => {
      try {
        const result = await vite.transformRequest("/@vite/client");
        if (!result?.code) return next();
        const patched = result.code.replace(
          "await wsTransport.connect(handlers);",
          "return;"
        );
        res.setHeader("Content-Type", "application/javascript; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache");
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  }

  const port = Number(isProduction ? (process.env.PORT || 3000) : (process.env.DEFAULT_APP_PORT || 3000));
  app.listen(port, "0.0.0.0", () => {
    console.log(`Flow Music Studio server running at http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
});
