// Production browser check. Uses the same overrides as verify-phone.mjs.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ headless: true,
 ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
const base = process.env.PHONE_URL || 'http://127.0.0.1:5193';
const output = process.env.PHONE_SHOTS || '/tmp/bagatelle-screen-carousel';
await mkdir(output, { recursive: true });
let stages = [];
const errors = [], reports = [], results = [];
try {
 const screen = await browser.newPage({ viewport: { width: 1280, height: 900 } });
 screen.on('pageerror', e => errors.push(e.message));
 screen.on('request', r => { if (r.url().endsWith('/api/likes') && r.method() === 'POST') reports.push(JSON.parse(r.postData())); });
 await screen.addInitScript(() => {
  window.frames = []; window.measuring = false; window.states = [];
  const raf = requestAnimationFrame;
  window.requestAnimationFrame = callback => raf.call(window, t => {
   const start = performance.now(); callback(t);
   if (window.measuring) {
    let row = window.frames.at(-1);
    if (!row || row.t !== t) { row = { t, cost: 0 }; window.frames.push(row); }
    row.cost += performance.now() - start;
    const state = window.__bagatelleScreen?.runtime.state();
    if (state) window.states.push({ ...state, position: window.__bagatelleCarousel.debug().position });
   }
  });
 });
 await screen.goto(`${base}/screen`);
 await screen.waitForFunction(() => window.__bagatelleScreen?.runtime, null, { timeout: 60000 });
 stages = await screen.evaluate(() => window.__bagatelleCarousel.stageIds);
 const state = () => screen.evaluate(() => window.__bagatelleScreen.runtime.state());
 const waitStage = id => screen.waitForFunction(id => window.__bagatelleScreen?.stageId === id && !window.__bagatelleCarousel.debug().sliding, id);
 const stocks = new Map();
 const fresh = async () => { const s = await state(); assert.equal(s.filled, 0); assert.equal(s.ballsOnBoard, 0); assert.equal(s.rounds, 0); if (!stocks.has(s.stageId)) stocks.set(s.stageId, s.stock); assert.equal(s.stock, stocks.get(s.stageId)); return s; };
 // Explicitly cross both seams, then visit every stage in registry order.
 await screen.keyboard.press('ArrowLeft'); await waitStage(stages.at(-1)); await fresh();
 await screen.keyboard.press('ArrowRight'); await waitStage(stages[0]); await fresh();
 await screen.evaluate(() => { window.measuring = true; });
 for (let i = 0; i < stages.length; i++) {
  assert.equal((await state()).stageId, stages[i]);
  await fresh();
  const framing = await screen.evaluate(() => {
   const main = window.__bagatelleCarousel.scene(0).view;
   const camera = main.camera;
   const groups = main.world.children.filter(g => g.name === 'stage-board' && g.visible);
   const positions = groups.map(g => g.position.x).sort((a,b) => a-b);
   const extent = Math.max(...main.framePoints.map(p => Math.abs(p.clone().project(camera).y)));
   return { positions, extent };
  });
  assert.ok(framing.positions.some(x => x < 0) && framing.positions.some(x => x > 0));
  assert.ok(framing.extent > 0.94 && framing.extent < 1);
  const numbers = await screen.evaluate(() => window.__bagatelleStageScene.__debug.pocketNumbers());
  assert.ok(numbers.length > 0 && numbers.every(n => n.visible), `every numbered pocket is readable: ${stages[i]} ${JSON.stringify(numbers)}`);
  await screen.screenshot({ path: `${output}/${stages[i]}.png` });
  // Leave real captured progress behind, then verify it is erased on revisit.
  if ((await state()).holes > 0) {
   await screen.evaluate(() => window.__bagatelleScreen.runtime.dropIntoHole(0));
   await screen.waitForFunction(() => window.__bagatelleScreen.runtime.state().filled === 1);
  }
  await screen.evaluate(() => window.__bagatelleScreen.runtime.launch(0.1));
  assert.equal((await state()).stock, stocks.get(stages[i]) - 1);
  await screen.keyboard.press('ArrowRight');
  await screen.waitForTimeout(280);
  const motion = await screen.evaluate(() => window.__bagatelleCarousel.debug());
  assert.ok(motion.sliding && Math.abs(motion.position - Math.round(motion.position)) > 0.05);
  if (i === 0) await screen.screenshot({ path: `${output}/slide-midpoint.png` });
  await waitStage(stages[(i + 1) % stages.length]);
  results.push({ stage: stages[i], framing, numbers, motion });
 }
 await fresh();
 // Real phone gesture on each cabinet, without reloading the screen.
 const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
 const phone = await context.newPage(); phone.on('pageerror', e => errors.push(e.message));
 const cdp = await context.newCDPSession(phone);
 const touch = (type, y = 680) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 300, y }] });
 for (let i = 0; i < stages.length; i++) {
  await phone.goto(`${base}/phone`);
  await phone.waitForSelector('[data-ready="true"][data-connected="true"]');
  await phone.waitForTimeout(1200);
  await touch('touchStart');
  for (let y = 690; y <= 800; y += 10) await touch('touchMove', y);
  await phone.waitForSelector('[data-loaded="true"]');
  await touch('touchMove', 820);
  await phone.waitForTimeout(250);
  console.log('phone drawn', stages[i], await phone.locator('main').evaluate(e => ({ ...e.dataset })));
  await touch('touchEnd');
  await phone.waitForSelector('[data-sent="1"]');
  await screen.waitForFunction(() => window.__bagatelleScreen.runtime.debugBalls().balls.some(b => b.sessionId));
  assert.equal((await state()).stageId, stages[i]);
  console.log('phone throw passed', stages[i]);
  await screen.keyboard.press('ArrowRight'); await waitStage(stages[(i + 1) % stages.length]);
 }
 // A phone ball exits during the slide: its SSE must survive until the new runtime exists.
 await phone.goto(`${base}/phone`);
 await phone.waitForSelector('[data-ready="true"][data-connected="true"]');
 await phone.waitForTimeout(1200);
 await touch('touchStart');
 for (let y = 690; y <= 820; y += 10) await touch('touchMove', y);
 await phone.waitForSelector('[data-loaded="true"]');
 await phone.waitForTimeout(250);
 await touch('touchEnd');
 await phone.waitForFunction(() => { const s=window.__bagatellePhone.session; return s.phase === 'flying' && s.ball && s.ball.z < 6; });
 await screen.keyboard.press('ArrowRight');
 await phone.waitForSelector('[data-sent="1"]');
 assert.equal(await screen.evaluate(() => window.__bagatelleCarousel.debug().sliding), true);
 const owner = await phone.locator('main').getAttribute('data-session-id');
 await waitStage(stages[1]);
 await screen.waitForFunction(owner => window.__bagatelleScreen.runtime.debugBalls().balls.some(b => b.sessionId === owner), owner);
 await screen.keyboard.press('ArrowLeft'); await waitStage(stages[0]);
 await phone.close();
 await fresh();
 const likes = await browser.newPage({ viewport: { width: 800, height: 600 } });
 likes.on('pageerror', e => errors.push(e.message));
 await likes.goto(`${base}/likes`);
 await likes.waitForFunction(() => window.__bagatelleLikes);
 // A physical clear: never use finishClear(). Observe clearing, the actual
 // /likes POST, releaseCleared's award, then exactly one automatic slide.
 const beforeReports = reports.length;
 const holes = (await state()).holes;
 await screen.evaluate(holes => { for (let i = 0; i < holes; i++) window.__bagatelleScreen.runtime.dropIntoHole(i); }, holes);
 await screen.waitForFunction(() => window.__bagatelleScreen.runtime.state().phase === 'clearing');
 await screen.screenshot({ path: `${output}/clearing.png` });
 // Holding a local charge must not carry it into the new cabinet.
 await screen.mouse.move(640, 450);
 await screen.mouse.down();
 await waitStage(stages[1]);
 await screen.mouse.up();
 assert.equal((await fresh()).likes, holes);
 assert.equal(reports.length, beforeReports + 1);
 assert.deepEqual(reports.at(-1), { count: holes, likes: holes });
 await likes.waitForFunction(holes => window.__bagatelleLikes.state().received === holes && window.__bagatelleLikes.state().balls === holes, holes);
 await likes.screenshot({ path: `${output}/likes-after-clear.png` });
 await likes.close();
 const states = await screen.evaluate(() => window.states);
 assert.ok(states.some(s => s.stageId === stages[0] && s.rounds === 1 && s.likes === holes));
 await screen.waitForTimeout(1100);
 assert.equal((await state()).stageId, stages[1]);
 let totalLikes = holes;
 const clears = [{ stage: stages[0], holes }];
 for (let i = 1; i < stages.length; i++) {
  const current = await fresh();
  assert.equal(current.stageId, stages[i]);
  const next = stages[(i + 1) % stages.length];
  if (current.holes === 0) {
   await screen.waitForTimeout(800);
   assert.equal((await state()).stageId, stages[i], 'a pocket-only stage must remain playable');
   await screen.keyboard.press('ArrowRight');
  } else {
   await screen.evaluate(holes => { for (let n = 0; n < holes; n++) window.__bagatelleScreen.runtime.dropIntoHole(n); }, current.holes);
   await screen.waitForFunction(() => window.__bagatelleScreen.runtime.state().phase === 'clearing');
   totalLikes += current.holes;
   clears.push({ stage: stages[i], holes: current.holes });
  }
  await waitStage(next);
  assert.equal((await fresh()).likes, totalLikes);
  console.log('physical clear/reset passed', stages[i], totalLikes);
 }
 assert.equal((await fresh()).likes, totalLikes);
 assert.equal(reports.length, beforeReports + clears.length);
 assert.equal(reports.reduce((sum, report) => sum + report.likes, 0), totalLikes);
 // Portrait and landscape keep both neighbors and the cabinet in frame.
 for (const viewport of [{ width: 390, height: 844 }, { width: 1920, height: 1080 }]) {
  await screen.setViewportSize(viewport); await screen.waitForTimeout(100);
  const extents = await screen.evaluate(() => { const d = window.__bagatelleCarousel.scene(0).view; return d.framePoints.map(p => { const q=p.clone().project(d.camera); return [q.x,q.y]; }); });
  assert.ok(extents.every(([x,y]) => Math.abs(x) < 1 && Math.abs(y) < 1));
  assert.ok(await screen.evaluate(() => window.__bagatelleStageScene.__debug.pocketNumbers().every(n => n.visible)));
  await screen.screenshot({ path: `${output}/${viewport.width}x${viewport.height}.png` });
 }
 const frames = await screen.evaluate(() => { window.measuring = false; return window.frames; });
 const gaps = frames.slice(1).map((f,i) => f.t - frames[i].t).sort((a,b) => a-b);
 const cadence = { p95Ms: gaps[Math.floor(gaps.length * 0.95)], maxFrameMs: Math.max(...frames.map(f=>f.cost)) };
 assert.ok(cadence.p95Ms < 25, `60fps cadence: ${JSON.stringify(cadence)}`);
 assert.deepEqual(errors, []);
 await writeFile(`${output}/results.json`, JSON.stringify({ results, clears, reports, totalLikes, cadence, errors }, null, 2));
 console.log(JSON.stringify({ result: 'passed', stages: stages.length, results, clears, reports, totalLikes, cadence, output }));
} finally { await browser.close(); }
