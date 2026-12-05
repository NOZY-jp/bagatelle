import { describe, expect, test } from 'bun:test';
import { BOARD, CLEARANCE, bottomPockets, buildBoard, LAYOUT, type LayoutSpec } from './data';
import { validateBoard, validateStatic } from './validate';
import type { Board, BoardElement } from './types';

/** 盤面に要素を足した変種を作る（壊した盤面のフィクスチャ用）。 */
function withElements(extra: BoardElement[], keep?: (element: BoardElement) => boolean): Board {
	const elements = keep ? BOARD.elements.filter(keep) : BOARD.elements;
	return { ...BOARD, elements: [...elements, ...extra] };
}

function peg(id: string, x: number, y: number, radius = 13): BoardElement {
	return {
		id,
		kind: 'peg',
		shape: { type: 'circle', center: { x, y }, radius },
		motion: { type: 'static' },
		solid: true
	};
}

function windmill(id: string, x: number, y: number, radius = 65): BoardElement {
	return {
		id,
		kind: 'windmill',
		shape: { type: 'circle', center: { x, y }, radius },
		motion: { type: 'rotate', pivot: { x, y }, sweepRadius: radius, direction: 1, angularSpeed: 1.2 },
		solid: true
	};
}

function pocket(id: string, x: number, y: number, radius = 54): BoardElement {
	return {
		id,
		kind: 'pocket',
		shape: { type: 'circle', center: { x, y }, radius },
		motion: { type: 'static' },
		solid: false,
		payout: 1,
		pocketRole: 'mid'
	};
}

const codes = (board: Board): string[] => validateStatic(board).map((issue) => issue.code);

/** 実盤面の中穴（当たり穴の候補）の中心。壊したフィクスチャの基準に使う。 */
function midPocketCenter(): { x: number; y: number } {
	const mid = BOARD.elements.find(
		(element) => element.kind === 'pocket' && element.pocketRole === 'mid' && element.shape.type === 'circle'
	);
	if (!mid || mid.shape.type !== 'circle') throw new Error('盤面に中穴がない');
	return { x: mid.shape.center.x, y: mid.shape.center.y };
}

/** 実盤面の釘のすぐ隣（重なる位置）に置く座標。 */
function besideExistingPeg(offsetX: number): { x: number; y: number } {
	const first = BOARD.elements.find((element) => element.kind === 'peg' && element.shape.type === 'circle');
	if (!first || first.shape.type !== 'circle') throw new Error('盤面に釘がない');
	return { x: first.shape.center.x + offsetX, y: first.shape.center.y };
}

