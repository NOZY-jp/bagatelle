// Run after starting the app. Same environment overrides as verify-phone.mjs.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
	headless: true,
	...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
});
const base = process.env.PHONE_URL || 'http://127.0.0.1:5193';
const shots = process.env.PHONE_SHOTS || '/tmp/bagatelle-phone-transfer';
await mkdir(shots, { recursive: true });
const failures = [];
try {
	const context = await browser.newContext({
		viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
		isMobile: true, hasTouch: true
	});
	const phone = await context.newPage();
	const screen = await browser.newPage({ viewport: { width: 1000, height: 800 } });
	for (const page of [phone, screen]) page.on('pageerror', (e) => failures.push(e.message));
	await screen.addInitScript(() => {
		window.phoneThrows = [];
		const Native = window.EventSource;
		window.EventSource = class extends Native {
			constructor(...args) {
				super(...args);
				this.addEventListener('throw', (e) => window.phoneThrows.push(JSON.parse(e.data)));
			}
		};
	});
	const cdp = await context.newCDPSession(phone);
	const touch = (type, y = 680) => cdp.send('Input.dispatchTouchEvent', {
		type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x: 300, y }]
	});
	const results = [];
	for (const stage of ['funnel-nails', 'diamond-forest', 'wave-pins', 'double-funnel-star', 'cascade-forest', 'staggered-holes']) {
		await screen.goto(`${base}/screen?stage=${stage}`);
		await screen.waitForFunction(() => window.__bagatelleScreen?.runtime);
		for (const [label, target] of [['weak', 61], ['medium', 73], ['strong', 100]]) {
			await phone.goto(`${base}/phone`);
			await phone.waitForSelector('[data-ready="true"]');
			await phone.waitForTimeout(1200);
			// Load gently with cancellation, then set the retained marble's stroke.
			await touch('touchStart');
			for (let y = 690; y <= 800; y += 10) await touch('touchMove', y);
			await phone.waitForSelector('[data-loaded="true"]');
			await touch('touchCancel');
			await phone.waitForSelector('[data-phase="ready"]');
			assert.equal(await phone.locator('main').getAttribute('data-sent'), '0');
			const previous = await screen.evaluate(() => window.__bagatelleScreen.runtime.debugBalls().balls.map((b) => b.id));
			const before = await screen.evaluate(() => window.phoneThrows.length);
			await touch('touchStart');
			for (let y = 682; y <= 820; y += 2) {
				await touch('touchMove', y);
				await phone.waitForTimeout(35);
				const pull = Number(await phone.locator('main').getAttribute('data-pull'));
				if (pull >= target) break;
			}
			await phone.screenshot({ path: `${shots}/${stage}-${label}-drawn.png` });
			await touch('touchEnd');
			await phone.waitForSelector('[data-sent="1"]');
			await screen.waitForFunction((n) => window.phoneThrows.length === n + 1, before);
			const received = await screen.evaluate(() => window.phoneThrows.at(-1));
			assert.equal(received.angle, 0);
			assert.equal(received.randomness, 0);
			if (label === 'weak') assert.ok(received.power > 0 && received.power < 0.04);
			if (label === 'medium') assert.ok(received.power > 0.1 && received.power < 0.25);
			if (label === 'strong') assert.ok(received.power > 0.9 && received.power <= 1);
			let entered = false, enteredBoard = false, descended = false, captured = false, returned = false, highest = 0, first = null;
			const trajectory = [];
			for (let i = 0; i < 100; i++) {
				const { balls, lane } = await screen.evaluate(() => window.__bagatelleScreen.runtime.debugBalls());
				const ball = balls.find((b) => !previous.includes(b.id));
				if (ball) {
					first ??= ball;
					trajectory.push({ t: i * 0.1, x: ball.x, z: ball.z });
					assert.equal(ball.skin, received.variant);
					assert.equal(ball.sessionId, received.sessionId);
					if (!descended) highest = Math.max(highest, ball.y);
					entered ||= ball.z < lane.z1;
					enteredBoard ||= entered && ball.x < lane.wallX - 0.1;
					descended ||= enteredBoard && ball.z > 0;
					captured ||= enteredBoard && ball.stuck;
					returned ||= enteredBoard && ball.x > lane.wallX && ball.z >= lane.z1;
				} else if (enteredBoard && trajectory.length >= 2) {
					// The lane recovery removes the ball between browser samples.
					const last = trajectory.at(-1), previous = trajectory.at(-2);
					returned ||= last.x > lane.wallX - 0.1 && last.z > lane.z1 - 0.3 && last.z > previous.z;
				}
				if (i === 10 || i === 35) await screen.screenshot({ path: `${shots}/${stage}-${label}-${i}.png` });
				if (descended || captured || (label !== 'strong' && returned)) break;
				await screen.waitForTimeout(100);
			}
			assert.ok(entered, `${stage} ${label} must leave the hidden lane`);
			assert.ok(descended || captured || (label !== 'strong' && returned), `${stage} ${label} must clear the arch before settling or returning`);
			assert.ok(highest < 0.29, `${stage} ${label} must remain on the board surface`);
			if (label === 'strong') {
				assert.ok(trajectory.some(p => p.x < -1.4), `${stage} full pull sweeps the arch`);
				assert.ok(trajectory.at(-1).t < 4, `${stage} full pull must promptly leave upper wall`);
			}
			results.push({ stage, label, power: received.power, first, highest, descended, captured, returned, trajectory });
			console.log(JSON.stringify(results.at(-1)));
		}
	}
	assert.deepEqual(failures, []);
	console.log(JSON.stringify({ result: 'passed', shots, results }));
} finally {
	await browser.close();
}
