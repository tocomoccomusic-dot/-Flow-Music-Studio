import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import {
  AlertCircle,
  Check,
  ChevronRight,
  CloudDownload,
  CloudUpload,
  Download,
  ExternalLink,
  FileAudio,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  Loader2,
  LogOut,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { FlowPlaylist, FlowTrack } from "../types";
import type { HotCue } from "../utils/djStorage";
import { useI18n } from "../utils/i18n";
import { buildRekordboxXmlString } from "../utils/exportSetOrder";
import {
  createDriveFolder,
  deleteDriveFile,
  downloadDriveFileBlob,
  DriveApiError,
  ensureFlowStudioFolder,
  formatDriveSize,
  isDriveAudioFile,
  isDriveFolder,
  isDriveSetFile,
  listDriveFiles,
  renameDriveFile,
  uploadFileToDrive,
  type DriveFile,
  type DriveFilterMode,
} from "../utils/googleDrive";
import { GoogleSignInButton } from "./GoogleSignInButton";

interface GoogleDriveViewProps {
  user: User | null;
  accessToken: string | null;
  isCheckingAuth: boolean;
  needsAuth: boolean;
  isLoggingIn: boolean;
  authNotice: string | null;
  activePlaylist: FlowPlaylist | null;
  hotCuesMap: Record<string, HotCue[]>;
  driveCrateFileIds: Set<string>;
  syncingCloud: boolean;
  lastCloudSyncAt: string | null;
  onToggleDriveCrateTrack: (file: DriveFile) => void;
  onImportFolderAudioToCrate: (files: DriveFile[]) => void;
  onPushCloudSync: () => void;
  onPullCloudSync: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onAuthExpired: (message?: string) => void;
  onPlayDriveTrack: (track: FlowTrack) => void;
  onSendDriveTrackToDeck: (track: FlowTrack, deck: "A" | "B") => void;
  onNotice: (message: string) => void;
}

interface FolderCrumb {
  id: string | null;
  name: string;
}

function formatModifiedDate(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, "") || name;
}

