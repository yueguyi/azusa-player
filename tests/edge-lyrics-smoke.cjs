// Run node tests/edge-lyrics-smoke.cjs [extension-directory] after building the extension.
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const dist = path.resolve(process.argv[2] || 'dist');
const manifest = JSON.parse(readFileSync(path.join(dist, 'manifest.json'), 'utf8'));
const preview = mkdtempSync(path.join(os.tmpdir(), 'azusa-lyrics-'));
const mediaUrl = 'https://media.invalid/silent.wav';
const cover = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600" width="600" height="600">
  <defs>
    <linearGradient id="sky" x2="0" y2="1">
      <stop stop-color="#171d42"/><stop offset=".53" stop-color="#8775b7"/>
      <stop offset=".69" stop-color="#edaba7"/><stop offset="1" stop-color="#39305f"/>
    </linearGradient>
    <radialGradient id="glow"><stop stop-color="#ffdad9"/><stop offset="1" stop-color="#ffc3ec" stop-opacity="0"/></radialGradient>
  </defs>
  <path fill="url(#sky)" d="M0 0h600v600H0z"/>
  <circle fill="url(#glow)" cx="380" cy="246" r="180"/>
  <circle fill="#ffe7cb" cx="380" cy="246" r="78"/>
  <path fill="#665184" d="M0 291l97 3 83 36 119-13 110 43 191-91v127H0z"/>
  <path fill="#3b3969" d="M0 308l107 32 110 11 74 36 174-8 135-76v99H0z"/>
  <path fill="#202449" d="M0 339l217 67H0zm600 16-144 56h144zM0 492l105 23 119 53 140 32H0zm600-33-126 79-135 62h261z"/>
  <path fill="none" stroke-linecap="round" stroke="#ffdfbf" stroke-width="3" opacity=".75" d="M344 412h75m-65 11h34m-18 13h38m-72 14h49m-13 15h26m-42 17h33m-13 17h16"/>
  <path fill="none" stroke="#f3e1ff" stroke-linecap="round" stroke-width="3" d="M127 101h.1M204 171h.1M157 235h.1M80 193h.1M390 91h.1M520 120h.1M282 46h.1M443 58h.1M213 119l46-26"/>
