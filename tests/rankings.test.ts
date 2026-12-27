import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rankingExport, readRankings, recordPlay, withRankingTitles, type TrackInfo } from '../src/utils/rankings';
import { indexSongs } from '../src/utils/songTitles';
import { createChromeMock } from './helpers/chrome-mock';

const track: TrackInfo = { id: '20', name: 'Track', singer: 'Singer', cover: 'art', bvid: 'BV-test' };
const jan1 = new Date(2025, 0, 1, 0, 1);
let mock: ReturnType<typeof createChromeMock>;

beforeEach(() => {
  mock = createChromeMock({ PlayerSetting: { darkMode: true } });
  vi.stubGlobal('chrome', mock.chromeMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('local play counts', () => {
  it('starts empty and leaves unrelated local storage and sync untouched', async () => {
    expect(await readRankings(jan1)).toEqual({ year: [], month: [], week: [] });
    const source = { ...track, musicSrc: 'temporary', lyric: 'private' };
    await recordPlay(source, jan1);
    expect(mock.localStore).toEqual({
      PlayerSetting: { darkMode: true },
      PlayCounts: { '20': { ...track, days: { '2025-01-01': 1 } } },
    });
    expect(mock.chromeMock.storage.sync.get).not.toHaveBeenCalled();
    expect(mock.chromeMock.storage.sync.set).not.toHaveBeenCalled();
  });

  it('serializes overlapping plays, waits for pending writes and keeps one copy of metadata per CID', async () => {
    const writes = Array.from({ length: 12 }, () => recordPlay(track, jan1));
    writes.push(recordPlay({ ...track, name: 'Edited', bvid: undefined }, new Date(2025, 0, 2)));
    const boards = await readRankings(new Date(2025, 0, 2));
    await Promise.all(writes);
    expect(mock.localStore.PlayCounts).toEqual({
      '20': { ...track, name: 'Edited', days: { '2025-01-01': 12, '2025-01-02': 1 } },
    });
    expect(boards.year).toEqual([{ ...track, name: 'Edited', count: 13 }]);
  });

  it('gates storage access on the cross-tab lock when available', async () => {
    const request = vi.fn(async (_key: string, callback: () => Promise<void>) => {
      expect(mock.chromeMock.storage.local.get).not.toHaveBeenCalled();
      await callback();
      expect(mock.chromeMock.storage.local.set).toHaveBeenCalledOnce();
    });
    vi.stubGlobal('navigator', { locks: { request } });
    await recordPlay(track, jan1);
    expect(request).toHaveBeenCalledOnce();
  });

  it('keeps the original title for credits after a local rename without exporting it', async () => {
    await recordPlay({ ...track, originalName: 'Aster - Track' }, jan1);
    await recordPlay(track, jan1);
    const boards = await readRankings(jan1);
    expect(boards.year[0].originalName).toBe('Aster - Track');
    const { year } = rankingExport(boards, jan1, () => 'Aster');
    expect(year[0]).toEqual({ name: 'Track', artist: 'Aster', count: 2, rank: 1, id: '20', bvid: 'BV-test' });
  });

  it('does not overwrite counts after a read error and recovers from a write failure', async () => {
    await recordPlay(track, jan1);
    const { storage, runtime } = mock.chromeMock;
    storage.local.get.mockImplementationOnce((_keys, cb) => {
      Object.assign(runtime, { lastError: { message: 'read failed' } });
      cb({});
      runtime.lastError = null;
    });
    await expect(recordPlay(track, jan1)).rejects.toThrow('read failed');
    expect(storage.local.set).toHaveBeenCalledOnce();
    storage.local.set.mockImplementationOnce((_items, cb) => {
      Object.assign(runtime, { lastError: { message: 'quota' } });
      cb?.();
      runtime.lastError = null;
    });
    await expect(recordPlay(track, jan1)).rejects.toThrow('quota');
    await recordPlay(track, jan1);
    expect((await readRankings(jan1)).year[0].count).toBe(2);
  });
});

describe('calendar rankings and export', () => {
  it('updates cached boards and exports, reordering ties without changing historical counts', async () => {
    await recordPlay(track, jan1);
    await recordPlay({ ...track, id: '21', name: 'Other' }, jan1);
    const snapshot = await readRankings(jan1);
    const library = indexSongs([{ songList: [{ ...track, originalName: track.name, name: 'Edited' }] }]);
    const titled = withRankingTitles(snapshot, library);
    const exported = rankingExport(titled, jan1, () => 'Aster');
    for (const period of ['year', 'month', 'week'] as const) {
      expect(exported[period].map(row => [row.name, row.count])).toEqual([['Edited', 1], ['Other', 1]]);
      expect(titled[period][0]).toEqual({ ...track, originalName: 'Track', name: 'Edited', count: 1 });
      expect(snapshot[period].map(row => row.name)).toEqual(['Other', 'Track']);
    }
    expect(await readRankings(jan1)).toEqual(snapshot);
  });

  it('counts Monday through Sunday across New Year, separately from month and year', async () => {
    await recordPlay(track, new Date(2024, 11, 29, 23, 59)); // Sunday outside the week
    await recordPlay(track, new Date(2024, 11, 30)); // Monday
    await recordPlay(track, new Date(2024, 11, 31, 23, 59));
    await recordPlay(track, jan1);
    const sunday = new Date(2025, 0, 5, 23, 59);
    await recordPlay(track, sunday);
    const { year, month, week } = await readRankings(sunday);
    expect(year[0].count).toBe(2);
    expect(month[0].count).toBe(2);
    expect(week[0].count).toBe(4);
    expect((await readRankings(new Date(2025, 0, 6))).week).toEqual([]);
  });

  it('handles leap day and month boundaries using local midnight', async () => {
    await recordPlay(track, new Date(2024, 1, 29, 23, 59));
    await recordPlay(track, new Date(2024, 2, 1, 0, 1));
    const { year, month, week } = await readRankings(new Date(2024, 2, 3));
    expect([year[0].count, month[0].count, week[0].count]).toEqual([2, 1, 2]);
    expect(mock.localStore.PlayCounts['20'].days).toEqual({ '2024-02-29': 1, '2024-03-01': 1 });
  });

  it('uses descending counts with stable name and CID ties and exports only public ranking fields', async () => {
    await recordPlay(track, jan1);
    await recordPlay({ ...track, id: '3' }, jan1);
    await recordPlay({ ...track, id: '4', name: 'First' }, jan1);
    const mostPlayed = { ...track, id: '5', name: 'Z', bvid: undefined };
    await recordPlay(mostPlayed, jan1);
    await recordPlay(mostPlayed, jan1);
    const boards = await readRankings(jan1);
    expect(boards.week.map((song) => song.id)).toEqual(['5', '4', '3', '20']);
    const lookup = vi.fn(({ id }: TrackInfo) => id === '5' ? 'Artist A / Artist B' : '佚名');
    const exported = JSON.parse(JSON.stringify(rankingExport(boards, jan1, lookup)));
    expect(lookup).toHaveBeenCalledTimes(4);
    expect(exported.exportedAt).toBe('2025-01-01');
    for (const rows of [exported.year, exported.month, exported.week]) {
      expect(rows[0]).toEqual({ rank: 1, name: 'Z', artist: 'Artist A / Artist B', count: 2, id: '5', bvid: '' });
      expect(rows[3]).toEqual({ rank: 4, name: 'Track', artist: '佚名', count: 1, id: '20', bvid: 'BV-test' });
    }
  });
});
