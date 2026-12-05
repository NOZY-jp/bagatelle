import { describe, expect, test } from 'bun:test';
import { BALL_RADIUS, BOARD_THICKNESS } from '../screen/stages/types';
import { createLikesWorld, FLOOR_Y, MAX_MARBLES, TRAY } from './physics';

const STEP = 1 / 60;

describe('いいね！枠（/likes）', () => {
	test('玉は上から落ちて、本物の床の上で止まる', async () => {
		const world = await createLikesWorld();
		world.drop();
		const start = world.balls()[0];
		// 落とした瞬間は床より十分上（上から降ってくる）。
		expect(start.y).toBeGreaterThan(FLOOR_Y + BALL_RADIUS * 4);

		for (let i = 0; i < 60 * 6; i++) world.step(STEP);
		const balls = world.balls();
		expect(balls).toHaveLength(1);
		// 床の上に載っている（中心は床 + 半径、少しのめり込みは許す）。
		expect(balls[0].y).toBeLessThan(FLOOR_Y + BALL_RADIUS + 0.02);
		expect(balls[0].y).toBeGreaterThan(FLOOR_Y + BALL_RADIUS - 0.02);
		world.destroy();
	});

	test('四方の壁の中に収まる（外へ飛び出さない）', async () => {
		const world = await createLikesWorld();
		for (let i = 0; i < 8; i++) world.drop();
		for (let i = 0; i < 60 * 8; i++) world.step(STEP);
		for (const ball of world.balls()) {
			expect(Math.abs(ball.x)).toBeLessThan(TRAY.innerHalfX + TRAY.wallThickness);
			expect(Math.abs(ball.z)).toBeLessThan(TRAY.innerHalfZ + TRAY.wallThickness);
			expect(ball.y).toBeGreaterThan(FLOOR_Y - 0.02);
		}
		world.destroy();
	});

	test('残すのは最新 20 個まで。超えたら古い玉から消える', async () => {
		const world = await createLikesWorld();
		for (let i = 0; i < MAX_MARBLES + 5; i++) world.drop();
		expect(world.ballCount()).toBe(MAX_MARBLES);
		const ids = world.balls().map((ball) => ball.id);
		// いちばん古い 5 個は消え、新しい 20 個が残る。
		expect(Math.min(...ids)).toBe(6);
		expect(Math.max(...ids)).toBe(MAX_MARBLES + 5);

		for (let i = 0; i < 60 * 10; i++) world.step(STEP);
		// 20 個が床に溜まり、どれも枠の外へは出ない。
		const settled = world.balls();
		expect(settled).toHaveLength(MAX_MARBLES);
		for (const ball of settled) {
			expect(Math.abs(ball.x)).toBeLessThan(TRAY.innerHalfX + TRAY.wallThickness);
			expect(Math.abs(ball.z)).toBeLessThan(TRAY.innerHalfZ + TRAY.wallThickness);
		}
		world.destroy();
	});

	test('玉は /screen と同じ寸法（半径 0.08・板厚の定数と一致）', () => {
		// 盤と枠で玉の見た目が変わらないこと。`/screen` の玉の半径を
		// そのまま使っているので、片方だけ変えると気づけるようにする。
		expect(BALL_RADIUS).toBe(0.08);
		expect(BOARD_THICKNESS).toBeGreaterThan(BALL_RADIUS);
	});
});
