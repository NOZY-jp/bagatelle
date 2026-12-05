import { describe, expect, test } from 'bun:test';
import { BOARD, LAYOUT, bottomPockets, buildBoard, pocketElements } from './data';
import { pointInPolygon } from './geometry';

describe('盤面データ', () => {
	test('寸法は設計書（docs/game-design.md 4.2）のとおり', () => {
		const dimensions = BOARD.dimensions;
		expect(dimensions.width).toBe(1920);
		expect(dimensions.height).toBe(1080);
		expect(dimensions.ballRadius).toBe(40);
		expect(dimensions.pegRadius).toBe(13);
		expect(dimensions.wallThickness).toBe(16);
		expect(dimensions.gravity).toBe(1300);
		expect(dimensions.tableTiltDeg).toBe(30);
		expect(dimensions.headerHeight).toBe(300);
	});

	test('要素の ID は一意', () => {
		const ids = BOARD.elements.map((element) => element.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	test('穴は 14 個（底穴 7・中穴 4・増玉 2・チューリップ 1）', () => {
		const pockets = pocketElements(BOARD);
		expect(pockets.filter((p) => p.pocketRole === 'bottom')).toHaveLength(7);
		expect(pockets.filter((p) => p.pocketRole === 'mid')).toHaveLength(4);
		expect(pockets.filter((p) => p.pocketRole === 'bonus')).toHaveLength(2);
		expect(pockets.filter((p) => p.pocketRole === 'tulip')).toHaveLength(1);
	});

	test('払い出しは玉だけの設計（底穴0・中央+1・中穴+1・増玉+2・チューリップ+3）', () => {
		const payouts = new Map(pocketElements(BOARD).map((p) => [p.id, p.payout]));
		for (const pocket of bottomPockets(BOARD)) {
			expect(payouts.get(pocket.id)).toBe(pocket.id === 'pocket-bottom-center' ? 1 : 0);
		}
		for (const pocket of pocketElements(BOARD)) {
			if (pocket.pocketRole === 'mid') expect(pocket.payout).toBe(1);
			if (pocket.pocketRole === 'bonus') expect(pocket.payout).toBe(2);
			if (pocket.pocketRole === 'tulip') expect(pocket.payout).toBe(3);
		}
	});

	test('放出点は盤の内側で、レーンより左にある', () => {
		const point = BOARD.launch.point;
		expect(pointInPolygon(point, BOARD.bounds)).toBe(true);
		expect(point.x).toBeLessThan(BOARD.launch.lane.x);
		expect(BOARD.launch.maxSpeed).toBeGreaterThan(BOARD.launch.minSpeed);
	});

	test('釘の列があり、すべて盤の内側にある', () => {
		const pegs = BOARD.elements.filter((element) => element.kind === 'peg');
		expect(pegs.length).toBeGreaterThanOrEqual(8);
		for (const peg of pegs) {
			if (peg.shape.type !== 'circle') continue;
			expect(pointInPolygon(peg.shape.center, BOARD.bounds)).toBe(true);
		}
	});

	test('受け皿の判定線は底穴の帯より上にある', () => {
		for (const pocket of bottomPockets(BOARD)) {
			if (pocket.shape.type !== 'circle') continue;
			expect(BOARD.trayCaptureY).toBeLessThan(pocket.shape.center.y);
		}
	});

	test('配置から盤面を作り直せる（同じ入力なら同じ出力）', () => {
		const a = buildBoard(LAYOUT);
		const b = buildBoard(LAYOUT);
		expect(JSON.stringify(a)).toBe(JSON.stringify(b));
	});
});
