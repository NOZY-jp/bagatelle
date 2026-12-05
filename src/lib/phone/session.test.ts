import { expect, test } from 'bun:test';
import { PhoneSession, PHONE } from './session';
const advance = (s: PhoneSession, seconds: number, hz = 60) => {
	for (let i = 0; i < seconds * hz; i++) s.step(1 / hz);
};
for (const hz of [30, 60, 120])
	test(`eight single loads and exits at ${hz} Hz`, () => {
		const s = new PhoneSession();
		const exits: number[] = [];
		s.onExit = (p) => exits.push(p);
		advance(s, 2, hz);
		for (let i = 0; i < 8; i++) {
			expect(s.begin()).toBe(true);
			s.draw(PHONE.pull);
			advance(s, 0.5, hz);
			expect(s.counts.loads).toBe(i + 1);
			expect(s.stock.length).toBe(7 - i);
			// Holding and moving at the open mouth must never admit a second ball.
			s.draw(PHONE.pull * 0.95);
			s.draw(PHONE.pull);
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
		expect(s.ball).toBeNull();
		s.begin();
		s.draw(PHONE.pull);
		s.end();
		advance(s, 1, hz);
		expect(s.counts.exits).toBe(8);
		s.refill();
		expect(s.stock).toHaveLength(8);
	});
test('early release completes one loading; cancellation retains the marble; a tiny pull never fires', () => {
	const s = new PhoneSession();
	s.begin();
	s.draw(PHONE.pull);
	s.end(true);
	advance(s, 2);
	expect(s.counts.loads).toBe(1);
	expect(s.counts.shots).toBe(0);
	expect(s.ball).not.toBeNull();
	s.begin();
	s.draw(0.1);
	s.end();
	advance(s, 2);
	expect(s.counts.shots).toBe(0);
	s.begin();
	s.draw(PHONE.pull);
	s.end();
	advance(s, 3);
	expect(s.counts.exits).toBe(1);
});
test('more extension transfers more face velocity to the marble', () => {
	const speed = (pull: number) => {
		const s = new PhoneSession();
		s.begin();
		s.draw(PHONE.pull);
		s.end(true);
		advance(s, 2);
		s.begin();
		s.draw(pull);
		s.end();
		for (let i = 0; i < 240; i++) {
			s.step(1 / 240);
			if (s.phase === 'flying') return Math.abs(s.ball!.velocity);
		}
		throw new Error('Rod failed to reach its stop');
	};
	expect(speed(PHONE.pull)).toBeGreaterThan(speed(0.8) * 1.5);
});
test('feed clears the diagonal board before dropping into the lane', () => {
	const s = new PhoneSession();
	advance(s, 2);
	s.begin();
	s.draw(PHONE.pull);
	for (let i = 0; i < 100 && s.feed; i++) {
		s.step(1 / 240);
		if (s.feed && s.feed.x < 4.5) {
			const floor = 7.65 + 0.25 * (s.feed.x - 0.6) - PHONE.radius * 1.031;
			expect(s.feed.z).toBeLessThanOrEqual(floor + 0.06);
		}
	}
	expect(s.counts.loads).toBe(1);
});
test('weak shot falls back and can be shot again', () => {
	const s = new PhoneSession();
	s.begin();
	s.draw(PHONE.pull);
	s.end(true);
	advance(s, 2);
	s.begin();
	s.draw(0.2);
	s.end();
	advance(s, 7);
	expect(s.counts.exits).toBe(0);
	expect(s.phase).toBe('ready');
	s.begin();
	s.draw(PHONE.pull);
	s.end();
	advance(s, 3);
	expect(s.counts.exits).toBe(1);
});
