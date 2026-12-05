import { describe, expect, test } from 'bun:test';
import { BOARD, CLEARANCE, LAYOUT, buildBoard } from './data';
import type { BoardElement } from './types';
import { validateStatic } from './validate';
import {
	WINDMILL,
	windmillAngleAt,
	windmillBlades,
	windmillSpeedAllowed,
	windmillSweptCircle
} from './windmill';

const DEG = Math.PI / 180;

function millElement(id: string, x: number, y: number, direction: 1 | -1 = 1): BoardElement {
	return {
		id,
		kind: 'windmill',
		shape: { type: 'circle', center: { x, y }, radius: WINDMILL.sweepRadius },
		motion: {
			type: 'rotate',
			pivot: { x, y },
			sweepRadius: WINDMILL.sweepRadius,
			direction,
			angularSpeed: WINDMILL.angularSpeed
		},
		solid: true
	};
}

function windmillCodes(board = BOARD): string[] {
	return validateStatic(board)
		.filter((issue) => issue.code === 'windmill')
		.map((issue) => issue.code);
}

function withMills(mills: { id: string; x: number; y: number; direction?: 1 | -1 }[]) {
	return buildBoard({
		...LAYOUT,
		windmills: mills.map((mill) => ({
			id: mill.id,
			x: mill.x,
			y: mill.y,
			direction: mill.direction ?? 1
		}))
	});
}

describe('風車の形（#18）', () => {
	test('羽根は 4 枚で、先端は中心から 65px、太さは 20px', () => {
		expect(WINDMILL.bladeCount).toBe(4);
		expect(WINDMILL.radius).toBe(65);
		expect(WINDMILL.bladeThickness).toBe(20);

		const center = { x: 575, y: 580 };
		const blades = windmillBlades(center, 0);
		expect(blades).toHaveLength(4);
		for (const blade of blades) {
			expect(Math.hypot(blade.tip.x - center.x, blade.tip.y - center.y)).toBeCloseTo(65, 6);
			expect(blade.thickness).toBe(20);
			expect(blade.hinge).toEqual(center);
		}
		// 90° ずつ。4 枚で等間隔に回る。
		const angles = blades.map((blade) => Math.atan2(blade.tip.y - center.y, blade.tip.x - center.x));
		for (let i = 1; i < angles.length; i++) {
			const step = ((((angles[i] - angles[i - 1]) / DEG) % 360) + 360) % 360;
			expect(step).toBeCloseTo(90, 6);
		}
	});

	test('検証の掃過円は「半径65 + 羽根の太さ20」= 85px', () => {
		expect<number>(WINDMILL.sweepRadius).toBe(WINDMILL.radius + WINDMILL.bladeThickness);
		expect(windmillSweptCircle({ x: 10, y: 20 })).toEqual({ center: { x: 10, y: 20 }, radius: 85 });
	});

	test('回転は 1.2 rad/s で、1.0〜1.5 rad/s の範囲に収める', () => {
		expect(WINDMILL.angularSpeed).toBeCloseTo(1.2, 6);
		expect(WINDMILL.angularSpeed).toBeGreaterThanOrEqual(WINDMILL.minAngularSpeed);
		expect(WINDMILL.angularSpeed).toBeLessThanOrEqual(WINDMILL.maxAngularSpeed);
		expect(windmillSpeedAllowed(WINDMILL.angularSpeed)).toBe(true);
		expect(windmillSpeedAllowed(0.9)).toBe(false);
		expect(windmillSpeedAllowed(1.6)).toBe(false);
		expect(windmillSpeedAllowed(Number.NaN)).toBe(false);
	});

	test('角度は向き（±1）で符号が変わり、1 秒で 1.2 rad 進む', () => {
		expect(windmillAngleAt(1, 1)).toBeCloseTo(1.2, 6);
		expect(windmillAngleAt(1, -1)).toBeCloseTo(-1.2, 6);
		// 4 枚の羽根は 90° で同じ形になる。
		const center = { x: 0, y: 0 };
		const quarterTurn = windmillAngleAt(Math.PI / 2 / WINDMILL.angularSpeed, 1);
		expect(quarterTurn).toBeCloseTo(Math.PI / 2, 6);
	});

	test('実盤面の風車は 2 基で、逆方向に回る', () => {
		const mills = BOARD.elements.filter((element) => element.kind === 'windmill');
		expect(mills).toHaveLength(2);
		const directions = mills.map((mill) => (mill.motion.type === 'rotate' ? mill.motion.direction : 0));
		expect(directions).toEqual([1, -1]);
		for (const mill of mills) {
			if (mill.motion.type !== 'rotate') throw new Error('回転役物でない');
			expect(mill.motion.angularSpeed).toBeCloseTo(1.2, 6);
			expect(mill.motion.sweepRadius).toBe(WINDMILL.sweepRadius);
			if (mill.shape.type === 'circle') expect(mill.shape.radius).toBe(WINDMILL.sweepRadius);
		}
	});
});

