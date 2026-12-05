import { describe, expect, test } from 'bun:test';
import {
	burstConfetti,
	confettiActive,
	confettiAlpha,
	createConfetti,
	tickConfetti,
	CONFETTI_COLORS,
	CONFETTI_COUNT,
	CONFETTI_SECONDS
} from './confetti';

describe('大当たりの紙吹雪（#17）', () => {
	test('100 個程度をまき、2 秒で消える', () => {
		const state = burstConfetti(createConfetti(), { x: 960, y: 700 }, 1);
		expect(state.particles).toHaveLength(CONFETTI_COUNT);
		expect(CONFETTI_COUNT).toBeGreaterThanOrEqual(80);
		expect(CONFETTI_COUNT).toBeLessThanOrEqual(120);
		expect(confettiActive(state)).toBe(true);

		let current = state;
		for (let t = 0; t < CONFETTI_SECONDS - 0.05; t += 1 / 60) {
			current = tickConfetti(current, 1 / 60);
		}
		expect(confettiActive(current)).toBe(true);

		// 2 秒で消える。
		for (let t = 0; t < 0.2; t += 1 / 60) current = tickConfetti(current, 1 / 60);
		expect(current.particles).toHaveLength(0);
		expect(confettiActive(current)).toBe(false);
		expect(confettiAlpha(current)).toBe(0);
	});

	test('同じシードなら同じ舞い方（再現できる）', () => {
		const a = burstConfetti(createConfetti(), { x: 960, y: 700 }, 42);
		const b = burstConfetti(createConfetti(), { x: 960, y: 700 }, 42);
		expect(a.particles).toEqual(b.particles);

		const c = burstConfetti(createConfetti(), { x: 960, y: 700 }, 43);
		expect(c.particles).not.toEqual(a.particles);
	});

	test('まき直すと前の紙吹雪を捨てる（数が倍にならない）', () => {
		let state = burstConfetti(createConfetti(), { x: 960, y: 700 }, 1);
		state = tickConfetti(state, 0.2);
		state = burstConfetti(state, { x: 960, y: 700 }, 2);
		expect(state.particles).toHaveLength(CONFETTI_COUNT);
		expect(state.age).toBe(0);
	});

	test('上へ広がって落ちてくる（最初は上向き、あとで下向き）', () => {
		const state = burstConfetti(createConfetti(), { x: 960, y: 700 }, 7);
		const upward = state.particles.filter((particle) => particle.vy < 0).length;
		expect(upward).toBeGreaterThan(CONFETTI_COUNT / 2);

		let current = state;
		for (let t = 0; t < 0.6; t += 1 / 60) current = tickConfetti(current, 1 / 60);
		const falling = current.particles.filter((particle) => particle.vy > 0).length;
		expect(falling).toBe(CONFETTI_COUNT);
		expect(confettiAlpha(current)).toBe(1);
	});

	test('色は盤面の 6 色のどれかで、位置は設計座標のまま動く', () => {
		let state = burstConfetti(createConfetti(), { x: 960, y: 700 }, 3);
		for (const particle of state.particles) {
			expect(particle.color).toBeGreaterThanOrEqual(0);
			expect(particle.color).toBeLessThan(CONFETTI_COLORS.length);
		}
		state = tickConfetti(state, 1 / 60);
		expect(state.particles.every((particle) => Number.isFinite(particle.x) && Number.isFinite(particle.y))).toBe(
			true
		);
	});
});
