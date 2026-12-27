import React from 'react';
import { Fav as Table } from '../../src/components/Fav';
import { useArtists } from '../../src/components/useArtists';

export function Fav(props: Omit<React.ComponentProps<typeof Table>, 'artists'>) {
  const artists = useArtists(props.FavList.songList);
  return <Table {...props} artists={artists} />;
}
