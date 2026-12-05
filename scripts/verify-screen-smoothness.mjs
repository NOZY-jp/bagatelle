// Production frame trace across the live registry. Same overrides as verify-phone.mjs.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ headless: true,
 ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
const base = process.env.PHONE_URL || 'http://127.0.0.1:5193';
const output = process.env.PHONE_SHOTS || '/tmp/bagatelle-screen-smoothness';
await mkdir(output, { recursive: true });
const failures = [], results = [];
try {
 const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
 page.on('pageerror', error => failures.push(error.message));
 await page.addInitScript(() => {
  window.trace = []; window.tracing = false; window.audioSources = 0;
  const create = AudioContext.prototype.createBufferSource;
  AudioContext.prototype.createBufferSource = function(...args) {
   window.audioSources++; return create.apply(this, args);
  };
  const raf = window.requestAnimationFrame;
  window.requestAnimationFrame = function(callback) {
   return raf.call(window, function(t) {
    const start = performance.now(); callback(t); const cost = performance.now() - start;
    if (!window.tracing) return;
    let row = window.trace.at(-1);
    if (!row || row.t !== t) { row = { t, dt: row ? t - row.t : 0, cost: 0 }; window.trace.push(row); }
    row.cost += cost;
    row.renderMs = window.renderMs ?? 0; row.syncMs = window.syncMs ?? 0;
    row.audioSources = window.audioSources;
    row.physics = window.__bagatelleScreen.runtime.debugBalls().balls;
    row.rendered = window.__bagatelleStageScene.__debug.ballPositions();
   });
  };
 });
 await page.goto(`${base}/screen`);
 await page.waitForFunction(() => window.__bagatelleScreen?.runtime, null, { timeout: 60000 });
 const stages = await page.evaluate(() => window.__bagatelleCarousel.stageIds);
 // Measure the shared world's actual draw, even when a secondary cabinet is active.
 await page.evaluate(() => {
  const scene = window.__bagatelleCarousel.scene(0), render = scene.render;
  scene.render = (...args) => { const t = performance.now(); render(...args); window.renderMs = performance.now() - t; };
 });
 for (let index = 0; index < stages.length; index++) {
  const stage = stages[index];
  assert.equal(await page.evaluate(() => window.__bagatelleScreen.stageId), stage);
  await page.evaluate(() => {
   const scene = window.__bagatelleStageScene, sync = scene.sync;
   scene.sync = (...args) => { const t = performance.now(); sync(...args); window.syncMs = performance.now() - t; };
  });
  for (const variant of [0, 16, 30]) {
   const launch = await page.evaluate(variant => {
    // Isolate one trajectory; small goal counts can otherwise auto-clear during this benchmark.
    window.__bagatelleScreen.runtime.reset();
    window.trace = []; window.tracing = true;
    const t = performance.now();
    window.__bagatelleScreen.runtime.launch(1, 0, { id: variant + 1, variant });
    const launchMs = performance.now() - t;
    const ball = window.__bagatelleScreen.runtime.debugBalls().balls[0];
    return { launchMs, id: ball.id };
   }, variant);
   await page.waitForTimeout(3000);
   const frames = await page.evaluate(() => { window.tracing = false; return window.trace; });
   await writeFile(`${output}/${stage}-${variant}.json`, JSON.stringify({ launch, frames }, null, 2));
   const arch = frames.filter(f => f.dt > 0 && f.physics.some(b => b.id === launch.id && b.z < -0.9));
   assert.ok(arch.length > 20);
   const gaps = arch.map(f => f.dt).sort((a, b) => a - b);
   const result = { stage, variant, launchMs: launch.launchMs,
    p95Ms: gaps[Math.floor(gaps.length * 0.95)], maxGapMs: Math.max(...gaps),
    maxFrameMs: Math.max(...arch.map(f => f.cost)),
    maxRenderMs: Math.max(...arch.map(f => f.renderMs)),
    maxSyncMs: Math.max(...arch.map(f => f.syncMs)),
    audioSources: frames.at(-1).audioSources - frames[0].audioSources };
   assert.ok(result.launchMs < 50, `cold launch setup blocks: ${JSON.stringify(result)}`);
   assert.ok(result.p95Ms < 25, `60fps arch cadence: ${JSON.stringify(result)}`);
   assert.ok(result.maxGapMs < 90, `arch stalls: ${JSON.stringify(result)}`);
   results.push(result); console.log(JSON.stringify(result));
  }
  await page.screenshot({ path: `${output}/${stage}.png` });
  const next = stages[(index + 1) % stages.length];
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(id => window.__bagatelleScreen.stageId === id && !window.__bagatelleCarousel.debug().sliding, next);
 }
 assert.deepEqual(failures, []);
 await writeFile(`${output}/results.json`, JSON.stringify(results, null, 2));
 console.log(JSON.stringify({ result: 'passed', output, stages: stages.length, cases: results.length, failures }));
} finally { await browser.close(); }
