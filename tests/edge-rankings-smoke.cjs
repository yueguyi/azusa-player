// Run node tests/edge-rankings-smoke.cjs [extension-directory] after building the extension.
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const dist = path.resolve(process.argv[2] || 'dist');
const manifest = JSON.parse(readFileSync(path.join(dist, 'manifest.json'), 'utf8'));
const preview = mkdtempSync(path.join(os.tmpdir(), 'azusa-rankings-'));
const periods = ['year', 'month', 'week'];
const mediaUrl = 'https://media.invalid/silence.wav';
const trackUrl = (cid, bvid) => mediaUrl + '?' + new URLSearchParams({ cid, bvid });
const credits = [
  ['暮色渡口', '空山'], ['雨停以后', '木岚'], ['远岸的风', '澄川'], ['天台漫游', '六月末'],
  ['微光列车', '晴屿'], ['云上信笺', '风铃草'], ['橘色地平线', '夏弦'], ['一小片晴空', '木岚'],
  ['蓝色邮局', '海盐汽水'], ['枫叶与晚霞', '佚名'], ['北港夜航', '空山'], ['星屑灯塔', '浮云'],
];
const collection = 'BV1test12345';
const songs = credits.map(([name], index) => ({
  id: String(801 + index), name, singer: ['夜航音乐台', '晴空唱片', '月台拾音'][index % 3],
  bvid: index >= 10 ? collection : 'BVtest' + String(801 + index).padStart(6, '0'),
  cover: 'https://covers.invalid/' + index + '.svg',
}));
// Legacy play records only carry the uploader. The last two songs are historical
// parts of the same upload and no longer appear in the current playlist.
const sources = {
  LyricMappings: songs.slice(0, 9).map(({ id, name }, i) => ({
    id, key: id, lrc: { label: '0. ' + name + ' / ' + credits[i][1], songMid: 'test' + id }, lrcOffset: 0,
  })).filter(item => item.id !== '803'),
  ['ArtistVideo:' + songs[2].bvid]: {
    at: Date.now(),
    tracks: { '803': { source: 'video', names: ['澄川'] } },
  },
  ['ArtistVideo:' + collection]: {
    at: Date.now(),
    tracks: {
      '811': { source: 'video', names: ['空山'] },
      '812': { source: 'video', names: ['浮云'] },
    },
  },
};

