import React, { useRef, useState } from 'react';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import DialogActions from '@mui/material/DialogActions';
import TextField from '@mui/material/TextField';
import { anonymousArtist, splitArtists, type ArtistSong } from '../utils/artistSources';
import { extractSongName, searchLyricOptions } from '../utils/Data';
import type { ArtistCredit } from './useArtists';
import '../css/artist.css';

type CellProps = {
  names: string[];
  onFilter: (name: string) => void;
};

export function ArtistCell({ names, onFilter }: CellProps) {
  return (
    <div className='artist-cell'>
      {names.map((name, i) => (
        <React.Fragment key={name}>
          {i > 0 && <span className='artist-divider'>/</span>}
          <button
            type='button' className='artist-name' data-testid='artist-filter' onClick={() => onFilter(name)}
            onKeyDown={e => { if (e.code === 'Space') e.stopPropagation(); }}
          >
            {name}
          </button>
        </React.Fragment>
      ))}
    </div>
  );
}

type EditorProps = {
  credit?: ArtistCredit;
  song: ArtistSong;
  onSave: (name: string, artists?: string[]) => Promise<void>;
  onClose: () => void;
};

export function SongInfoEditor({ song, credit, onClose, onSave }: EditorProps) {
  const [title, setTitle] = useState(song.name);
  const [artistInput, setArtistInput] = useState<string>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [options, setOptions] = useState<string[]>();
  const lookup = useRef(0);
  const name = title.trim();
  const value = artistInput ?? credit?.names.join(' / ') ?? '';
  const names = splitArtists(value);
  const canSave = !!name && (!value.trim() || names.length > 0) && !saving;

  const save = async (reset = false) => {
    if (saving || !name || (!reset && !canSave)) return;
    setSaving(true);
    try {
      // An untouched field must not turn an automatic match into a manual override.
      const changed = artistInput !== undefined && value.trim() !== (credit?.names.join(' / ') ?? '');
      await onSave(name, reset ? [] : changed ? names : undefined);
      onClose();
    } catch {
      setSaving(false);
      setError('保存失败，请检查本地存储空间后重试。');
    }
  };

  const changeTitle = (next: string) => {
    lookup.current++;
    setTitle(next);
    setOptions(undefined);
    setLookingUp(false);
    setError('');
  };

  // Look up the draft title only on request. Ignore results for a previous title.
  const findCandidates = async () => {
    const request = ++lookup.current;
    setError('');
    setLookingUp(true);
    try {
      await searchLyricOptions(extractSongName(name), (items: Array<{ label: string }>) => {
        if (request !== lookup.current) return;
        const artists = items.map(item => item.label.split(' / ').slice(1).join(' / ').trim());
        setOptions([...new Set(artists.filter(Boolean))].slice(0, 6));
      });
    } catch {
      if (request === lookup.current) setError('暂时无法查询候选，可以直接填写艺术家。');
    } finally {
      if (request === lookup.current) setLookingUp(false);
    }
  };

  return (
    <Dialog
      open maxWidth='xs' fullWidth className='artist-dialog' onClose={saving ? undefined : onClose}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement && !e.nativeEvent.isComposing) {
          e.preventDefault();
          void save();
        }
        if (e.code === 'Space') e.stopPropagation();
      }}
    >
      <DialogTitle>编辑歌曲信息</DialogTitle>
      <DialogContent>
        <div className='song-info-fields'>
          <TextField
            fullWidth autoFocus size='small' label='歌曲名'
            inputProps={{ 'aria-label': '歌曲名' }}
            value={title} onChange={(e) => changeTitle(e.target.value)}
            disabled={saving} error={!name} helperText={!name ? '请输入歌曲名' : undefined}
          />
          <TextField
            fullWidth size='small' label='艺术家姓名' placeholder={anonymousArtist}
            InputLabelProps={{ shrink: true }}
            inputProps={{ 'aria-label': '艺术家姓名', maxLength: 256 }}
            value={value} onChange={(e) => setArtistInput(e.target.value)} disabled={saving}
          />
        </div>
        <p>歌名同步到播放栏和排行榜，其他歌单保留原名。艺术家跨歌单共享，多人用 / 分隔。</p>
        <Button size='small' sx={{ px: 0 }} disabled={!name || lookingUp || saving} onClick={findCandidates}>
          {lookingUp ? '查询中…' : '用歌名在 QQ 音乐查找候选'}
        </Button>
        {options && (
          <div className='artist-options'>
            {options.length ? options.map(option => (
              <button type='button' key={option} onClick={() => setArtistInput(option)}>{option}</button>
            )) : '未找到候选'}
          </div>
        )}
        {error && <div role='alert'>{error}</div>}
      </DialogContent>
      <DialogActions>
        {credit?.source === 'manual' && (
          <Button sx={{ mr: 'auto' }} disabled={saving || !name} onClick={() => save(true)}>恢复自动识别</Button>
        )}
        <Button disabled={saving} onClick={onClose}>取消</Button>
        <Button className='artist-save' disabled={!canSave} onClick={() => save()}>保存</Button>
      </DialogActions>
    </Dialog>
  );
}
