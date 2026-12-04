import { describe, expect, test } from 'bun:test';
import { BOARD, pocketElements } from './data';
import { checkReachability, isFreePoint, isPointReachable } from './reachability';

const TULIP = BOARD.elements.find((element) => element.kind === 'tulip');

describe('到達性', () => {
	test('実盤面は放出口から全穴に届き、閉じた領域がない', () => {
		const result = checkReachability(BOARD, { tulipOpen: true });
		expect(result.ok).toBe(true);
		expect(result.unreachablePockets).toEqual([]);
		expect(result.enclosedCells).toBe(0);
		expect(result.reachableCells).toBe(result.freeCells);
	});

	test('閉じたチューリップは意図したバリアで、口に届かない', () => {
		const closed = checkReachability(BOARD, { tulipOpen: false });
		// チューリップ以外の穴には届く（チューリップは検査対象から外れる）
		expect(closed.unreachablePockets).toEqual([]);
		expect(closed.enclosedCells).toBe(0);
		expect(TULIP).toBeDefined();
		if (TULIP?.shape.type === 'circle') {
			expect(isPointReachable(closed, TULIP.shape.center, closed.cellSize)).toBe(false);
			const open = checkReachability(BOARD, { tulipOpen: true });
			expect(isPointReachable(open, TULIP.shape.center, open.cellSize)).toBe(true);
		}
	});

	test('グリッドの解像度を変えても結論は同じ', () => {
		for (const cellSize of [8, 10]) {
			const result = checkReachability(BOARD, { cellSize, tulipOpen: true });
			expect(result.ok).toBe(true);
			expect(result.unreachablePockets).toEqual([]);
		}
	});

	test('穴の口は自由空間で、到達できる', () => {
		const result = checkReachability(BOARD, { tulipOpen: true });
		for (const pocket of pocketElements(BOARD)) {
			if (pocket.shape.type !== 'circle') continue;
			if (pocket.kind === 'tulip') continue;
			expect(isFreePoint(BOARD, pocket.shape.center, { tulipOpen: true })).toBe(true);
			expect(isPointReachable(result, pocket.shape.center, result.cellSize)).toBe(true);
		}
	});

	test('盤の外とレーンの中は自由空間ではない', () => {
		expect(isFreePoint(BOARD, { x: 5, y: 700 })).toBe(false);
		expect(isFreePoint(BOARD, { x: 1800, y: 600 })).toBe(false);
	});
});
