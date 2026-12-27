import React, { useEffect, useMemo, useRef, useState } from 'react';
import IconButton from '@mui/material/IconButton';
import DownloadIcon from '@mui/icons-material/Download';
import NearMeIcon from '@mui/icons-material/NearMe';
import LightModeIcon from '@mui/icons-material/LightMode';
import DarkModeIcon from '@mui/icons-material/DarkMode';
import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded';
import EqualizerRounded from '@mui/icons-material/EqualizerRounded';
import { browserApi } from '../platform/browserApi';
import { rankingExport, readRankings, withRankingTitles, type Boards, type TrackInfo } from '../utils/rankings';
import { artistNames, type ArtistCredit } from './useArtists';
import type { ArtistSong } from '../utils/artistSources';
import '../css/rankings.css';

type Props = {
  active: boolean;
  library: ReadonlyMap<string, ArtistSong>;
  lookupArtist?: (song: ArtistSong) => ArtistCredit | undefined;
  onPlay: (track: TrackInfo) => void;
  darkMode: boolean;
  canLocate: boolean;
  statsError: boolean;
  onToggleTheme: () => void;
  onLocate: () => void;
  onBack: () => void;
};

const periods = ['year', 'month', 'week'] as const;
const titles = { year: '年榜', month: '月榜', week: '周榜' };

function periodDates(date: Date) {
  const year = date.getFullYear();
  const month = date.getMonth();
  const monday = date.getDate() - ((date.getDay() + 6) % 7);
  const shortDate = (d: Date) => `${d.getMonth() + 1}月${d.getDate()}日`;
  return {
    year: `${year} 年`,
    month: `${year} 年 ${month + 1} 月`,
    week: `${shortDate(new Date(year, month, monday))} – ${shortDate(new Date(year, month, monday + 6))}`,
  };
}

type RankingView = ReturnType<typeof rankingExport>;

