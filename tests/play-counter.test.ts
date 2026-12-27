import { describe, expect, it } from 'vitest';
import { PlayCounter } from '../src/utils/playCounter';

const song = { id: '123', name: 'First', singer: 'Tester', cover: 'test', bvid: 'BV1' };
const at = (time: number, from = 0, id = song.id) => ({
  id, currentTime: time, duration: 100, played: { length: 1, start: () => from, end: () => time },
});

describe('play counter', () => {
  it('needs a started song, a real duration and actual playback into the final fifth', () => {
    const counter = new PlayCounter();
    expect(counter.progress(at(100))).toBeUndefined();
    counter.start(song);
    for (const duration of [0, NaN, Infinity, -1]) {
      expect(counter.progress({ ...at(99), duration })).toBeUndefined();
    }
    expect(counter.progress(at(0))).toBeUndefined();
    expect(counter.progress(at(79.99))).toBeUndefined();
    expect(counter.progress(at(94, 90))).toBeUndefined();
    expect(counter.progress(at(80))).toEqual(song);
  });

  it('ignores duplicate progress, pauses, seeking back and retrying the same song', () => {
    const counter = new PlayCounter();
    counter.start(song);
    expect(counter.progress(at(81))).toEqual(song);
    counter.start(song);
    expect(counter.progress(at(20))).toBeUndefined();
    expect(counter.progress(at(91))).toBeUndefined();
    counter.start(song);
    expect(counter.progress(at(100))).toBeUndefined();
    counter.end(song.id);
    expect(counter.progress(at(100))).toBeUndefined();
    counter.start(song);
    expect(counter.progress(at(82))).toEqual(song);
  });

  it('does not reuse played ranges from the previous loop after a seek', () => {
    const counter = new PlayCounter();
    counter.start(song);
    expect(counter.progress(at(99))).toEqual(song);
    counter.end(song.id);
    counter.start({ ...song, currentTime: 90 });
    expect(counter.progress(at(92))).toBeUndefined();
    counter.seek(5);
    counter.seek(98);
    expect(counter.progress(at(100))).toBeUndefined();
    counter.seek(75);
    expect(counter.progress(at(81))).toEqual(song);
  });

  it('counts a new CID independently and ignores late callbacks from the previous song', () => {
    const counter = new PlayCounter();
    counter.start(song);
    counter.start({ ...song, id: '456' });
    counter.end(song.id);
    expect(counter.progress(at(99))).toBeUndefined();
    expect(counter.progress(at(85, 0, '456'))?.id).toBe('456');
    counter.start(song);
    expect(counter.progress(at(85))).toEqual(song);
  });
});
