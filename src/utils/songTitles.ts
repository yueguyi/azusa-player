export type NamedSong = {
  id: string;
  name: string;
  originalName?: string;
  nameEditedAt?: number;
};

export type SongIndex = ReadonlyMap<string, NamedSong>;

// A playlist keeps its own title. Shared views use the last explicit edit.
// Older edits have originalName but no timestamp.
export function indexSongs<T extends NamedSong>(lists: { songList: T[] }[]) {
  const byId = new Map<string, T>();
  for (const list of lists) {
    for (const song of list.songList) {
      const id = String(song.id);
      const previous = byId.get(id);
      if (previous?.originalName && (!song.originalName ||
        (previous.nameEditedAt ?? 0) > (song.nameEditedAt ?? 0))) continue;
      byId.set(id, song);
    }
  }
  return byId;
}

export function withSongTitle<T extends NamedSong>(song: T, library: SongIndex): T {
  const edit = library.get(String(song.id));
  if (!edit?.originalName || !edit.name || edit.name === song.name) return song;
  return { ...song, name: edit.name, originalName: edit.originalName };
}

export function withSongTitles<T extends NamedSong>(songs: T[], library: SongIndex): T[] {
  if (!library.size) return songs;
  const updated = songs.map(song => withSongTitle(song, library));
  return updated.some((song, i) => song !== songs[i]) ? updated : songs;
}
