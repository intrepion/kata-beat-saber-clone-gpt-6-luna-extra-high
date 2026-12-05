import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from 'playwright';

export async function runAccessibleCoverage(html) {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.NEON_CUT_CHROMIUM });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url() === url ? route.continue() : route.abort());
    await page.addInitScript(() => {
      let now = 1000, pending, fullscreen = false;
      window.fullscreenCalls = [];
      Object.defineProperty(performance, 'now', {value: () => now});
      for (const name of ['AudioContext', 'webkitAudioContext']) {
        Object.defineProperty(window, name, {value: undefined});
      }
      Object.defineProperty(document, 'fullscreenElement', {get: () => fullscreen ? document.documentElement : null});
      Element.prototype.requestFullscreen = function () {
        window.fullscreenCalls.push('enter');
        fullscreen = true;
        return Promise.resolve();
      };
      document.exitFullscreen = function () {
        window.fullscreenCalls.push('exit');
        fullscreen = false;
        return Promise.resolve();
      };
      window.requestAnimationFrame = callback => { pending = callback; return 1; };
      window.testFrame = time => { now = time; pending(time); };
    });
    await page.goto(url);
    const by = id => page.locator('#'+id);
    const step = time => page.evaluate(time => window.testFrame(time), time);
    const pointer = (type, options) => by('scene').dispatchEvent(type, {...options, bubbles:true});
    await step(1000);
    await by('mute-btn').dispatchEvent('click');
    assert.equal(await by('mute-btn').getAttribute('aria-label'), 'Enable audio');
    await by('start-btn').click();
    await by('start-overlay').waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(() => window.fullscreenCalls), ['enter']);
    await by('pause-btn').click();
    await pointer('pointermove',{pointerId:1, pointerType:'mouse', clientX:640, clientY:624});
    await pointer('pointerdown',{pointerId:1, pointerType:'mouse', clientX:640, clientY:624});
    assert.equal(await by('score').textContent(),'000000');
    assert.equal(await by('run-state').textContent(),'RUN PAUSED');
    await by('resume-btn').click();
    await by('mute-btn').click();
    assert.equal(await by('mute-btn').getAttribute('aria-label'), 'Mute audio');

    let seed = (92821 + 0x6d2b79f5) >>> 0, expectedScore = 0, hits=0;
    for (let beat = 4; beat * (60/90) < 75 - .14; beat += 2) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const lane = Math.floor(seed / 4294967296 * 3) - 1;
      await page.mouse.move(10, 600);
      await step(1100 + beat * (60/90) * 1000);
      const point = { x: 640 + lane * 152 * 1.06, y: 624 };
      if (hits === 0) {
        // Hovering a disconnected touch cannot score; a real mouse press and release can.
        await pointer('pointermove',{pointerId:8, pointerType:'touch',clientX:point.x,clientY:point.y});
        assert.equal(await by('score').textContent(),'000000');
        await page.mouse.click(point.x,point.y);
        await pointer('pointerup',{pointerId:8,pointerType:'touch',clientX:point.x,clientY:point.y});
      } else {
        await page.mouse.move(point.x,point.y);
      }
      expectedScore += 100 + Math.min(++hits,40)*5;
      assert.equal(await by('score').textContent(),String(expectedScore).padStart(6,'0'));
    }
    await step(77000);
    assert.equal(await by('final-hits').textContent(),String(hits));
    assert.equal(await by('final-accuracy').textContent(),'100%');
    assert.equal(await by('result-kicker').textContent(),'TRACK COMPLETE · CLEAN RUN');
    assert.deepEqual(await page.evaluate(() => window.fullscreenCalls),['enter','exit']);
    assert.deepEqual(errors,[]);
    console.log('Accessibility coverage passed: no audio APIs, ignored paused and disconnected touch input, clean run, fullscreen entry/exit.');
    return await page.evaluate(() => globalThis.__neonCutCoverage__);
  } finally {
    try { await browser?.close(); } finally { server.close(); }
  }
}
