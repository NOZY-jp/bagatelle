import { describe, expect, test } from 'bun:test';
import { BOARD, bottomPockets } from '../../board/data';
import { pocketTargets } from '../../board/capture';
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
		const physics = await createHeadlessBoard(BOARD, { tulip: 'open' });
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
			if (point.y < 250) maxOut = true;
		}
		physics.remove(handle);
		physics.destroy();
		expect(captured).not.toBeNull();
		expect(maxOut).toBe(false);
	});

	test('閉じたチューリップには入らない（開いていれば入る）', async () => {
		const open = await createHeadlessBoard(BOARD, { tulip: 'open' });
		const closed = await createHeadlessBoard(BOARD, { tulip: 'closed' });
		const tulip = BOARD.elements.find((element) => element.kind === 'tulip');
		expect(tulip?.shape.type).toBe('circle');
		if (tulip?.shape.type === 'circle') {
			expect(open.pocketAt(tulip.shape.center)?.id).toBe(tulip.id);
			expect(closed.pocketAt(tulip.shape.center)).toBeNull();
		}
		open.destroy();
		closed.destroy();
	});

	test('底穴の口に落ちた玉はその底穴で捕捉される（判定線を使わない）', async () => {
		const physics = await createHeadlessBoard(BOARD, { tulip: 'open' });
		const fixedDt = BOARD.dimensions.fixedDt;
		for (const pocket of bottomPockets(BOARD)) {
			if (pocket.shape.type !== 'circle') continue;
			// 上の列の穴（中穴・増玉穴）に触れない高さから落とす。
			const handle = physics.dropBall({ x: pocket.shape.center.x + 20, y: pocket.shape.center.y - 70 });
			let captured: string | null = null;
			for (let step = 0; step < 480; step++) {
				physics.step();
				const hit = physics.pocketAt(physics.position(handle));
				if (hit) {
					captured = hit.id;
					break;
				}
			}
			physics.remove(handle);
			expect(captured).toBe(pocket.id);
			expect(fixedDt).toBeGreaterThan(0);
		}
		physics.destroy();
	});

	test('受け皿のV字の頂点に玉は止まらない（そのまま底穴へ転がる）', async () => {
		const physics = await createHeadlessBoard(BOARD, { tulip: 'open' });
		const fixedDt = BOARD.dimensions.fixedDt;
		const dividers = BOARD.elements.filter(
			(element) => element.id.startsWith('tray-divider-') && element.shape.type === 'polygon'
		);
		expect(dividers.length).toBeGreaterThan(0);

		for (const divider of dividers) {
			if (divider.shape.type !== 'polygon') continue;
			const apex = divider.shape.points[0];
			for (const dx of [0, 2, -2]) {
				// 頂点の 70px 上から落とす（上の穴の口には触れない高さ）。
				const handle = physics.dropBall({ x: apex.x + dx, y: apex.y - 70 });
				let captured: string | null = null;
				let staticRun = 0;
				let maxStatic = 0;
				for (let step = 0; step < 480; step++) {
					physics.step();
					const point = physics.position(handle);
					const hit = physics.pocketAt(point);
					if (physics.speed(handle) < 8) {
						staticRun += fixedDt;
						maxStatic = Math.max(maxStatic, staticRun);
					} else {
						staticRun = 0;
					}
					if (hit) {
						captured = hit.id;
						break;
					}
				}
				physics.remove(handle);
				expect(captured).not.toBeNull();
				expect(maxStatic).toBeLessThan(2);
			}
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

	test('羽根の上で玉が止まらない（2 秒以上の静止 0）', async () => {
		const report = await runSweep(BOARD, { throws: 48, seed: 7, keepThrows: false });
		expect(report.bladeStuck).toBe(0);
		expect(report.maxBladeStaticSeconds).toBeLessThan(2);
		// チューリップの開閉は投球をまたいで進む（画面と同じ）。
		expect(report.tulipOpenRatio).toBeGreaterThan(0.2);
		expect(report.tulipOpenRatio).toBeLessThan(0.4);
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

	test('払い出しは穴の定義どおり（中穴 +1、当たりだけ +2、底穴 0/中央 +1、増玉 +2、チューリップ +3）', async () => {
		const report = await runSweep(BOARD, { throws: 48, seed: 7, keepThrows: false });
		for (const pocket of pocketTargets(BOARD, { tulipOpen: true })) {
			const hits = report.captures[pocket.id] ?? 0;
			const hot = report.hotCaptures[pocket.id] ?? 0;
			// 当たり穴のときだけ +2 に置き換わる（それ以外は穴の定義の値）。
			expect(report.payouts[pocket.id]).toBe(hits * pocket.payout + hot * (2 - pocket.payout));
		}
		expect(report.payoutTotal).toBe(
			Object.values(report.payouts).reduce((sum, value) => sum + value, 0)
		);
	}, 120_000);
});
