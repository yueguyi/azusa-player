import { useCallback, useEffect, useMemo, useState } from 'react';
import { browserApi } from '../platform/browserApi';
import { fetchVideoInfo } from '../utils/Data';
import { anonymousArtist, inferArtists, type ArtistGuess, type ArtistSong, type ArtistVideo } from '../utils/artistSources';

type Lyrics = { label?: string; manual?: boolean };
type VideoResult = { at: number; tracks: Record<string, ArtistGuess | null> };
type Sources = {
  manual: Map<string, string[]>;
  lyrics: Map<string, Lyrics>;
  videos: Map<string, VideoResult>;
};
export type ArtistCredit = { names: string[]; source: ArtistGuess['source'] | 'manual' | 'selected' };

// Keep the fallback out of storage so future metadata can still identify the artist.
export function artistNames(credit?: ArtistCredit) {
  return credit?.names.length ? credit.names : [anonymousArtist];
}

const manualPrefix = 'ArtistOverride:';
const videoPrefix = 'ArtistVideo:';
const validBvid = /^BV1[a-zA-Z0-9]{9}$/;
const maxAge = 30 * 86400000;

function lyricMap(records: unknown) {
  const result = new Map<string, Lyrics>();
  if (Array.isArray(records)) {
    for (const item of records) {
      if (typeof item?.lrc?.label === 'string') result.set(String(item.id), item.lrc);
    }
  }
  return result;
}

function validNames(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every(name => typeof name === 'string' && name.trim());
}

// Cache only the credits by CID. One metadata response covers every part of a video.
export function videoCredits(video: ArtistVideo): VideoResult {
  const tracks: VideoResult['tracks'] = {};
  for (const page of video.pages || []) {
    const id = String(page.cid);
    const song = { id, name: page.part || '' };
    const guess = inferArtists(song, null, video);
    tracks[id] = guess ? { ...guess, source: guess.source === 'title' ? 'video' : guess.source } : null;
  }
  return { at: Date.now(), tracks };
}

export function resolveArtist(song: ArtistSong, sources: Sources): ArtistCredit | undefined {
  const manual = sources.manual.get(String(song.id));
  if (manual) return { names: manual, source: 'manual' };
  const fromVideo = sources.videos.get(song.bvid || '')?.tracks?.[song.id];
  if (fromVideo?.source === 'collection' && validNames(fromVideo.names)) return fromVideo;
  const local = inferArtists(song);
  if (local) return local;
  if (fromVideo && validNames(fromVideo.names)) return fromVideo;
  const option = sources.lyrics.get(String(song.id));
  if (!option) return undefined;
  const guess = inferArtists(song, option);
  return guess && option.manual ? { ...guess, source: 'selected' } : guess;
}

function emptySources(): Sources {
  return { manual: new Map(), lyrics: new Map(), videos: new Map() };
}

function isArtistKey(key: string) {
  return key === 'LyricMappings' || key.startsWith(manualPrefix) || key.startsWith(videoPrefix);
}

// Use the same key handling for initial hydration, imports and changes from other tabs.
function applySources(previous: Sources, entries: [string, unknown][]): Sources {
  const data = { ...previous };
  for (const [key, value] of entries) {
    if (key === 'LyricMappings') {
      data.lyrics = lyricMap(value);
    } else if (key.startsWith(manualPrefix)) {
      const id = key.slice(manualPrefix.length);
      if (data.manual === previous.manual) data.manual = new Map(previous.manual);
      if (validNames(value)) data.manual.set(id, value);
      else data.manual.delete(id);
    } else if (key.startsWith(videoPrefix)) {
      const bv = key.slice(videoPrefix.length);
      if (data.videos === previous.videos) data.videos = new Map(previous.videos);
      const video = value as VideoResult | undefined;
      if (video?.tracks) data.videos.set(bv, video);
      else data.videos.delete(bv);
    }
  }
  return data;
}

