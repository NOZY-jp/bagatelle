import { describe, expect, test } from 'bun:test';
import { BOARD, buildBoard, LAYOUT } from '../../board/data';
import { WINDMILL } from '../../board/windmill';
import type { Vec2 } from '../../board/types';
import { createHeadlessBoard } from './headless';

const FIXED_DT = BOARD.dimensions.fixedDt;

function mill(id: string) {
	const found = BOARD.elements.find((element) => element.id === id);
	if (!found || found.shape.type !== 'circle') throw new Error(`風車 ${id} がない`);
	return found.shape.center;
}

describe('風車の物理（#18）', () => {
	test('キネマティックで 1.2 rad/s 回り、2 基は逆方向になる', async () => {
		const physics = await createHeadlessBoard(BOARD);
		const before = physics.windmills();
		expect(before).toHaveLength(2);
		expect(before.map((mill) => mill.direction)).toEqual([1, -1]);

		const seconds = 1;
		const steps = Math.round(seconds / FIXED_DT);
		for (let i = 0; i < steps; i++) physics.step();

		const after = physics.windmills();
		for (const [index, mill] of after.entries()) {
			expect(mill.speed).toBeCloseTo(WINDMILL.angularSpeed, 6);
			expect(Math.abs(mill.angle)).toBeCloseTo(WINDMILL.angularSpeed * seconds, 1);
			expect(Math.sign(mill.angle)).toBe(mill.direction);
			expect(after[index].id).toBe(before[index].id);
		}

		// 投球ごとに角度を 0 に戻せる（掃引の再現性）。
		physics.resetWindmills();
		expect(physics.windmills().every((mill) => mill.angle === 0)).toBe(true);
		physics.destroy();
	});

	test('羽根が回って玉を弾く（回る場合と止めた場合で軌道が変わる）', async () => {
		const target = mill('windmill-left');

		async function drop(speed: number): Promise<{ maxVx: number; travel: number }> {
			const physics = await createHeadlessBoard(BOARD, { windmillAngularSpeed: speed });
			const ball = physics.dropBall({ x: target.x, y: target.y - 120 }, { x: 0, y: 320 });
			let maxVx = 0;
			let travel = 0;
			for (let i = 0; i < 60; i++) {
				physics.step();
				const v = ball.body.linvel();
				maxVx = Math.max(maxVx, Math.abs(v.x) + Math.abs(v.y));
				const at = physics.position(ball);
				travel = Math.max(travel, Math.abs(at.x - target.x));
			}
			physics.destroy();
			return { maxVx, travel };
		}

		const spinning = await drop(WINDMILL.angularSpeed);
		const still = await drop(0);

		// 回っている羽根は玉を横へ弹く。止まっている十字では玉が羽根の上に載ってしまう。
		expect(spinning.travel).toBeGreaterThan(5);
		expect(spinning.travel).toBeGreaterThan(still.travel + 3);
	});

	test('風車の直上に落とした玉は羽根に押されて横へ逃げ、詰まらない', async () => {
		const target = mill('windmill-right');
		const physics = await createHeadlessBoard(BOARD);
		const ball = physics.dropBall({ x: target.x, y: target.y - 110 }, { x: 0, y: 260 });
		const start = physics.position(ball);
		let travel = 0;
		for (let i = 0; i < 240; i++) {
			physics.step();
			const at = physics.position(ball);
			travel = Math.max(travel, Math.hypot(at.x - start.x, at.y - start.y));
		}
		// 2 秒で風車のまわり（掃過円 + 玉）から離れる。
		expect(travel).toBeGreaterThan(WINDMILL.sweepRadius);
		// 盤外へは出ない。
		const end = physics.position(ball);
		expect(end.x).toBeGreaterThan(0 + BOARD.dimensions.ballRadius);
		expect(end.y).toBeLessThan(BOARD.dimensions.height);
		physics.destroy();
	});

	test('風車を置いても全穴へ届く（到達性）', async () => {
		const { checkReachability } = await import('../../board/reachability');
		for (const tulipOpen of [false, true]) {
			const result = checkReachability(BOARD, { cellSize: 10, tulipOpen });
			expect(result.unreachablePockets).toEqual([]);
			expect(result.enclosedCells).toBe(0);
		}
		// 風車を外した盤面と同じ 14 穴が対象になっている。
		const without = buildBoard({ ...LAYOUT, windmills: [] });
		const result = checkReachability(BOARD, { cellSize: 10, tulipOpen: true });
		expect(result.freeCells).toBeLessThan(checkReachability(without, { cellSize: 10, tulipOpen: true }).freeCells);
	});
});
