import { describe, expect, test } from 'bun:test';
import { BOARD, bottomPockets } from '../../board/data';
import { createHeadlessBoard, initRapier } from './headless';
import { createRandom, runSweep, spearman } from './sweep';

describe('ヘッドレス物理', () => {
	test('Rapier の初期化は 1 回だけでよい（複数回呼んでも同じ）', async () => {
		const first = initRapier();
		const second = initRapier();
		expect(first).toBe(second);
		await Promise.all([first, second]);
	});

	test('DOM なしで盤面を作り、1 投が 10 秒以内に穴へ入る', async () => {
		const physics = await createHeadlessBoard(BOARD, { tulipOpen: true });
		const handle = physics.throwBall(0.5);
		let captured: string | null = null;
		let maxOut = false;
		for (let step = 0; step < 1200; step++) {
			physics.step();
			const point = physics.position(handle);
			const pocket = physics.pocketAt(point);
			if (pocket) {
				captured = pocket.id;
				break;
			}
			if (point.y > BOARD.trayCaptureY) {
				captured = physics.nearestBottomPocket(point)?.id ?? null;
				break;
			}
			if (point.y < 250) maxOut = true;
		}
		physics.remove(handle);
		physics.destroy();
		expect(captured).not.toBeNull();
		expect(maxOut).toBe(false);
	});

	test('閉じたチューリップには入らない（開いていれば入る）', async () => {
		const open = await createHeadlessBoard(BOARD, { tulipOpen: true });
		const closed = await createHeadlessBoard(BOARD, { tulipOpen: false });
		const tulip = BOARD.elements.find((element) => element.kind === 'tulip');
		expect(tulip?.shape.type).toBe('circle');
		if (tulip?.shape.type === 'circle') {
			expect(open.pocketAt(tulip.shape.center)?.id).toBe(tulip.id);
			expect(closed.pocketAt(tulip.shape.center)).toBeNull();
		}
		open.destroy();
		closed.destroy();
	});

	test('底穴は受け皿の判定線より下の玉を必ず引き取る', async () => {
		const physics = await createHeadlessBoard(BOARD, { tulipOpen: true });
		const bottoms = bottomPockets(BOARD).map((pocket) => pocket.id);
		for (const x of [140, 400, 760, 900, 1100, 1500]) {
			const nearest = physics.nearestBottomPocket({ x, y: BOARD.trayCaptureY + 1 });
			expect(nearest).not.toBeNull();
			expect(bottoms).toContain(nearest?.id ?? '');
		}
		physics.destroy();
	});

	test('乱数はシードで再現する', () => {
		const a = createRandom(42);
		const b = createRandom(42);
		expect([a(), a(), a()]).toEqual([b(), b(), b()]);
	});

	test('順位相関は単調な系列で 1 / -1 になる', () => {
		const ascending = [1, 2, 3, 4, 5];
		expect(spearman(ascending, ascending)).toBeCloseTo(1, 6);
		expect(spearman(ascending, [...ascending].reverse())).toBeCloseTo(-1, 6);
	});
});

describe('短い掃引（通常の bun test 用）', () => {
	test('24 投で異常が出ない（フル掃引は bun run test:sweep）', async () => {
		const report = await runSweep(BOARD, { throws: 24, seed: 7, keepThrows: false });
		expect(report.lost).toBe(0);
		expect(report.stuck).toBe(0);
		expect(report.outOfBounds).toBe(0);
		expect(report.wallPasses).toBe(0);
		expect(report.laneReturns).toBe(0);
		expect(report.timedOut).toBe(0);
	}, 120_000);

	test('パワーが強いほど進入 x は小さい（順位相関が -0.95 以下）', async () => {
		const report = await runSweep(BOARD, { throws: 40, seed: 11, keepThrows: false });
		expect(report.spearman).toBeLessThanOrEqual(-0.95);
	}, 120_000);

	test('同じシードなら同じ結果になる', async () => {
		const a = await runSweep(BOARD, { throws: 12, seed: 99, keepThrows: false });
		const b = await runSweep(BOARD, { throws: 12, seed: 99, keepThrows: false });
		expect(a.captures).toEqual(b.captures);
		expect(a.spearman).toBe(b.spearman);
	}, 120_000);
});
