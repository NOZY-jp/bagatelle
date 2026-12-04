import { describe, expect, test } from 'bun:test';
import { BOARD, pocketElements } from './data';
import { buildDebugModel, debugFreeAt } from './debug';

describe('デバッグ表示のデータ（docs/game-design.md 4.5）', () => {
	const model = buildDebugModel(BOARD);

	test('玉の半径ぶん膨らませた障害物を返す', () => {
		const pegs = BOARD.elements.filter((element) => element.kind === 'peg');
		expect(model.obstacles).toHaveLength(pegs.length);
		for (const obstacle of model.obstacles) {
			expect(obstacle.inflatedRadius).toBe(obstacle.radius + BOARD.dimensions.ballRadius);
		}
	});

	test('通れない隙間（表面間が玉の直径未満）が無い', () => {
		expect(model.gaps).toEqual([]);
		expect(model.summary.impassableGaps).toBe(0);
	});

	test('到達不能な自由空間が無く、全穴に届く', () => {
		expect(model.summary.enclosedCells).toBe(0);
		expect(model.grid.unreachableCells).toBe(0);
		expect(model.summary.unreachablePockets).toEqual([]);
		expect(model.grid.freeCells).toBeGreaterThan(1000);
	});

	test('穴の口と可動域（閉じたチューリップ）を持つ', () => {
		expect(model.pockets).toHaveLength(pocketElements(BOARD).length);
		for (const element of pocketElements(BOARD)) {
			if (element.shape.type !== 'circle') continue;
			expect(model.pockets.some((pocket) => pocket.id === element.id)).toBe(true);
		}
		expect(model.moving.map((moving) => moving.id)).toContain('tulip-center');
	});

	test('釘の間隔は玉の直径より広い（同じ行の隣どうし）', () => {
		expect(model.spacing.length).toBeGreaterThan(10);
		for (const spacing of model.spacing) {
			expect(spacing.gap).toBeGreaterThan(BOARD.dimensions.ballRadius * 2);
		}
	});

	test('放出口とレーンを返す', () => {
		expect(model.launch.point).toEqual(BOARD.launch.point);
		expect(model.launch.lane).toEqual(BOARD.launch.lane);
		expect(debugFreeAt(model, BOARD.launch.point)).toBe(true);
	});
});
