import type { StudioCloudSnapshot } from "./djStorage";
import {
  downloadDriveFileBlob,
  DriveApiError,
  ensureFlowStudioFolder,
  uploadFileToDrive,
} from "./googleDrive";

const SYNC_FILENAME = "flow-studio-sync.json";
const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";

async function findSyncFileId(accessToken: string, folderId: string): Promise<string | null> {
  const q = new URLSearchParams({
    q: `name = '${SYNC_FILENAME}' and '${folderId}' in parents and trashed = false`,
    pageSize: "1",
    fields: "files(id,name,modifiedTime)",
  });
  const res = await fetch(`${DRIVE_API_BASE}/files?${q.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 401) {
    throw new DriveApiError("Google Drive session expired. Please sign in again.", 401);
  }
  if (!res.ok) {
    throw new DriveApiError(`Could not check Drive sync file (${res.status}).`, res.status);
  }
  const data = (await res.json()) as { files?: Array<{ id: string }> };
  return data.files?.[0]?.id ?? null;
}

export async function pushStudioSnapshotToDrive(
  accessToken: string,
  snapshot: StudioCloudSnapshot
): Promise<{ updatedAt: string }> {
  const folder = await ensureFlowStudioFolder(accessToken);
  const existingId = await findSyncFileId(accessToken, folder.id);
  const bodyBlob = new Blob([JSON.stringify(snapshot, null, 2)], {
    type: "application/json;charset=utf-8",
  });

  if (existingId) {
    const res = await fetch(
      `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(existingId)}?uploadType=media`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
        },
        body: bodyBlob,
      }
    );
    if (res.status === 401) {
      throw new DriveApiError("Google Drive session expired. Please sign in again.", 401);
    }
    if (!res.ok) {
      throw new DriveApiError(`Failed to update Drive sync (${res.status}).`, res.status);
    }
  } else {
    await uploadFileToDrive({
      accessToken,
      blob: bodyBlob,
      name: SYNC_FILENAME,
      mimeType: "application/json",
      folderId: folder.id,
      description: "Flow Studio synced crates, saved sets, Hot Cues, mix points, and booth notes.",
    });
  }

  return { updatedAt: snapshot.updatedAt };
}

export async function pullStudioSnapshotFromDrive(
  accessToken: string
): Promise<StudioCloudSnapshot | null> {
  const folder = await ensureFlowStudioFolder(accessToken);
  const existingId = await findSyncFileId(accessToken, folder.id);
  if (!existingId) return null;
  const blob = await downloadDriveFileBlob(accessToken, existingId);
  const text = await blob.text();
  const parsed = JSON.parse(text) as StudioCloudSnapshot;
  if (!parsed || typeof parsed !== "object" || parsed.version !== 1) {
    throw new Error("Sync file format is incompatible.");
  }
  return parsed;
}
