// Run node tests/edge-rename-smoke.cjs [extension-directory] on a built extension.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const dist = path.resolve(process.argv[2] || 'dist');
const manifest = JSON.parse(readFileSync(path.join(dist, 'manifest.json'), 'utf8'));
const day = new Date().toLocaleDateString('sv-SE');
const bvid = 'BV1abcde1234';
const parts = ['【合集】夜航 / 开场', '同一视频的另一首歌'].map((name, i) => ({
  id: String(951 + i), bvid, name, cover: 'https://cover.invalid/cover.svg', singer: '上传频道', singerId: '77',
}));
const [first, second] = parts;
const previous = '夜航';
const legacy = {
  MyFavList: ['FavList-test', 'FavList-other'],
  'FavList-other': {
    info: { id: 'FavList-other', title: '另一份歌单' },
    songList: [first],
  },
  'FavList-test': {
    info: { id: 'FavList-test', title: '模拟歌单' },
    songList: [{ ...first, originalName: first.name, name: previous }, second],
  },
  LastPlayList: parts,
  PlayCounts: Object.fromEntries(parts.map((song, i) => [song.id, { ...song, days: { [day]: 5 - i } }])),
  'ArtistOverride:951': ['星河'],
  'ArtistOverride:952': ['夏弦'],
  PlayerSetting: { playMode: 'order', defaultVolume: 0.5, darkMode: true, selectedFavId: 'FavList-test' },
};

// Distinct URLs for the two CIDs, serving 120 seconds of mono PCM silence.
const media = id => 'https://media.invalid/' + id + '.wav';
const wav = Buffer.alloc(44 + 16000 * 120);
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

