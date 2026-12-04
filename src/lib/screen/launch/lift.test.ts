import { describe, expect, test } from 'bun:test';
import { createLiftPath, LIFT_SPACING } from '../../board/launchPath';
import { BOARD } from '../../board/data';
import { advanceLift, liftDelayFor } from './lift';

const path = createLiftPath(BOARD);

describe('リフトの時間管理（§5.2・複数玉の間隔）', () => {
	test('前の玉がいなければ待たない', () => {
		expect(liftDelayFor(null)).toBe(0);
	});

	test('前の玉が間隔より後ろなら待たない', () => {
		expect(liftDelayFor(LIFT_SPACING)).toBe(0);
		expect(liftDelayFor(LIFT_SPACING + 100)).toBe(0);
	});

	test('前の玉が間隔より手前なら、差を埋める時間だけ待つ', () => {
		// 60px の位置にいる前の玉との差 80px を 1000px/s で詰める → 0.08 秒
		expect(liftDelayFor(60, LIFT_SPACING, 1000)).toBeCloseTo(0.08, 6);
		expect(liftDelayFor(0, LIFT_SPACING, 1000)).toBeCloseTo(0.14, 6);
	});

	test('同時に 2 投来ても、リフト上の間隔は 140px 以上になる', () => {
		const first = { distance: 0, delay: 0 };
		const second = { distance: 0, delay: liftDelayFor(0) };

		const dt = 1 / 120;
		let started = false;
		for (let step = 0; step < 120; step++) {
			advanceLift(first, dt, path);
			advanceLift(second, dt, path);
			if (second.delay > 0 || first.distance >= path.length) continue;
			// 待ちが明けたら間隔は 140px 以上（1 フレームぶんの誤差は許す）。
			// 先の玉が放出された後は、間隔の規則はもう関係ない。
			expect(first.distance - second.distance).toBeGreaterThanOrEqual(LIFT_SPACING - path.speed * dt);
			started = true;
		}
		expect(started).toBe(true);
	});

	test('総長に達したら放出（true）を返し、それ以上は進まない', () => {
		const progress = { distance: 0, delay: 0 };
		let released = false;
		for (let step = 0; step < 1000 && !released; step++) released = advanceLift(progress, 1 / 60, path);
		expect(released).toBe(true);
		expect(progress.distance).toBe(path.length);
		expect(advanceLift(progress, 1 / 60, path)).toBe(true);
	});

	test('待ち時間の間はレーン底から動かない', () => {
		const progress = { distance: 0, delay: 0.1 };
		advanceLift(progress, 0.05, path);
		expect(progress.distance).toBe(0);
		advanceLift(progress, 0.06, path);
		expect(progress.distance).toBe(0);
		advanceLift(progress, 0.05, path);
		expect(progress.distance).toBeGreaterThan(0);
	});
});