export function GoogleDriveView({
  user,
  accessToken,
  isCheckingAuth,
  needsAuth,
  isLoggingIn,
  authNotice,
  activePlaylist,
  hotCuesMap,
  driveCrateFileIds,
  syncingCloud,
  lastCloudSyncAt,
  onToggleDriveCrateTrack,
  onImportFolderAudioToCrate,
  onPushCloudSync,
  onPullCloudSync,
  onSignIn,
  onSignOut,
  onAuthExpired,
  onPlayDriveTrack,
  onSendDriveTrackToDeck,
  onNotice,
}: GoogleDriveViewProps) {
  const { t } = useI18n();
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const [breadcrumbs, setBreadcrumbs] = useState<FolderCrumb[]>([{ id: null, name: "My Drive" }]);
  const [filterMode, setFilterMode] = useState<DriveFilterMode>("all");
  const [searchInput, setSearchInput] = useState("");
  const [activeSearch, setActiveSearch] = useState("");

  // Action states
  const [busyFileId, setBusyFileId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [backingUpXml, setBackingUpXml] = useState(false);

  // Modals (explicit confirmation required for destructive/mutating ops)
  const [showNewFolderModal, setShowNewFolderModal] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [creatingFolder, setCreatingFolder] = useState(false);

  const [renameTarget, setRenameTarget] = useState<DriveFile | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renaming, setRenaming] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<DriveFile | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const blobUrlCacheRef = useRef<Map<string, string>>(new Map());
  const fetchAbortRef = useRef<AbortController | null>(null);

  const currentFolderId = breadcrumbs[breadcrumbs.length - 1]?.id ?? null;

  useEffect(() => {
    const cache = blobUrlCacheRef.current;
    return () => {
      fetchAbortRef.current?.abort();
      for (const url of cache.values()) {
        URL.revokeObjectURL(url);
      }
      cache.clear();
    };
  }, []);

  const fetchFiles = useCallback(
    async (opts?: { pageToken?: string | null; append?: boolean; bypassCache?: boolean }) => {
      if (!accessToken) return;
      if (!opts?.append) {
        fetchAbortRef.current?.abort();
      }
      const controller = new AbortController();
      if (!opts?.append) {
        fetchAbortRef.current = controller;
      }

      if (opts?.append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await listDriveFiles({
          accessToken,
          folderId: currentFolderId,
          search: activeSearch,
          filterMode,
          pageToken: opts?.pageToken ?? null,
          bypassCache: opts?.bypassCache,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setFiles((prev) => (opts?.append ? [...prev, ...res.files] : res.files));
        setNextPageToken(res.nextPageToken);
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (err instanceof DriveApiError && err.status === 401) {
          onAuthExpired(err.message);
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to load Google Drive files.");
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [accessToken, activeSearch, currentFolderId, filterMode, onAuthExpired]
  );

  useEffect(() => {
    if (!accessToken || needsAuth) return;
    fetchFiles();
  }, [accessToken, needsAuth, fetchFiles]);

  const handleJumpToFlowStudioFolder = async () => {
    if (!accessToken) return;
    try {
      const folder = await ensureFlowStudioFolder(accessToken);
      setActiveSearch("");
      setSearchInput("");
      setFilterMode("all");
      setBreadcrumbs([
        { id: null, name: "My Drive" },
        { id: folder.id, name: folder.name },
      ]);
    } catch (err: unknown) {
      if (err instanceof DriveApiError && err.status === 401) {
        onAuthExpired(err.message);
        return;
      }
      onNotice(err instanceof Error ? err.message : "Could not open Flow Studio folder.");
    }
  };

  const handleOpenFolder = (folder: DriveFile) => {
    setActiveSearch("");
    setSearchInput("");
    setFilterMode("all");
    setBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  };

  const handleJumpCrumb = (idx: number) => {
    setActiveSearch("");
    setSearchInput("");
    setBreadcrumbs((prev) => prev.slice(0, idx + 1));
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveSearch(searchInput.trim());
  };

  const buildDriveTrack = async (file: DriveFile): Promise<FlowTrack> => {
    if (!accessToken) throw new DriveApiError("Not signed in.", 401);
    let url = blobUrlCacheRef.current.get(file.id);
    if (!url) {
      const blob = await downloadDriveFileBlob(accessToken, file.id);
      url = URL.createObjectURL(blob);
      blobUrlCacheRef.current.set(file.id, url);
    }
    return {
      id: `gdrive-${file.id}`,
      orderNumber: null,
      title: stripExtension(file.name),
      artist: "Google Drive",
      durationSec: 0,
      duration: "—",
      bpm: null,
      musicalKey: null,
      genre: "Drive Audio",
      description: `Loaded from Google Drive (${file.name})`,
      soundPrompt: null,
      audioUrl: url,
      wavUrl: file.mimeType.includes("wav") ? url : null,
      imageUrl: null,
      playCount: 0,
      favoriteCount: 0,
      createdAt: file.modifiedTime ?? null,
      opType: null,
      flowUrl: file.webViewLink || "https://drive.google.com",
      hasVocals: false,
    };
  };

  const handleLoadAudio = async (file: DriveFile, target: "player" | "A" | "B") => {
    setBusyFileId(file.id);
    try {
      const track = await buildDriveTrack(file);
      if (target === "player") {
        onPlayDriveTrack(track);
      } else {
        onSendDriveTrackToDeck(track, target);
      }
    } catch (err: unknown) {
      if (err instanceof DriveApiError && err.status === 401) {
        onAuthExpired(err.message);
        return;
      }
      onNotice(err instanceof Error ? err.message : "Could not load audio file from Drive.");
    } finally {
      setBusyFileId(null);
    }
  };

  const handleDownloadFile = async (file: DriveFile) => {
    if (!accessToken) return;
    setBusyFileId(file.id);
    try {
      const blob = await downloadDriveFileBlob(accessToken, file.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      onNotice(`Downloaded ${file.name}.`);
    } catch (err: unknown) {
      if (err instanceof DriveApiError && err.status === 401) {
        onAuthExpired(err.message);
        return;
      }
      onNotice(err instanceof Error ? err.message : "Download failed.");
    } finally {
      setBusyFileId(null);
    }
  };

  const handleUploadSelectedFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !accessToken) return;
    setUploading(true);
    try {
      await uploadFileToDrive({
        accessToken,
        blob: file,
        name: file.name,
        mimeType: file.type || "application/octet-stream",
        folderId: currentFolderId,
        description: "Uploaded from Flow Studio",
      });
      onNotice(`Uploaded "${file.name}" to Google Drive.`);
      fetchFiles();
    } catch (err: unknown) {
      if (err instanceof DriveApiError && err.status === 401) {
        onAuthExpired(err.message);
        return;
      }
      onNotice(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  };

  const handleBackupPlaylistXml = async () => {
    if (!accessToken || !activePlaylist) return;
    setBackingUpXml(true);
    try {
      const folder = await ensureFlowStudioFolder(accessToken);
      const entries = activePlaylist.tracks.map((track) => ({ track, meta: null }));
      const { xml, filename } = buildRekordboxXmlString(activePlaylist, entries, hotCuesMap);
      await uploadFileToDrive({
        accessToken,
        blob: new Blob([xml], { type: "application/xml;charset=utf-8" }),
        name: filename,
        mimeType: "application/xml",
        folderId: folder.id,
        description: `Rekordbox XML backup of "${activePlaylist.name}" from Flow Studio`,
      });
      onNotice(`Saved "${filename}" to Google Drive / Flow Studio.`);
      fetchFiles();
    } catch (err: unknown) {
      if (err instanceof DriveApiError && err.status === 401) {
        onAuthExpired(err.message);
        return;
      }
      onNotice(err instanceof Error ? err.message : "Could not save XML to Drive.");
    } finally {
      setBackingUpXml(false);
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newFolderName.trim();
    if (!name || !accessToken) return;
    setCreatingFolder(true);
    try {
      await createDriveFolder(accessToken, name, currentFolderId);
      setNewFolderName("");
      setShowNewFolderModal(false);
      onNotice(`Created folder "${name}".`);
      fetchFiles();
    } catch (err: unknown) {
      if (err instanceof DriveApiError && err.status === 401) {
        onAuthExpired(err.message);
        return;
      }
      onNotice(err instanceof Error ? err.message : "Could not create folder.");
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !accessToken) return;
    const nextName = renameValue.trim();
    if (!nextName || nextName === renameTarget.name) {
      setRenameTarget(null);
      return;
    }
    setRenaming(true);
    try {
      await renameDriveFile(accessToken, renameTarget.id, nextName);
      onNotice(`Renamed to "${nextName}".`);
      setRenameTarget(null);
      fetchFiles();
    } catch (err: unknown) {
      if (err instanceof DriveApiError && err.status === 401) {
        onAuthExpired(err.message);
        return;
      }
      onNotice(err instanceof Error ? err.message : "Rename failed.");
    } finally {
      setRenaming(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !accessToken) return;
    setDeleting(true);
    try {
      await deleteDriveFile(accessToken, deleteTarget.id);
      const cached = blobUrlCacheRef.current.get(deleteTarget.id);
      if (cached) {
        URL.revokeObjectURL(cached);
        blobUrlCacheRef.current.delete(deleteTarget.id);
      }
      onNotice(`Deleted "${deleteTarget.name}" from Google Drive.`);
      setDeleteTarget(null);
      fetchFiles();
    } catch (err: unknown) {
      if (err instanceof DriveApiError && err.status === 401) {
        onAuthExpired(err.message);
        return;
      }
      onNotice(err instanceof Error ? err.message : "Could not delete file.");
    } finally {
      setDeleting(false);
    }
  };

  if (isCheckingAuth) {
    return (
      <div className="flex flex-col items-center justify-center py-28 gap-3 text-zinc-400">
        <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
        <p className="text-sm">Checking Google Drive connection...</p>
      </div>
    );
  }

  if (needsAuth || !user || !accessToken) {
    return (
      <div className="max-w-xl mx-auto py-16">
        <div className="rounded-xl border border-white/10 bg-[#131317] p-8 md:p-10 text-center space-y-6">
          <div className="w-12 h-12 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center mx-auto">
            <HardDrive className="w-6 h-6 text-amber-400" />
          </div>

          <div className="space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
              Connect Google Drive
            </h1>
            <p className="text-sm leading-relaxed text-zinc-400">
              Browse your Google Drive audio library, load MP3 and WAV tracks straight into Deck A or Deck B, and back up your exported DJ sets, cue sheets, and Rekordbox XML files to the cloud.
            </p>
          </div>

          {authNotice && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 flex items-center gap-2 justify-center">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{authNotice}</span>
            </div>
          )}

          <div className="pt-1 flex justify-center">
            <GoogleSignInButton
              onClick={onSignIn}
              disabled={isLoggingIn}
              label={isLoggingIn ? "Connecting..." : "Sign in with Google"}
            />
          </div>

          <p className="text-[11px] text-zinc-500">
            Access tokens stay in memory for this session only and are cleared when you sign out.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={handleUploadSelectedFile}
        aria-label="Upload file to Google Drive"
      />

      {/* Connected Account & Actions Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div className="space-y-2">
          <div className="flex items-center gap-2.5">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || user.email || "Google account"}
                className="w-7 h-7 rounded-full object-cover border border-white/15"
              />
            ) : (
              <div className="w-7 h-7 rounded-full bg-zinc-800 border border-white/15 flex items-center justify-center text-xs font-semibold text-zinc-200">
                {(user.displayName || user.email || "G").charAt(0).toUpperCase()}
              </div>
            )}
            <div className="text-xs text-zinc-400">
              <span className="text-zinc-200 font-medium">{user.displayName || "Google Account"}</span>
              {user.email ? ` · ${user.email}` : ""}
            </div>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">{t("driveTitle")}</h1>
          <p className="text-sm text-zinc-400">
            Load audio to decks, import Drive tracks into a searchable DJ crate, or sync studio data.
            {lastCloudSyncAt ? (
              <span className="ml-2 font-mono text-[11px] text-emerald-400">
                Synced {new Date(lastCloudSyncAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </span>
            ) : null}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={syncingCloud}
            onClick={onPushCloudSync}
            className="px-3 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15 transition-colors text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {syncingCloud ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudUpload className="w-3.5 h-3.5" />}
            {t("syncToDrive")}
          </button>
          <button
            type="button"
            disabled={syncingCloud}
            onClick={onPullCloudSync}
            className="px-3 py-2 rounded-lg border border-white/15 text-zinc-200 hover:bg-white/5 transition-colors text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <CloudDownload className="w-3.5 h-3.5" />
            {t("pullFromDrive")}
          </button>
          {files.some((f) => isDriveAudioFile(f)) && (
            <button
              type="button"
              onClick={() => onImportFolderAudioToCrate(files.filter((f) => isDriveAudioFile(f)))}
              className="px-3 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/15 transition-colors text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              {t("importFolderAudio")}
            </button>
          )}
          {activePlaylist && (
            <button
              type="button"
              onClick={handleBackupPlaylistXml}
              disabled={backingUpXml}
              className="px-3.5 py-2 rounded-lg border border-white/15 text-zinc-200 hover:bg-white/5 transition-colors text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {backingUpXml ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              {t("savePlaylistXml")}
            </button>
          )}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="px-3.5 py-2 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white transition-colors text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            {uploading ? "Uploading..." : t("uploadFile")}
          </button>
          <button
            type="button"
            onClick={() => {
              setNewFolderName("");
              setShowNewFolderModal(true);
            }}
            className="px-3 py-2 rounded-lg border border-white/15 text-zinc-200 hover:bg-white/5 transition-colors text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            {t("newFolder")}
          </button>
          <button
            type="button"
            onClick={() => fetchFiles({ bypassCache: true })}
            disabled={loading}
            aria-label="Refresh Drive files"
            className="p-2 rounded-lg border border-white/10 text-zinc-400 hover:text-zinc-100 hover:bg-white/5 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="px-3 py-2 rounded-lg border border-white/10 text-zinc-400 hover:text-zinc-100 hover:bg-white/5 transition-colors text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            {t("signOut")}
          </button>
        </div>
      </div>

      {/* Breadcrumbs + quick jump to Flow Studio folder */}
      {!activeSearch && filterMode !== "audio" && filterMode !== "sets" && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <nav aria-label="Folder navigation" className="flex flex-wrap items-center gap-1 text-xs text-zinc-400">
            {breadcrumbs.map((crumb, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <div key={crumb.id ?? "root"} className="flex items-center gap-1">
                  {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-zinc-600" />}
                  <button
                    type="button"
                    onClick={() => handleJumpCrumb(idx)}
                    className={`px-1.5 py-0.5 rounded transition-colors ${
                      isLast ? "text-zinc-100 font-medium" : "hover:text-zinc-200 hover:bg-white/5"
                    }`}
                  >
                    {crumb.name}
                  </button>
                </div>
              );
            })}
          </nav>
          <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-500">
            {!loading && files.length > 0 && <span>{files.length} items</span>}
            {breadcrumbs[breadcrumbs.length - 1]?.name !== "Flow Studio" && (
              <button
                type="button"
                onClick={handleJumpToFlowStudioFolder}
                className="px-2 py-1 rounded-md border border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/15 transition-colors font-sans font-medium flex items-center gap-1"
              >
                <Folder className="w-3 h-3" />
                Flow Studio
              </button>
            )}
          </div>
        </div>
      )}

      {/* Filters & Search Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#131317] border border-white/[0.06] self-start overflow-x-auto max-w-full">
          {(
            [
              { id: "all", label: "All Files" },
              { id: "audio", label: "Audio" },
              { id: "sets", label: "Sets & Cues" },
              { id: "folders", label: "Folders" },
            ] as const
          ).map((item) => {
            const active = filterMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilterMode(item.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active ? "bg-zinc-100 text-zinc-950" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <form onSubmit={handleSearchSubmit} className="flex items-center gap-2 w-full md:w-72">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search Drive files..."
              className="w-full rounded-lg border border-white/10 bg-[#131317] pl-9 pr-8 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-400 focus:outline-none"
            />
            {(searchInput || activeSearch) && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearchInput("");
                  setActiveSearch("");
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          <button
            type="submit"
            className="px-3 py-1.5 rounded-lg border border-white/15 bg-[#131317] text-xs font-medium text-zinc-200 hover:bg-white/5 whitespace-nowrap shrink-0"
          >
            Find
          </button>
        </form>
      </div>

      {/* Error State with Retry */}
      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-red-200">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => fetchFiles()}
            className="px-3 py-1.5 rounded-md bg-zinc-100 text-zinc-950 text-xs font-semibold hover:bg-white"
          >
            Retry
          </button>
        </div>
      )}

      {/* File Table */}
      <div className="rounded-xl border border-white/[0.08] bg-[#101014] overflow-hidden">
        <div className="grid grid-cols-12 gap-3 px-4 py-2.5 text-xs text-zinc-500 border-b border-white/[0.08]">
          <div className="col-span-6 md:col-span-5">Name</div>
          <div className="hidden md:block md:col-span-2">Modified</div>
          <div className="col-span-2 text-right font-mono">Size</div>
          <div className="col-span-4 md:col-span-3 text-right">Actions</div>
        </div>

        {loading ? (
          <div className="divide-y divide-white/[0.05]">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="px-4 py-3.5 flex items-center gap-3 animate-pulse">
                <div className="w-4 h-4 rounded bg-zinc-800 shrink-0" />
                <div className="h-3.5 w-1/2 rounded bg-zinc-800" />
              </div>
            ))}
          </div>
        ) : files.length === 0 ? (
          <div className="py-16 px-4 text-center space-y-2">
            <p className="text-sm text-zinc-400">
              {activeSearch
                ? `No files matching "${activeSearch}".`
                : filterMode === "audio"
                  ? "No audio files found in your Google Drive."
                  : filterMode === "sets"
                    ? "No DJ set, cue, or XML files found yet."
                    : "This folder is empty."}
            </p>
            {!activeSearch && (
              <p className="text-xs text-zinc-600">
                Upload an MP3/WAV file or save a playlist XML backup to get started.
              </p>
            )}
          </div>
        ) : (
          <div className="divide-y divide-white/[0.05]">
            {files.map((file) => {
              const folder = isDriveFolder(file);
              const audio = isDriveAudioFile(file);
              const setFile = isDriveSetFile(file);
              const isBusy = busyFileId === file.id;

              return (
                <div
                  key={file.id}
                  className="grid grid-cols-12 gap-3 px-4 py-3 items-center hover:bg-white/[0.03] transition-colors"
                >
                  <div className="col-span-6 md:col-span-5 flex items-center gap-3 min-w-0">
                    {folder ? (
                      <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                    ) : audio ? (
                      <FileAudio className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 text-zinc-400 shrink-0" />
                    )}
                    {folder ? (
                      <button
                        type="button"
                        onClick={() => handleOpenFolder(file)}
                        className="text-sm font-medium text-zinc-100 hover:text-amber-300 truncate text-left"
                      >
                        {file.name}
                      </button>
                    ) : (
                      <span className="text-sm text-zinc-100 truncate" title={file.name}>
                        {file.name}
                      </span>
                    )}
                  </div>

                  <div className="hidden md:block md:col-span-2 text-xs text-zinc-500 font-mono">
                    {formatModifiedDate(file.modifiedTime)}
                  </div>

                  <div className="col-span-2 text-right text-xs text-zinc-400 font-mono tabular-nums">
                    {folder ? "Folder" : formatDriveSize(file.size)}
                  </div>

                  <div className="col-span-4 md:col-span-3 flex items-center justify-end gap-1">
                    {isBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                    ) : (
                      <>
                        {audio && (
                          <>
                            <button
                              type="button"
                              onClick={() => onToggleDriveCrateTrack(file)}
                              title={driveCrateFileIds.has(file.id) ? "Remove from Google Drive DJ Crate" : "Add to searchable Google Drive DJ Crate"}
                              className={`px-1.5 py-0.5 text-[10px] font-mono rounded border flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                                driveCrateFileIds.has(file.id)
                                  ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-300"
                                  : "border-white/10 text-zinc-400 hover:text-zinc-100 hover:border-white/30"
                              }`}
                            >
                              {driveCrateFileIds.has(file.id) ? (
                                <>
                                  <Check className="w-2.5 h-2.5" />
                                  {t("inCrate")}
                                </>
                              ) : (
                                t("addToCrate")
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleLoadAudio(file, "player")}
                              title="Play in Flow Studio"
                              aria-label={`Play ${file.name}`}
                              className="p-1.5 rounded text-zinc-400 hover:text-emerald-300 hover:bg-white/5 transition-colors"
                            >
                              <Play className="w-3.5 h-3.5 fill-current" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleLoadAudio(file, "A")}
                              title="Load into Deck A"
                              className="px-1.5 py-0.5 text-[10px] font-mono rounded border border-white/10 text-zinc-400 hover:text-zinc-100 hover:border-white/30"
                            >
                              A
                            </button>
                            <button
                              type="button"
                              onClick={() => handleLoadAudio(file, "B")}
                              title="Load into Deck B"
                              className="px-1.5 py-0.5 text-[10px] font-mono rounded border border-white/10 text-zinc-400 hover:text-amber-300 hover:border-amber-400/40"
                            >
                              B
                            </button>
                          </>
                        )}

                        {!folder && (audio || setFile || !file.mimeType.startsWith("application/vnd.google-apps.")) && (
                          <button
                            type="button"
                            onClick={() => handleDownloadFile(file)}
                            title="Download file"
                            aria-label={`Download ${file.name}`}
                            className="p-1.5 rounded text-zinc-400 hover:text-zinc-100 hover:bg-white/5 transition-colors"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {file.webViewLink && (
                          <a
                            href={file.webViewLink}
                            target="_blank"
                            rel="noreferrer"
                            title="Open in Google Drive"
                            aria-label={`Open ${file.name} in Google Drive`}
                            className="p-1.5 rounded text-zinc-400 hover:text-zinc-100 hover:bg-white/5 transition-colors"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            setRenameTarget(file);
                            setRenameValue(file.name);
                          }}
                          title="Rename"
                          aria-label={`Rename ${file.name}`}
                          className="p-1.5 rounded text-zinc-400 hover:text-zinc-100 hover:bg-white/5 transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => setDeleteTarget(file)}
                          title="Delete from Google Drive"
                          aria-label={`Delete ${file.name}`}
                          className="p-1.5 rounded text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {nextPageToken && (
        <div className="flex justify-center">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => fetchFiles({ pageToken: nextPageToken, append: true })}
            className="px-4 py-2 rounded-lg border border-white/15 bg-[#131317] text-xs font-medium text-zinc-200 hover:bg-white/5 disabled:opacity-50"
          >
            {loadingMore ? "Loading..." : "Load More Files"}
          </button>
        </div>
      )}

      {/* New Folder Modal */}
      {showNewFolderModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowNewFolderModal(false)}
        >
          <div
            className="w-full max-w-sm rounded-xl border border-white/10 bg-[#131317] p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-zinc-100">New Google Drive Folder</h2>
              <button
                type="button"
                onClick={() => setShowNewFolderModal(false)}
                className="p-1 text-zinc-500 hover:text-zinc-200"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateFolder} className="space-y-3">
              <input
                type="text"
                autoFocus
                required
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="e.g. Saturday Club Sets"
                className="w-full rounded-lg border border-white/15 bg-[#0b0b0d] px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-300 focus:outline-none"
              />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowNewFolderModal(false)}
                  className="px-3 py-2 text-xs text-zinc-400 hover:text-zinc-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingFolder}
                  className="px-4 py-2 rounded-lg bg-zinc-100 text-zinc-950 text-xs font-semibold hover:bg-white disabled:opacity-50"
                >
                  {creatingFolder ? "Creating..." : "Create Folder"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rename Confirmation Modal */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setRenameTarget(null)}
        >
          <div
            className="w-full max-w-sm rounded-xl border border-white/10 bg-[#131317] p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-zinc-100">Confirm Rename</h2>
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="p-1 text-zinc-500 hover:text-zinc-200"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-400">
              Rename <span className="text-zinc-200 font-medium">&ldquo;{renameTarget.name}&rdquo;</span> in Google Drive?
            </p>
            <form onSubmit={handleConfirmRename} className="space-y-3">
              <input
                type="text"
                autoFocus
                required
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                className="w-full rounded-lg border border-white/15 bg-[#0b0b0d] px-3 py-2 text-sm text-zinc-100 focus:border-zinc-300 focus:outline-none"
              />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setRenameTarget(null)}
                  className="px-3 py-2 text-xs text-zinc-400 hover:text-zinc-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={renaming}
                  className="px-4 py-2 rounded-lg bg-zinc-100 text-zinc-950 text-xs font-semibold hover:bg-white disabled:opacity-50"
                >
                  {renaming ? "Saving..." : "Confirm Rename"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            className="w-full max-w-sm rounded-xl border border-rose-500/30 bg-[#131317] p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-zinc-100">Delete from Google Drive?</h2>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="p-1 text-zinc-500 hover:text-zinc-200"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-zinc-400">
              Permanently delete <span className="text-zinc-100 font-medium">&ldquo;{deleteTarget.name}&rdquo;</span> from your Google Drive? This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3 py-2 text-xs text-zinc-400 hover:text-zinc-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-lg bg-rose-500 text-white text-xs font-semibold hover:bg-rose-400 disabled:opacity-50"
              >
                {deleting ? "Deleting..." : "Delete Permanently"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
