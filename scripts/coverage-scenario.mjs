import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from 'playwright';

function projectedNote(index, elapsed, runId = 1) {
  let seed = (runId * 92821 + 0x6d2b79f5) >>> 0;
  let lane;
  for (let i = 0; i <= index; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    lane = Math.floor(seed / 4294967296 * 3) - 1;
  }
  const target = (4 + 2 * index) * (60 / 90);
  const depth = Math.max(0, Math.min(1.1, (elapsed - (target - 2)) / 2));
  return { x: 640 + lane * 152 * (.22 + depth * .84), y: 800 * (.29 + .49 * depth) };
}

export async function runCoverageScenario(html) {
  const server = createServer((req, res) => {
    if (req.url !== '/') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  let browser, entries;
  try {
    browser = await chromium.launch({ executablePath: process.env.NEON_CUT_CHROMIUM });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, hasTouch: true });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url() === url ? route.continue() : route.abort());
    await page.addInitScript(() => {
      let now = 1000;
      let pending;
      Object.defineProperty(performance, 'now', { value: () => now });
      Object.defineProperty(Element.prototype, 'requestFullscreen', { value: undefined });
      window.requestAnimationFrame = callback => { pending = callback; return 1; };
      window.testFrame = time => { now = time; pending(time); };
    });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    const by = id => page.locator('#' + id);
    const frame = time => page.evaluate(time => window.testFrame(time), time);
    await frame(1000);
    await by('start-btn').click();
    await by('start-overlay').waitFor({ state: 'hidden' });
    await frame(1400);
    for (const [index, offset, judgment, score, clearPointer] of [
      [0, -.24, 'WAIT FOR THE BEAT', '000000', false],
      [0, 0, 'ON BEAT', '000105', true],
      [1, -.10, 'GOOD', '000215', true],
      [2, .15, 'GOT AWAY', '000215', true],
    ]) {
      const time = (4 + 2 * index) * (60 / 90) + offset;
      await frame(1100 + time * 1000);
      const { x, y } = projectedNote(index, time);
      await page.mouse.move(x, y);
      assert.equal(await by('judge').textContent(), judgment);
      assert.equal(await by('score').textContent(), score);
      if (clearPointer) await page.mouse.move(0, 600);
    }
    assert.equal(await by('combo').textContent(), '0');
    await by('pause-btn').click();
    assert.equal(await by('run-state').textContent(), 'RUN PAUSED');
    const progress = () => by('progress-fill').evaluate(element => element.style.width);
    const pausedAt = await progress();
    await frame(9100);
    assert.equal(await progress(), pausedAt);
    await by('resume-btn').click();
    await by('pause-overlay').waitFor({ state: 'hidden' });
    await by('mute-btn').click();
    assert.equal(await by('mute-btn').getAttribute('aria-label'), 'Enable audio');
    await frame(110000);
    assert.equal(await by('final-score').textContent(), '000215');
    assert.equal(await by('final-hits').textContent(), '2');
    assert.equal(await page.evaluate(() => localStorage.getItem('neon-cut-best')), '215');
    // A viewport change must reconfigure the existing canvas rather than requiring a reload.
    await page.setViewportSize({ width: 1000, height: 700 });
    await page.waitForFunction(() => document.querySelector('#scene').width === 1000
      && document.querySelector('#scene').height === 700, undefined, { polling: 50 });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForFunction(() => document.querySelector('#scene').width === 1280
      && document.querySelector('#scene').height === 800, undefined, { polling: 50 });

    // Exercise the result screen's real replay action, then validate draw/input after reset.
    await by('again-btn').click();
    await by('result-overlay').waitFor({ state: 'hidden' });
    assert.equal(await by('score').textContent(), '000000');
    assert.equal(await by('combo').textContent(), '0');
    await by('mute-btn').click();
    assert.equal(await by('mute-btn').getAttribute('aria-label'), 'Mute audio');

    const session = await page.context().newCDPSession(page);
    const touch = (type, touchPoints = []) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
    async function stageNote(index, offset) {
      const time = (4 + 2 * index) * (60 / 90) + offset;
      await frame(110100 + time * 1000);
      return projectedNote(index, time, 2);
    }
    let point = await stageNote(0, -.24);
    await touch('touchStart', [point]);
    assert.equal(await by('judge').textContent(), 'WAIT FOR THE BEAT');
    await touch('touchCancel');
    point = await stageNote(0, 0);
    assert.equal(await by('score').textContent(), '000000', 'Cancelled touch must not hit when the note arrives');
    await touch('touchStart', [point]);
    assert.equal(await by('score').textContent(), '000105');
    await touch('touchEnd');

    point = await stageNote(1, -.24);
    await touch('touchStart', [point]);
    await touch('touchEnd');
    await stageNote(1, 0);
    assert.equal(await by('score').textContent(), '000105', 'Released touch must not hit when the note arrives');
    await session.detach();

    await by('pause-btn').click();
    await by('pause-overlay').waitFor({ state: 'visible' });
    await by('restart-btn').click();
    await by('pause-overlay').waitFor({ state: 'hidden' });
    assert.match(await by('run-state').textContent(), /^LIVE/);
    assert.equal(await by('score').textContent(), '000000');
    assert.equal(await by('combo').textContent(), '0');
    assert.equal(await by('accuracy').textContent(), '100%');
    assert.equal(await by('best-score').textContent(), '000215', 'Restart must preserve the completed best score');

    // A restrictive browsing context can deny all storage reads. The game must still complete.
    const firstBeat = 4 * (60 / 90);
    await frame(114200 + firstBeat * 1000);
    point = projectedNote(0, firstBeat, 3);
    await page.mouse.move(point.x, point.y);
    assert.equal(await by('score').textContent(), '000105');
    const storage = await page.evaluateHandle(() => Storage.prototype.getItem);
    try {
      await page.evaluate(() => {
        Storage.prototype.getItem = () => { throw new DOMException('Storage disabled', 'SecurityError'); };
      });
      await frame(200000);
      await by('result-overlay').waitFor({ state: 'visible' });
      assert.equal(await by('final-score').textContent(), '000105');
      assert.equal(await by('final-hits').textContent(), '1');
      assert.equal(await by('best-score').textContent(), '\u2014', 'Unavailable storage must not prevent results');
    } finally {
      await page.evaluate(getItem => { Storage.prototype.getItem = getItem; }, storage);
      await storage.dispose();
    }
    assert.equal(await page.evaluate(() => localStorage.getItem('neon-cut-best')), '215');
    entries = await page.evaluate(() => globalThis.__neonCutCoverage__);
    await page.reload({ waitUntil: 'domcontentloaded' });
    assert.equal(await by('best-score').textContent(), '000215');
    assert.deepEqual(errors, []);
  } finally {
    try { await browser?.close(); } finally { server.close(); }
  }

  return entries;
}
