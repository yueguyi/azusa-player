export const anonymousArtist = '佚名';
export type ArtistSong = { id: string; name: string; originalName?: string; singer?: string; bvid?: string };
export type ArtistVideo = { title: string; desc?: string; pages?: Array<{ cid: string | number; part: string }> };
export type ArtistGuess = {
  names: string[];
  source: 'title' | 'video' | 'description' | 'collection' | 'lyrics';
};

export function artistKey(text: string): string {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

const unique = (names: string[]) => {
  const seen = new Set<string>();
  return names.filter((name) => {
    const key = artistKey(name);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export function splitArtists(text: string): string[] {
  // Preserve compact band initials such as AC/DC and names containing '&'.
  const pieces = text
    .replace(/[(（]((?:feat(?:uring)?|ft)\b[^)）]*)[)）]/gi, ' $1')
    .replace(/(?:^|\s+)(?:feat(?:uring)?|ft)(?:\.\s*|\s+)/gi, '、')
    .split(/[／、;；,，\n]|\s+\/\s+/)
    .flatMap((piece) => /^\s*[A-Z]{2,3}\/[A-Z]{2,3}\s*$/.test(piece) ? [piece] : piece.split('/'))
    .map((piece) => piece.trim());
  return unique(pieces);
}

function cleanTitle(text: string): string {
  return text.trim()
    .replace(/^(?:(?:【[^】]*】|\[[^\]]*\])\s*)+/, '')
    .replace(/(?:\s*(?:【[^】]*】|\[[^\]]*\]))+$/, '')
    .replace(/^\d{1,3}[.、]\s*(?=\D)/, '')
    .trim();
}

// Be conservative with video headings, which often contain promotional text,
// genres, or a show title where a performer would normally appear.
function candidate(raw?: string): string[] {
  if (!raw) return [];
  const value = raw.trim();
  if (!value || value.length > 72 || !/\p{L}/u.test(value)) return [];
  if (/[《》【】「」“”!?！？。｜|:：\n]|https?|\s[-–—]\s/i.test(value)) return [];
  if (/字幕|合辑|合集|歌单|精选|专辑|录音棚|主题曲|片[头尾]曲|百万|推荐|盘点|助眠|氛围|翻唱|原唱|歌词|无损|现场版|铃声|歌曲|音乐人|第.季|原声|完整版|官方|计划$|试听/.test(value)) return [];
  if (/^(?:群星|流行|电子|经典|轻音乐|纯音乐|音乐|钢琴|华语|欧美|日语|各种|various artists|unknown(?: artist)?|MV|OST|BGM|DJ|ED|OP|live|cover|lo-?fi)$/i.test(value)) return [];
  return splitArtists(value);
}

function credit(text: string): string[] {
  // Explicit performer credits take precedence over composers. Ignore mixed
  // track lists rather than applying the first credit to the entire video.
  for (const role of [
    /(?:^|[\s【（(，,;；|｜])(?:演唱|歌手|翻唱|主唱|演奏|艺术家|vocal(?:s)?|artist)\s*[:：]\s*([^\r\n【】()（）;；|｜]+)/gi,
    /(?:^|[\s【（(，,;；|｜])(?:作曲|作编曲|composer|music by)\s*[:：]\s*([^\r\n【】()（）;；|｜]+)/gi,
  ]) {
    const credits = Array.from(text.matchAll(role), (match) =>
      match[1].split(/[\s，,]+(?:作词|作曲|编曲|混音|制作|原唱|词|曲|lyrics|mix|music|vocal|artist|composer)\s*[:：]/i)[0]);
    if (credits.length) return unique(credits).length === 1 ? candidate(credits[0]) : [];
  }
  return [];
}

function fromTitle(text: string): string[] {
  const explicit = credit(text);
  if (explicit.length) return explicit;
  const title = cleanTitle(text).replace(/[(（][^()（）]*\s[-–—]\s[^()（）]*[)）]$/, '').trim();
  const quoted = title.match(/^《[^》]+》\s*[-–—/／]\s*(.+)$/);
  if (quoted) return candidate(quoted[1]);
  const before = title.match(/^(.+?)\s*(?:[-–—]\s*)?《[^》]+》/);
  if (before) return candidate(before[1]);
  const pair = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (pair && !/^(?:feat(?:uring)?|ft)\b/i.test(pair[2])) return candidate(pair[1]);
  const reverse = title.match(/^[^/]+\s+\/\s+([^/]+)$/);
  return candidate(reverse?.[1]);
}

function collectionArtist(video: ArtistVideo): string[] {
  const title = cleanTitle(video.title);
  // A biography at the start of the description can disambiguate a heading
  // that contains both a genre and a person's name.
  const bio = video.desc?.trim().match(/^([^\n（(]{1,45})[（(](?:本名|原名|艺名|出生于)/);
  if (bio && artistKey(title).includes(artistKey(bio[1]))) return candidate(bio[1]);
  const bracket = video.title.match(/^【([^】]+)】\s*(?:音乐|歌曲|单曲|作品)?(?:精选|合辑|合集|全集|作品集)/);
  if (bracket) return candidate(bracket[1]);
  const heading = title.split(/[|｜]/)[0].trim();
  if (/^(?:轻|纯|流行|热门|经典|电子|最新|网络|华语|欧美|治愈|日系|英文|中文)+(?:音乐|歌曲|单曲|作品)?(?:合集|精选|合辑|全集|作品集)/.test(heading)) return [];
  const compilation = heading.match(/^(.+?)(?:的)?(?:作品|音乐|歌曲|单曲)?(?:精选集?|合集|合辑|全集|作品集)(?:$|[（(\s])/);
  if (compilation) {
    const names = candidate(compilation[1].replace(/^.*(?:DJ|制作人|音乐人|歌手|演奏家)\s+/i, ''));
    if (names.length && names[0].length > 1) return names;
  }
  const album = title.match(/(?:专辑|唱片|album)\s*[:：]?\s*([^《》|｜]+?)\s*(?:[-–—]\s*)?《[^》]+》/i);
  const byArtist = heading.match(/^(.+?)\s*(?:全新|最新|新)?(?:专辑|唱片)\s*《[^》]+》/);
  return candidate(album?.[1] || byArtist?.[1]);
}

function fromLyrics(name: string, option?: { label?: string; manual?: boolean } | null): string[] {
  if (typeof option?.label !== 'string') return [];
  const match = option.label.match(/^(?:\d+\.\s*)?(.+?)\s+\/\s+(.+)$/);
  if (!match) return [];
  const quoted = [...name.matchAll(/《([^》]+)》/g)];
  const expected = quoted.length === 1 ? quoted[0][1] : cleanTitle(name);
  if (!option.manual && artistKey(expected) !== artistKey(match[1])) return [];
  return candidate(match[2]);
}

export function inferArtists(
  song: ArtistSong,
  lyricOption?: { label?: string; manual?: boolean } | null,
  video?: ArtistVideo,
): ArtistGuess | undefined {
  // Song.singer is Bilibili's uploader and provides no evidence of authorship.
  const part = video?.pages?.find((page) => String(page.cid) === String(song.id))?.part;
  // Keep the original credit even after the user shortens the display title.
  const title = song.originalName || song.name;
  const feature = (part || title).match(/(?:^|[\s(（])(?:feat(?:uring)?|ft)(?:\.\s*|\s+)([^()（）【】[\]]+)/i);
  const guests = candidate(feature?.[1]?.split(/\s+[-–—]\s+/)[0]);
  const result = (names: string[], source: ArtistGuess['source']): ArtistGuess =>
    ({ names: unique([...names, ...guests]), source });

  // Multi-part uploads often use "album - track" as their chapter titles.
  const collection = video && collectionArtist(video);
  if (collection?.length && (video?.pages?.length || 0) > 1) return result(collection, 'collection');
  let names = fromTitle(title);
  if (names.length) return result(names, 'title');
  if (video) {
    if (part && part !== title) {
      names = fromTitle(part);
      if (names.length) return result(names, 'video');
    }
    if (collection?.length) return result(collection, 'collection');
    names = credit(video.desc || '');
    if (names.length) return result(names, 'description');
    names = fromTitle(video.title);
    if (names.length) return result(names, 'video');
  }
  names = fromLyrics(title, lyricOption);
  if (!names.length && title !== song.name) names = fromLyrics(song.name, lyricOption);
  if (names.length) return result(names, 'lyrics');
  return undefined;
}
