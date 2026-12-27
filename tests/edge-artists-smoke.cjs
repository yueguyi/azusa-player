// Run node tests/edge-artists-smoke.cjs [extension-directory] after building the extension.
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const dist = path.resolve(process.argv[2] || 'dist');
const manifest = JSON.parse(readFileSync(path.join(dist, 'manifest.json'), 'utf8'));
const preview = mkdtempSync(path.join(os.tmpdir(), 'azusa-artists-'));
const mediaUrl = 'https://media.invalid/silence.wav';
const music = [
  ['澄川 - 暮色渡口'], ['Near the Tide', 'Low Orbit'], ['雨停以后', '木岚'],
  ['澄川 - 天台漫游'], ['微光列车', '晴屿'], ['云上信笺'],
  ['Stars at Noon', 'North Pier'], ['一小片晴空'], ['蓝色邮局', '海盐汽水'],
  ['枫叶与晚霞', '川野'], ['北港夜航', '澄川乐团'], ['橘色地平线'],
  ['夏弦 - 星屑灯塔'], ['Shoreline', 'Low Orbit'], ['到海边去', '晴屿'],
  ['山雾'], ['沙漏', '木岚'], ['Whitewater', 'Low Orbit'],
  ['最后一场雨', '空山'], ['风中的街巷', '夏弦'], ['街角的灯', '浮云'],
  ['Crimson Sky', 'North Pier'], ['入夜之后', '木岚'], ['等风', '海盐汽水'],
  ['海雾', '川野'], ['一封来信', '空山'], ['澄川 - 静水流深'],
];
const other = [['澄川 - 远岸的风'], ['晴天以南', '空山']];
const all = [...music, ...other];
const uploaders = ['夜航音乐台', '风声放映室', '月台拾音', '晴空唱片'];
const collection = 'BV1abcde1234';
const tracks = all.map(([name], index) => {
  const multi = [5, 7].includes(index);
  const up = multi ? 1 : Math.floor(index / 3) % uploaders.length;
  const id = String(901 + index);
  return {
    id, name, singer: uploaders[up], singerId: String(300 + up),
    bvid: multi ? collection : 'BVtest' + id.padStart(6, '0'), cover: 'https://covers.invalid/night.svg',
  };
});
const songs = tracks.slice(0, music.length);
const aside = tracks.slice(music.length);
const mappings = tracks.flatMap(({ id, name }, i) => {
  const artist = all[i][1];
  if (!artist) return [];
  const key = 'fixture' + id;
  return [{ id, key: id, lrc: { key, songMid: key, label: '0. ' + name + ' / ' + artist }, lrcOffset: 0 }];
});

