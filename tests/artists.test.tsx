/** @vitest-environment jsdom */

import React from 'react';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createChromeMock } from './helpers/chrome-mock';
import { useArtists, videoCredits } from '../src/components/useArtists';
import { Fav } from './helpers/FavWithArtists';
import { fetchVideoInfo } from '../src/utils/Data';

vi.mock('../src/utils/Data', () => ({ fetchVideoInfo: vi.fn(), getRandomHeaderGIF: () => 'header.gif' }));

const parts = [
  { id: '10', bvid: 'BV1abcde1234', name: 'Dark Days', singer: 'Video channel' },
  { id: '11', bvid: 'BV1abcde1234', name: 'Intro', singer: 'Video channel' },
];
const video = {
  title: '合成器DJ Timecop1983精选',
  pages: parts.map(({ id, name }) => ({ cid: Number(id), part: name })),
};
const oldLyric = { id: '10', lrc: { label: '0. Dark Days / Wrong' } };

beforeEach(() => {
  const { chromeMock } = createChromeMock({ LyricMappings: [oldLyric] });
  (globalThis as any).chrome = chromeMock;
  vi.mocked(fetchVideoInfo).mockReset();
});

describe('artist attribution', () => {
  it('keeps all cached artists ready across switches without rereading storage', () => {
    const { chromeMock } = createChromeMock({
      LyricMappings: [oldLyric],
      'ArtistVideo:BV1abcde1234': videoCredits(video),
      'ArtistOverride:11': ['Manual'],
      PlayCounts: {},
    });
    const local = chromeMock.storage.local;
    Object.assign(local, { getKeys: (cb: (keys: string[]) => void) => cb([
      'LyricMappings', 'ArtistVideo:BV1abcde1234', 'ArtistOverride:11', 'PlayCounts',
    ]) });
    (globalThis as any).chrome = chromeMock;
    const other = [{ id: '20', name: 'Other - Intro', bvid: '', singer: 'Uploader' }];
    const { result, rerender } = renderHook((songs) => useArtists(songs), { initialProps: other });
    expect(result.current.ready).toBe(true);
    for (let n = 0; n < 3; n++) {
      rerender(parts);
      expect(result.current.credits.get('10')?.names).toEqual(['Timecop1983']);
      expect(result.current.credits.get('11')?.names).toEqual(['Manual']);
      rerender(other);
      expect(result.current.credits.get('20')?.names).toEqual(['Other']);
    }
    expect(local.get).toHaveBeenCalledOnce();
    expect(local.get.mock.calls[0][0]).not.toContain('PlayCounts');
  });

  it('applies edits made during startup and syncs an inactive playlist before switching', () => {
    const { chromeMock } = createChromeMock();
    (globalThis as any).chrome = chromeMock;
    const local = chromeMock.storage.local;
    let finish!: (data: Record<string, unknown>) => void;
    let change!: (changes: Record<string, chrome.storage.StorageChange>) => void;
    local.get.mockImplementation((_keys, cb) => { finish = cb; });
    const removeListener = vi.fn();
    Object.assign(local, {
      onChanged: { addListener: (cb: typeof change) => { change = cb; }, removeListener },
    });
    const { result, rerender, unmount } = renderHook((songs) => useArtists(songs), {
      initialProps: [parts[0]],
    });
    expect(result.current.ready).toBe(false);
    act(() => {
      change({ 'ArtistOverride:10': { newValue: ['Edited'] } });
      finish({ 'ArtistOverride:10': ['Stale'], 'ArtistVideo:BV1abcde1234': videoCredits(video) });
    });
    expect(result.current.credits.get('10')?.names).toEqual(['Edited']);
    act(() => change({ 'ArtistOverride:11': { newValue: ['Guest'] } }));
    rerender([parts[1]]);
    expect(result.current.credits.get('11')?.names).toEqual(['Guest']);
    act(() => change({ 'ArtistOverride:11': { oldValue: ['Guest'] } }));
    expect(result.current.credits.get('11')?.names).toEqual(['Timecop1983']);
    unmount();
    expect(removeListener).toHaveBeenCalledWith(change);
  });

  it('applies one collection lookup and preserves a correction made while waiting', async () => {
    let respond!: (info: any) => void;
    vi.mocked(fetchVideoInfo).mockReturnValue(new Promise(resolve => { respond = resolve; }));
    const { result } = renderHook(() => useArtists(parts));
    expect(result.current.credits.get('10')?.source).toBe('lyrics');
    await waitFor(() => expect(fetchVideoInfo).toHaveBeenCalledOnce());
    await act(async () => result.current.save('10', ['Chosen']));
    await act(async () => respond(video));
    expect(result.current.credits.get('10')).toEqual({ names: ['Chosen'], source: 'manual' });
    expect(result.current.credits.get('11')?.names).toEqual(['Timecop1983']);
    await act(async () => result.current.save('10', []));
    expect(result.current.credits.get('10')?.names).toEqual(['Timecop1983']);
    expect(fetchVideoInfo).toHaveBeenCalledOnce();
  });

  it('ignores late metadata after a playlist change', async () => {
    let respond!: (info: any) => void;
    vi.mocked(fetchVideoInfo).mockReturnValue(new Promise(resolve => { respond = resolve; }));
    const { result, rerender } = renderHook((list) => useArtists(list), { initialProps: parts });
    await waitFor(() => expect(fetchVideoInfo).toHaveBeenCalledOnce());
    rerender([{ id: '42', name: 'Aster - Evening', singer: 'Channel', bvid: 'BV1abcde4567' }]);
    await act(async () => respond(video));
    expect(result.current.credits.get('42')?.names).toEqual(['Aster']);
    expect(result.current.credits.has('10')).toBe(false);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  it('uses the cached response for separate parts on later loads and never copies the UP name', () => {
    chrome.storage.local.set({ 'ArtistVideo:BV1abcde1234': videoCredits(video) });
    const list = [...parts, { id: '12', name: 'Uncredited', singer: 'Uploader', bvid: '' }];
    const { result } = renderHook(() => useArtists(list));
    expect(result.current.credits.get('10')?.names).toEqual(['Timecop1983']);
    expect(result.current.credits.get('11')?.names).toEqual(['Timecop1983']);
    expect(result.current.credits.has('12')).toBe(false);
    expect(fetchVideoInfo).not.toHaveBeenCalled();
  });
});

it('edits only the clicked row, keeps drafts on failure, and retries both fields together', async () => {
  const user = userEvent.setup();
  const rename = vi.fn().mockRejectedValueOnce(new Error('quota')).mockResolvedValue(undefined);
  const list = {
    info: { title: 'One', id: 'FavList-one' },
    songList: [{ id: 's1', name: 'Intro' }, { id: 's2', name: 'Outro' }],
  };
  render(<Fav
    FavList={list} onSongIndexChange={vi.fn()} onAddOneFromFav={vi.fn()}
    handleDelteFromSearchList={vi.fn()} handleAddToFavClick={vi.fn()}
    handleDeleteSongs={vi.fn()} handleRenameSong={rename}
  />);
  await user.click(screen.getAllByRole('checkbox')[1]);
  await user.click(screen.getByRole('button', { name: '编辑歌曲信息 Outro' }));
  const title = screen.getByLabelText('歌曲名');
  const artist = screen.getByLabelText('艺术家姓名');
  expect(artist).toHaveAttribute('placeholder', '佚名');
  await user.clear(title);
  expect(screen.getByRole('button', { name: '保存' })).toBeDisabled();
  await user.type(title, 'Ending');
  await user.type(artist, 'Aster / Guest{Enter}');
  expect(await screen.findByRole('alert')).toHaveTextContent('保存失败');
  expect(title).toHaveValue('Ending');
  expect(artist).toHaveValue('Aster / Guest');
  expect(screen.getAllByText('佚名')).toHaveLength(2);
  expect(rename).toHaveBeenCalledWith('FavList-one', 's2', 'Ending', expect.anything(), {
    'ArtistOverride:s2': ['Aster', 'Guest'],
  });
  await user.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByRole('button', { name: 'Aster' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '佚名' })).toBeInTheDocument();
  expect(rename).toHaveBeenCalledTimes(2);
  expect(chrome.storage.local.set).not.toHaveBeenCalled();
});

it('finds the full set from a narrowed song search and restores the search on clear', async () => {
  const user = userEvent.setup();
  const play = vi.fn();
  const list = {
    info: { title: 'One', id: 'test' },
    songList: [
      { id: 's1', name: 'Blue - Night' }, { id: 's2', name: 'BLUE - Day' },
      { id: 's3', name: 'Blues - Morning' },
    ],
  };
  render(<Fav
    FavList={list} onSongIndexChange={play} onAddOneFromFav={vi.fn()}
    handleDelteFromSearchList={vi.fn()} handleAddToFavClick={vi.fn()}
    handleDeleteSongs={vi.fn()} handleRenameSong={vi.fn()}
  />);
  const search = screen.getByLabelText('搜索歌曲');
  await user.type(search, 'Night');
  await user.click(screen.getAllByRole('checkbox')[1]);
  await user.click(screen.getByRole('button', { name: 'Blue' }));
  expect(screen.getByRole('button', { name: 'BLUE - Day' })).toBeInTheDocument();
  expect(screen.queryByText('Blues - Morning')).toBeNull();
  expect(screen.getByRole('button', { name: '加入播放列表(0)' })).toBeDisabled();
  await user.click(screen.getByTestId('clear-artist-filter'));
  expect(search).toHaveValue('Night');
  expect(screen.queryByText('BLUE - Day')).toBeNull();
  expect(play).not.toHaveBeenCalled();
});
