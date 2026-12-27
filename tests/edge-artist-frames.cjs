// Run node tests/edge-artist-frames.cjs [extension-directory] against a built extension.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const dist = path.resolve(process.argv[2] || 'dist');
const manifest = JSON.parse(readFileSync(path.join(dist, 'manifest.json'), 'utf8'));
const lists = ['FavList-one', 'FavList-two'];
const storage = { MyFavList: lists, LyricMappings: [] };
const expected = [];
for (const [i, key] of lists.entries()) {
  const bvid = i ? 'BV1abcde2222' : 'BV1abcde1111';
  const artist = i ? '空山' : '晴屿';
  const override = i ? '星河' : '夏弦';
  const songList = Array.from({ length: 30 }, (_, n) => ({
    id: String(1000 * (i + 1) + n), bvid, name: '夜航 ' + i + '-' + n,
    singer: '上传频道', singerId: '1', cover: 'https://covers.invalid/sample.svg',
  }));
  storage[key] = { info: { id: key, title: '歌单' + i }, songList };
  storage['ArtistVideo:' + bvid] = {
    at: Date.now(),
    tracks: Object.fromEntries(songList.map(({ id }) => [id, { names: [artist], source: 'collection' }])),
  };
  storage['ArtistOverride:' + songList[1].id] = [override];
  // A stale exact-title lyric match must never replace the cached artist. The
  // third track has no fallback and exposes a transient missing placeholder.
  for (const { id, name } of songList.slice(0, 2)) {
    storage.LyricMappings.push({ id, key: id, lrc: { songMid: id, label: '0. ' + name + ' / 错误候选' } });
  }
  expected.push({ key, first: songList[0].id, names: [artist, override, artist] });
}
storage.LastPlayList = [storage[lists[0]].songList[0]];
storage.PlayerSetting = { playMode: 'order', defaultVolume: 0.5, darkMode: true, selectedFavId: lists[0] };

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
  const errors = [];
  try {
    context.setDefaultTimeout(8000);
    await context.route(/^https?:/, route => {
      const url = new URL(route.request().url());
      if (route.request().resourceType() === 'image') return route.fulfill({ status: 204 });
      if (url.pathname === '/x/player/playurl') {
        const audio = [{ id: 30280, bandwidth: 192000, codecs: 'mp4a.40.2', baseUrl: 'https://media.invalid/silence.wav' }];
        return route.fulfill({ json: { code: 0, data: { dash: { audio } } } });
      }
      if (url.hostname === 'media.invalid') {
        const wav = Buffer.alloc(44 + 16000); // one second of PCM silence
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
        return route.fulfill({ contentType: 'audio/wav', body: wav });
      }
      errors.push(url.hostname + url.pathname);
      return route.abort();
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    await worker.evaluate(data => chrome.storage.local.set(data), storage);
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('chrome-extension://' + new URL(worker.url()).host + '/' + manifest.options_page);
    await page.locator('tr[data-cid="1001"] .artist-name').filter({ hasText: '夏弦' }).waitFor();
    const stats = await page.evaluate(async targets => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const measure = el => {
        const style = getComputedStyle(el);
        return [style.fontFamily, style.fontSize, style.fontWeight, style.color, style.opacity, style.visibility].join('|');
      };
      await document.fonts.ready;
      const baseline = measure(document.querySelector('#FavTable .artist-name'));
      const results = [];
      for (const delay of [0, 80]) {
        let slowed = 0;
        if (delay) {
          const local = chrome.storage.local;
          const read = local.get.bind(local);
          local.get = (keys, callback) => {
            if (typeof callback !== 'function' || (keys != null && ![].concat(keys).some(k => /Artist|LyricMappings/.test(k)))) {
              return read(keys, callback);
            }
            slowed++;
            return read(keys, items => setTimeout(() => callback(items), delay));
          };
        }
        let badFrames = 0, badSwitches = 0, frames = 0, sample;
        for (let n = 0; n < 6; n++) {
          const target = targets[(n + 1) % 2];
          const start = performance.now();
          document.getElementById(target.key).click();
          let settled = 0, flickered = false;
          while (settled < 3) {
            await frame();
            if (performance.now() - start > 3000) throw new Error('Never settled: ' + target.key);
            const rows = document.querySelectorAll('#FavTable tbody tr[data-cid]');
            if (rows[0]?.dataset.cid !== target.first) continue;
            frames++;
            const cells = target.names.map((_, i) => rows[i].querySelector('.artist-name'));
            const names = cells.map(el => el?.innerText);
            const styles = cells.map(el => el && measure(el));
            if (target.names.some((name, i) => names[i] !== name || styles[i] !== baseline)) {
              flickered = true;
              badFrames++;
              sample ??= { before: names, after: target.names, styles: [...new Set(styles)] };
              settled = 0;
            } else settled++;
          }
          if (flickered) badSwitches++;
        }
        results.push({ delay, slowed, frames, badFrames, badSwitches, sample });
      }
      return results;
    }, expected);
    console.log('Artist frame samples for version', manifest.version, JSON.stringify(stats));
    assert.deepEqual(errors, []);
    assert.ok(stats.every(s => s.badFrames === 0), 'Artist names or text styles changed mid-switch');
    assert.equal(stats[1].slowed, 0, 'A playlist switch triggered a new artist storage read');
    console.log('PASS 12 playlist switches without transient artist names, placeholders or style changes');
  } finally {
    await context.close();
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
