type AudioStream = {
  bandwidth?: number;
  id?: number;
  codecs?: string;
  baseUrl?: string;
  base_url?: string;
  backupUrl?: string[];
  backup_url?: string[];
};

// Keep all server-provided choices. Prefer another host at the same bitrate over
// immediately retrying the failed host. Never rewrite a URL or its query string.
export function audioCandidates(streams: AudioStream[] = []): string[] {
  const score = (s: AudioStream) => Number(s.bandwidth || s.id || 0);
  const aac = (s: AudioStream) => Number(String(s.codecs).includes('mp4a'));
  const ordered = [...streams].filter(Boolean).sort((a, b) => aac(b) - aac(a) || score(b) - score(a));
  const unique = new Set<string>();
  for (const s of ordered) {
    const backups = s.backupUrl || s.backup_url || [];
    for (const url of [s.baseUrl || s.base_url, ...(Array.isArray(backups) ? backups : [])]) {
      if (typeof url === 'string' && url.trim()) unique.add(url);
    }
  }
  const hosts = new Set<string>();
  const first: string[] = [];
  const rest: string[] = [];
  for (const url of unique) {
    let host: string;
    try { host = new URL(url).hostname; } catch { host = url; }
    (hosts.has(host) ? rest : first).push(url);
    hosts.add(host);
  }
  return [...first, ...rest];
}

export type PlaybackFailure = { cid: string; reason: string };
type Attempt = { cid: string; controller: AbortController; urls: string[]; index: number };

// One player per popup document. A new selection invalidates both pending
// metadata and late media errors from the previous selection.
export class PlaybackAttempts {
  private active?: Attempt;
  onStatus?: (failure: PlaybackFailure | null) => void;

  reset() {
    this.active?.controller.abort();
    this.active = undefined;
  }

  async start(cid: string, resolve: (signal: AbortSignal) => Promise<string[]>): Promise<string> {
    this.reset();
    const attempt: Attempt = { cid, controller: new AbortController(), urls: [], index: 0 };
    this.active = attempt;
    const timer = setTimeout(() => attempt.controller.abort(), 12000);
    try {
      const urls = await resolve(attempt.controller.signal);
      if (this.active !== attempt) throw new DOMException('Track changed', 'AbortError');
      if (!urls.length) throw new Error('没有可用的音轨');
      attempt.urls = urls;
      this.onStatus?.(null);
      return urls[0];
    } catch (error) {
      if (this.active === attempt) {
        const reason = attempt.controller.signal.aborted ? '获取音频地址超时' : '未能获取可用音轨';
        this.onStatus?.({ cid, reason });
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  // undefined means stale or duplicate event, null means exhausted.
  next(cid: string, failed: string, code: number): string | null | undefined {
    const attempt = this.active;
    if (!attempt || attempt.cid !== cid || attempt.urls[attempt.index] !== failed) return;
    const next = attempt.urls[++attempt.index];
    console.warn('[azusa-player] media error', { cid, code, tried: attempt.index, total: attempt.urls.length });
    if (next) return next;
    this.onStatus?.({ cid, reason: `已尝试全部 ${attempt.index} 个音频地址，仍无法播放` });
    return null;
  }
}

export const playback = new PlaybackAttempts();