function download(data: RankingView) {
  const file = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = `Azusa-Rankings-${data.exportedAt}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

const Board = React.memo(function Board({ period, date, rows, onPlay }: {
  period: keyof Boards;
  date: string;
  rows: RankingView['year'];
  onPlay: (period: keyof Boards, id: string) => void;
}) {
  return (
    <section className='ranking-column' data-testid={`ranking-${period}`} aria-label={titles[period]}>
      <h2>{titles[period]}<span>{date}</span></h2>
      <div className='ranking-list'>
        <table aria-label={`${titles[period]}播放次数`}>
          <colgroup><col /><col className='ranking-artist' /><col className='ranking-count' /></colgroup>
          <thead>
            <tr><th scope='col'>歌曲名</th><th scope='col'>艺术家</th><th scope='col'>播放次数</th></tr>
          </thead>
          <tbody>
            {rows.map((track) => (
              <tr key={track.id} data-cid={track.id}>
                <td>
                  <div className='ranking-name'>
                    <span className='ranking-place'>{String(track.rank).padStart(2, '0')}</span>
                    <button type='button' title={track.name} onClick={() => onPlay(period, track.id)}>
                      {track.name}
                    </button>
                  </div>
                </td>
                <td title={track.artist}>{track.artist}</td>
                <td>{track.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && (
          <div className='ranking-empty'>
            <EqualizerRounded />
            <span>暂无播放记录</span>
          </div>
        )}
      </div>
    </section>
  );
});

export function Rankings({
  active, library, lookupArtist, onPlay, darkMode, canLocate, statsError, onToggleTheme, onLocate, onBack,
}: Props) {
  const [history, setHistory] = useState<{ date: Date; boards: Boards }>();
  const snapshot = useMemo(() => history && ({
    date: history.date, boards: withRankingTitles(history.boards, library),
  }), [history, library]);
  const [readError, setReadError] = useState(false);
  const back = useRef<HTMLButtonElement>(null);
  const themeLabel = darkMode ? '切换到浅色模式' : '切换到夜间模式';

  useEffect(() => {
    if (!active) return;
    const previous = document.querySelector<HTMLButtonElement>('[data-testid="open-rankings"]');
    back.current?.focus({ preventScroll: true });
    let revision = 0;
    let timer: number;
    const refresh = async () => {
      const current = ++revision;
      const date = new Date();
      const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, midnight.getTime() - date.getTime() + 50);
      try {
        const boards = await readRankings(date);
        if (current !== revision) return;
        setHistory({ date, boards });
        setReadError(false);
      } catch {
        if (current === revision) setReadError(true);
      }
    };
    const onChange = (changes: Record<string, unknown>) => {
      if ('PlayCounts' in changes) void refresh();
    };
    const changed = browserApi.storage.local.onChanged;
    changed?.addListener(onChange);
    if (!changed) window.addEventListener('azusa-play-counted', refresh);
    window.addEventListener('focus', refresh);
    void refresh();
    return () => {
      revision++;
      window.clearTimeout(timer);
      changed?.removeListener(onChange);
      window.removeEventListener('azusa-play-counted', refresh);
      window.removeEventListener('focus', refresh);
      previous?.focus({ preventScroll: true });
    };
  }, [active]);

  // Use the original record, including the cover and uploader omitted from the export.
  const play = React.useCallback((period: keyof Boards, id: string) => {
    const track = snapshot?.boards[period].find(item => item.id === id);
    if (track) onPlay(track);
  }, [snapshot, onPlay]);

  const view = useMemo(() => {
    if (!snapshot || !lookupArtist) return;
    return rankingExport(snapshot.boards, snapshot.date, track => {
      const song = library.get(track.id);
      const credit = lookupArtist({
        id: track.id,
        name: track.name,
        originalName: song?.originalName || track.originalName || song?.name,
        bvid: track.bvid || song?.bvid,
      });
      return artistNames(credit).join(' / ');
    });
  }, [snapshot, library, lookupArtist]);
  const cover = snapshot?.boards.year[0]?.cover;
  const dates = snapshot && periodDates(snapshot.date);
  return (
    <section
      id='play-rankings'
      data-testid='rankings'
      aria-label='排行榜'
      className='rankings-page'
      data-active={active}
      ref={(node) => { if (node) node.inert = !active; }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onBack();
        if (e.code === 'Space' && e.target instanceof Element && e.target.closest('button')) e.stopPropagation();
      }}
    >
      {cover && <img className='rankings-cover' src={cover} alt='' referrerPolicy='no-referrer' />}
      <div className='rankings-glass'>
        <div className='rankings-tools'>
          <IconButton title={themeLabel} aria-label={themeLabel} data-testid='ranking-theme' onClick={onToggleTheme}>
            {darkMode ? <LightModeIcon /> : <DarkModeIcon />}
          </IconButton>
          <IconButton title='定位当前播放歌曲' aria-label='定位当前播放歌曲' data-testid='ranking-locate'
            disabled={!canLocate} onClick={onLocate}>
            <NearMeIcon />
          </IconButton>
          <IconButton title='导出排行榜' aria-label='导出排行榜' data-testid='export-rankings'
            disabled={!view || readError} onClick={() => view && download(view)}>
            <DownloadIcon />
          </IconButton>
        </div>
        <div className='rankings-columns'>
          {view && dates && periods.map((period) => (
            <Board key={period} period={period} date={dates[period]} rows={view[period]} onPlay={play} />
          ))}
        </div>
        <IconButton className='rankings-back' ref={back} title='返回主页面' aria-label='返回主页面'
          data-testid='close-rankings' onClick={onBack}>
          <ChevronRightRounded />
        </IconButton>
        {(readError || statsError || !snapshot?.boards.year.length) && (
          <div className='rankings-notice' role='status'>
            {readError ? '暂时无法读取播放次数' : statsError ? '播放次数保存失败，请检查扩展存储空间' :
              '歌曲播放到 80% 时计入一次'}
          </div>
        )}
      </div>
    </section>
  );
}