function cover(i) {
  const hue = (245 + 85 * i) % 360;
  const left = 23 + (i * 13) % 56;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
    <defs><linearGradient id="sky" x2="0" y2="1">
      <stop stop-color="hsl(${hue},47%,20%)"/>
      <stop offset=".7" stop-color="hsl(${(hue + 66) % 360},64%,72%)"/>
      <stop offset="1" stop-color="hsl(${hue},46%,32%)"/>
    </linearGradient></defs>
    <rect width="100" height="100" fill="url(#sky)"/>
    <circle cx="${left}" cy="${31 + i % 4 * 5}" r="${13 + i % 3 * 3}" fill="#ffefd0"/>
    <path fill="#2b234e" opacity=".62" d="M0 42L${left} 67L100 46V70H0Z"/>
    <path fill="#14132d" d="M0 55L42 74H0ZM100 61L72 74H100ZM0 81L62 100H0ZM100 78L53 100H100Z"/>
    <path stroke="#ffefd0" stroke-linecap="round" d="M${left - 5} 75h12m-10 4h6m-4 4h7"/>
  </svg>`;
}

// Four seconds of PCM silence. The browser's media clock drives all threshold checks.
const wav = Buffer.alloc(44 + 4 * 16000);
wav.write('RIFF');
wav.writeUInt32LE(wav.length - 8, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24);
wav.writeUInt32LE(16000, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(wav.length - 44, 40);

const localDay = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
  .map((part) => String(part).padStart(2, '0')).join('-');

function sampleCounts() {
  const today = new Date();
  const earlier = (n) => localDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - n));
  return Object.fromEntries(songs.map((song, i) => [song.id, {
    ...song,
    days: { [earlier(0)]: 18 - (i * 5) % 13, [earlier(9)]: 27 - (i * 7) % 23, [earlier(60)]: 135 - 11 * i },
  }]));
}

async function run() {
  const executablePath = process.env.AZUSA_BROWSER_PATH;
  // Empty userDataDir tells Playwright to use a disposable profile.
  const context = await chromium.launchPersistentContext('', {
    ...(executablePath ? { executablePath } : { channel: 'msedge' }),
    headless: true,
    viewport: { width: 1700, height: 936 },
    acceptDownloads: true,
    args: [
      '--mute-audio', '--disable-background-networking', '--disable-component-update',
      '--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://127.0.0.1:1',
      '--disable-extensions-except=' + dist, '--load-extension=' + dist,
    ],
  });
  const unexpected = [];
  try {
    context.setDefaultTimeout(8000);
    await context.route(/^https?:/, (route) => {
      const url = new URL(route.request().url());
      if (url.href.startsWith(mediaUrl + '?')) {
        // Edge requires range responses for a seekable WAV, even when entirely buffered.
        const range = /^bytes=(\d+)-(\d*)$/i.exec(route.request().headers().range || '');
        const start = Number(range?.[1] || 0);
        const end = Math.min(Number(range?.[2] || wav.length - 1), wav.length - 1);
        const headers = { 'Accept-Ranges': 'bytes' };
        if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + wav.length;
        return route.fulfill({
          status: range ? 206 : 200, contentType: 'audio/wav', headers, body: wav.subarray(start, end + 1),
        });
      }
      if (url.hostname === 'covers.invalid') {
        return route.fulfill({ contentType: 'image/svg+xml', body: cover(parseInt(url.pathname.slice(1), 10)) });
      }
      if (url.hostname === 'api.bilibili.com' && url.pathname === '/x/player/playurl') {
        const baseUrl = trackUrl(url.searchParams.get('cid'), url.searchParams.get('bvid'));
        const audio = [{ id: 30280, bandwidth: 192000, codecs: 'mp4a.40.2', baseUrl }];
        return route.fulfill({ json: { code: 0, data: { dash: { audio } } } });
      }
      if (route.request().resourceType() === 'image') {
        return route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><path stroke="#b99be9" stroke-width="3" stroke-linecap="round" d="M8 18v4m6-10v16m6-21v26m6-19v12m6-9v6"/></svg>',
        });
      }
      unexpected.push(url.hostname + url.pathname);
      return route.abort();
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    await worker.evaluate(({ songs, sources }) => chrome.storage.local.set({
      ...sources,
      MyFavList: ['FavList-test'],
      'FavList-test': { info: { id: 'FavList-test', title: '夜航' }, songList: songs.slice(0, 10) },
      LastPlayList: [songs[0]],
      PlayerSetting: { playMode: 'order', defaultVolume: 0.5, darkMode: true, selectedFavId: 'FavList-test' },
    }), { songs, sources });
    const page = await context.newPage();
    page.on('pageerror', (error) => unexpected.push(error.message));
    const rankings = page.getByTestId('rankings');
    const columns = periods.map((period) => page.getByTestId('ranking-' + period));
    const audio = page.locator('audio');
    const panel = page.locator('.music-player-panel');
    const panelBounds = () => panel.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    });
    const waitReady = () => page.waitForFunction(() => document.querySelector('audio')?.readyState >= 3);
    const open = async () => {
      if (await rankings.getAttribute('data-active') !== 'true') await page.getByTestId('open-rankings').click();
      await columns[0].waitFor({ state: 'visible' });
      await page.waitForFunction(() => Math.abs(document.querySelector('#play-rankings').getBoundingClientRect().x) < 0.1);
    };
    const capture = async (name) => {
      await page.mouse.move(1, 1);
      await page.getByRole('tooltip').waitFor({ state: 'hidden' });
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(preview, name + '.png') });
    };
    const rows = () => Promise.all(columns.map((col) => col.locator('[data-cid]').count()));
    const checkLayout = async () => {
      const { width } = page.viewportSize();
      const rects = await Promise.all(columns.map((col) => col.boundingBox()));
      assert.ok(rects.every((box, i) => box && Math.abs(box.width - rects[0].width) < 1 &&
        Math.abs(box.y - rects[0].y) < 1 && (i === 0 || box.x >= rects[i - 1].x + rects[i - 1].width - 1)));
      const controls = ['ranking-theme', 'ranking-locate', 'export-rankings', 'close-rankings'];
      const buttons = await Promise.all(controls.map((id) => page.getByTestId(id).boundingBox()));
      const center = (box) => box.x + box.width / 2;
      const right = rects[2].x + rects[2].width;
      const back = buttons[3];
      const [, panelTop] = await panelBounds();
      for (const [i, box] of buttons.entries()) {
        assert.ok(Math.abs(center(box) - center(back)) < 1, 'Misaligned ' + controls[i]);
        assert.ok(box.x >= right - 1 && box.x + box.width <= width + 1, 'Outside rail: ' + controls[i]);
        assert.ok(box.y >= 0 && box.y + box.height <= panelTop, 'Outside rankings: ' + controls[i]);
        if (i > 0) assert.ok(box.y >= buttons[i - 1].y + buttons[i - 1].height - 1, 'Controls overlap');
      }
      if (width === 1700) {
        assert.ok(rects[0].width > 477, 'The old boards were 476px wide');
        assert.ok(Math.abs(width - center(back) - 40) < 10, 'Back arrow should be near the right edge');
      }
      console.log('PASS equal columns and vertical controls at', width, 'board width', rects[0].width,
        'right inset', width - center(back));
    };
    const waitForArtist = (name) => page.waitForFunction((expected) => {
      const cells = document.querySelectorAll('#play-rankings [data-cid="801"] td:nth-child(2)');
      return cells.length === 3 && [...cells].every(cell => cell.textContent.trim() === expected);
    }, name);
    const counts = () => page.evaluate(async () => (await chrome.storage.local.get('PlayCounts')).PlayCounts || {});
    const assertSingle = async (expectedCount = 1) => {
      const actual = await counts();
      assert.deepEqual(Object.keys(actual), ['801']);
      assert.deepEqual(Object.values(actual['801'].days), [expectedCount]);
      for (const col of columns) {
        await col.locator('[data-cid="801"]').waitFor({ state: 'visible' });
        assert.ok((await col.innerText()).includes(songs[0].name));
        assert.equal(await col.locator('[data-cid="801"] td:last-child').innerText(), String(expectedCount));
      }
      assert.deepEqual(await rows(), [1, 1, 1]);
    };
    const switchTheme = async (theme) => {
      await page.getByTestId('ranking-theme').click();
      await page.waitForFunction((wanted) => document.body.dataset.theme === wanted, theme);
    };
    await page.goto('chrome-extension://' + new URL(worker.url()).host + '/' + manifest.options_page);
    await waitReady();
    assert.equal(await audio.evaluate((a) => a.duration), 4);
    await page.waitForFunction(() => Math.abs(document.querySelector('.music-player-panel').getBoundingClientRect().x) < 0.1);
    const baseline = await panelBounds();
    assert.equal(baseline[2], 1700);
    await page.getByTestId('open-rankings').waitFor({ state: 'visible' });
    await capture('home');
    await open();
    assert.deepEqual(await rows(), [0, 0, 0]);
    await checkLayout();
    for (const col of columns) {
      assert.deepEqual(await col.locator('thead th').allTextContents(), ['歌曲名', '艺术家', '播放次数']);
    }
    assert.equal(await rankings.locator('.ranking-empty').count(), 3);
    await capture('empty');
    await audio.evaluate((a) => {
      window.smoke = { element: a, firstRank: null, interruptions: [] };
      for (const event of ['pause', 'loadstart', 'emptied']) {
        a.addEventListener(event, () => window.smoke.interruptions.push(event));
      }
      const observer = new MutationObserver(() => {
        if (!document.querySelector('[data-testid="ranking-year"] [data-cid]')) return;
        window.smoke.firstRank = a.currentTime;
        observer.disconnect();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    await page.locator('.panel-content .play-btn').click();
    await page.waitForFunction(() => window.smoke.element.currentTime > 0.15);
    await page.getByTestId('close-rankings').click();
    await rankings.waitFor({ state: 'hidden' });
    assert.deepEqual(await panelBounds(), baseline);
    await open();
    assert.deepEqual(await panelBounds(), baseline);
    assert.ok(await audio.evaluate((a) => a === window.smoke.element && !a.paused));
    assert.deepEqual(await page.evaluate(() => window.smoke.interruptions), []);
    console.log('PASS opening and closing rankings kept the same playback bar and running audio');

    await page.waitForFunction(() => {
      const a = document.querySelector('audio');
      if (a.currentTime < a.duration * 0.745) return false;
      a.pause();
      return true;
    });
    const before = await audio.evaluate((a) => a.currentTime);
    assert.ok(before < 3.2 && before >= 2.97);
    assert.deepEqual(await rows(), [0, 0, 0]);
    assert.deepEqual(await counts(), {});
    await audio.evaluate((a) => a.play());
    await page.waitForFunction(() => window.smoke.firstRank != null);
    const first = await page.evaluate(() => window.smoke.firstRank);
    assert.ok(first >= 3.2 && first <= 4, 'The first rank appeared at ' + first + ' seconds');
    await audio.evaluate((a) => a.pause());
    await assertSingle();
    console.log('PASS empty at', before, 'seconds, first counted at', first, 'seconds of 4');

    const slider = page.locator('.audio-main .progress-bar .rc-slider').first();
    const track = await slider.boundingBox();
    const handle = await slider.locator('.rc-slider-handle').boundingBox();
    assert.ok(track && handle);
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(track.x + track.width * 0.5, track.y + track.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction(() => Math.abs(document.querySelector('audio').currentTime - 2) < 0.25);
    await audio.evaluate((a) => a.play());
    await page.waitForFunction(() => document.querySelector('audio').ended);
    await assertSingle();
    console.log('PASS pause, resume, drag backward and cross 80% again without double counting');
    await page.getByTestId('ranking-locate').click();
    await rankings.waitFor({ state: 'hidden' });
    await page.locator('#FavTable').getByRole('button', { name: songs[0].name, exact: true }).waitFor({ state: 'visible' });
    await open();

    await waitForArtist('空山');
    await page.evaluate(() => chrome.storage.local.set({ 'ArtistOverride:801': ['空山', '夏弦'] }));
    await waitForArtist('空山 / 夏弦');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-rankings').click(),
    ]);
    assert.match(download.suggestedFilename(), /\.json$/i);
    const exported = JSON.parse(readFileSync(await download.path(), 'utf8').replace(/^\uFEFF/, ''));
    assert.equal(exported.exportedAt, localDay(new Date()));
    for (const period of periods) {
      const { id, name, bvid } = songs[0];
      assert.deepEqual(exported[period], [{ id, name, artist: '空山 / 夏弦', bvid, rank: 1, count: 1 }]);
    }
    await switchTheme('light');
    await page.reload();
    await waitReady();
    await open();
    assert.equal(await page.locator('body').getAttribute('data-theme'), 'light');
    await assertSingle();
    await waitForArtist('空山 / 夏弦');
    await page.evaluate(() => chrome.storage.local.remove('ArtistOverride:801'));
    await waitForArtist('空山');
    await switchTheme('dark');
    console.log('PASS live manual correction and reset, JSON artist export, theme and counts after reload');

    // A fresh media element has no previous playback ranges. A jump to 90%
    // crosses the threshold only on the seek bar, not in the decoded playback.
    await audio.evaluate(async (a) => {
      const seeked = new Promise((resolve) => a.addEventListener('seeked', resolve, { once: true }));
      a.currentTime = a.duration * 0.9;
      await seeked;
      await a.play();
    });
    await page.waitForFunction(() => document.querySelector('audio').ended);
    const start = await audio.evaluate((a) => a.played.start(0));
    assert.ok(Math.abs(start - 3.6) < 0.01, 'Unexpected seek start: ' + start);
    await assertSingle();
    console.log('PASS seek directly to', start, 'seconds and play to completion without another count');

    await page.locator('.panel-content .play-btn').click();
    await page.waitForFunction(() => {
      const a = document.querySelector('audio');
      return !a.paused && a.currentTime > 0.05 && a.currentTime < 1;
    });
    await assertSingle();
    await page.waitForFunction(() => document.querySelector('audio').ended);
    assert.ok(await audio.evaluate((a) => a.played.start(0) < 0.01 && Math.abs(a.played.end(0) - a.duration) < 0.01));
    await assertSingle(2);
    console.log('PASS replaying the same track from the beginning adds exactly one play');

    // Edge retains the previous [0, 4] played range when the same element restarts.
    // Skip over 80% this time: the old range must not count as a new crossing.
    const sameAudio = await audio.elementHandle();
    await page.locator('.panel-content .play-btn').click();
    await page.waitForFunction((a) => !a.paused && a.currentTime > 0.15 && a.currentTime < 1, sameAudio);
    const retained = await sameAudio.evaluate((a) => {
      const range = [a.played.start(0), a.played.end(0)];
      a.currentTime = a.duration * 0.9;
      return range;
    });
    assert.ok(retained[0] < 0.01 && retained[1] >= 3.99);
    await page.waitForFunction((a) => a.ended, sameAudio);
    await assertSingle(2);
    console.log('PASS seeking to 90% during replay ignores the previous played range', retained);

    const legacy = sampleCounts();
    delete legacy['803'].bvid; // Only the playlist has the BV for this old play record.
    await page.evaluate((PlayCounts) => chrome.storage.local.set({ PlayCounts }), legacy);
    await page.reload();
    await waitReady();
    await open();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="ranking-week"] [data-cid]').length >= 5);
    await waitForArtist('空山');
    assert.equal(await page.locator('body').getAttribute('data-theme'), 'dark');
    for (const col of columns) {
      const values = await col.locator('[data-cid] td:last-child').allTextContents();
      assert.equal(values.length, songs.length);
      assert.deepEqual(values.map(Number), values.map(Number).sort((a, b) => b - a));
      const artists = await col.locator('[data-cid]').evaluateAll((rows) =>
        Object.fromEntries(rows.map((row) => [row.dataset.cid, row.cells[1].textContent.trim()])));
      assert.deepEqual(artists, Object.fromEntries(songs.map((song, i) => [song.id, credits[i][1]])));
    }
    assert.deepEqual(await counts(), legacy);
    console.log('PASS legacy counts display lyric credits, multi-part video credits and 佚名 without changing history');
    const top = await columns[0].locator('[data-cid]').first().getAttribute('data-cid');
    const coverImage = rankings.locator('.rankings-cover');
    await coverImage.evaluate((img) => img.decode());
    assert.equal(await coverImage.getAttribute('src'), songs.find((song) => song.id === top).cover);
    await capture('populated');
    await switchTheme('light');
    await capture('light');
    await page.setViewportSize({ width: 1280, height: 720 });
    await checkLayout();

    // Distinct fixture URLs verify which video and part actually played.
    const row = (period, song) => page.getByTestId('ranking-' + period).locator('[data-cid="' + song.id + '"]');
    const state = page.getByTestId('player-state');
    const queue = async () => JSON.parse(await state.getAttribute('data-queue'));
    const expectedIds = new Set([songs[0].id]);
    const playTitle = async (period, song) => {
      const button = row(period, song).locator('.ranking-name button');
      assert.equal(await button.textContent(), song.name);
      await button.click();
      await page.waitForFunction(({ id, src }) => {
        const el = document.querySelector('audio');
        return document.querySelector('[data-testid="player-state"]')?.dataset.currentAudioId === id &&
          el?.currentSrc === src && !el.paused && !el.error && el.currentTime > 0.08;
      }, { id: song.id, src: trackUrl(song.id, song.bvid) });
      expectedIds.add(song.id);
      assert.deepEqual((await queue()).sort(), [...expectedIds].sort());
      assert.equal(await rankings.getAttribute('data-active'), 'true');
      assert.deepEqual(await counts(), legacy);
    };
    await playTitle('year', songs[0]); // The first item is already loaded but paused after startup.
    await audio.evaluate(el => el.pause());
    const pausedAt = await audio.evaluate(el => el.currentTime);
    await playTitle('week', songs[0]);
    assert.ok(await audio.evaluate((el, position) => el.currentTime >= position, pausedAt));
    console.log('PASS start and resume the already selected track from a ranking');
    await playTitle('year', songs[2]); // Old record without BV; use the playlist.

    const other = row('week', songs[10]);
    const beforeQueue = await queue();
    const position = await audio.evaluate(el => {
      window.unwanted = [];
      for (const event of ['pause', 'loadstart', 'emptied', 'seeking']) {
        el.addEventListener(event, () => window.unwanted.push(event), { once: true });
      }
      return el.currentTime;
    });
    for (const selector of ['td:nth-child(2)', 'td:last-child', '.ranking-place']) {
      await other.locator(selector).click();
      assert.equal(await rankings.getAttribute('data-active'), 'true');
    }
    await page.waitForFunction(start => document.querySelector('audio').currentTime > start + 0.2, position);
    assert.deepEqual(await page.evaluate(() => window.unwanted), []);
    assert.equal(await state.getAttribute('data-current-audio-id'), songs[2].id);
    assert.deepEqual(await queue(), beforeQueue);
    console.log('PASS artist, play count and rank number leave playback and queue untouched');

    await playTitle('month', songs[10]); // Historical tracks outside the playlist, same BV, distinct CIDs.
    await playTitle('week', songs[11]);
    await playTitle('year', songs[0]); // Already queued; keep exactly one copy.
    await audio.evaluate(el => el.pause());
    assert.deepEqual(await counts(), legacy);
    console.log('PASS title playback on all three boards, playlist fallback, historical parts and queue reuse');

    const missing = { ...songs[1], id: '999', name: '旧记录', bvid: '' };
    const withMissing = { ...legacy, [missing.id]: { ...missing, days: { [localDay(new Date())]: 1 } } };
    await page.evaluate(PlayCounts => chrome.storage.local.set({ PlayCounts }), withMissing);
    await row('week', missing).getByRole('button', { name: missing.name }).click();
    await page.getByText(/播放记录缺少 BV 号/).waitFor();
    assert.equal(await audio.evaluate(el => el.paused), true);
    assert.deepEqual((await queue()).sort(), [...expectedIds].sort());
    assert.deepEqual(await counts(), withMissing);
    console.log('PASS unavailable records leave the player, queue and counts untouched');
    assert.deepEqual(unexpected, []);
    console.log('Preview:', preview);
  } finally {
    await context.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
