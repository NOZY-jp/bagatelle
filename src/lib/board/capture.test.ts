import { describe, expect, test } from 'bun:test';
import {
	BOARD,
	HOT_POCKET_ORDER,
	bottomPockets,
	pocketElements
} from './data';
import {
	TRAY_CAPTURE_Y,
	captureAt,
	capturePoints,
	nearestBottomPocket,
	pocketTargets
} from './capture';

const TARGETS = pocketTargets(BOARD, { tulipOpen: true });

const targetOf = (id: string) => {
	const pocket = TARGETS.find((candidate) => candidate.id === id);
	if (!pocket) throw new Error(`穴 ${id} が無い`);
	return pocket;
};

describe('穴の定義と払い出しの対象', () => {
	test('捕捉対象は底穴7・中穴4・増玉2・チューリップ1', () => {
		const roles = TARGETS.reduce<Record<string, number>>((counts, pocket) => {
			counts[pocket.role] = (counts[pocket.role] ?? 0) + 1;
			return counts;
		}, {});
		expect(roles).toEqual({ bottom: 7, mid: 4, bonus: 2, tulip: 1 });
	});

	test('当たり穴の巡回順は中穴 4 つを 1 回ずつ、x 昇順（左から右へ）', () => {
		const mids = pocketElements(BOARD).filter((element) => element.pocketRole === 'mid');
		expect(new Set(HOT_POCKET_ORDER).size).toBe(HOT_POCKET_ORDER.length);
		expect([...HOT_POCKET_ORDER].sort()).toEqual(mids.map((element) => element.id).sort());

		// 中穴は 1 列（y=770）なので、巡回順は x 昇順（426→722→1166→1314）。
		const xs = HOT_POCKET_ORDER.map((id) => targetOf(id).x);
		expect(xs).toEqual([...xs].sort((a, b) => a - b));
		expect(xs).toEqual([426, 722, 1166, 1314]);
	});

	test('閉じたチューリップは捕捉対象から外れる', () => {
		const closed = pocketTargets(BOARD, { tulipOpen: false });
		expect(closed.some((pocket) => pocket.role === 'tulip')).toBe(false);
		expect(closed).toHaveLength(TARGETS.length - 1);
	});

	test('穴の払い出しは設計書 §3.2 のとおり', () => {
		const payouts = new Map(TARGETS.map((pocket) => [pocket.id, pocket.payout]));
		for (const pocket of bottomPockets(BOARD)) {
			expect(payouts.get(pocket.id)).toBe(pocket.id === 'pocket-bottom-center' ? 1 : 0);
		}
		for (const pocket of TARGETS) {
			if (pocket.role === 'mid') expect(pocket.payout).toBe(1);
			if (pocket.role === 'bonus') expect(pocket.payout).toBe(2);
			if (pocket.role === 'tulip') expect(pocket.payout).toBe(3);
		}
	});
});

describe('捕捉（中心が口の円の内側）', () => {
	test('中穴の中心の玉はその中穴で捕捉する', () => {
		for (const pocket of TARGETS.filter((candidate) => candidate.role !== 'bottom')) {
			expect(captureAt({ x: pocket.x, y: pocket.y }, TARGETS)?.id).toBe(pocket.id);
		}
	});

	test('口の縁のすぐ内側は捕捉し、すぐ外側は捕捉しない', () => {
		const mid = targetOf('pocket-mid-2');
		const inner = captureAt({ x: mid.x + mid.radius - 1, y: mid.y }, TARGETS);
		const outer = captureAt({ x: mid.x + mid.radius + 1, y: mid.y }, TARGETS);
		expect(inner?.id).toBe(mid.id);
		expect(outer).toBeNull();
	});

	test('穴から離れた自由空間では捕捉しない', () => {
		expect(captureAt({ x: 960, y: 500 }, TARGETS)).toBeNull();
	});

	test('同じ位置なら同じ穴になる（乱数・速度に依存しない）', () => {
		const point = { x: 1166, y: 770 };
		const first = captureAt(point, TARGETS)?.id;
		for (let i = 0; i < 5; i++) expect(captureAt(point, TARGETS)?.id).toBe(first);
	});
});

