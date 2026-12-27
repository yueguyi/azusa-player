import { describe, expect, it } from 'vitest';
import { indexSongs, withSongTitles } from '../src/utils/songTitles';

describe('shared song titles', () => {
  const source = { id: '43', name: 'Original', bvid: 'BV123', musicSrc: async () => 'url' };
  const legacy = { ...source, originalName: source.name, name: 'Legacy' };
  const recent = { ...legacy, name: 'Recent', nameEditedAt: 15 };
  const older = { ...legacy, name: 'Older', nameEditedAt: 10 };

  it('prefers a legacy edit over an unedited duplicate, regardless of playlist order', () => {
    for (const songs of [[source, legacy], [legacy, source]]) {
      const library = indexSongs(songs.map(song => ({ songList: [song] })));
      expect(library.get(source.id)).toBe(legacy);
    }
  });

  it('uses the latest edit in shared views and keeps playlist names and queue keys intact', () => {
    const library = indexSongs([recent, older, legacy, source].map(song => ({ songList: [song] })));
    const queue = [{ ...source, __PLAYER_KEY__: 'a' }, { ...source, id: '44', __PLAYER_KEY__: 'b' }];
    const updated = withSongTitles(queue, library);
    expect(updated[0]).toEqual({ ...queue[0], name: 'Recent', originalName: 'Original' });
    expect(updated[1]).toBe(queue[1]);
    expect(queue[0].name).toBe('Original');
    expect(older.name).toBe('Older');
    expect(withSongTitles(updated, library)).toBe(updated);
  });
});
