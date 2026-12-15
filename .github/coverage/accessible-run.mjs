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

export async function runLifecycleEdges(html) {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.NEON_CUT_CHROMIUM });
    const reports = [];
    for (const [failure, expected] of [
      ['root', 'Missing game element: scene'],
      ['non-canvas', 'Game scene must be a canvas'],
      ['context', 'Game scene requires a 2D canvas context'],
    ]) {
      const page = await browser.newPage();
      await page.route('**/*', route => {
        if (route.request().url() !== url) return route.abort();
        const markup = failure === 'root' ? html.replace(/id="scene"/, 'id="missing-scene"')
          : failure === 'non-canvas' ? html.replace(/<canvas([^>]*id="scene"[^>]*)><\/canvas>/, '<div$1></div>') : html;
        return route.fulfill({ contentType: 'text/html', body: markup });
      });
      if (failure === 'context') await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
      const [error] = await Promise.all([page.waitForEvent('pageerror', { timeout: 5000 }), page.goto(url)]);
      assert.equal(error.message, expected);
      reports.push(await page.evaluate(() => globalThis.__neonCutCoverage__));
      await page.close();
    }
    const page = await browser.newPage({ viewport: { width: 620, height: 700 }, hasTouch: true });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url() === url ? route.continue() : route.abort());
    await page.addInitScript(() => {
      let now = 1000, pending;
      Object.defineProperty(window, 'devicePixelRatio', { value: 0 });
      Object.defineProperty(performance, 'now', { value: () => now });
      window.requestAnimationFrame = callback => { pending = callback; return 1; };
      window.testFrame = time => { now = time; pending(time); };
      window.audioCalls = { resumed: 0, oscillators: 0, gains: [], directStops: 0 };
      const param = value => ({value, setValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}});
      class LegacyAudioContext {
        destination = {};
        sampleRate = 64;
        currentTime = 1;
        state = 'suspended';
        resume() { this.state = 'running'; window.audioCalls.resumed++; return Promise.resolve(); }
        createGain() {
          const node = { gain: param(0), connect() {} };
          window.audioCalls.gains.push(node.gain);
          return node;
        }
        createBuffer() { return { getChannelData: () => new Float32Array(64) }; }
        createOscillator() {
          window.audioCalls.oscillators++;
          return { frequency: param(0), connect() {}, start() {}, stop() { window.audioCalls.directStops++; } };
        }
        createBufferSource() { return {connect() {}, start() {}, stop() {}}; }
        createBiquadFilter() { return {frequency: param(0), connect() {}}; }
      }
      Object.defineProperty(window, 'AudioContext', { value: undefined });
      Object.defineProperty(window, 'webkitAudioContext', { value: LegacyAudioContext });
      localStorage.setItem('neon-cut-best', '950');
    });
    await page.goto(url);
    const by = key => page.locator('#' + key);
    const frame = time => page.evaluate(time => window.testFrame(time), time);
    await frame(1000);
    assert.equal(await by('scene').evaluate(element => element.width), 620);
    assert.equal(await by('best-score').textContent(), '000950');
    await by('pause-btn').dispatchEvent('click');
    await by('resume-btn').dispatchEvent('click');
    assert.equal(await by('run-state').textContent(), 'READY WHEN YOU ARE');
    await by('mute-btn').dispatchEvent('click');
    await by('start-btn').click();
    await by('start-overlay').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(() => window.audioCalls.resumed), 1);
    assert.equal(await page.evaluate(() => window.audioCalls.gains[0].value), 0);
    assert.equal(await page.evaluate(() => document.fullscreenElement), null);
    await by('mute-btn').click();
    await frame(1300);
    const { oscillators, directStops } = await page.evaluate(() => window.audioCalls);
    assert.ok(oscillators > 0);
    assert.equal(oscillators, directStops);
    await frame(1310); // Same beat and quarter-step must not schedule the same sound again.
    assert.equal(await page.evaluate(() => window.audioCalls.oscillators), oscillators);
    // Release a press that began before pausing; the captured release cannot score.
    await page.mouse.move(310, 540);
    await page.mouse.down();
    await by('pause-btn').dispatchEvent('click');
    await by('pause-overlay').waitFor({state:'visible'});
    await page.mouse.up();
    assert.equal(await by('score').textContent(), '000000');
    await by('pause-btn').dispatchEvent('click');
    await by('pause-overlay').waitFor({state:'hidden'});
    await by('scene').dispatchEvent('pointercancel', { pointerId:91, pointerType:'touch' });
    await frame(80000);
    assert.equal(await by('final-score').textContent(), '000000');
    assert.equal(await page.evaluate(() => localStorage.getItem('neon-cut-best')), '950');
    assert.deepEqual(errors, []);
    reports.push(await page.evaluate(() => globalThis.__neonCutCoverage__));
    console.log('Lifecycle edges passed: missing canvas diagnostics, compact viewport, legacy mono audio, and existing score preservation.');
    return reports;
  } finally {
    try { await browser?.close(); } finally { server.close(); }
  }
}