describe('静的検証', () => {
	test('実盤面はすべての規則を通る（到達性を含む）', () => {
		const result = validateBoard(BOARD);
		expect(result.issues).toEqual([]);
		expect(result.ok).toBe(true);
	});

	test('失敗したら要素 ID と座標を返す', () => {
		const board = withElements([peg('peg-bad', 60, 700)]);
		const issue = validateStatic(board).find((i) => i.ids.includes('peg-bad'));
		expect(issue).toBeDefined();
		expect(issue?.at.x).toBeGreaterThan(0);
		expect(issue?.message).toContain('peg-bad');
	});

	test('釘同士が重なると peg-overlap', () => {
		const at = besideExistingPeg(10);
		expect(codes(withElements([peg('peg-overlap', at.x, at.y)]))).toContain('peg-overlap');
	});

	test('釘同士が近すぎると peg-spacing', () => {
		// 中心距離 100px、表面間 74px < 玉の直径 × 1.10 = 88px
		const at = besideExistingPeg(100);
		const board = withElements([peg('peg-near', at.x, at.y)]);
		expect(codes(board)).toContain('peg-spacing');
	});

	test('釘と壁の間隔が足りないと peg-wall-clearance', () => {
		// 壁の内側の面 x=24 まで 23px（必要 84px）
		expect(codes(withElements([peg('peg-wall', 60, 700)]))).toContain('peg-wall-clearance');
	});

	test('釘が穴の入口を塞ぐと peg-pocket-clearance', () => {
		const mid = midPocketCenter();
		expect(codes(withElements([peg('peg-mouth', mid.x + 40, mid.y)]))).toContain(
			'peg-pocket-clearance'
		);
	});

	test('穴同士が近すぎると pocket-clearance、重なると pocket-overlap', () => {
		const mid = midPocketCenter();
		expect(codes(withElements([pocket('pocket-near', mid.x + 130, mid.y)]))).toContain('pocket-clearance');
		expect(codes(withElements([pocket('pocket-over', mid.x + 60, mid.y)]))).toContain('pocket-overlap');
	});

	test('底穴は通常の間隔規則（表面40px以上）を満たす', () => {
		const bottoms = bottomPockets(BOARD);
		expect(bottoms).toHaveLength(7);
		for (let i = 0; i < bottoms.length; i++) {
			for (let j = i + 1; j < bottoms.length; j++) {
				const a = bottoms[i];
				const b = bottoms[j];
				if (a.shape.type !== 'circle' || b.shape.type !== 'circle') continue;
				const gap =
					Math.hypot(a.shape.center.x - b.shape.center.x, a.shape.center.y - b.shape.center.y) -
					a.shape.radius -
					b.shape.radius;
				expect(gap).toBeGreaterThanOrEqual(CLEARANCE.pocketToPocket);
			}
		}
		// 免除なしで、実盤面の穴同士の間隔規則に違反しない。
		const issues = validateStatic(BOARD).filter(
			(issue) => issue.code === 'pocket-clearance' || issue.code === 'pocket-overlap'
		);
		expect(issues).toEqual([]);
	});

	test('可動域が穴を塞ぐと moving-part-clearance', () => {
		expect(codes(withElements([windmill('windmill-over', 1120, 765)]))).toContain(
			'moving-part-clearance'
		);
	});

	test('チューリップの羽根の掃過域に釘があると moving-part-clearance（#17）', () => {
		// 羽根の掃過域（口のまわり）に釘を置く。
		const at = BOARD.elements.find((element) => element.kind === 'tulip');
		if (!at || at.shape.type !== 'circle') throw new Error('盤面にチューリップがない');
		const board = withElements([peg('peg-blade', at.shape.center.x + 40, at.shape.center.y + 30)]);
		const issues = validateStatic(board).filter((issue) => issue.ids.includes('peg-blade'));
		expect(issues.some((issue) => issue.code === 'moving-part-clearance')).toBe(true);
	});

	test('羽根の端に玉が載る距離の釘も moving-part-clearance（#17）', () => {
		// 屋根の右の先端 (1030, 700) の 90px 右。表面間で 80px 無いので玉が載って止まる。
		const board = withElements([peg('peg-tip', 1120, 700)]);
		const issues = validateStatic(board).filter((issue) => issue.ids.includes('peg-tip'));
		expect(issues.some((issue) => issue.code === 'moving-part-clearance')).toBe(true);
	});

	test('盤外の釘は out-of-bounds', () => {
		expect(codes(withElements([peg('peg-outside', 1880, 700)]))).toContain('out-of-bounds');
	});

	test('意図したバリア（受け皿の仕切り）が穴の口を塞ぐと pocket-wall-clearance', () => {
		const bottom = BOARD.elements.find(
			(element) => element.kind === 'pocket' && element.pocketRole === 'bottom' && element.shape.type === 'circle'
		);
		if (!bottom || bottom.shape.type !== 'circle') throw new Error('底穴がない');
		const center = bottom.shape.center;
		const blocker: BoardElement = {
			id: 'tray-blocker',
			kind: 'wall',
			shape: {
				type: 'polygon',
				points: [
					{ x: center.x - 80, y: center.y - 80 },
					{ x: center.x + 80, y: center.y - 80 },
					{ x: center.x, y: center.y - 10 }
				]
			},
			motion: { type: 'static' },
			solid: true,
			label: '口を塞ぐ仕切り'
		};
		const issues = validateStatic(withElements([blocker]));
		const issue = issues.find((i) => i.ids.includes('tray-blocker'));
		expect(issue?.code).toBe('pocket-wall-clearance');
	});

	test('放出点のまわりの釘は launch-clearance', () => {
		expect(codes(withElements([peg('peg-at-launch', 1600, 500)]))).toContain('launch-clearance');
	});

	test('放出点の飛翔帯に入る釘は launch-corridor（§5.2）', () => {
		// #13 で実際に単調性を壊した位置（旧・第1列の右端）。
		const board = withElements([peg('peg-in-flight-band', 1092, 400)]);
		const issue = validateStatic(board).find((i) => i.code === 'launch-corridor');
		expect(issue).toBeDefined();
		expect(issue?.ids).toContain('peg-in-flight-band');
	});

	test('放出点がレーンの内法の上端より下なら lift-path（§5.2）', () => {
		// #12 の (1630,440) はレーンの上端 y=420 より下。§5.2 の「内壁の上端より上」を満たさない。
		const board: Board = { ...BOARD, launch: { ...BOARD.launch, point: { x: 1630, y: 440 } } };
		expect(codes(board)).toContain('lift-path');
	});

	test('実盤面の放出点はレーンの上端より上で、曲がりは 150px 以上', () => {
		expect(BOARD.launch.point.y).toBeLessThan(BOARD.launch.lane.y);
		expect(codes(BOARD)).not.toContain('lift-path');
	});
});