function silence() {
  const bytes = 16000 * 120;
  const wav = Buffer.alloc(44 + bytes);
  wav.write('RIFF');
  wav.writeUInt32LE(bytes + 36, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(bytes, 40);
  return wav;
}

async function run() {
  const executablePath = process.env.AZUSA_BROWSER_PATH;
  const context = await chromium.launchPersistentContext('', {
    ...(executablePath ? { executablePath } : { channel: 'msedge' }),
    headless: true,
    viewport: { width: 1700, height: 936 },
    args: [
      '--mute-audio', '--disable-background-networking', '--disable-component-update',
      '--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://127.0.0.1:1',
      '--disable-extensions-except=' + dist, '--load-extension=' + dist,
    ],
  });
  const unexpected = [];
  const queries = [];
  let collectionLookups = 0;
  try {
    context.setDefaultTimeout(8000);
    await context.route(/^https?:/, (route) => {
      const url = new URL(route.request().url());
      if (url.href === mediaUrl) return route.fulfill({ contentType: 'audio/wav', body: silence() });
      if (url.hostname === 'api.bilibili.com' && url.pathname === '/x/player/playurl') {
        const audio = [{ id: 30280, bandwidth: 192000, codecs: 'mp4a.40.2', baseUrl: mediaUrl }];
        return route.fulfill({ json: { code: 0, data: { dash: { audio } } } });
      }
      if (url.hostname === 'api.bilibili.com' && url.pathname === '/x/web-interface/view') {
        const song = tracks.find((s) => s.bvid === url.searchParams.get('bvid'));
        if (song?.bvid === collection) collectionLookups++;
        if (song?.bvid === collection) return route.fulfill({ json: { code: 0, data: {
          bvid: collection, videos: 2, title: '合成器 DJ 星河精选', pic: song.cover, desc: '艺术家：星河',
          owner: { name: song.singer, mid: song.singerId },
          pages: tracks.filter((s) => s.bvid === collection)
            .map((s, i) => ({ cid: Number(s.id), part: s.name, page: i + 1 })),
        } } });
        if (song) return route.fulfill({ json: { code: 0, data: {
          bvid: song.bvid, videos: 1, title: song.name, pic: song.cover, desc: '',
          owner: { name: song.singer, mid: song.singerId },
          pages: [{ cid: Number(song.id), part: song.name, page: 1 }],
        } } });
      }
      if (url.hostname === 'c.y.qq.com' && url.pathname.endsWith('/smartbox_new.fcg')) {
        const name = url.searchParams.get('key');
        queries.push(name);
        const itemlist = ['夏弦', '空山'].map((singer, i) => ({ mid: 'mock' + i, name, singer }));
        return route.fulfill({ json: { code: 0, data: { song: { itemlist } } } });
      }
      if (route.request().resourceType() === 'image') {
        const cover = '<rect width="40" height="40" fill="#382862"/><circle cx="15" cy="16" r="8" fill="#ffedca"/><path fill="#9584e6" d="M0 30 15 22 21 26 33 16 40 20V40H0Z"/><path fill="#595292" d="M0 32 13 29 28 34 40 27V40H0Z"/>';
        const bars = '<path stroke="#b99be9" stroke-width="3" stroke-linecap="round" d="M8 18v4m6-10v16m6-21v26m6-19v12m6-9v6"/>';
        return route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="40" height="40">' +
            (url.hostname === 'covers.invalid' ? cover : bars) + '</svg>',
        });
      }
      unexpected.push(url.hostname + url.pathname);
      return route.abort();
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    await worker.evaluate(({ songs, aside, mappings }) => chrome.storage.local.set({
      MyFavList: ['FavList-night', 'FavList-cloud'],
      'FavList-night': { info: { id: 'FavList-night', title: '夜航' }, songList: songs },
      'FavList-cloud': { info: { id: 'FavList-cloud', title: '云上' }, songList: aside },
      LastPlayList: [songs[0]],
      LyricMappings: mappings,
      PlayerSetting: { playMode: 'order', defaultVolume: 0.5, darkMode: true, selectedFavId: 'FavList-night' },
    }), { songs, aside, mappings });
    const page = await context.newPage();
    page.on('pageerror', (error) => unexpected.push(error.message));
    const table = page.locator('#FavTable');
    const row = (song) => table.locator('[data-cid="' + song.id + '"]');
    const artist = (song, name) => row(song).getByTestId('artist-filter').filter({ hasText: name });
    const clear = page.getByTestId('clear-artist-filter');
    const panel = page.locator('.music-player-panel');
    const bounds = async () => {
      const box = await panel.boundingBox();
      return Object.fromEntries(Object.entries(box).map(([key, value]) => [key, Math.round(value)]));
    };
    const ids = async () => table.locator('tbody [data-cid]').evaluateAll((rows) => rows.map((r) => r.dataset.cid));
    const checkSongs = async (expected) => {
      await page.waitForFunction((count) =>
        document.querySelectorAll('#FavTable tbody [data-cid]').length === count, expected.length);
      assert.deepEqual(await ids(), expected.map((t) => t.id));
    };
    const checkUploader = async (song) => {
      const up = row(song).getByRole('link', { name: song.singer, exact: true });
      assert.equal(await up.getAttribute('href'), 'https://space.bilibili.com/' + song.singerId);
    };
    const capture = async (name) => {
      await page.mouse.move(1, 1);
      await page.getByRole('tooltip').first().waitFor({ state: 'hidden' });
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(preview, name + '.png'), animations: 'disabled' });
    };
    const waitReady = async () => {
      await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 3);
      await page.waitForFunction(() => Math.abs(document.querySelector('.music-player-panel').getBoundingClientRect().x) < 0.1);
      await checkSongs(songs.slice(0, 25));
    };
    await page.goto('chrome-extension://' + new URL(worker.url()).host + '/' + manifest.options_page);
    await waitReady();
    const baseline = await bounds();
    assert.equal(baseline.width, 1700);
    assert.equal(await page.locator('body').getAttribute('data-theme'), 'dark');
    const heads = await table.locator('thead th').allTextContents();
    const centers = await table.locator('thead th').evaluateAll(cells => cells.map(cell => {
      const box = cell.getBoundingClientRect();
      return Math.round(box.left + box.width / 2);
    }));
    assert.ok(Math.abs(centers[2] - 620) < 16 && Math.abs(centers[3] - 895) < 16,
      'Unexpected artist and uploader centers: ' + centers);
    console.log('PASS artist and UP columns aligned at x', centers[2], centers[3]);
    assert.deepEqual(heads.map((s) => s.replace(/\s*\(\d+\)/g, '').trim()).filter(Boolean),
      ['歌曲名', '艺术家', 'UP主', '操作']);
    await artist(songs[0], '澄川').waitFor();
    await artist(songs[3], '澄川').waitFor();
    await artist(songs[1], 'Low Orbit').waitFor();
    await artist(songs[11], '佚名').waitFor();
    await artist(songs[15], '佚名').waitFor();
    await checkUploader(songs[0]);
    await checkUploader(songs[3]);
    await artist(songs[5], '星河').waitFor();
    await artist(songs[7], '星河').waitFor();
    assert.equal(await table.getByTestId('edit-artist').count(), 0);
    assert.equal(await table.locator('tbody td:nth-child(3) svg').count(), 0);
    assert.equal(await table.locator('tbody td:nth-child(3) [title*="待确认"]').count(), 0);
    assert.equal(await table.locator('tbody td:last-child [data-testid="edit-song"]').count(), 25);
    await capture('artists');
    console.log('PASS artist column, names from titles, lyric mappings and multi-part metadata, separate UP links');

    // Keep actual media running while switching between filters and playlists.
    await page.locator('.panel-content .play-btn').click();
    await page.waitForFunction(() => document.querySelector('audio').currentTime > 0.1);
    await page.evaluate(() => {
      const audio = document.querySelector('audio');
      window.baseline = { audio, events: [], start: audio.currentTime };
      for (const ev of ['pause', 'loadstart', 'emptied']) {
        audio.addEventListener(ev, () => window.baseline.events.push(ev));
      }
    });
    const verifyPanel = async () => {
      assert.deepEqual(await bounds(), baseline);
      const { same, playing, events } = await page.evaluate(() => {
        const { audio, events, start } = window.baseline;
        return { same: audio === document.querySelector('audio'), playing: !audio.paused && audio.currentTime > start, events };
      });
      assert.ok(same && playing);
      assert.deepEqual(events, []);
    };
    const rivers = [songs[0], songs[3], songs[26]];
    await artist(songs[0], '澄川').click();
    await checkSongs(rivers);
    await clear.waitFor();
    await capture('filtered');
    await verifyPanel();
    await clear.click();
    await checkSongs(songs.slice(0, 25));
    await artist(songs[3], '澄川').click();
    await checkSongs(rivers);
    await page.locator('#FavList-cloud').getByText('云上', { exact: true }).click();
    await checkSongs(aside);
    await clear.waitFor({ state: 'hidden' });
    await page.locator('#FavList-night').getByText('夜航', { exact: true }).click();
    await checkSongs(songs.slice(0, 25));
    await clear.waitFor({ state: 'hidden' });
    await verifyPanel();
    console.log('PASS exact artist filter across two pages, clear, playlist isolation, uninterrupted playback');

    await artist(songs[11], '佚名').click();
    await checkSongs([songs[11], songs[15]]);
    await clear.click();
    await checkSongs(songs.slice(0, 25));
    console.log('PASS unknown artists use the clickable 佚名 fallback with no inline pencil or question mark');

    const dialog = page.getByRole('dialog');
    const title = dialog.getByLabel('歌曲名', { exact: true });
    const artists = dialog.getByLabel('艺术家姓名', { exact: true });
    const openEditor = async (song, expectedArtist, expectedTitle = song.name) => {
      await row(song).getByTestId('edit-song').click();
      await dialog.getByRole('heading', { name: '编辑歌曲信息', exact: true }).waitFor();
      assert.equal(await title.inputValue(), expectedTitle);
      assert.equal(await artists.inputValue(), expectedArtist);
      if (!expectedArtist) assert.equal(await artists.getAttribute('placeholder'), '佚名');
    };
    const closeEditor = async (name) => {
      await dialog.getByRole('button', { name, exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
    };
    const checkTitle = async (song, name = song.name) => {
      await row(song).getByRole('button', { name, exact: true }).waitFor();
    };
    await openEditor(songs[5], '星河');
    await capture('editor');
    await title.fill('不保存的新标题');
    await artists.fill('不保存的署名');
    await closeEditor('取消');
    await checkTitle(songs[5]);
    await artist(songs[5], '星河').waitFor();
    await verifyPanel();

    // An existing artist is editable without renaming the song.
    await openEditor(songs[1], 'Low Orbit');
    await artists.fill('澄川 / 夏弦');
    await closeEditor('保存');
    await checkTitle(songs[1]);
    await artist(songs[1], '澄川').waitFor();
    await artist(songs[1], '夏弦').waitFor();

    // A title-only edit must not require a known artist or pin the fallback.
    const checked = [songs[3], songs[4], songs[5]];
    for (const item of checked) await row(item).getByRole('checkbox').check();
    const soloTitle = '山雾 · 清晨';
    await openEditor(songs[15], '');
    await title.fill(soloTitle);
    await closeEditor('保存');
    await checkTitle(songs[15], soloTitle);
    await artist(songs[15], '佚名').waitFor();
    const override = 'ArtistOverride:' + songs[15].id;
    assert.deepEqual(await page.evaluate(key => chrome.storage.local.get(key), override), {});
    console.log('PASS cancel, artist-only update and title-only update on an uncredited song');

    // The candidate lookup must use the edited title and wait for a choice.
    const jointTitle = '橘色地平线 · 晚霞';
    await openEditor(songs[11], '');
    await title.fill(jointTitle);
    assert.deepEqual(queries, []);
    await dialog.getByRole('button', { name: /QQ 音乐查找候选/ }).click();
    const picked = dialog.getByRole('button', { name: '空山', exact: true });
    await picked.waitFor();
    assert.equal(await artists.inputValue(), '');
    assert.deepEqual(queries, [jointTitle]);
    await picked.click();
    assert.equal(await artists.inputValue(), '空山');
    await capture('candidates');
    await closeEditor('保存');
    await checkTitle(songs[11], jointTitle);
    await artist(songs[11], '空山').waitFor();
    for (const item of checked) {
      assert.equal(await row(item).getByRole('checkbox').isChecked(), true);
      await checkTitle(item);
    }
    await verifyPanel();
    await page.reload();
    await waitReady();
    await checkTitle(songs[11], jointTitle);
    await checkTitle(songs[15], soloTitle);
    await checkTitle(songs[5]);
    await artist(songs[15], '佚名').waitFor();
    const saved = await page.evaluate(async () => chrome.storage.local.get(['FavList-night', 'FavList-cloud']));
    const titles = list => list.map(({ id, name }) => [id, name]);
    const edited = titles(songs);
    edited[11][1] = jointTitle;
    edited[15][1] = soloTitle;
    assert.deepEqual(titles(saved['FavList-night'].songList), edited);
    assert.deepEqual(titles(saved['FavList-cloud'].songList), titles(aside));
    console.log('PASS joint title and artist update, persisted song names, unchanged unrelated tracks after reload');
    await artist(songs[1], '夏弦').waitFor();
    await artist(songs[11], '空山').waitFor();
    assert.equal(await artist(songs[1], 'Low Orbit').count(), 0);
    await checkUploader(songs[1]);
    await checkUploader(songs[11]);
    await artist(songs[1], '澄川').click();
    await checkSongs([songs[0], songs[1], songs[3], songs[26]]);
    assert.deepEqual(await bounds(), baseline);
    console.log('PASS edited and previously unknown artists after reload, individual contributor filter, original UP links');
    await clear.click();
    await openEditor(songs[1], '澄川 / 夏弦');
    await closeEditor('恢复自动识别');
    await artist(songs[1], 'Low Orbit').waitFor();
    await artist(songs[5], '星河').waitFor();
    await artist(songs[7], '星河').waitFor();
    assert.equal(collectionLookups, 1);
    assert.deepEqual(queries, [jointTitle]);
    assert.deepEqual(await page.evaluate(async () => (await chrome.storage.local.get('LyricMappings')).LyricMappings), mappings);
    assert.deepEqual(unexpected, []);
    console.log('PASS explicit candidate lookup only, original lyric mappings intact, reset and cached multi-part credits');
    console.log('Preview:', preview);
  } finally {
    await context.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
