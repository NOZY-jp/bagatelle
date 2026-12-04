import { describe, expect, test } from 'bun:test';
import { BOARD } from '../board/data';
import {
	DESIGN_ASPECT,
	computeStageSize,
	createBoardLayout,
	toDesign,
	toWorld
} from './config';

describe('16:9 固定ステージ', () => {
	test('1920×1080 / 2560×1440 / 1280×720 はステージ全体を使う', () => {
		for (const viewport of [
			{ width: 1920, height: 1080 },
			{ width: 2560, height: 1440 },
			{ width: 1280, height: 720 }
		]) {
			const stage = computeStageSize(viewport);
			expect(stage.width).toBeCloseTo(viewport.width, 6);
			expect(stage.height).toBeCloseTo(viewport.height, 6);
			expect(stage.width / stage.height).toBeCloseTo(DESIGN_ASPECT, 6);
			expect(stage.scale).toBeCloseTo(viewport.width / 1920, 6);
		}
	});

	test('21:9 は左右に、4:3 は上下に黒帯が出る（盤面は切れない）', () => {
		const wide = computeStageSize({ width: 2560, height: 1080 });
		expect(wide.width).toBeCloseTo(1920, 6);
		expect(wide.height).toBeCloseTo(1080, 6);
		expect(wide.width / wide.height).toBeCloseTo(DESIGN_ASPECT, 6);

		const tall = computeStageSize({ width: 1440, height: 1080 });
		expect(tall.width).toBeCloseTo(1440, 6);
		expect(tall.height).toBeCloseTo(810, 6);
		expect(tall.width / tall.height).toBeCloseTo(DESIGN_ASPECT, 6);
	});

	test('どちらの向きでもステージはウィンドウに収まる', () => {
		for (const viewport of [
			{ width: 800, height: 1200 },
			{ width: 3840, height: 1080 },
			{ width: 1024, height: 768 }
		]) {
			const stage = computeStageSize(viewport);
			expect(stage.width).toBeLessThanOrEqual(viewport.width + 1e-6);
			expect(stage.height).toBeLessThanOrEqual(viewport.height + 1e-6);
		}
	});
});

describe('設計座標とワールド座標', () => {
	test('変換は往復して同じ値になる（原点は中央・y は上向き）', () => {
		for (const point of [
			{ x: 0, y: 0 },
			{ x: 960, y: 540 },
			{ x: 1920, y: 1080 }
		]) {
			const roundTrip = toDesign(toWorld(point));
			expect(roundTrip.x).toBeCloseTo(point.x, 6);
			expect(roundTrip.y).toBeCloseTo(point.y, 6);
		}
		expect(toWorld({ x: 0, y: 0 })).toEqual({ x: -960, y: 540 });
	});

	test('物理用レイアウトは BOARD から作る（形状の正本は 1 か所）', () => {
		const layout = createBoardLayout();
		const pegs = BOARD.elements.filter((element) => element.kind === 'peg');
		expect(layout.pegs).toHaveLength(pegs.length);
		expect(layout.ballRadius).toBe(BOARD.dimensions.ballRadius);
		expect(layout.gravityY).toBe(-BOARD.dimensions.gravity);
		expect(layout.gravityX).toBe(BOARD.dimensions.gravityX);
		// 外周 + レーンの仕切り + フード
		expect(layout.walls).toHaveLength(3);
		expect(layout.walls[0]).toHaveLength(BOARD.bounds.length);
		expect(layout.launchVy).toBe(-BOARD.launch.vy);
	});
});
