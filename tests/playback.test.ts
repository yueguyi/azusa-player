import { describe, expect, it, vi } from 'vitest';
import { audioCandidates, PlaybackAttempts } from '../src/utils/playback';

describe('audio recovery', () => {
  it('uses all distinct alternatives, including equal bitrate tracks and snake_case backups', () => {
    expect(audioCandidates([
      { codecs: 'mp4a.40.2', bandwidth: 110756, baseUrl: 'https://a.test/x', backupUrl: ['https://a.test/x', 'https://a.test/y', 'https://b.test/x'] },
      { codecs: 'mp4a.40.2', bandwidth: 110756, base_url: 'https://c.test/y', backup_url: ['https://d.test/z'] },
      { codecs: 'mp4a.40.5', bandwidth: 54047, baseUrl: 'https://e.test/z' },
      { codecs: 'mp4a.40.2', bandwidth: 200000 },
    ])).toEqual(['https://a.test/x', 'https://b.test/x', 'https://c.test/y', 'https://d.test/z', 'https://e.test/z', 'https://a.test/y']);
  });

  it('only consumes a matching media error once and stops at exhaustion', async () => {
    const attempts = new PlaybackAttempts();
    attempts.onStatus = vi.fn();
    expect(await attempts.start('11', async () => ['first', 'backup'])).toBe('first');
    expect(attempts.next('12', 'first')).toBeUndefined();
    expect(attempts.next('11', 'first')).toBe('backup');
    expect(attempts.next('11', 'first')).toBeUndefined();
    expect(attempts.next('11', 'backup')).toBeNull();
    expect(attempts.next('11', 'backup')).toBeUndefined();
    expect(attempts.onStatus).toHaveBeenLastCalledWith({ cid: '11', reason: expect.stringContaining('2') });
    expect(await attempts.start('11', async () => ['fresh'])).toBe('fresh');
    expect(attempts.onStatus).toHaveBeenLastCalledWith(null);
  });

  it('prevents a late response from replacing the current song', async () => {
    const attempts = new PlaybackAttempts();
    let finish!: (urls: string[]) => void;
    const pending = attempts.start('old', () => new Promise(resolve => { finish = resolve; }));
    expect(await attempts.start('new', async () => ['a', 'b'])).toBe('a');
    finish(['late']);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(attempts.next('new', 'a')).toBe('b');
  });

  it('reports a timed-out lookup and accepts a new attempt for the same song', async () => {
    vi.useFakeTimers();
    try {
      const attempts = new PlaybackAttempts();
      attempts.onStatus = vi.fn();
      const lookup = attempts.start('11', signal => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }));
      vi.advanceTimersByTime(12000);
      await expect(lookup).rejects.toMatchObject({ name: 'AbortError' });
      expect(attempts.onStatus).toHaveBeenCalledWith({ cid: '11', reason: expect.stringContaining('超时') });
      await expect(attempts.start('11', async () => ['fresh'])).resolves.toBe('fresh');
      expect(attempts.onStatus).toHaveBeenLastCalledWith(null);
    } finally {
      vi.useRealTimers();
    }
  });
});