export function useArtists(songs: ArtistSong[]) {
  const [sources, setSources] = useState<Sources>(emptySources);
  const [ready, setReady] = useState(false);
  const [revision, setRevision] = useState(0);

  // The artist index belongs to the whole library, not the selected playlist.
  // Read it once, then resolve every subsequent playlist synchronously.
  useEffect(() => {
    const storage: chrome.storage.LocalStorageArea & {
      getKeys?: (callback: (keys: string[]) => void) => void;
    } = browserApi.storage.local;
    let disposed = false;
    let pending: Map<string, unknown> | undefined = new Map();
    const onChange = (changes: Record<string, chrome.storage.StorageChange>) => {
      const updates: [string, unknown][] = [];
      for (const [key, change] of Object.entries(changes)) {
        if (!isArtistKey(key)) continue;
        if (pending) pending.set(key, change.newValue);
        else updates.push([key, change.newValue]);
      }
      if (updates.length) setSources(prev => applySources(prev, updates));
    };
    storage.onChanged?.addListener(onChange);
    const load = (items: Record<string, unknown>) => {
      if (disposed) return;
      const initial = browserApi.runtime.lastError ? {} : (items || {});
      // A correction made while the read was in flight wins over its snapshot.
      const data = applySources(emptySources(), Object.entries(initial));
      setSources(pending?.size ? applySources(data, Array.from(pending)) : data);
      pending = undefined;
      setReady(true);
    };
    if (storage.getKeys) {
      storage.getKeys(keys => {
        if (disposed) return;
        const selected = browserApi.runtime.lastError ? null : keys.filter(isArtistKey);
        storage.get(selected, load);
      });
    } else {
      storage.get(null, load);
    }
    return () => {
      disposed = true;
      storage.onChanged?.removeListener(onChange);
    };
  }, []);

  // Network discovery stays scoped to the active playlist. A completed lookup
  // must not restart the queue or discard credits belonging to other songs.
  useEffect(() => {
    if (!ready) return;
    const groups = new Map<string, ArtistSong[]>();
    for (const song of songs) {
      if (!song.bvid || !validBvid.test(song.bvid)) continue;
      const list = groups.get(song.bvid) || [];
      list.push(song);
      groups.set(song.bvid, list);
    }

    const queue: string[] = [];
    for (const [bv, tracks] of groups) {
      const saved = sources.videos.get(bv);
      const missing = tracks.some(song => {
        if (sources.manual.has(String(song.id)) || (tracks.length === 1 && inferArtists(song))) return false;
        return !saved?.tracks || !(song.id in saved.tracks) || Date.now() - saved.at > maxAge;
      });
      if (missing) queue.push(bv);
    }
    if (!queue.length) return;
    const storage = browserApi.storage.local;
    const controller = new AbortController();
    const { signal } = controller;
    queue.sort((a, b) => groups.get(b)!.length - groups.get(a)!.length);
    let failures = 0;
    const next = async () => {
      const bv = queue.shift();
      if (signal.aborted || !bv) return;
      try {
        const info: ArtistVideo | undefined = await fetchVideoInfo(bv, {
          signal: AbortSignal.any?.([signal, AbortSignal.timeout(8000)]) ?? signal,
          reuse: true,
        });
        if (signal.aborted) return;
        if (!info?.pages?.length) {
          failures++;
        } else {
          const result = videoCredits(info);
          failures = 0;
          const key = videoPrefix + bv;
          storage.set({ [key]: result }, () => {
            // The web fallback has no onChanged event. Keep the in-memory
            // result usable even if an extension storage write failed.
            if (browserApi.runtime.lastError || !storage.onChanged) {
              setSources(prev => applySources(prev, [[key, result]]));
            }
          });
        }
      } catch {
        failures++;
      }
      if (!signal.aborted && failures < 3 && queue.length) timer = window.setTimeout(next, 1600);
    };
    let timer = window.setTimeout(next, 150);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [songs, ready, revision]);

  // Both the playlist and historical rankings use the same live credit index.
  const lookup = useCallback((song: ArtistSong) => resolveArtist(song, sources), [sources]);
  const credits = useMemo(() => {
    const byId = new Map<string, ArtistCredit>();
    for (const song of songs) {
      const credit = lookup(song);
      if (credit) byId.set(String(song.id), credit);
    }
    return byId;
  }, [songs, lookup]);

  // Per-CID keys make concurrent edits to different tracks independent.
  const save = async (
    id: string, names: string[], commitWithTitle?: (patch: Record<string, string[]>) => Promise<void>,
  ) => {
    const key = manualPrefix + id;
    if (commitWithTitle) {
      await commitWithTitle({ [key]: names });
    } else {
      await new Promise<void>((resolve, reject) => {
        const done = () => {
          if (browserApi.runtime.lastError) reject(new Error('保存失败，请检查扩展存储空间'));
          else resolve();
        };
        if (names.length) browserApi.storage.local.set({ [key]: names }, done);
        else browserApi.storage.local.remove(key, done);
      });
    }
    setSources(prev => applySources(prev, [[key, names]]));
    if (!names.length) setRevision(prev => prev + 1);
  };
  return { credits, save, ready, lookup };
}
