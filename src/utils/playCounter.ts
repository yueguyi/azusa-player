import type { TrackInfo } from './rankings';

type Progress = {
  id: string | number;
  duration: number;
  currentTime: number;
  played?: TimeRanges;
};

// A play event can also mean resume or CDN failover. Only a different CID
// or a completed round starts a new count for the same player.
export class PlayCounter {
  private track?: TrackInfo;
  private counted = false;
  private segmentStart = 0;

  start(track: TrackInfo & { currentTime?: number }) {
    if (!track.id) return;
    const id = String(track.id);
    if (id !== this.track?.id) {
      this.counted = false;
      this.segmentStart = track.currentTime || 0;
    }
    this.track = {
      id, name: track.name, singer: track.singer, cover: track.cover, bvid: track.bvid,
      originalName: track.originalName,
    };
  }

  seek(position: number) {
    // The same media element can retain played ranges from an earlier loop.
    this.segmentStart = position;
  }

  progress(info: Progress): TrackInfo | undefined {
    if (!this.track || this.counted || this.track.id !== String(info.id)) return;
    const { duration, currentTime, played } = info;
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(currentTime)) return;
    const threshold = duration * 0.8;
    if (currentTime < threshold || this.segmentStart >= threshold) return;

    // Seeking also emits timeupdate. The media must actually have played
    // across the threshold, even if the tab was in the background.
    if (played) {
      let crossed = false;
      for (let i = 0; i < played.length; i++) {
        if (played.start(i) < threshold && played.end(i) >= threshold) {
          crossed = true;
          break;
        }
      }
      if (!crossed) return;
    }
    this.counted = true;
    return this.track;
  }

  end(id: string | number) {
    if (this.track?.id === String(id)) this.track = undefined;
  }
}
