export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  iconLink?: string;
  parents?: string[];
  description?: string;
}

export type DriveFilterMode = "all" | "audio" | "sets" | "folders";

export class DriveApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "DriveApiError";
    this.status = status;
  }
}

export const DRIVE_FOLDER_MIME = "application/vnd.google-apps.folder";
const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";

function escapeDriveQuery(raw: string): string {
  return raw.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

export function isDriveFolder(file: DriveFile): boolean {
  return file.mimeType === DRIVE_FOLDER_MIME;
}

export function isDriveAudioFile(file: DriveFile): boolean {
  if (file.mimeType.startsWith("audio/")) return true;
  return /\.(mp3|wav|m4a|flac|ogg|aac|aiff|webm)$/i.test(file.name);
}

export function isDriveSetFile(file: DriveFile): boolean {
  return /\.(cue|xml|m3u|m3u8|txt|csv)$/i.test(file.name);
}

export function formatDriveSize(size?: string): string {
  if (!size) return "—";
  const bytes = Number(size);
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

async function driveFetch(
  url: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${accessToken}`);
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    throw new DriveApiError("Your Google Drive session expired. Please sign in again.", 401);
  }
  if (!res.ok) {
    let detail = `Google Drive request failed (${res.status}).`;
    try {
      const json = (await res.json()) as { error?: { message?: string } };
      if (json?.error?.message) detail = json.error.message;
    } catch {
      // Keep generic message
    }
    throw new DriveApiError(detail, res.status);
  }
  return res;
}

const DRIVE_LIST_CACHE_TTL_MS = 45_000;
const driveListCache = new Map<
  string,
  { cachedAt: number; data: { files: DriveFile[]; nextPageToken: string | null } }
>();
let cachedFlowFolder: { cachedAt: number; folder: DriveFile } | null = null;

export function clearDriveListCache(): void {
  driveListCache.clear();
}

export async function listDriveFiles(params: {
  accessToken: string;
  folderId?: string | null;
  search?: string;
  filterMode?: DriveFilterMode;
  pageSize?: number;
  pageToken?: string | null;
  bypassCache?: boolean;
  signal?: AbortSignal;
}): Promise<{ files: DriveFile[]; nextPageToken: string | null }> {
  const pageSize = params.pageSize ?? 100;
  const cacheKey = JSON.stringify([
    params.folderId ?? "root",
    params.search?.trim() ?? "",
    params.filterMode ?? "all",
    pageSize,
    params.pageToken ?? "",
  ]);

  if (!params.bypassCache && !params.pageToken) {
    const cached = driveListCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < DRIVE_LIST_CACHE_TTL_MS) {
      return cached.data;
    }
  }

  const clauses: string[] = ["trashed = false"];
  const trimmedSearch = params.search?.trim() ?? "";

  if (trimmedSearch) {
    clauses.push(`name contains '${escapeDriveQuery(trimmedSearch)}'`);
  } else if (params.folderId) {
    clauses.push(`'${escapeDriveQuery(params.folderId)}' in parents`);
  } else if (params.filterMode === "all" || params.filterMode === "folders" || !params.filterMode) {
    clauses.push("'root' in parents");
  }

  if (params.filterMode === "audio") {
    clauses.push(
      "(mimeType contains 'audio/' or name contains '.mp3' or name contains '.wav' or name contains '.m4a' or name contains '.flac' or name contains '.ogg')"
    );
  } else if (params.filterMode === "folders") {
    clauses.push(`mimeType = '${DRIVE_FOLDER_MIME}'`);
  } else if (params.filterMode === "sets") {
    clauses.push(
      "(name contains '.cue' or name contains '.xml' or name contains '.m3u' or name contains '.csv' or name contains '.txt')"
    );
  }

  const query = new URLSearchParams({
    q: clauses.join(" and "),
    pageSize: String(pageSize),
    fields: "nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink,iconLink,parents,description)",
    orderBy: "folder,modifiedTime desc",
    includeItemsFromAllDrives: "true",
    supportsAllDrives: "true",
  });
  if (params.pageToken) {
    query.set("pageToken", params.pageToken);
  }

  const res = await driveFetch(`${DRIVE_API_BASE}/files?${query.toString()}`, params.accessToken, {
    signal: params.signal,
  });
  const data = (await res.json()) as { files?: DriveFile[]; nextPageToken?: string };
  const result = {
    files: Array.isArray(data.files) ? data.files : [],
    nextPageToken: data.nextPageToken ?? null,
  };
  if (!params.pageToken) {
    driveListCache.set(cacheKey, { cachedAt: Date.now(), data: result });
  }
  return result;
}

export async function createDriveFolder(
  accessToken: string,
  name: string,
  parentId?: string | null
): Promise<DriveFile> {
  const metadata: Record<string, unknown> = {
    name: name.trim(),
    mimeType: DRIVE_FOLDER_MIME,
  };
  if (parentId) metadata.parents = [parentId];

  const res = await driveFetch(`${DRIVE_API_BASE}/files?fields=id,name,mimeType,modifiedTime,webViewLink,parents`, accessToken, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(metadata),
  });
  clearDriveListCache();
  return (await res.json()) as DriveFile;
}

export async function ensureFlowStudioFolder(accessToken: string): Promise<DriveFile> {
  if (cachedFlowFolder && Date.now() - cachedFlowFolder.cachedAt < 5 * 60_000) {
    return cachedFlowFolder.folder;
  }
  const q = new URLSearchParams({
    q: `mimeType = '${DRIVE_FOLDER_MIME}' and name = 'Flow Studio' and trashed = false`,
    pageSize: "1",
    fields: "files(id,name,mimeType,modifiedTime,webViewLink,parents)",
  });
  const res = await driveFetch(`${DRIVE_API_BASE}/files?${q.toString()}`, accessToken);
  const data = (await res.json()) as { files?: DriveFile[] };
  if (data.files && data.files.length > 0) {
    cachedFlowFolder = { cachedAt: Date.now(), folder: data.files[0] };
    return data.files[0];
  }
  const created = await createDriveFolder(accessToken, "Flow Studio");
  cachedFlowFolder = { cachedAt: Date.now(), folder: created };
  return created;
}

export async function uploadFileToDrive(params: {
  accessToken: string;
  blob: Blob;
  name: string;
  mimeType: string;
  folderId?: string | null;
  description?: string;
}): Promise<DriveFile> {
  const metadata: Record<string, unknown> = {
    name: params.name,
    mimeType: params.mimeType,
  };
  if (params.folderId) metadata.parents = [params.folderId];
  if (params.description) metadata.description = params.description;

  if (params.blob.size > 5 * 1024 * 1024) {
    const initRes = await driveFetch(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,mimeType,size,modifiedTime,webViewLink,parents`,
      params.accessToken,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": params.mimeType,
          "X-Upload-Content-Length": String(params.blob.size),
        },
        body: JSON.stringify(metadata),
      }
    );
    const uploadUrl = initRes.headers.get("Location");
    if (!uploadUrl) {
      throw new DriveApiError("Google Drive did not return a resumable upload session URL.", 502);
    }
    const putRes = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": params.mimeType,
      },
      body: params.blob,
    });
    if (!putRes.ok) {
      const text = await putRes.text().catch(() => "");
      throw new DriveApiError(text || `Resumable upload failed (${putRes.status}).`, putRes.status);
    }
    clearDriveListCache();
    return (await putRes.json()) as DriveFile;
  }

  const form = new FormData();
  form.append(
    "metadata",
    new Blob([JSON.stringify(metadata)], { type: "application/json; charset=UTF-8" })
  );
  form.append("file", params.blob, params.name);

  const res = await driveFetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink,parents`,
    params.accessToken,
    {
      method: "POST",
      body: form,
    }
  );
  clearDriveListCache();
  return (await res.json()) as DriveFile;
}

export async function downloadDriveFileBlob(accessToken: string, fileId: string): Promise<Blob> {
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
    accessToken
  );
  return res.blob();
}

export async function renameDriveFile(
  accessToken: string,
  fileId: string,
  newName: string
): Promise<DriveFile> {
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,modifiedTime,webViewLink,parents`,
    accessToken,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newName.trim() }),
    }
  );
  clearDriveListCache();
  return (await res.json()) as DriveFile;
}

export async function deleteDriveFile(accessToken: string, fileId: string): Promise<void> {
  await driveFetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, accessToken, {
    method: "DELETE",
  });
  clearDriveListCache();
}
