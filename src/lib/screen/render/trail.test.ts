import { describe, expect, test } from 'bun:test';
import { TRAIL, trailPointsFor } from './trail';

describe('玉のトレイル（#18）', () => {
	test('速い玉ほど尾が長い', () => {
		const slow = trailPointsFor(TRAIL.slowSpeed, 8);
		const mid = trailPointsFor(600, 8);
		const fast = trailPointsFor(TRAIL.fastSpeed, 8);
		expect(slow).toBe(TRAIL.minPoints);
		expect(mid).toBeGreaterThan(slow);
		expect(fast).toBe(TRAIL.maxPoints);
		expect(trailPointsFor(5000, 8)).toBe(TRAIL.maxPoints);
		expect(trailPointsFor(0, 8)).toBe(TRAIL.minPoints);
	});

	test('24 球 / 40 球では 1 球あたりの点を減らす（負荷を増やさない）', () => {
		expect(TRAIL.busyBallCount).toBe(24);
		expect<number>(TRAIL.heavyBallCount).toBe(40 - 8);
		const free = trailPointsFor(TRAIL.fastSpeed, 8);
		const busy = trailPointsFor(TRAIL.fastSpeed, TRAIL.busyBallCount + 1);
		const heavy = trailPointsFor(TRAIL.fastSpeed, TRAIL.heavyBallCount + 1);
		expect(busy).toBeLessThan(free);
		expect(heavy).toBeLessThan(busy);
		// 40 球でも 1 フレームの点の総数は 24 球のときより増えない。
		expect((TRAIL.heavyBallCount + 8) * heavy).toBeLessThanOrEqual(TRAIL.busyBallCount * busy + 8 * busy);
	});

	test('リフトの玉は短い（カップの上で尾を引かない）', () => {
		expect(trailPointsFor(TRAIL.fastSpeed, 8, { lift: true })).toBeLessThan(
			trailPointsFor(TRAIL.fastSpeed, 8)
		);
	});

	test('記録の上限（14 点）を超えない', () => {
		expect(TRAIL.maxPoints).toBe(8);
		// 尾は 8 点 × 34px = 272px まで。玉の直径 80px に対して「短い尾」。
		expect(TRAIL.maxPoints * TRAIL.spacing).toBeLessThanOrEqual(280);
		expect(trailPointsFor(99999, 1)).toBeLessThanOrEqual(TRAIL.maxPoints);
	});
});
