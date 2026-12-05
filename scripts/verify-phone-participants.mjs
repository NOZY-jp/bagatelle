// Production browser integration. Same environment overrides as verify-phone.mjs.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ headless: true,
 ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
const base = process.env.PHONE_URL || 'http://127.0.0.1:5193';
const shots = process.env.PHONE_SHOTS || '/tmp/bagatelle-phone-participants';
await mkdir(shots, { recursive: true });
const errors = [];
const state = page => page.locator('main').evaluate(e => ({ ...e.dataset }));
const balls = page => page.evaluate(() => window.__bagatellePhone.session.stock.map(b => ({ ...b })));
try {
 // Deliberately never renew this connection. A half-open client must expire
 // even if TCP accepts server writes and no FIN/abort arrives.
 const joined = await fetch(`${base}/api/session`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'phone' }) });
 assert.equal(joined.status, 200);
 const zombieCookie = joined.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
 const zombieResponse = await fetch(`${base}/api/phone-stream`, { headers: { cookie: zombieCookie } });
 const zombieReader = zombieResponse.body.getReader();
 const zombieFirst = await zombieReader.read();
 assert.match(new TextDecoder().decode(zombieFirst.value), /assignment/);
 const leaseEnded = (async () => {
  let pings = 0;
  while (true) {
   const chunk = await zombieReader.read();
   if (chunk.done) return pings;
   if (new TextDecoder().decode(chunk.value).includes(': ping')) pings++;
  }
 })();
 const contexts = await Promise.all([0, 1].map(() => browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })));
 const phones = await Promise.all(contexts.map(c => c.newPage()));
 const screen = await browser.newPage({ viewport: { width: 1000, height: 800 } });
 for (const page of [...phones, screen]) {
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
   window.events = [];
   window.sources = [];
   const Native = window.EventSource;
   window.EventSource = class extends Native {
    constructor(...args) {
     super(...args); window.sources.push(this);
     for (const name of ['assignment', 'throw', 'refill'])
      this.addEventListener(name, e => window.events.push({ name, ...JSON.parse(e.data) }));
    }
   };
  });
 }
 await screen.goto(`${base}/screen?stage=funnel-nails`);
 await screen.waitForFunction(() => window.__bagatelleScreen?.runtime);
 await Promise.all(phones.map(async p => {
  await p.goto(`${base}/phone`);
  await p.waitForSelector('[data-ready="true"][data-connected="true"]');
 }));
 const [first, second] = await Promise.all(phones.map(state));
 assert.notEqual(first.variant, second.variant);
 assert.notEqual(first.sessionId, second.sessionId);
 const cdps = await Promise.all(phones.map((p, i) => contexts[i].newCDPSession(p)));
 async function shot(i) {
  const cdp = cdps[i], page = phones[i];
  const sent = Number((await state(page)).sent);
  const touch = (type, y = 680) => cdp.send('Input.dispatchTouchEvent', {
   type, touchPoints: type === 'touchEnd' ? [] : [{ x: 300, y }] });
  await touch('touchStart');
  for (let y = 690; y <= 800; y += 10) await touch('touchMove', y);
  await page.waitForSelector('[data-loaded="true"]');
  await touch('touchEnd');
  await page.waitForSelector(`[data-sent="${sent + 1}"]`);
  const identity = await state(page);
  await screen.waitForFunction(id => window.events.some(e => e.name === 'throw' && e.sessionId === id), identity.sessionId);
  const event = await screen.evaluate(id => window.events.filter(e => e.name === 'throw' && e.sessionId === id).at(-1), identity.sessionId);
  const boardBall = await screen.evaluate(id => window.__bagatelleScreen.runtime.debugBalls().balls.find(b => b.throwId === id), event.id);
  assert.ok(boardBall, 'native phone throw creates a screen ball');
  assert.equal(boardBall.skin, Number(identity.variant));
  assert.equal(boardBall.sessionId, identity.sessionId);
  return event;
 }
 // Centres of the 2-ball and 1-ball pockets on funnel-nails' seven-pocket row.
 for (const [i, count, x] of [[0, 2, -0.145], [1, 1, -0.9764285714285715]]) {
  const event = await shot(i);
  const other = 1 - i;
  const otherBefore = await balls(phones[other]);
  const ownBefore = await balls(phones[i]);
  // Use the existing screen drop verification hook with the accepted throw's
  // identity to select a numbered pocket deterministically. Gravity, pocket
  // detection, HTTP, server routing, SSE and phone disk physics all run normally.
  await screen.evaluate(({ event, x }) => window.__bagatelleScreen.runtime.drop(x, 1.9, 0, 1.2, event), { event, x });
  await phones[i].waitForFunction(id => window.events.some(e => e.name === 'refill' && e.id === id), event.id);
  assert.equal((await balls(phones[i])).length, ownBefore.length + count);
  const added = (await balls(phones[i])).filter(b => !ownBefore.some(old => old.id === b.id));
  assert.equal(added.length, count);
  assert.ok(added.every(b => b.z < 3), 'refill begins above the pile');
  await phones[i].waitForTimeout(400);
  const falling = (await balls(phones[i])).filter(b => added.some(a => a.id === b.id));
  assert.ok(falling.some(b => b.vz > 2), 'gravity accelerates the incoming marbles');
  await phones[i].screenshot({ path: `${shots}/0${i + 1}-player-${i + 1}-falling.png` });
  await phones[i].waitForTimeout(1400);
  const settled = (await balls(phones[i])).filter(b => added.some(a => a.id === b.id));
  assert.ok(settled.every(b => b.z > 4 && b.z < 9), 'incoming marbles settle into left stock');
  assert.equal((await balls(phones[other])).length, otherBefore.length);
  assert.equal(await phones[other].evaluate(id => window.events.filter(e => e.name === 'refill' && e.id === id).length, event.id), 0);
  // A duplicate result from a second screen/retry does not grant twice.
  await screen.evaluate(({ id, count, generation }) => fetch('/api/pocket', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ throwId: id, count, generation }) }), { id: event.id, count, generation: event.screenGeneration });
  await phones[i].waitForTimeout(100);
  assert.equal(await phones[i].evaluate(id => window.events.filter(e => e.name === 'refill' && e.id === id).length, event.id), 1);
  console.log('targeted pocket passed', { player: i + 1, count, variant: event.variant });
 }
 await screen.screenshot({ path: `${shots}/03-screen.png` });
 // Replace this session's server transport to deliver a real EOF. The native
 // EventSource (not a test replacement) must automatically reconnect its id.
 const beforeReconnect = await state(phones[0]);
 const assignmentsBefore = await phones[0].evaluate(() => window.events.filter(e => e.name === 'assignment').length);
 const phoneCookies = (await contexts[0].cookies(base)).map(c => `${c.name}=${c.value}`).join('; ');
 const replacement = await fetch(`${base}/api/phone-stream`, { headers: { cookie: phoneCookies } });
 const replacementReader = replacement.body.getReader();
 await replacementReader.read();
 await phones[0].waitForFunction(n => window.events.filter(e => e.name === 'assignment').length > n, assignmentsBefore, { timeout: 15000 });
 await replacementReader.cancel();
 await phones[0].waitForSelector('[data-connected="true"]', { timeout: 15000 });
 const afterReconnect = await state(phones[0]);
 assert.equal(afterReconnect.sessionId, beforeReconnect.sessionId);
 assert.equal(afterReconnect.variant, beforeReconnect.variant);
 await phones[0].reload();
 await phones[0].waitForSelector('[data-ready="true"][data-connected="true"]');
 const reloaded = await state(phones[0]);
 assert.equal(reloaded.sessionId, beforeReconnect.sessionId);
 assert.equal(reloaded.variant, beforeReconnect.variant);
 assert.notEqual(reloaded.variant, (await state(phones[1])).variant);
 await phones[0].screenshot({ path: `${shots}/04-reloaded.png` });
 // Continue reading the silent client's heartbeat stream until lease expiration.
 const pings = await Promise.race([leaseEnded, new Promise((_, reject) => setTimeout(() => reject(new Error('Zombie lease not released')), 55000).unref())]);
 assert.ok(pings >= 3);
 assert.deepEqual(errors, []);
 console.log(JSON.stringify({ result: 'passed', shots, distinct: [first.variant, second.variant], reconnect: afterReconnect.variant, reload: reloaded.variant, zombiePings: pings, errors }));
} finally { await browser.close(); }
