import { describe, expect, test } from 'bun:test';
import { BOARD, LAYOUT, buildBoard } from './data';
import { toRenderModel } from './renderModel';
import { WINDMILL } from './windmill';

describe('描画モデル', () => {
	test('物理と同じ盤面データから作る（要素が 1 対 1 で対応する）', () => {
		const model = toRenderModel(BOARD);
		const ids = model.primitives.map((primitive) => primitive.id);
		// 外周は bounds という 1 本の折れ線になる
		expect(ids[0]).toBe('bounds');
		for (const element of BOARD.elements) {
			expect(ids.filter((id) => id === element.id)).toHaveLength(1);
		}
		expect(ids).toHaveLength(BOARD.elements.length + 1);
		expect(model.width).toBe(1920);
		expect(model.height).toBe(1080);
	});

	test('釘の位置と半径はデータのまま', () => {
		const model = toRenderModel(BOARD);
		const pegs = BOARD.elements.filter((element) => element.kind === 'peg');
		for (const peg of pegs) {
			if (peg.shape.type !== 'circle') continue;
			const primitive = model.primitives.find((p) => p.id === peg.id);
			expect(primitive?.type).toBe('circle');
			if (primitive?.type === 'circle') {
				expect(primitive.center).toEqual(peg.shape.center);
				expect(primitive.radius).toBe(peg.shape.radius);
				expect(primitive.style).toBe('peg');
			}
		}
	});

	test('穴は払い出しのラベルを持つ', () => {
		const model = toRenderModel(BOARD);
		const bonus = model.primitives.find((p) => p.id === 'pocket-bonus-left');
		expect(bonus?.type).toBe('circle');
		if (bonus?.type === 'circle') {
			expect(bonus.payout).toBe(2);
			expect(bonus.style).toBe('bonus');
			expect(bonus.label).toContain('+2');
		}
	});

	test('風車は掃過円で描く（#18）', () => {
		// #18 で実盤面に 2 基置いた。掃過円の半径は羽根の外形を含む 85px。
		const mills = BOARD.elements.filter((element) => element.kind === 'windmill');
		expect(mills.length).toBe(2);
		const board = buildBoard({
			...LAYOUT,
			pockets: LAYOUT.pockets.filter((pocket) => pocket.role === 'bottom'),
			windmills: [{ id: 'windmill-test', x: 110, y: 620, direction: 1 }]
		});
		const model = toRenderModel(board);
		const windmill = board.elements.find((element) => element.kind === 'windmill');
		expect(windmill?.motion.type).toBe('rotate');
		if (windmill?.motion.type === 'rotate') {
			expect(windmill.motion.sweepRadius).toBe(WINDMILL.sweepRadius);
			const primitive = model.primitives.find((p) => p.id === windmill.id);
			if (primitive?.type === 'circle') expect(primitive.radius).toBe(windmill.motion.sweepRadius);
		}
	});

	test('受け皿の仕切りは物理形状で、描画は閉じた多角形', () => {
		const dividers = BOARD.elements.filter(
			(element) => element.id.startsWith('tray-divider-') && element.shape.type === 'polygon'
		);
		expect(dividers.length).toBeGreaterThan(0);
		const model = toRenderModel(BOARD);
		for (const divider of dividers) {
			expect(divider.solid).toBe(true);
			const primitive = model.primitives.find((p) => p.id === divider.id);
			expect(primitive?.type).toBe('polyline');
			if (primitive?.type === 'polyline') {
				expect(primitive.closed).toBe(true);
				expect(primitive.style).toBe('barrier');
			}
		}
	});
});
