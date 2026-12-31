import type { FlowPlaylist } from "../types";

const PLAYLIST_CACHE_KEY = "flow_studio_playlist_cache_v1";
const MAX_CACHED_PLAYLISTS = 20;

interface CachedEntry {
  cachedAt: number;
  playlist: FlowPlaylist;
}

type CacheMap = Record<string, CachedEntry>;

function readCache(): CacheMap {
  try {
    const raw = localStorage.getItem(PLAYLIST_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as CacheMap;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeCache(map: CacheMap): void {
  try {
    const entries = Object.entries(map)
      .sort((a, b) => (b[1]?.cachedAt ?? 0) - (a[1]?.cachedAt ?? 0))
      .slice(0, MAX_CACHED_PLAYLISTS);
    localStorage.setItem(PLAYLIST_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Gracefully skip caching if localStorage quota is full
  }
}

export function getCachedPlaylists(ids: string[]): FlowPlaylist[] {
  const cache = readCache();
  const result: FlowPlaylist[] = [];
  for (const id of ids) {
    const entry = cache[id];
    if (entry?.playlist && Array.isArray(entry.playlist.tracks)) {
      result.push(entry.playlist);
    }
  }
  return result;
}

export function setCachedPlaylist(playlist: FlowPlaylist): void {
  const cache = readCache();
  cache[playlist.id] = { cachedAt: Date.now(), playlist };
  writeCache(cache);
}

export function setCachedPlaylists(playlists: FlowPlaylist[]): void {
  if (playlists.length === 0) return;
  const cache = readCache();
  const now = Date.now();
  for (const pl of playlists) {
    cache[pl.id] = { cachedAt: now, playlist: pl };
  }
  writeCache(cache);
}

export function removeCachedPlaylist(id: string): void {
  const cache = readCache();
  if (id in cache) {
    delete cache[id];
    writeCache(cache);
  }
}