describe('底穴の割り当て（受け皿で必ずどれかに入る・ロスト0）', () => {
	test('受け皿の帯では、どの x でも必ずいずれかの底穴になる', () => {
		for (let x = 0; x <= BOARD.dimensions.width; x += 5) {
			for (const y of [TRAY_CAPTURE_Y + 0.5, 930, 980, 1080]) {
				const pocket = captureAt({ x, y }, TARGETS);
				expect(pocket).not.toBeNull();
				expect(pocket?.role).toBe('bottom');
			}
		}
	});

	test('最も近い底穴へ割り当てる', () => {
		for (const pocket of bottomPockets(BOARD)) {
			if (pocket.shape.type !== 'circle') continue;
			const center = pocket.shape.center;
			// 中心そのもの、中心から半径の 8 割ずれた位置の両方で、その穴になる。
			expect(captureAt({ x: center.x, y: 960 }, TARGETS)?.id).toBe(pocket.id);
			expect(captureAt({ x: center.x + pocket.shape.radius * 0.8, y: 960 }, TARGETS)?.id).toBe(
				pocket.id
			);
		}
	});

	test('底穴の口の上端より下でも、場合によっては口の円で拾う', () => {
		const bottom = bottomPockets(BOARD).find((pocket) => pocket.shape.type === 'circle');
		if (!bottom || bottom.shape.type !== 'circle') return;
		const center = bottom.shape.center;
		// 口の円の中（帯の上端 915 より上でも、口の円の内側なら捕捉）。
		const point = { x: center.x, y: TRAY_CAPTURE_Y - 10 };
		expect(captureAt(point, TARGETS)?.id).toBe(bottom.id);
	});

	test('同距離は ID の小さい方に決まる（決定的）', () => {
		const bottoms = TARGETS.filter((pocket) => pocket.role === 'bottom');
		const first = bottoms[0];
		const second = bottoms[1];
		const middle = { x: (first.x + second.x) / 2, y: 960 };
		const nearest = nearestBottomPocket(middle, [second, first]);
		expect(nearest?.id).toBe(first.id < second.id ? first.id : second.id);
	});
});

describe('二重捕捉と同フレームの複数玉', () => {
	test('同じ玉は二度捕捉しない', () => {
		const captured = new Set<number>();
		const probes = [{ ballId: 1, point: { x: 960, y: 960 } }];
		expect(capturePoints(probes, TARGETS, captured)).toHaveLength(1);
		expect(capturePoints(probes, TARGETS, captured)).toHaveLength(0);
	});

	test('同じステップの複数の玉をすべて処理する', () => {
		const captured = new Set<number>();
		const probes = [
			{ ballId: 11, point: { x: 400, y: 960 } },
			{ ballId: 12, point: { x: 1400, y: 960 } },
			{ ballId: 13, point: { x: 960, y: 500 } }
		];
		const events = capturePoints(probes, TARGETS, captured);
		expect(events).toHaveLength(2);
		expect(events.map((event) => event.ballId)).toEqual([11, 12]);
		expect(captured.has(13)).toBe(false);
	});

	test('同じ穴に同じステップで複数の玉が入っても両方返す', () => {
		const captured = new Set<number>();
		const probes = [
			{ ballId: 21, point: { x: 1000, y: 960 } },
			{ ballId: 22, point: { x: 1010, y: 965 } }
		];
		const events = capturePoints(probes, TARGETS, captured);
		expect(events.map((event) => event.pocket.id)).toEqual([
			'pocket-bottom-center',
			'pocket-bottom-center'
		]);
	});

	test('盤の外にいる玉は受け皿の帯でも捕捉しない（掃引用）', () => {
		expect(captureAt({ x: 1950, y: 960 }, TARGETS, { inside: false })).toBeNull();
	});
});
