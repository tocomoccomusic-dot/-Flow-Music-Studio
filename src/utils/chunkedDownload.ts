// 12 MiB chunks — exact multiple of 256 KiB (Google Drive resumable rule)
// and safely below Cloud Run's 32 MB single HTTP response cap.
export const MP3_CHUNK_BYTES = 12 * 1024 * 1024;

export class ExportExpiredError extends Error {
  constructor(message = "Export expired on the server (kept 2h) — please run the export again.") {
    super(message);
    this.name = "ExportExpiredError";
  }
}

async function fetchRangeChunk(url: string, start: number, end: number): Promise<ArrayBuffer> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { Range: `bytes=${start}-${end}` },
      });
      if (res.status === 404) {
        throw new ExportExpiredError();
      }
      if (!res.ok && res.status !== 206) {
        throw new Error(`Chunk download failed (${res.status}).`);
      }
      return await res.arrayBuffer();
    } catch (err) {
      if (err instanceof ExportExpiredError) throw err;
      lastErr = err;
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Failed to download MP3 chunk.");
}

export async function fetchMp3BlobInChunks(
  jobId: string,
  knownSizeBytes: number | undefined,
  onProgress?: (loadedBytes: number, totalBytes: number) => void
): Promise<{ blob: Blob; totalBytes: number }> {
  const url = `/api/export/mp3/${encodeURIComponent(jobId)}/download`;
  let total = knownSizeBytes && knownSizeBytes > 0 ? knownSizeBytes : 0;

  if (!total) {
    // Probe total size using a 1-byte Range request
    const probe = await fetch(url, { headers: { Range: "bytes=0-0" } });
    if (probe.status === 404) throw new ExportExpiredError();
    const cr = probe.headers.get("Content-Range");
    const m = cr?.match(/\/(\d+)$/);
    if (m) total = Number.parseInt(m[1], 10);
    if (!total) {
      const fullBlob = await probe.blob();
      return { blob: fullBlob, totalBytes: fullBlob.size };
    }
  }

  const parts: ArrayBuffer[] = [];
  let offset = 0;
  while (offset < total) {
    const end = Math.min(total - 1, offset + MP3_CHUNK_BYTES - 1);
    const chunk = await fetchRangeChunk(url, offset, end);
    parts.push(chunk);
    offset += chunk.byteLength;
    onProgress?.(offset, total);
    if (chunk.byteLength === 0) break;
  }

  return {
    blob: new Blob(parts, { type: "audio/mpeg" }),
    totalBytes: total,
  };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
}