describe('壊した盤面のフィクスチャ', () => {
	test('釘同士が重なる', () => {
		const at = besideExistingPeg(10);
		const board = withElements([peg('broken-peg-overlap', at.x, at.y)]);
		expect(codes(board)).toContain('peg-overlap');
	});

	test('釘と壁の隙間が玉の直径未満', () => {
		// 壁の内側の面から 20px しかない
		const board = withElements([peg('broken-peg-wall', 57, 700)]);
		const issue = validateStatic(board).find((i) => i.code === 'peg-wall-clearance');
		expect(issue).toBeDefined();
		expect(issue?.detail?.gap).toBeLessThan(80);
	});

	test('穴の入口を塞ぐ釘', () => {
		const mid = midPocketCenter();
		const board = withElements([peg('broken-pocket-mouth', mid.x + 40, mid.y)]);
		expect(codes(board)).toContain('peg-pocket-clearance');
	});

	test('釘の輪で領域を閉じる', () => {
		const center = { x: 900, y: 600 };
		const radius = 150;
		const ring: BoardElement[] = [];
		for (let i = 0; i < 8; i++) {
			const angle = (i / 8) * Math.PI * 2;
			ring.push(
				peg(
					`broken-ring-${i}`,
					Math.round(center.x + Math.cos(angle) * radius),
					Math.round(center.y + Math.sin(angle) * radius)
				)
			);
		}
		// 輪の外側の要素を外して、輪だけの盤面にする（間隔の規則は満たす）。
		const board = withElements(
			ring,
			(element) => element.kind === 'wall' || element.kind === 'tray'
		);
		expect(validateStatic(board).filter((i) => i.code.startsWith('peg-'))).toEqual([]);

		const result = validateBoard(board);
		expect(result.ok).toBe(false);
		expect(result.issues.map((issue) => issue.code)).toContain('enclosed-region');
	});

	test('盤外の釘', () => {
		const board = withElements([peg('broken-outside', 1880, 700)]);
		expect(codes(board)).toContain('out-of-bounds');
	});

	test('風車の掃過域が穴を塞ぐ', () => {
		const board = withElements([windmill('broken-windmill', 1120, 770)]);
		const issue = validateStatic(board).find((i) => i.code === 'moving-part-clearance');
		expect(issue).toBeDefined();
		expect(issue?.ids).toContain('broken-windmill');
	});
});

describe('到達性', () => {
	test('到達できない穴は unreachable-pocket', () => {
		// 発射レーンの中は検査の対象外（意図した隔離）。そこに穴を置くと届かない。
		const board = withElements([
			{
				id: 'pocket-in-lane',
				kind: 'pocket',
				shape: { type: 'circle', center: { x: 1800, y: 600 }, radius: 54 },
				motion: { type: 'static' },
				solid: false,
				payout: 1,
				pocketRole: 'mid'
			}
		]);
		const result = validateBoard(board);
		expect(result.issues.map((issue) => issue.code)).toContain('unreachable-pocket');
		expect(result.issues.some((issue) => issue.ids.includes('pocket-in-lane'))).toBe(true);
	});
});

describe('配置の検証（データの健全性）', () => {
	test('座標を変えた変種でも検証は同じ関数で回る', () => {
		const layout: LayoutSpec = {
			...LAYOUT,
			pegRows: [{ y: 560, firstX: 130, count: 11 }],
			pockets: LAYOUT.pockets.filter((p) => p.role === 'bottom')
		};
		const board = buildBoard(layout);
		expect(board.elements.some((element) => element.kind === 'peg')).toBe(true);
		expect(validateStatic(board)).toEqual([]);
	});
});
