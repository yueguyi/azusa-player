// After npm run build:extension, run node tests/edge-playback-smoke.cjs [extension-directory].
// Set AZUSA_BROWSER_PATH to a Playwright Chromium executable to use it instead of Edge.
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const { chromium } = require('@playwright/test');

const dist = path.resolve(process.argv[2] || 'dist');
const manifest = JSON.parse(readFileSync(path.join(dist, 'manifest.json'), 'utf8'));
const tracks = ['Initial', 'Recoverable', 'Unavailable', 'Sentinel', 'Slow', 'Selected'].map((name, i) => ({
  id: String(701 + i),
  bvid: 'BVtest00000' + i,
  name,
  singer: 'Fixture',
  singerId: '1',
  cover: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/%3E',
}));

// 20 seconds of mono PCM silence, decoded and played by the real HTMLAudioElement.
function silentWave() {
  const bytes = 20 * 8000 * 2;
  const wav = Buffer.alloc(44 + bytes);
  wav.write('RIFF');
  wav.writeUInt32LE(36 + bytes, 4);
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
  // Playwright creates and removes a fresh temporary profile for the empty path.
  const context = await chromium.launchPersistentContext('', {
    ...(executablePath ? { executablePath } : { channel: 'msedge' }),
    headless: true,
    args: [
      '--mute-audio',
      '--disable-background-networking',
      '--disable-component-update',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--proxy-server=http://127.0.0.1:1',
      '--disable-extensions-except=' + dist,
      '--load-extension=' + dist,
    ],
  });
  const wav = silentWave();
  const requests = [];
  // Use a loopback redirect because Playwright routes only the first URL in
  // a redirect chain. No media or Bilibili request leaves the test machine.
  const redirect = http.createServer((req, res) => {
    if (req.url === '/702/main.wav') {
      requests.push('redirect:302');
      res.writeHead(302, { Location: '/702/denied.wav' }).end();
    } else {
      requests.push(req.url + ':403');
      res.writeHead(403, { 'Content-Type': 'text/html' }).end('Denied');
    }
  });
  const unexpected = [];
  let recover703 = false;
  let releaseSlow;
  const slow = new Promise((resolve) => { releaseSlow = resolve; });
  try {
    await new Promise((resolve, reject) => {
      redirect.once('error', reject);
      redirect.listen(0, '127.0.0.1', resolve);
    });
    const localOrigin = 'http://127.0.0.1:' + redirect.address().port;
    context.setDefaultTimeout(8000);
    await context.route(/^https?:/, async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === localOrigin) return route.continue();
      if (url.hostname === 'api.bilibili.com') {
        const track = tracks.find((item) => item.bvid === url.searchParams.get('bvid'));
        if (track && url.pathname === '/x/player/playurl' && url.searchParams.get('cid') === track.id) {
          requests.push('api:' + track.id);
          if (track.id === '705') await slow;
          const base = 'https://media.invalid/' + track.id;
          return route.fulfill({ json: { code: 0, data: { dash: { audio: [{
            id: 30280, bandwidth: 192000, codecs: 'mp4a.40.2',
            baseUrl: track.id === '702' ? localOrigin + '/702/main.wav' : base + '/main.wav',
            backupUrl: [base + '/backup.wav'],
          }] } } } });
        }
        if (track && ['/x/player/pagelist', '/x/web-interface/view'].includes(url.pathname)) {
          const pages = [{ cid: Number(track.id), page: 1, part: track.name }];
          const data = url.pathname.endsWith('/pagelist') ? pages : {
            pages, title: track.name, videos: 1, pic: track.cover, owner: { name: track.singer, mid: 1 },
          };
          return route.fulfill({ json: { code: 0, data } });
        }
      }
      if (url.hostname === 'media.invalid') {
        const denied = !recover703 && url.pathname.startsWith('/703/');
        requests.push(url.pathname + (denied ? ':403' : ':200'));
        if (denied) return route.fulfill({ status: 403, body: 'Denied' });
        return route.fulfill({ status: 200, contentType: 'audio/wav', body: wav });
      }
      if (route.request().resourceType() === 'image') return route.fulfill({ status: 204 });
      unexpected.push(url.hostname + url.pathname);
      return route.abort();
    });

    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    await worker.evaluate(async ({ songs, playMode }) => {
      await chrome.storage.local.set({
        MyFavList: ['FavList-test'],
        'FavList-test': { info: { id: 'FavList-test', title: 'Smoke' }, songList: songs },
        LastPlayList: songs,
        PlayerSetting: { playMode, defaultVolume: 0.5, selectedFavId: 'FavList-test' },
      });
    }, { songs: tracks, playMode: process.env.AZUSA_PLAY_MODE || 'order' });
    const page = await context.newPage();
    page.on('requestfailed', req => {
      if (req.url().startsWith(localOrigin)) console.warn('Loopback fixture', req.failure()?.errorText);
    });
    page.on('pageerror', (error) => unexpected.push(error.message));
    // Keyboard activation avoids hovering a tooltip over the next row.
    const select = (name) => page.getByRole('button', { name, exact: true }).press('Enter');
    const playing = (id, source, after = 0.15) => page.waitForFunction(({ id, source, after }) => {
      const audio = document.querySelector('audio');
      return document.querySelector('[data-testid="player-state"]')?.dataset.currentAudioId === id &&
        audio?.currentSrc === 'https://media.invalid/' + id + '/' + source + '.wav' &&
        !audio.paused && !audio.ended && !audio.error && audio.currentTime > after;
    }, { id, source, after });
    await page.goto('chrome-extension://' + new URL(worker.url()).host + '/' + manifest.options_page);
    await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 3);
    await select('Recoverable');
    await playing('702', 'backup');
    assert.ok(requests.includes('redirect:302') && requests.includes('/702/denied.wav:403'));
    assert.ok(!requests.includes('api:703'), 'A failed primary skipped the selected track');
    console.log('PASS 702: HTTP 302 -> 403 -> same-track backup, real playback clock advanced');

    await select('Unavailable');
    const error = page.getByTestId('playback-error');
    await error.waitFor({ state: 'visible' });
    assert.ok((await error.innerText()).trim());
    assert.ok(requests.includes('/703/main.wav:403') && requests.includes('/703/backup.wav:403'));
    assert.ok(await page.locator('audio').evaluate((audio) => audio.paused));
    assert.ok(!requests.includes('api:704'), 'An exhausted track auto-skipped to the sentinel');
    console.log('PASS 703: both sources denied, playback stopped and visible error shown');

    const retryStart = requests.length;
    recover703 = true;
    await error.getByRole('button', { name: '重试' }).click();
    await playing('703', 'main');
    assert.ok(requests.slice(retryStart).includes('api:703'), 'Retry did not fetch a fresh source');
    assert.ok(!(await error.isVisible()), 'Retry left the failure notice visible');
    console.log('PASS 703: manual retry fetched a fresh source and resumed the same track');

    const pending = page.waitForRequest((req) => new URL(req.url()).searchParams.get('cid') === '705');
    await select('Slow');
    await pending;
    await select('Selected');
    await playing('706', 'main');
    releaseSlow();
    const before = await page.locator('audio').evaluate((audio) => audio.currentTime);
    await playing('706', 'main', before + 0.5);
    assert.ok(!requests.some((item) => item.startsWith('/705/')), 'Late API result started stale media');
    assert.ok(!(await error.isVisible()), 'Old failure remains visible after successful playback');
    assert.deepEqual(unexpected, []);
    console.log('PASS 706: late 705 response did not interrupt playback');
  } catch (error) {
    console.error({ requests, unexpected });
    throw error;
  } finally {
    releaseSlow();
    redirect.close();
    await context.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
