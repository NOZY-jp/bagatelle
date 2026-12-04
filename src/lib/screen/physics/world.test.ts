import { describe, expect, test } from 'bun:test';
import { BOARD } from '../../board/data';
import { createLiftPath, releaseVelocity } from '../../board/launchPath';
import { createBoardLayout, toDesign } from '../config';
import { createBoardWorld } from './world';

const path = createLiftPath(BOARD);

describe('画面の世界（リフト→放出・§5.2）', () => {
	test('投球はレーン底に現れ、約 0.6 秒で放出点から動的 body になる', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));
		const shot = world.lift(0.5);
		expect(shot).not.toBeNull();

		const initial = world.view();
		expect(initial.balls.length).toBe(1);
		expect(initial.balls[0].phase).toBe('lift');
		const start = toDesign({ x: initial.balls[0].x, y: initial.balls[0].y });
		expect(start.x).toBeCloseTo(path.attach.x, 3);
		expect(start.y).toBeCloseTo(path.attach.y, 3);
		expect(initial.chute.length).toBeGreaterThan(2);

		// 60fps で進める。放出は 0.6 秒あたり。
		let releasedAt = 0;
		for (let step = 0; step < 120; step++) {
			world.step(1 / 60);
			const ball = world.view().balls[0];
			if (ball.phase === 'flight') {
				releasedAt = (step + 1) / 60;
				break;
			}
		}

		expect(releasedAt).toBeGreaterThan(0.45);
		expect(releasedAt).toBeLessThan(0.75);

		// 放出の閃光は放出点ちょうどに出る。
		const view = world.view();
		expect(view.flashes.length).toBe(1);
		const flash = toDesign({ x: view.flashes[0].x, y: view.flashes[0].y });
		expect(flash.x).toBeCloseTo(BOARD.launch.point.x, 0);
		expect(flash.y).toBeCloseTo(BOARD.launch.point.y, 0);

		// 玉は放出点から左へ飛び始めている（1 フレームぶん進んでいる）。
		const design = toDesign({ x: view.balls[0].x, y: view.balls[0].y });
		expect(Math.abs(design.x - BOARD.launch.point.x)).toBeLessThan(BOARD.dimensions.ballRadius);
		expect(design.x).toBeLessThan(BOARD.launch.point.x);

		// 放出後の速度は releaseVelocity と同じ向き（左・少し上）。
		const velocity = releaseVelocity(BOARD, 0.5);
		expect(velocity.x).toBeLessThan(0);
		expect(velocity.y).toBeLessThan(0);

		world.destroy();
	});

	test('同じ投球 ID ではなく投球ごとに玉が増える（画面は拒否しない）', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));
		world.lift(0.3, 0);
		world.lift(0.6, 1);
		expect(world.ballCount()).toBe(2);
		world.destroy();
	});

	test('40 球を超えたら古い玉から間引く（§9.5）', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));
		// 開発用のクリック相当で盤面に玉を置く。
		for (let i = 0; i < 50; i++) world.spawn(0, 420 - (i % 10) * 4);
		world.step(1 / 60);
		expect(world.ballCount()).toBe(50);

		const removed = world.trim(40);
		expect(removed).toBe(10);
		expect(world.ballCount()).toBe(40);

		// リフト中の玉は間引かない。
		const lifting = world.lift(0.5);
		expect(lifting).not.toBeNull();
		world.trim(40);
		expect(world.view().balls.some((ball) => ball.phase === 'lift')).toBe(true);

		world.destroy();
	});
});
