import { browserApi } from '../platform/browserApi';
import { withSongTitles, type SongIndex } from './songTitles';

export type TrackInfo = {
  id: string;
  name: string;
  originalName?: string;
  singer: string;
  cover: string;
  bvid?: string;
};
export type RankedTrack = TrackInfo & { count: number };
export type Boards = { year: RankedTrack[]; month: RankedTrack[]; week: RankedTrack[] };

type History = Record<string, TrackInfo & { days: Record<string, number> }>;
const key = 'PlayCounts';
const collator = new Intl.Collator('zh-CN', { numeric: true });

function localDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function load(): Promise<History> {
  return new Promise((resolve, reject) => {
    browserApi.storage.local.get(key, (result) => {
      const error = browserApi.runtime.lastError;
      if (error || !result) return reject(new Error(error?.message || '无法读取播放统计'));
      const history = result[key] ?? {};
      if (typeof history !== 'object' || Array.isArray(history)) {
        return reject(new Error('播放统计数据格式异常'));
      }
      resolve(history);
    });
  });
}

function save(history: History): Promise<void> {
  return new Promise((resolve, reject) => {
    browserApi.storage.local.set({ [key]: history }, () => {
      const error = browserApi.runtime.lastError;
      if (error) reject(new Error(error.message || '无法保存播放统计'));
      else resolve();
    });
  });
}

const validCount = (n: number) => Number.isSafeInteger(n) && n > 0;

// Serialize the entire read-modify-write operation, including across player tabs
// with Web Locks. A failed write must not block later plays.
let pending = Promise.resolve();

export async function recordPlay(track: TrackInfo, now = new Date()): Promise<void> {
  const id = String(track.id ?? '').trim();
  if (!id) return;
  const day = localDay(now);
  const { name, singer, cover, bvid } = track;
  const update = async () => {
    const history = await load();
    const previous = history[id];
    const days = { ...previous?.days };
    days[day] = validCount(days[day]) ? days[day] + 1 : 1;
    const bv = bvid || previous?.bvid;
    const originalName = track.originalName || previous?.originalName;
    const item = {
      id,
      name: name || previous?.name || '',
      singer: singer || previous?.singer || '',
      cover: cover || previous?.cover || '',
      ...(bv ? { bvid: bv } : {}),
      ...(originalName ? { originalName } : {}),
      days,
    };
    await save({ ...history, [id]: item });
  };

  const write = pending.then(async () => {
    const locks = globalThis.navigator?.locks;
    if (locks) await locks.request('azusa-player:PlayCounts', update);
    else await update();
  });
  pending = write.catch(() => undefined);
  return write;
}

const compareTracks = (a: RankedTrack, b: RankedTrack) =>
  b.count - a.count || collator.compare(a.name, b.name) || collator.compare(a.id, b.id);

// Resolve edits even for a cached board, without rewriting historical counts.
export function withRankingTitles(boards: Boards, library: SongIndex): Boards {
  const update = (rows: RankedTrack[]) => {
    const titled = withSongTitles(rows, library);
    return titled === rows ? rows : titled.sort(compareTracks);
  };
  return { year: update(boards.year), month: update(boards.month), week: update(boards.week) };
}

export async function readRankings(now = new Date()): Promise<Boards> {
  const today = localDay(now);
  const monday = now.getDate() - ((now.getDay() + 6) % 7);
  // Use local calendar arithmetic so daylight saving changes do not shift a boundary.
  const weekStart = localDay(new Date(now.getFullYear(), now.getMonth(), monday));
  const nextWeek = localDay(new Date(now.getFullYear(), now.getMonth(), monday + 7));
  const boards: Boards = { year: [], month: [], week: [] };
  await pending;
  const history = await load();
  for (const [id, entry] of Object.entries(history)) {
    if (!entry?.days || typeof entry.days !== 'object') continue;
    const { name, singer, cover, bvid, originalName } = entry;
    const track = { id, name, singer, cover, ...(bvid ? { bvid } : {}), ...(originalName ? { originalName } : {}) };
    let year = 0;
    let month = 0;
    let week = 0;
    for (const [day, count] of Object.entries(entry.days)) {
      if (!validCount(count) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      if (day.slice(0, 4) === today.slice(0, 4)) year += count;
      if (day.slice(0, 7) === today.slice(0, 7)) month += count;
      if (day >= weekStart && day < nextWeek) week += count;
    }
    if (year) boards.year.push({ ...track, count: year });
    if (month) boards.month.push({ ...track, count: month });
    if (week) boards.week.push({ ...track, count: week });
  }
  for (const list of [boards.year, boards.month, boards.week]) {
    list.sort(compareTracks);
  }
  return boards;
}

// Display and export the same snapshot. A CID can occur in all three periods.
export function rankingExport(boards: Boards, now: Date, artistFor: (track: RankedTrack) => string) {
  const artists = new Map<string, string>();
  const rows = (list: RankedTrack[]) => list.map((track, index) => {
    const { name, count, id, bvid } = track;
    const artist = artists.get(id) ?? artistFor(track);
    artists.set(id, artist);
    return { rank: index + 1, name, artist, count, id, bvid: bvid || '' };
  });
  return {
    exportedAt: localDay(now),
    year: rows(boards.year),
    month: rows(boards.month),
    week: rows(boards.week),
  };
}
