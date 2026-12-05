import { describe, expect, test } from 'bun:test';
import {
	BALL_RADIUS_DESIGN,
	DESIGN_HEIGHT,
	DESIGN_WIDTH,
	FIXED_DT,
	createBoardLayout
} from '../config';
import { createBoardWorld } from './world';

const WIDTH = DESIGN_WIDTH;
const HEIGHT = DESIGN_HEIGHT;

function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
	return Math.hypot(a.x - b.x, a.y - b.y);
}

/** 玉が詰まっていないかを見るためのしきい値（px/s）。 */
const STUCK_SPEED = 25;

type Sample = { t: number; x: number; y: number; speed: number };

describe('盤面（Issue #30 の追加指示）', () => {
	test('玉の半径は 37.4（直径 74.8）で、画面サイズに比例する', () => {
		const layout = createBoardLayout(WIDTH, HEIGHT);
		expect(BALL_RADIUS_DESIGN).toBe(37.4);
		expect(layout.ballRadius).toBeCloseTo(37.4, 6);

		const half = createBoardLayout(WIDTH / 2, HEIGHT / 2);
		expect(half.ballRadius).toBeCloseTo(18.7, 6);
	});

	test('すべての釘の間を玉が通り抜けられる（表面間隔 > 玉の直径）', () => {
		const layout = createBoardLayout(WIDTH, HEIGHT);
		const ballDiameter = layout.ballRadius * 2;
		const surfaceGap = (a: number) => a - layout.pegRadius * 2;

		let minCenter = Number.POSITIVE_INFINITY;
		for (let i = 0; i < layout.pegs.length; i++) {
			for (let j = i + 1; j < layout.pegs.length; j++) {
				minCenter = Math.min(minCenter, distance(layout.pegs[i], layout.pegs[j]));
			}
		}

		// 同列の隣り合う釘（設計上の最小中心間隔 104.5）
		const row = layout.pegs
			.filter((peg) => Math.abs(peg.y - createBoardLayout(WIDTH, HEIGHT).pegs[0].y) < 1)
			.sort((a, b) => a.x - b.x);
		expect(surfaceGap(row[1].x - row[0].x)).toBeCloseTo(92.5, 1);
		expect(surfaceGap(row[1].x - row[0].x)).toBeGreaterThan(ballDiameter);

		// 列をずらした斜めの隣も含めた最小間隔（玉直径 74.8 より広い）
		expect(surfaceGap(minCenter)).toBeGreaterThan(ballDiameter);
		expect(surfaceGap(minCenter) - ballDiameter).toBeCloseTo(13.44, 1);

		// 最も近い 2 本の中点を玉の中心が通れる（中心間隔の半分 > 釘半径 + 玉半径）
		expect(minCenter / 2).toBeGreaterThan(layout.pegRadius + layout.ballRadius);
		expect(minCenter / 2 - (layout.pegRadius + layout.ballRadius)).toBeCloseTo(6.72, 1);
	});

	test('最も近い釘の間を実際に落下して通り抜ける（詰まらない）', async () => {
		const layout = createBoardLayout(WIDTH, HEIGHT);
		let best: [number, number] = [0, 1];
		let minCenter = Number.POSITIVE_INFINITY;
		for (let i = 0; i < layout.pegs.length; i++) {
			for (let j = i + 1; j < layout.pegs.length; j++) {
				const d = distance(layout.pegs[i], layout.pegs[j]);
				if (d < minCenter) {
					minCenter = d;
					best = [i, j];
				}
			}
		}
		const a = layout.pegs[best[0]];
		const b = layout.pegs[best[1]];
		const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };

		const world = await createBoardWorld(layout);
		// 釘の列の真上から落とす（真下の 2 本の間を通る）
		const handle = world.spawn(middle.x, middle.y + 180);
		expect(handle).not.toBeNull();

		let lowest = middle.y + 180;
		let previous = { x: middle.x, y: middle.y + 180 };
		let stuckFor = 0;
		let maxStuck = 0;

		for (let step = 0; step < 360; step++) {
			world.step(FIXED_DT);
			const ball = world.balls().find((candidate) => candidate.id === handle?.id);
			if (!ball) break;
			lowest = Math.min(lowest, ball.y);
			const speed = Math.hypot(ball.x - previous.x, ball.y - previous.y) / FIXED_DT;
			previous = { x: ball.x, y: ball.y };
			if (speed < STUCK_SPEED && ball.y > -HEIGHT / 2) {
				stuckFor += FIXED_DT;
				maxStuck = Math.max(maxStuck, stuckFor);
			} else {
				stuckFor = 0;
			}
		}

		world.destroy();
		// 2 本の間（中心間隔 104.5）を抜けて、その列より下まで落ちている
		expect(lowest).toBeLessThan(middle.y - minCenter / 2);
		expect(maxStuck).toBeLessThan(0.5);
	});

	test('床は無く、下へ落ちた玉は範囲外回収で消える', async () => {
		const layout = createBoardLayout(WIDTH, HEIGHT);
		const bottom = -HEIGHT / 2;
		// 左右の縦の壁とアーチだけ（底辺をふさぐ水平の線分が無い）
		expect(layout.walls).toHaveLength(3);
		const hasFloor = layout.walls.some((line) =>
			line.some((point, index) => {
				const next = line[index + 1];
				return next !== undefined && Math.abs(point.y - bottom) < 1 && Math.abs(next.y - bottom) < 1;
			})
		);
		expect(hasFloor).toBe(false);

		const world = await createBoardWorld(layout);
		expect(world.spawn(0, -200)).not.toBeNull();

		let removed = false;
		for (let step = 0; step < 720; step++) {
			world.step(FIXED_DT);
			world.cull(WIDTH, HEIGHT);
			if (world.ballCount() === 0) {
				removed = true;
				break;
			}
		}
		world.destroy();
		expect(removed).toBe(true);
	});

	test('玉は右上のステージ外から打ち出され、盤面へ入る', async () => {
		const layout = createBoardLayout(WIDTH, HEIGHT);
		expect(layout.track.start.x).toBeGreaterThan(WIDTH / 2);

		const world = await createBoardWorld(layout);
		const handle = world.launch(0.6, 0, 0);
		expect(handle).not.toBeNull();

		const samples: Sample[] = [];
		for (let step = 0; step < 480; step++) {
			world.step(FIXED_DT);
			const ball = world.balls().find((candidate) => candidate.id === handle?.id);
			if (!ball) break;
			samples.push({ t: step * FIXED_DT, x: ball.x, y: ball.y, speed: 0 });
		}
		world.destroy();

		const entered = samples.find((sample) => sample.x < WIDTH / 2 - layout.ballRadius);
		expect(entered).toBeDefined();
		expect(entered!.t).toBeGreaterThan(0);
		// 盤面の内側まで入り、下まで落ちていく
		expect(Math.min(...samples.map((sample) => sample.y))).toBeLessThan(0);
	});
});