async function run() {
  const executablePath = process.env.AZUSA_BROWSER_PATH;
  const context = await chromium.launchPersistentContext('', {
    ...(executablePath ? { executablePath } : { channel: 'msedge' }),
    headless: true,
    acceptDownloads: true,
    viewport: { width: 1700, height: 936 },
    args: [
      '--mute-audio', '--disable-background-networking', '--disable-component-update',
      '--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://127.0.0.1:1',
      '--disable-extensions-except=' + dist, '--load-extension=' + dist,
    ],
  });
  const failures = [];
  try {
    context.setDefaultTimeout(8000);
    await context.route(/^https?:/, route => {
      const url = new URL(route.request().url());
      if (url.hostname === 'api.bilibili.com' && url.pathname === '/x/player/playurl' &&
        url.searchParams.get('bvid') === bvid && parts.some(song => song.id === url.searchParams.get('cid'))) {
        const baseUrl = media(url.searchParams.get('cid'));
        const audio = [{ id: 30280, bandwidth: 192000, codecs: 'mp4a.40.2', baseUrl }];
        return route.fulfill({ json: { code: 0, data: { dash: { audio } } } });
      }
      if (parts.some(song => url.href === media(song.id))) {
        return route.fulfill({ contentType: 'audio/wav', body: wav });
      }
      if (url.hostname === 'cover.invalid' || route.request().resourceType() === 'image') {
        return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>' });
      }
      failures.push('Unexpected request: ' + url.hostname + url.pathname);
      return route.abort();
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    await worker.evaluate(data => chrome.storage.local.set(data), legacy);
    const page = await context.newPage();
    page.on('pageerror', err => failures.push(err.message));
    const row = song => page.locator('#FavTable [data-cid="' + song.id + '"]');
    const panel = page.locator('.music-player-panel .audio-title');
    const audio = page.locator('audio');
    const periods = ['year', 'month', 'week'];
    const check = (label, actual, expected) => {
      if (actual !== expected) failures.push(label + ' expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual));
    };
    const ready = async name => {
      await row(first).getByRole('button', { name, exact: true }).waitFor();
      await row(first).getByRole('button', { name: '星河', exact: true }).waitFor();
      await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 3);
      await page.waitForFunction(() => Math.abs(document.querySelector('.music-player-panel').getBoundingClientRect().x) < 0.1);
    };
    const checkPanel = async (label, name) => {
      const expected = name + ' - ' + first.singer;
      check(label + ' bar', await panel.innerText(), expected);
      check(label + ' tooltip', await panel.getAttribute('title'), expected);
    };
    const checkRankings = async (label, name) => {
      await page.getByTestId('open-rankings').click();
      await page.waitForFunction(() => Math.abs(document.querySelector('#play-rankings').getBoundingClientRect().x) < 0.1);
      await page.getByTestId('ranking-week').locator('[data-cid="951"]').waitFor();
      const [download] = await Promise.all([
        page.waitForEvent('download'), page.getByTestId('export-rankings').click(),
      ]);
      const data = JSON.parse(readFileSync(await download.path(), 'utf8').replace(/^\uFEFF/, ''));
      for (const period of periods) {
        const table = page.getByTestId('ranking-' + period);
        const expected = [name, second.name];
        assert.deepEqual(await table.locator('tbody td:last-child').allTextContents(), ['5', '4']);
        assert.deepEqual(await table.locator('tbody td:nth-child(2)').allTextContents(), ['星河', '夏弦']);
        const titles = await table.locator('.ranking-name button').allTextContents();
        parts.forEach(({ id }, i) => {
          check(label + ' ' + period + ' ' + id, titles[i], expected[i]);
          check(label + ' export ' + period + ' ' + id, data[period][i].name, expected[i]);
          assert.equal(data[period][i].id, id);
          assert.equal(data[period][i].count, 5 - i);
        });
      }
      await page.getByTestId('close-rankings').click();
      await page.waitForFunction(() => Math.abs(document.querySelector('#FavTable').getBoundingClientRect().x) < 100);
    };
    const play = async (song, name) => {
      await row(song).getByRole('button', { name, exact: true }).click();
      await page.waitForFunction(src => {
        const el = document.querySelector('audio');
        return el.currentSrc === src && !el.paused && el.currentTime > 0.15;
      }, media(song.id));
    };
    const edit = async (name, paused) => {
      await audio.evaluate(el => {
        window.edit = { el, start: el.currentTime, events: [] };
        for (const ev of ['play', 'pause', 'loadstart', 'seeking', 'emptied']) {
          el.addEventListener(ev, () => window.edit.events.push(ev), { once: true });
        }
      });
      await row(first).getByTestId('edit-song').click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('歌曲名', { exact: true }).fill(name);
      await dialog.getByRole('button', { name: '保存', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      await row(first).getByRole('button', { name, exact: true }).waitFor();
      await checkPanel('after save', name);
      await checkRankings('after save', name);
      await checkPanel('after closing rankings', name);
      const result = await page.evaluate(() => {
        const { el, events, start } = window.edit;
        return { same: el === document.querySelector('audio'), paused: el.paused, events, moved: el.currentTime > start };
      });
      assert.deepEqual(result, { same: true, paused, events: [], moved: !paused });
      assert.equal(await row(first).getByRole('link', { name: first.singer }).getAttribute('href'), 'https://space.bilibili.com/77');
    };

    await page.goto('chrome-extension://' + new URL(worker.url()).host + '/' + manifest.options_page);
    await ready(previous);
    await checkPanel('pre-existing edit', previous);
    await checkRankings('pre-existing edit', previous);
    const playingName = '夜航 / 夜の空';
    const pausedName = '夜航 · 终章';
    await play(first, previous);
    await edit(playingName, false);
    await page.locator('.panel-content .play-btn').click();
    await page.waitForFunction(() => document.querySelector('audio').paused);
    await edit(pausedName, true);
    await play(second, second.name);
    await checkPanel('other part', second.name);
    await play(first, pausedName);
    await checkPanel('switch back', pausedName);
    await page.reload();
    await ready(pausedName);
    await checkPanel('reload', pausedName);
    await checkRankings('reload', pausedName);
    const saved = await page.evaluate(() => chrome.storage.local.get(['PlayCounts', 'FavList-test', 'FavList-other', 'LastPlayList']));
    assert.deepEqual(saved['FavList-test'].songList.map(s => s.name), [pausedName, second.name]);
    assert.equal(saved['FavList-other'].songList[0].name, first.name);
    assert.deepEqual(saved.LastPlayList.map(s => s.id), parts.map(s => s.id));
    assert.deepEqual(saved.LastPlayList.map(s => s.name), [pausedName, second.name]);
    for (const song of parts) {
      assert.deepEqual(saved.PlayCounts[song.id].days, legacy.PlayCounts[song.id].days);
      assert.equal(saved.PlayCounts[song.id].singer, first.singer);
    }
    if (failures.length) throw new Error('Rename synchronization failed on v' + manifest.version + ':\n' + failures.join('\n'));
    console.log('PASS v' + manifest.version + ' previous, playing and paused renames, queue, rankings and export, same-BV parts, playback continuity and reload');
  } finally {
    await context.close();
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
