/**
 * 当たり穴のステートマシン（純関数・Rapier/Three 非依存）。
 *
 * 設計書 §3.3。
 * - 中穴の 1 つが `seconds`（6 秒）だけ当たり穴になる。
 * - 当たり穴に入れたら、払い出しの後に次の穴へ移る（同じ穴を連打できない）。
 * - 6 秒誰も入れなければ次へ移る（盤面が止まらない）。
 * - 同じフレームに複数の玉が入ったら、すべてに同じ払い出しを適用してから 1 回だけ移す。
 * - 1 回の呼び出しで移るのは 1 つだけ（二重移動しない）。
 *
 * 状態は「巡回順の何番目か」と「残り秒数」だけ。時計も乱数も持たない。
 */
import { HOT_POCKET_ORDER } from './data';
import { HOT_SECONDS } from './payout';

export type HotPocketState = {
	/** 巡回順（HOT_POCKET_ORDER）の位置。 */
	index: number;
	/** この穴が当たりでいる残り秒数。 */
	remaining: number;
};

function requireOrder(order: readonly string[]): void {
	if (order.length === 0) throw new Error('当たり穴の巡回順が空です');
}

/** 初期状態。巡回順の先頭（左端の中穴、x=426）から 6 秒。 */
export function createHotPocketState(
	order: readonly string[] = HOT_POCKET_ORDER,
	seconds = HOT_SECONDS
): HotPocketState {
	requireOrder(order);
	return { index: 0, remaining: seconds };
}

/** いまの当たり穴の ID。 */
export function hotPocketId(
	state: HotPocketState,
	order: readonly string[] = HOT_POCKET_ORDER
): string {
	requireOrder(order);
	const index = ((state.index % order.length) + order.length) % order.length;
	return order[index];
}

/** 次の穴へ移す（残り秒数を振り直す）。 */
export function rotateHotPocket(
	state: HotPocketState,
	order: readonly string[] = HOT_POCKET_ORDER,
	seconds = HOT_SECONDS
): HotPocketState {
	requireOrder(order);
	return {
		index: (((state.index + 1) % order.length) + order.length) % order.length,
		remaining: seconds
	};
}

/**
 * 経過時間ぶん減らす。0 以下になったら 1 つ次へ移す。
 *
 * 大きな dt を 1 回渡しても 1 つしか移らない（`dt` は物理の固定刻みを想定）。
 * 捕捉による移動で残り秒数が 6 に戻っているので、同じフレームに時計でも動かない。
 */
export function tickHotPocket(
	state: HotPocketState,
	dt: number,
	order: readonly string[] = HOT_POCKET_ORDER,
	seconds = HOT_SECONDS
): HotPocketState {
	requireOrder(order);
	const step = Math.max(dt, 0);
	if (state.remaining - step > 0) {
		return { index: state.index, remaining: state.remaining - step };
	}
	return rotateHotPocket(state, order, seconds);
}

/**
 * 捕捉の結果で当たり穴を移す。同じステップで当たり穴に入った玉が 1 つでもあれば 1 回だけ移す。
 * 呼び出し側は「同じステップの全玉の払い出しを計算した後」にこれを 1 回だけ呼ぶ。
 */
export function hotPocketAfterCapture(
	state: HotPocketState,
	capturedPocketIds: readonly string[],
	order: readonly string[] = HOT_POCKET_ORDER,
	seconds = HOT_SECONDS
): HotPocketState {
	const hot = hotPocketId(state, order);
	return capturedPocketIds.includes(hot) ? rotateHotPocket(state, order, seconds) : state;
}