</svg>`;
const song = {
  id: '801', bvid: 'BVtest000001', name: '暮色渡口', singer: '空山', singerId: '1',
  cover: 'data:image/svg+xml;base64,' + Buffer.from(cover).toString('base64'),
};
const lines = [
  '晚风经过渡口', '云的背面藏着一盏灯', '小船停在岸边', '远处的山慢慢沉入紫色',
  '影子在水面轻轻摇晃', '我把今天折成纸船', '沿着星光漂向明天', '直到天色微亮',
];
const lyric = lines.map((line, i) => '[00:' + String(i * 5).padStart(2, '0') + '.00]' + line).join('\n');

// A 45-second mono PCM WAV. Buffer.alloc initializes all samples to silence.
const wav = Buffer.alloc(44 + 45 * 16000);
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
  // Empty userDataDir creates a new disposable profile, separate from the user's browser.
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
  try {
    context.setDefaultTimeout(8000);
    await context.route(/^https?:/, (route) => {
      const url = new URL(route.request().url());
      if (url.href === mediaUrl) return route.fulfill({ contentType: 'audio/wav', body: wav });
      if (url.hostname === 'api.bilibili.com' && url.pathname === '/x/player/playurl') {
        const audio = [{ id: 30280, bandwidth: 192000, codecs: 'mp4a.40.2', baseUrl: mediaUrl }];
        return route.fulfill({ json: { code: 0, data: { dash: { audio } } } });
      }
      if (url.hostname === 'c.y.qq.com') {
        const itemlist = [{ mid: 'mock', name: song.name, singer: song.singer }];
        return route.fulfill({ json: { data: { song: { itemlist } } } });
      }
      if (url.hostname === 'i.y.qq.com') return route.fulfill({ json: { lyric } });
      if (route.request().resourceType() === 'image') return route.fulfill({ status: 204 });
      unexpected.push(url.hostname + url.pathname);
      return route.abort();
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    await worker.evaluate((track) => chrome.storage.local.set({
      MyFavList: ['FavList-preview'],
      'FavList-preview': { info: { id: 'FavList-preview', title: '夜航' }, songList: [track] },
      LastPlayList: [track],
      PlayerSetting: { playMode: 'order', defaultVolume: 0.5, darkMode: true, lyricFontSize: 20, selectedFavId: 'FavList-preview' },
    }), song);
    const page = await context.newPage();
    page.on('pageerror', (error) => unexpected.push(error.message));
    const toggle = page.getByTestId('toggle-lyrics');
    const controls = page.locator('.lyric-controls');
    const lyrics = page.locator('#lyric-lines');
    const clock = () => page.locator('audio').evaluate((audio) => audio.currentTime);
    const playing = (after) => page.waitForFunction(({ after, mediaUrl }) => {
      const audio = document.querySelector('audio');
      return audio?.currentSrc === mediaUrl && !audio.paused && !audio.error && audio.currentTime > after;
    }, { after, mediaUrl });
    const openLyrics = async () => {
      await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 3);
      if (await page.locator('audio').evaluate((a) => a.paused)) await page.locator('.panel-content .play-btn').click();
      await playing(0.15);
      // The rotating cover never has a stable bounding box during playback.
      await page.locator('.panel-content .img-content').click({ force: true });
      await toggle.waitFor({ state: 'visible' });
      await page.waitForFunction(() => document.querySelector('#blur-glass')?.getBoundingClientRect().top < 1);
      assert.equal(await page.locator('body').getAttribute('data-theme'), 'dark');
    };
    const geometry = () => page.evaluate(() => {
      const selectors = '#LrcImg,.lyric-controls .MuiOutlinedInput-root,[data-testid="toggle-lyrics"]';
      return Array.from(document.querySelectorAll(selectors), (el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x, y, width, height].map(Math.round);
      });
    });
    const capture = async (name) => {
      await page.mouse.move(1, 1);
      await page.getByRole('tooltip').waitFor({ state: 'hidden' });
      await page.screenshot({ path: path.join(preview, name + '.png') });
      await controls.screenshot({ path: path.join(preview, name + '-controls.png') });
    };
    await page.goto('chrome-extension://' + new URL(worker.url()).host + '/' + manifest.options_page);
    await openLyrics();
    await lyrics.getByText(lines[0], { exact: true }).waitFor({ state: 'visible' });
    assert.equal(await toggle.getAttribute('aria-label'), '隐藏右侧歌词');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await toggle.getAttribute('aria-controls'), 'lyric-lines');
    const search = controls.locator('.MuiOutlinedInput-root').filter({ has: page.getByLabel('歌词搜索') });
    const field = await search.boundingBox();
    const button = await toggle.boundingBox();
    assert.ok(field && button && button.x >= field.x + field.width - 1 && button.x <= field.x + field.width + 16);
    assert.equal(button.height, 40);
    assert.equal(button.height, field.height);
    assert.ok(Math.abs(button.y - field.y) < 1);
    const baseline = await geometry();
    assert.equal(baseline.length, 6);
    console.log('PASS aligned search and toggle', { field, button });
    await capture('visible');

    await page.locator('audio').evaluate((audio) => {
      window.playbackInterruptions = [];
      for (const name of ['pause', 'loadstart', 'emptied']) {
        audio.addEventListener(name, () => window.playbackInterruptions.push(name));
      }
    });
    const before = await clock();
    await toggle.click();
    await lyrics.waitFor({ state: 'hidden' });
    await playing(before + 0.25);
    assert.equal(await toggle.getAttribute('aria-label'), '显示右侧歌词');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(await geometry(), baseline);
    await capture('hidden');
    await toggle.press('Space');
    await lyrics.getByText(lines[0], { exact: true }).waitFor({ state: 'visible' });
    assert.deepEqual(await geometry(), baseline);
    await playing((await clock()) + 0.2);
    assert.deepEqual(await page.evaluate(() => window.playbackInterruptions), []);
    console.log('PASS click to hide and Space to show without moving the controls or interrupting playback');

    // Space on the focused eye must not also fire the global pause shortcut.
    await toggle.press('Space');
    await lyrics.waitFor({ state: 'hidden' });
    await playing((await clock()) + 0.2);
    assert.deepEqual(await page.evaluate(() => window.playbackInterruptions), []);
    await page.reload();
    await openLyrics();
    await playing(0.75);
    assert.ok(!(await lyrics.isVisible()), 'Hidden lyrics returned after a full reload');
    await toggle.click();
    await lyrics.getByText(lines[0], { exact: true }).waitFor({ state: 'visible' });
    assert.deepEqual(unexpected, []);
    console.log('PASS hidden state survived reload and lyrics reopened');
    console.log('Preview:', preview);
  } finally {
    await context.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
