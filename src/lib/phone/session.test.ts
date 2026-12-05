import { expect, test } from 'bun:test';
import { PhoneSession, PHONE } from './session';
const advance = (s: PhoneSession, seconds: number, hz = 60) => {
	for (let i = 0; i < seconds * hz; i++) s.step(1 / hz);
};
const retained = () => {
	const s = new PhoneSession();
	advance(s, 2);
	expect(s.begin()).toBe(true);
	s.draw(PHONE.pull);
	s.end(true);
	advance(s, 5);
	expect(s.phase).toBe('ready');
	expect(s.ball).not.toBeNull();
	expect(s.counts.shots).toBe(0);
	return s;
};
for (const hz of [30, 60, 120]) {
	test(`eight single loads and rubber launches at ${hz} Hz`, () => {
		const s = new PhoneSession();
		const exits: number[] = [];
		s.onExit = (p) => exits.push(p);
		advance(s, 2, hz);
		for (let i = 0; i < 8; i++) {
			expect(s.begin()).toBe(true);
			s.draw(PHONE.pull);
			advance(s, 1.5, hz);
			expect(s.counts.loads).toBe(i + 1);
			expect(s.stock.length).toBe(7 - i);
			// Slow hand motion keeps contact; a fast upward flick is tested separately.
			for (let j = 1; j <= 60; j++) {
				s.draw(PHONE.pull * (1 - 0.05 * (j <= 30 ? j : 60 - j) / 30));
				s.step(1 / 60);
			}
			advance(s, 0.5, hz);
			expect(s.counts.loads).toBe(i + 1);
			s.end();
			advance(s, 3, hz);
			expect(s.counts.exits).toBe(i + 1);
			expect(s.phase).toBe('ready');
			for (const b of s.stock) {
				expect(Number.isFinite(b.x + b.z)).toBe(true);
				expect(b.z).toBeLessThan(9);
			}
		}
		expect(exits).toHaveLength(8);
		expect(exits.every((p) => p > 0.85 && p <= 1)).toBe(true);
		expect(s.ball).toBeNull();
		s.begin(); s.draw(PHONE.pull); s.end();
		advance(s, 1, hz);
		expect(s.counts.exits).toBe(8);
		s.refill();
		expect(s.stock).toHaveLength(8);
	});
	test(`hand launch separates and exits without release at ${hz} Hz`, () => {
		const s = retained();
		expect(s.begin()).toBe(true);
		s.draw(PHONE.pull);
		advance(s, 1.5, hz);
		s.draw(0);
		advance(s, 0.1, hz);
		expect(s.phase).toBe('drawing');
		expect(s.ball!.z).toBeLessThan(PHONE.face + s.pull - PHONE.radius - 0.2);
		expect(s.ball!.velocity).toBeLessThan(-5);
		advance(s, 2, hz);
		expect(s.counts.exits).toBe(1);
		expect(s.phase).toBe('drawing');
		// Opening again while still holding must not admit a second marble.
		s.draw(PHONE.pull);
		advance(s, 2, hz);
		expect(s.counts.loads).toBe(1);
		s.end();
		advance(s, 1, hz);
		expect(s.phase).toBe('ready');
	});
}
test('withdrawal leaves the marble falling freely instead of sticking to the face', () => {
	const s = retained();
	s.begin(); s.draw(PHONE.pull);
	s.step(1 / 60);
	expect(s.ball!.z).toBeLessThan(PHONE.face + s.pull - PHONE.radius - 0.02);
	expect(s.ball!.velocity).toBeGreaterThanOrEqual(0);
});
test('early release loads once; cancellation and tiny draws retain the marble', () => {
	const s = retained();
	expect(s.counts.loads).toBe(1);
	s.begin(); s.draw(0.1); s.end();
	advance(s, 3);
	expect(s.counts.shots).toBe(0);
	expect(s.counts.exits).toBe(0);
	expect(s.begin()).toBe(true);
	s.draw(PHONE.pull); s.end();
	advance(s, 4);
	expect(s.counts.exits).toBe(1);
});
test('more extension transfers more collision velocity to the marble', () => {
	const speed = (pull: number) => {
		const s = retained();
		s.begin(); s.draw(pull);
		advance(s, 1.5);
		s.end();
		for (let i = 0; i < 480; i++) {
			s.step(1 / 240);
			if (s.phase === 'flying') return Math.abs(s.ball!.velocity);
		}
		throw new Error('Rod failed to reach its stop');
	};
	expect(speed(PHONE.pull)).toBeGreaterThan(speed(0.8) * 1.5);
});
test('feed rolls on the diagonal, falls, taps the rod, and stock closes the gap', () => {
	const s = new PhoneSession();
	advance(s, 2);
	const before = s.stock.map((b) => ({ ...b }));
	s.begin(); s.draw(PHONE.pull);
	let rolling = false, falling = false, rebound = false;
	for (let i = 0; i < 720; i++) {
		s.step(1 / 240);
		if (s.feed) {
			const floor = 7.65 + 0.25 * (s.feed.x - 0.6) - PHONE.radius * 1.031;
			expect(s.feed.z).toBeLessThanOrEqual(floor + 0.06);
			rolling ||= s.feed.vx > 0.5;
		}
		if (s.ball) {
			falling ||= s.ball.velocity > 1;
			rebound ||= falling && s.ball.velocity < -0.1;
		}
	}
	expect(rolling && falling && rebound).toBe(true);
	expect(s.counts.loads).toBe(1);
	expect(s.stock.some((b) => Math.hypot(b.x - before[b.id].x, b.z - before[b.id].z) > 0.1)).toBe(true);
	expect(s.ball!.velocity).toBe(0);
});
test('a half stroke loads one marble and leaves room to set launch power', () => {
	const s = new PhoneSession();
	advance(s, 2);
	s.begin(); s.draw(PHONE.loadPull - 0.05);
	advance(s, 2);
	expect(s.counts.loads).toBe(0);
	s.draw(PHONE.loadPull + 0.02);
	advance(s, 2);
	expect(s.counts.loads).toBe(1);
	expect(s.pull).toBeLessThan(PHONE.pull * 0.5);
	s.draw(PHONE.pull);
	advance(s, 1);
	expect(s.counts.loads).toBe(1);
	s.end(); advance(s, 3);
	expect(s.counts.exits).toBe(1);
});
for (const hz of [30, 60, 120])
	test(`a light held flick makes a small hop and returns at ${hz} Hz`, () => {
		const s = retained();
		s.begin(); s.draw(0.04);
		advance(s, 1, hz);
		const restingZ = s.ball!.z;
		s.draw(0);
		let top = restingZ;
		for (let i = 0; i < 3 * hz; i++) {
			s.step(1 / hz);
			expect(s.ball).not.toBeNull();
			top = Math.min(top, s.ball!.z);
		}
		expect(restingZ - top).toBeGreaterThan(0.2);
		expect(restingZ - top).toBeLessThan(3);
		expect(s.counts.exits).toBe(0);
		expect(s.ball!.z).toBeCloseTo(PHONE.face - PHONE.radius, 5);
		expect(s.ball!.velocity).toBe(0);
		expect(s.phase).toBe('drawing');
		// The same held gesture can still push hard after the weak ball comes back.
		s.draw(PHONE.pull); advance(s, 1, hz);
		s.draw(0); advance(s, 2, hz);
		expect(s.counts.exits).toBe(1);
	});
