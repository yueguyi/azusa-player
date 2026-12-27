/** @vitest-environment jsdom */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import StorageManager from '../src/objects/Storage';
import { createChromeMock } from './helpers/chrome-mock';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function importJson(data: unknown) {
  const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
    const file = new File([JSON.stringify(data)], 'backup.json', { type: 'application/json' });
    Object.defineProperty(this, 'files', { value: [file] });
    this.dispatchEvent(new Event('change'));
  });
  await StorageManager.getInstance().importStorage();
  click.mockRestore();
}

describe('StorageManager CRUD regression', () => {
  beforeEach(() => {
    const { chromeMock } = createChromeMock();
    (globalThis as any).chrome = chromeMock;

    const manager = StorageManager.getInstance() as any;
    manager.latestFavLists = [];
    manager.setFavLists = vi.fn();
  });

  it('supports playlist add/update/delete lifecycle', async () => {
    const manager = StorageManager.getInstance();

    const created = manager.addFavList('E2E Test List');
    await tick();

    expect(created.info.id).toContain('FavList-');

    const localCreated = await manager.readLocalStorage(created.info.id);
    expect(localCreated.info.title).toBe('E2E Test List');

    const updated = {
      info: { ...created.info, title: 'E2E Updated List' },
      songList: [
        {
          id: '36507159061',
          bvid: 'BV1yNPbzjEVq',
          name: 'song-1',
          singer: 'test-up',
          singerId: '1',
          cover: 'cover',
        } as any,
      ],
    };

    manager.updateFavList(updated as any);
    await tick();

    const afterUpdate = await manager.readLocalStorage(created.info.id);
    expect(afterUpdate.info.title).toBe('E2E Updated List');
    expect(afterUpdate.songList).toHaveLength(1);
    expect(afterUpdate.songList[0].id).toBe('36507159061');

    manager.deleteFavList(created.info.id, [] as any);
    await tick();

    const afterDelete = await manager.readLocalStorage(created.info.id);
    expect(afterDelete).toBeUndefined();
  });

  it('writes both song fields together and only publishes successful saves', async () => {
    const manager = StorageManager.getInstance();
    const created = manager.addFavList('Test');
    await tick();
    const song = { id: '12', name: 'New title', originalName: 'Original' };
    const list = { ...created, songList: [song as any] };
    const patch = { 'ArtistOverride:12': ['Aster'] };
    const write = vi.mocked(chrome.storage.local.set);
    write.mockClear();
    write.mockImplementationOnce((_, done: any) => {
      Object.assign(chrome.runtime, { lastError: { message: 'quota' } });
      done();
      Object.assign(chrome.runtime, { lastError: null });
    });
    expect(await manager.updateFavList(list, patch)).toBe(false);
    expect(write).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledWith({ ...patch, [created.info.id]: list }, expect.any(Function));
    expect(manager.latestFavLists[0].songList).toHaveLength(0);
    expect(await manager.readLocalStorage('ArtistOverride:12')).toBeUndefined();
    expect(await manager.updateFavList(list, patch)).toBe(true);
    expect(manager.latestFavLists[0].songList[0]).toMatchObject(song);
    expect(await manager.readLocalStorage('ArtistOverride:12')).toEqual(['Aster']);
  });

  it('rejects ranking exports before changing the library', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    await importJson({ exportedAt: '2026-03-01', year: [], month: [], week: [] });
    await vi.waitFor(() => expect(alert).toHaveBeenCalledWith(expect.stringContaining('排行榜')));
    expect(chrome.storage.local.clear).not.toHaveBeenCalled();
    expect(chrome.storage.local.remove).not.toHaveBeenCalled();
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  it('keeps play counts and manual artist corrections when restoring a legacy backup', async () => {
    const manager = StorageManager.getInstance();
    const history = { '111': { days: { '2026-03-01': 3 } } };
    chrome.storage.local.set({ PlayCounts: history, 'ArtistOverride:111': ['Artist A'], 'FavList-old': { songList: [] } });
    const init = vi.spyOn(manager, 'initFavLists').mockResolvedValue();
    await importJson({
      MyFavList: ['FavList-test'],
      'FavList-test': { songList: [], info: { id: 'FavList-test', title: 'test' } },
    });
    await vi.waitFor(() => expect(init).toHaveBeenCalledOnce());
    expect(await manager.readLocalStorage('MyFavList')).toEqual(['FavList-test']);
    expect(await manager.readLocalStorage('PlayCounts')).toEqual(history);
    expect(await manager.readLocalStorage('ArtistOverride:111')).toEqual(['Artist A']);
    expect(await manager.readLocalStorage('FavList-old')).toBeUndefined();
  });

  it('supports lyric detail CRUD', async () => {
    const manager = StorageManager.getInstance();

    await manager.setLyricDetail('36507159061', { songMid: 'mid-1' });
    await manager.setLyricOffset('36507159061', 233);

    const detail = await manager.getLyricDetail('36507159061');
    expect(detail).toBeDefined();
    expect(detail?.lrcOffset).toBe(233);
    expect(detail?.lrc).toEqual({ songMid: 'mid-1' });
  });

  it('persists source metadata and player settings', async () => {
    const manager = StorageManager.getInstance();
    const created = manager.addFavList('Syncable List');
    await tick();

    manager.updateFavList({
      info: { ...created.info, source: { type: 'fav', mid: '1042352181' } },
      songList: [],
    } as any);
    await tick();

    const storedList = await manager.readLocalStorage(created.info.id);
    expect(storedList.info.source).toEqual({ type: 'fav', mid: '1042352181' });

    await manager.setPlayerSetting({ lyricFontSize: 18 });
    expect(await manager.getPlayerSetting()).toEqual({ lyricFontSize: 18 });
  });

  it('skips sync writes when a playlist payload exceeds sync per-item quota', async () => {
    const manager = StorageManager.getInstance();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const syncSetSpy = vi.spyOn(chrome.storage.sync, 'set');

    const created = manager.addFavList('Oversize Sync List');
    await tick();
    (chrome.storage.sync as any).QUOTA_BYTES_PER_ITEM = 128;
    (manager as any).hasWarnedSyncQuotaExceeded = false;
    syncSetSpy.mockClear();
    warnSpy.mockClear();

    manager.updateFavList({
      info: created.info,
      songList: [
        {
          id: 'song-1',
          bvid: 'BV1yNPbzjEVq',
          name: 'x'.repeat(512),
          singer: 'Singer',
          singerId: '1',
          cover: 'cover',
        } as any,
      ],
    } as any);
    await tick();

    expect(syncSetSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('sync storage skipped: playlist payload'));

    const saved = await manager.readLocalStorage(created.info.id);
    expect(saved.songList[0].name).toHaveLength(512);

    warnSpy.mockRestore();
  });
});
