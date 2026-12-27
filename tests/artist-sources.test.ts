import { describe, expect, it } from 'vitest';
import { artistKey, inferArtists, splitArtists } from '../src/utils/artistSources';

const song = (name: string) => ({ id: '11', name, singer: '视频搬运站' });
const pages = [{ cid: 10, part: 'Another Day' }, { cid: '11', part: 'Dark Days' }];

describe('artist names', () => {
  it('normalizes names for comparison but preserves display spelling and band names', () => {
    expect(artistKey('　Ｔhe   Band  ')).toBe('the band');
    expect(splitArtists('AC/DC / Simon & Garfunkel、Alpha feat. Beta；ＡＬＰＨＡ')).toEqual([
      'AC/DC', 'Simon & Garfunkel', 'Alpha', 'Beta',
    ]);
    expect(splitArtists(' / ; ')).toEqual([]);
  });
});

describe('artist inference', () => {
  it('keeps original title and lyric credits when shortening a song name', () => {
    const renamed = { ...song('Short'), originalName: 'Aster - Track (ft. Guest)' };
    expect(inferArtists(renamed)?.names).toEqual(['Aster', 'Guest']);
    const plain = { ...renamed, originalName: 'Track' };
    expect(inferArtists(plain, { label: '0. Track / Singer' })?.names).toEqual(['Singer']);
    expect(inferArtists(plain, { label: '0. Short / Other' })?.names).toEqual(['Other']);
  });

  it.each([
    ['【中英字幕】01. The Midnight - Night Skies (Official Audio)', ['The Midnight']],
    ['[双字] Artist A feat. Guest B - Song', ['Artist A', 'Guest B']],
    ['Artist A - Song (ft. Guest B)', ['Artist A', 'Guest B']],
    ['Artist A - Song (feat. Artist A)', ['Artist A']],
    ['Title / Producer feat.歌姬(Track - Producer feat.Singer)', ['Producer', '歌姬']],
    ['歌者甲、歌者乙《无题》', ['歌者甲', '歌者乙']],
    ['《无题》 - 歌者甲', ['歌者甲']],
    ['ささやかな息吹 / Kyiku feat. Flare Rune【MV】', ['Kyiku', 'Flare Rune']],
    ['【演唱：歌者甲】《无题》', ['歌者甲']],
  ] as const)('uses explicit credits in %s', (name, names) => {
    expect(inferArtists(song(name))).toEqual({ source: 'title', names });
  });

  it('chooses the original page by CID even after a local rename', () => {
    const video = {
      title: '多首联播',
      pages: [{ cid: 10, part: 'Wrong - Another' }, { cid: 11, part: 'Right - Track' }],
    };
    expect(inferArtists(song('My rename'), null, video)).toEqual({ source: 'video', names: ['Right'] });
  });

  it('gives a single-artist compilation precedence over a wrong exact-title lyric match', () => {
    const lyric = { label: '0. Dark Days / Blasterjaxx/Harris & Ford' };
    for (const title of [
      '合成器DJ Timecop1983精选',
      '霓虹雨夜·海滩落日 | 年度最佳合成器浪潮专辑Timecop1983 -《Searching for Tomorrow》，一键去往赛博朋克',
    ]) {
      expect(inferArtists(song('Dark Days'), lyric, { title, pages })).toEqual({
        source: 'collection', names: ['Timecop1983'],
      });
    }
    const video = { title: '电子音乐大师 Aurora精选', desc: 'Aurora（本名Other）是来自……', pages };
    expect(inferArtists(song('Dark Days'), lyric, video)).toEqual({ source: 'collection', names: ['Aurora'] });
  });

  it('includes guests credited in a compilation track without inventing the lead artist', () => {
    const name = 'Song (feat. Guest One)';
    const video = { title: 'The Artist 作品集', pages: [pages[0], { cid: '11', part: name }] };
    expect(inferArtists(song(name), null, video)?.names).toEqual(['The Artist', 'Guest One']);
    expect(inferArtists(song(name))).toBeUndefined();
  });

  it('avoids treating album titles as artists in multi-part chapters', () => {
    for (const title of ['【The Artist】歌曲合集', 'The Artist 新专辑《First Album》', 'The Artist精选']) {
      const video = { title, pages: [pages[0], { cid: '11', part: 'First Album - Song' }] };
      expect(inferArtists(song('First Album - Song'), null, video)).toEqual({
        source: 'collection', names: ['The Artist'],
      });
    }
  });

  it('prefers performers over composers and supports explicit instrumental credits', () => {
    const video = { title: '无题', desc: '作曲：作者\n演唱：甲 / 乙 编曲：作者' };
    expect(inferArtists(song('无题'), null, video)).toEqual({ source: 'description', names: ['甲', '乙'] });
    expect(inferArtists(song('无题'), null, { ...video, desc: 'Composer: Dora' })?.names).toEqual(['Dora']);
  });

  it('uses a cached lyric candidate only with an exact title match or an explicit user selection', () => {
    expect(inferArtists(song('Nightfall'), { label: '0. NIGHTFALL / One/Two' }))
      .toEqual({ source: 'lyrics', names: ['One', 'Two'] });
    expect(inferArtists(song('《甲》'), { label: '0. 甲 / 歌者' })?.names).toEqual(['歌者']);
    expect(inferArtists(song('Visions'), { label: '0. Visions of Gideon / Other' })).toBeUndefined();
    expect(inferArtists(song('Renamed'), { label: '1. Original / Right', manual: true })?.names).toEqual(['Right']);
    expect(inferArtists(song('Midnight - Time'), { label: '0. Time / Wrong' })?.names).toEqual(['Midnight']);
  });

  it('never treats an uploader, playlist label, show title, or promotional text as an artist', () => {
    for (const name of [
      'Unknown', '【双语字幕】《无题》', '《动画名》片头曲《曲名》', '“不一样的感受”《Song》',
      '百万级录音棚听《Song》', '【4K】纯音乐合集 - Vol.1', 'Japanese Title - feat. Unknown',
    ]) {
      expect(inferArtists(song(name))).toBeUndefined();
    }
    const video = { title: '混合歌单', desc: 'Artist: One\nArtist: Two', pages };
    expect(inferArtists(song('Dark Days'), null, video)).toBeUndefined();
    for (const title of ['纯音乐合集', '流行歌曲精选', '【双语字幕】纯音乐合集', '轻音乐精选']) {
      expect(inferArtists(song('Artist - Song'), null, { title, pages })?.names).toEqual(['Artist']);
    }
  });
});
