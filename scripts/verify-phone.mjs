// Optional browser verification: PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node scripts/verify-phone.mjs
// Run the app first. PHONE_URL and PHONE_SHOTS may override the defaults.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const { chromium } = await import(
	process.env.PLAYWRIGHT_MODULE || 'playwright'
);
const browser = await chromium.launch({
	headless: true,
	...(process.env.CHROME_PATH
		? { executablePath: process.env.CHROME_PATH }
		: {})
});
const base = process.env.PHONE_URL || 'http://127.0.0.1:5193';
const shots = process.env.PHONE_SHOTS || '/tmp/bagatelle-phone';
await mkdir(shots, { recursive: true });
const failures = [];
try {
	const context = await browser.newContext({
		viewport: { width: 390, height: 844 },
		deviceScaleFactor: 2,
		isMobile: true,
		hasTouch: true
	});
	const page = await context.newPage();
	await page.addInitScript(() => {
		window.phoneAudio = [];
		const Native = window.AudioContext;
		window.AudioContext = class extends Native {
			constructor(...args) {
				super(...args);
				const gains = [];
				window.phoneAudio.push({ context: this, gains });
				const createGain = this.createGain.bind(this);
				this.createGain = () => { const gain = createGain(); gains.push(gain); return gain; };
			}
		};
	});
	page.on('pageerror', (e) => failures.push(e.message));
	const screen = await browser.newPage({
		viewport: { width: 1000, height: 800 }
	});
	screen.on('pageerror', (e) => failures.push(e.message));
	await screen.addInitScript(() => {
		window.phoneThrows = [];
		const Native = window.EventSource;
		window.EventSource = class extends Native {
			constructor(...args) {
				super(...args);
				this.addEventListener('throw', (e) =>
					window.phoneThrows.push(JSON.parse(e.data))
				);
			}
		};
	});
	// This regression suite exhausts exactly eight local balls. Targeted pocket
	// replenishment is exercised separately by verify-phone-participants.mjs.
	await screen.route('**/api/pocket', route => route.fulfill({ status: 204 }));
	await screen.goto(`${base}/screen`);
	await screen.waitForFunction(() => window.__bagatelleScreen?.runtime);
	const initial = await screen.evaluate(() =>
		window.__bagatelleScreen.runtime.state()
	);
	console.log('screen before', initial);
	await page.goto(`${base}/phone`);
	await page.waitForSelector('[data-ready="true"]');
	await page.waitForTimeout(1200);
	const state = () => page.locator('main').evaluate((e) => ({ ...e.dataset }));
	const wait = (selector) => page.waitForSelector(selector, { timeout: 15000 });
	await page.screenshot({ path: `${shots}/01-idle.png` });
	// Native touch input exercises browser capture, touch-action, and mobile dragging.
	const cdp = await context.newCDPSession(page);
	async function touch(type, x = 300, y = 680) {
		await cdp.send('Input.dispatchTouchEvent', {
			type,
			touchPoints:
				type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x, y }]
		});
	}
	async function draw(to = 800) {
		await touch('touchStart');
		for (let y = 690; y <= to; y += 10) await touch('touchMove', 300, y);
	}
	assert.equal(await page.locator('main').innerText(), '', 'only the wooden launcher is visible');
	assert.equal(await page.locator('button').count(), 0);
	assert.equal(await page.evaluate(() => window.phoneAudio.length), 0, 'audio waits for a gesture');
	await touch('touchStart', 100, 200);
	await touch('touchEnd');
	await page.waitForFunction(() => window.phoneAudio.length === 2 && window.phoneAudio.every(a => a.context.state === 'running'));
	assert.ok(await page.evaluate(() => window.phoneAudio.every(a => a.gains[0].gain.value > 0)), 'sound starts enabled');
	await draw(730);
	await wait('[data-loaded="true"]');
	assert.ok(Number((await state()).pull) < 65, 'loads with about half of the stroke');
	await page.screenshot({ path: `${shots}/02-shallow-load.png` });
	await touch('touchMove', 300, 800);
	assert.equal((await state()).remaining, '7');
	assert.equal((await state()).sent, '0');
	await page.screenshot({ path: `${shots}/02-drawn.png` });
	await page.waitForTimeout(350);
	assert.equal((await state()).remaining, '7');
	// Push sharply upward and keep the native touch active through roof transfer.
	await touch('touchMove', 300, 680);
	await page.waitForTimeout(250);
	console.log('held flick', await state());
	await page.screenshot({ path: `${shots}/03-flick.png` });
	await wait('[data-sent="1"]');
	assert.equal((await state()).phase, 'drawing');
	assert.equal((await state()).loaded, 'false');
	assert.equal((await state()).remaining, '7');
	await page.screenshot({ path: `${shots}/03-fired-touch-held.png` });
	// Reopening the mouth during this same touch cannot load a second marble.
	await touch('touchMove', 300, 800);
	await page.waitForTimeout(900);
	assert.equal((await state()).remaining, '7');
	assert.equal((await state()).loaded, 'false');
	await touch('touchEnd');
	await wait('[data-phase="ready"]');
	await screen.waitForFunction(() => window.phoneThrows.length === 1);
	const received = await screen.evaluate(() => window.phoneThrows[0]);
	assert.ok(received.power > 0.85 && received.power <= 1);
	const firstState = await screen.evaluate(() =>
		window.__bagatelleScreen.runtime.state()
	);
	assert.equal(firstState.stock, initial.stock); // Connected players own their phone stock.
	assert.ok(firstState.ballsOnBoard > 0);
	console.log('native touch and SSE', received);
	// A cancelled gesture loads one marble but must not transmit it.
	await draw();
	await wait('[data-loaded="true"]');
	await touch('touchCancel');
	await wait('[data-phase="ready"]');
	assert.equal((await state()).sent, '1');
	assert.equal((await state()).remaining, '6');
	// A light flick hops in the lane and returns while the finger stays down.
	await touch('touchStart');
	await touch('touchMove', 300, 685);
	await page.waitForTimeout(400);
	await touch('touchMove', 300, 680);
	await page.waitForTimeout(1600);
	assert.equal((await state()).sent, '1');
	assert.equal((await state()).loaded, 'true');
	assert.equal((await state()).phase, 'drawing');
	await page.screenshot({ path: `${shots}/03-light-flick-returned.png` });
	await touch('touchEnd');
	await wait('[data-phase="ready"]');
	assert.equal((await state()).sent, '1');
	// Send the retained ball, then the remaining stock, using pointer input exclusively.
	for (let sent = 2; sent <= 8; sent++) {
		await draw();
		await touch('touchEnd');
		await wait(`[data-sent="${sent}"]`);
		await wait('[data-phase="ready"]');
	}
	assert.equal((await state()).remaining, '0');
	assert.equal((await state()).loaded, 'false');
	await screen.waitForFunction(() => window.phoneThrows.length === 8);
	const after = await screen.evaluate(() =>
		window.__bagatelleScreen.runtime.state()
	);
	console.log('screen after', after);
	await page.screenshot({ path: `${shots}/04-empty.png` });
	await screen.screenshot({ path: `${shots}/05-screen.png` });
	// Refill is supplied by pocket events in play; use the runtime hook for this isolated suite.
	await page.evaluate(() => window.__bagatellePhone.refill());
	await wait('[data-remaining="8"]');
	// A failed response after server acceptance must be retryable without creating a second throw.
	let intercepted = false;
	await page.route('**/_app/remote/**', async (route) => {
		if (intercepted) return route.continue();
		intercepted = true;
		await route.fetch();
		await route.abort('failed');
	});
	await draw();
	await touch('touchEnd');
	await screen.waitForFunction(() => window.phoneThrows.length === 9);
	// With no HUD, a lost response retries automatically using the original request ID.
	await wait('[data-sent="9"]');
	await page.waitForTimeout(300);
	assert.equal(await screen.evaluate(() => window.phoneThrows.length), 9);
	await page.unroute('**/_app/remote/**');
	assert.equal(await page.locator('main').innerText(), '', 'no HUD appears after retries or refill');
	for (const [width, height] of [
		[360, 640],
		[430, 932],
		[1280, 800]
	]) {
		await page.setViewportSize({ width, height });
		await page.waitForTimeout(200);
		assert.equal(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth
			),
			true
		);
		await page.screenshot({ path: `${shots}/06-${width}x${height}.png` });
	}
	await page.locator('canvas').focus();
	await page.keyboard.down('Space');
	await page.keyboard.up('Space');
	await wait('[data-sent="10"]');
	await wait('[data-phase="ready"]');
	await page.mouse.move(758, 580);
	await page.mouse.down();
	await page.mouse.move(758, 705, { steps: 12 });
	await page.mouse.up();
	await wait('[data-sent="11"]');
	await screen.waitForFunction(() => window.phoneThrows.length === 11);
	const likes = await browser.newPage();
	likes.on('pageerror', (e) => failures.push(e.message));
	await likes.goto(`${base}/likes`);
	await likes.waitForSelector('canvas');
	await likes.waitForTimeout(600);
	assert.deepEqual(failures, []);
	console.log(
		JSON.stringify({
			result: 'passed',
			shots,
			final: await state(),
			throws: await screen.evaluate(() => window.phoneThrows.length)
		})
	);
} finally {
	await browser.close();
}
