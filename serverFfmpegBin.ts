import fs from "fs";
import { execFileSync } from "child_process";
import ffmpegStatic from "ffmpeg-static";

let cachedPath: string | null = null;

function isRunnable(binPath: string): boolean {
  try {
    execFileSync(binPath, ["-version"], { stdio: "ignore", timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves a working ffmpeg executable in both dev and deployed environments:
 * 1) Bundled `ffmpeg-static` binary (works even when the OS lacks ffmpeg)
 * 2) System `ffmpeg` on PATH as fallback
 */
export function getFfmpegPath(): string {
  if (cachedPath) return cachedPath;

  const envOverride = process.env.FFMPEG_BIN;
  if (envOverride && fs.existsSync(envOverride) && isRunnable(envOverride)) {
    cachedPath = envOverride;
    return cachedPath;
  }

  if (typeof ffmpegStatic === "string" && ffmpegStatic && fs.existsSync(ffmpegStatic)) {
    try {
      fs.chmodSync(ffmpegStatic, 0o755);
    } catch {
      // Ignore chmod error if read-only filesystem
    }
    if (isRunnable(ffmpegStatic)) {
      cachedPath = ffmpegStatic;
      return cachedPath;
    }
  }

  if (isRunnable("ffmpeg")) {
    cachedPath = "ffmpeg";
    return cachedPath;
  }

  // Return ffmpegStatic path if present so errors mention the real path, else "ffmpeg"
  cachedPath = typeof ffmpegStatic === "string" && ffmpegStatic ? ffmpegStatic : "ffmpeg";
  return cachedPath;
}