describe('風車の間隔と挟まり（#18）', () => {
	test('掃過円と周囲の釘・穴・壁の間隔は玉の直径（80px）以上', () => {
		const mills = BOARD.elements.filter((element) => element.kind === 'windmill');
		expect(mills.length).toBe(2);
		expect(WINDMILL.clearance).toBeGreaterThanOrEqual(BOARD.dimensions.ballRadius * 2);

		for (const mill of mills) {
			if (mill.shape.type !== 'circle') throw new Error('円でない');
			const center = mill.shape.center;
			for (const other of BOARD.elements) {
				if (other.id === mill.id) continue;
				if (other.kind !== 'peg' && other.kind !== 'pocket' && other.kind !== 'tulip') continue;
				if (other.shape.type !== 'circle') continue;
				const gap =
					Math.hypot(center.x - other.shape.center.x, center.y - other.shape.center.y) -
					WINDMILL.sweepRadius -
					other.shape.radius;
				expect({ id: other.id, gap }).toEqual({
					id: other.id,
					gap: expect.any(Number)
				});
				expect(gap).toBeGreaterThanOrEqual(WINDMILL.clearance - WINDMILL.epsilon);
			}
		}
	});

	test('周囲に釘を置かない（pegAllowed が掃過円 + 玉の直径を空ける）', () => {
		expect(CLEARANCE.pegToMovingPart).toBeGreaterThan(0);
		const mills = BOARD.elements.filter((element) => element.kind === 'windmill' && element.shape.type === 'circle');
		for (const mill of mills) {
			if (mill.shape.type !== 'circle') continue;
			for (const peg of BOARD.elements) {
				if (peg.kind !== 'peg' || peg.shape.type !== 'circle') continue;
				const gap =
					Math.hypot(mill.shape.center.x - peg.shape.center.x, mill.shape.center.y - peg.shape.center.y) -
					WINDMILL.sweepRadius -
					peg.shape.radius;
				// 挟まる隙間（玉の直径未満）を作らない。
				expect(gap).toBeGreaterThanOrEqual(WINDMILL.clearance);
			}
		}
	});

	test('実盤面は風車を含めて静的検証を通る', () => {
		expect(windmillCodes()).toEqual([]);
	});

	test('掃過円が釘に近いと windmill', () => {
		const mill = BOARD.elements.find(
			(element) => element.kind === 'windmill' && element.shape.type === 'circle'
		);
		if (!mill || mill.shape.type !== 'circle') throw new Error('風車がない');
		const at = mill.shape.center;
		const board = buildBoard({
			...LAYOUT,
			windmills: [
				{ id: 'windmill-left', x: at.x, y: at.y, direction: 1 },
				{ id: 'windmill-right', x: 1460, y: 585, direction: -1 }
			]
		});
		// 掃過円のすぐ外側（玉の直径 80px 未満）に釘を置く。
		const peg: BoardElement = {
			id: 'peg-windmill-close',
			kind: 'peg',
			shape: { type: 'circle', center: { x: at.x + WINDMILL.sweepRadius + 13 + 40, y: at.y }, radius: 13 },
			motion: { type: 'static' },
			solid: true
		};
		const withPeg = { ...board, elements: [...board.elements, peg] };
		expect(windmillCodes(withPeg)).toContain('windmill');
	});

	test('同じ向きに回る 2 基は windmill', () => {
		const board = withMills([
			{ id: 'windmill-left', x: 575, y: 580, direction: 1 },
			{ id: 'windmill-right', x: 1460, y: 585, direction: 1 }
		]);
		expect(windmillCodes(board)).toContain('windmill');
	});

	test('回転数が範囲外だと windmill', () => {
		const board = buildBoard({ ...LAYOUT, windmills: [] });
		board.elements = [...board.elements, millElement('windmill-fast', 575, 580)];
		const motion = board.elements[board.elements.length - 1].motion;
		if (motion.type === 'rotate') motion.angularSpeed = 2.2;
		expect(windmillCodes(board)).toContain('windmill');
	});
});
