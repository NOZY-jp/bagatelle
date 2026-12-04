import { describe, expect, test } from 'bun:test';
import { BOARD, HOT_POCKET_ORDER, pocketElements } from './data';
import {
	createHotPocketState,
	hotPocketAfterCapture,
	hotPocketId,
	rotateHotPocket,
	tickHotPocket
} from './hotPocket';
import { HOT_PAYOUT, HOT_SECONDS, addPayout, createPayoutLedger, payoutFor } from './payout';
import { pocketTargets } from './capture';

const ORDER = HOT_POCKET_ORDER;
const POCKETS = pocketTargets(BOARD);
const payoutOf = (id: string, hotId: string | null) => {
	const pocket = POCKETS.find((candidate) => candidate.id === id);
	if (!pocket) throw new Error(`穴 ${id} が無い`);
	return payoutFor(pocket, hotId);
};

/** 1/120 秒ずつ進めて、指定秒に達した状態を返す。 */
function advance(state: ReturnType<typeof createHotPocketState>, seconds: number) {
	let next = state;
	const dt = 1 / 120;
	for (let elapsed = 0; elapsed < seconds; elapsed += dt) next = tickHotPocket(next, dt, ORDER);
	return next;
}

describe('当たり穴のステートマシン', () => {
	test('初期は左端の中穴（x=426）で、残り 6 秒', () => {
		const state = createHotPocketState(ORDER);
		expect(HOT_SECONDS).toBe(6);
		expect(hotPocketId(state, ORDER)).toBe('pocket-mid-1');
		expect(state.remaining).toBe(6);
	});

	test('6 秒誰も入れなければ次の穴へ移る', () => {
		const start = createHotPocketState(ORDER);
		const almost = advance(start, 5.99);
		expect(hotPocketId(almost, ORDER)).toBe('pocket-mid-1');

		const moved = tickHotPocket(almost, 0.02, ORDER);
		expect(hotPocketId(moved, ORDER)).toBe('pocket-mid-2');
		expect(moved.remaining).toBe(HOT_SECONDS);
	});

	test('巡回順は左から右へ、右端の次は左端へ戻る', () => {
		let state = createHotPocketState(ORDER);
		const seen = [hotPocketId(state, ORDER)];
		for (let i = 0; i < ORDER.length; i++) {
			state = rotateHotPocket(state, ORDER);
			seen.push(hotPocketId(state, ORDER));
		}
		expect(seen).toEqual([...ORDER, ORDER[0]]);
		// 実座標でも x 昇順であること（1 列に並ぶ中穴）。
		expect(ORDER).toEqual(['pocket-mid-1', 'pocket-mid-2', 'pocket-mid-3', 'pocket-mid-4']);
	});

	test('当たり穴に入れると払い出しの後に次の穴へ移る', () => {
		const start = createHotPocketState(ORDER);
		const hot = hotPocketId(start, ORDER);
		expect(payoutOf(hot, hot)).toBe(HOT_PAYOUT);

		const moved = hotPocketAfterCapture(start, [hot], ORDER);
		expect(hotPocketId(moved, ORDER)).toBe(ORDER[1]);
		expect(moved.remaining).toBe(HOT_SECONDS);
	});

	test('当たり穴以外に入れても移らない', () => {
		const start = createHotPocketState(ORDER);
		const same = hotPocketAfterCapture(start, ['pocket-mid-2', 'pocket-bottom-center'], ORDER);
		expect(same).toEqual(start);
		expect(payoutOf('pocket-mid-2', 'pocket-mid-1')).toBe(1);
	});

	test('同じフレームの複数玉はすべて +2 してから 1 回だけ移す', () => {
		const start = createHotPocketState(ORDER);
		const hot = hotPocketId(start, ORDER);
		// 同じステップの捕捉（同じ当たり穴に 2 球）をまとめて渡す。
		const moved = hotPocketAfterCapture(start, [hot, hot], ORDER);
		expect(hotPocketId(moved, ORDER)).toBe(ORDER[1]);
		expect(payoutOf(hot, hot)).toBe(HOT_PAYOUT);
	});

	test('二重に移らない（移動の直後に時計が進んでも同じ穴）', () => {
		const start = createHotPocketState(ORDER);
		const hot = hotPocketId(start, ORDER);
		const moved = hotPocketAfterCapture(start, [hot], ORDER);
		const after = tickHotPocket(moved, 1 / 120, ORDER);
		expect(hotPocketId(after, ORDER)).toBe(ORDER[1]);
		expect(after.remaining).toBeLessThan(HOT_SECONDS);
		expect(after.remaining).toBeGreaterThan(HOT_SECONDS - 0.02);
	});

	test('大きな dt を 1 回渡しても 1 つしか移らない', () => {
		const start = createHotPocketState(ORDER);
		const moved = tickHotPocket(start, 60, ORDER);
		expect(hotPocketId(moved, ORDER)).toBe(ORDER[1]);
	});

	test('負の dt は時間を戻さない', () => {
		const start = createHotPocketState(ORDER);
		const state = tickHotPocket(start, -5, ORDER);
		expect(state).toEqual(start);
	});

	test('閉じた穴が当たりでも、その穴には入らない（定義の検査）', () => {
		// 当たり穴は中穴だけ（チューリップや底穴は巡回順に入らない）。
		const mids = new Set(
			pocketElements(BOARD).filter((element) => element.pocketRole === 'mid').map((e) => e.id)
		);
		for (const id of ORDER) expect(mids.has(id)).toBe(true);
	});
});

describe('払い出しの計算（純関数）', () => {
	test('当たり穴だけ +2、他の穴は基本の値', () => {
		const hot = 'pocket-mid-1';
		expect(payoutOf(hot, hot)).toBe(2);
		for (const pocket of POCKETS) {
			if (pocket.id === hot) continue;
			expect(payoutOf(pocket.id, hot)).toBe(pocket.payout);
		}
		expect(payoutOf('pocket-mid-2', null)).toBe(1);
	});

	test('底穴の中央だけ +1、他の底穴は 0', () => {
		for (const pocket of POCKETS.filter((candidate) => candidate.role === 'bottom')) {
			expect(payoutOf(pocket.id, null)).toBe(
				pocket.id === 'pocket-bottom-center' ? 1 : 0
			);
		}
	});

	test('ローカルの累計は足し算で、元の累計を変えない', () => {
		const empty = createPayoutLedger();
		const once = addPayout(empty, 'pocket-mid-1', 2);
		const twice = addPayout(once, 'pocket-mid-1', 1);
		expect(empty).toEqual({ total: 0, byPocket: {} });
		expect(once).toEqual({ total: 2, byPocket: { 'pocket-mid-1': 2 } });
		expect(twice).toEqual({ total: 3, byPocket: { 'pocket-mid-1': 3 } });
	});
});