for (const hz of [30, 60, 120])
	test(`roof transfer keeps weak, medium and strong shots distinct at ${hz} Hz`, () => {
		const powers = [1, 1.2, PHONE.pull].map((pull) => {
			const s = retained();
			let power: number | undefined;
			s.onExit = (value) => {
				expect(s.ball).toBeNull();
				power = value;
			};
			s.begin(); s.draw(pull); advance(s, 1.5, hz); s.end();
			let crossed = false;
			for (let i = 0; i < 3 * 240; i++) {
				if (s.ball && s.ball.z >= s.exitZ) expect(power).toBeUndefined();
				s.step(1 / 240);
				crossed ||= power !== undefined;
			}
			expect(crossed).toBe(true);
			expect(s.counts.exits).toBe(1);
			return power!;
		});
		expect(powers[0]).toBeGreaterThan(0);
		expect(powers[0]).toBeLessThan(0.04);
		expect(powers[1]).toBeGreaterThan(powers[0] + 0.1);
		expect(powers[1]).toBeLessThan(0.25);
		expect(powers[1]).toBeLessThan(0.5);
		expect(powers[2]).toBeGreaterThan(0.9);
		expect(powers[2]).toBeLessThanOrEqual(1);
	});

test('weak shot falls back and can be shot again', () => {
	const s = retained();
	s.begin(); s.draw(0.2);
	advance(s, 1);
	s.end();
	advance(s, 7);
	expect(s.counts.exits).toBe(0);
	expect(s.phase).toBe('ready');
	expect(s.begin()).toBe(true);
	s.draw(PHONE.pull); s.end();
	advance(s, 4);
	expect(s.counts.exits).toBe(1);
});
