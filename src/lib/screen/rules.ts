/**
 * 新仕様（docs/game-rules.md）のコアルール。
 *
 * ここは盤面の物理も描画も知らない純粋な状態機械で、スクリーンが受け取った
 * 判定だけを入力にする。`bun test` でブラウザなしに確かめられる。
 *
 * - 穴に玉が入ると、**上半分だけ頭を出した状態**でハマり、その時点では
 *   いいね！は加算しない。
 * - すべての穴が埋まった瞬間に全埋めが成立し、`phase` が `clearing` になる。
 *   裏板が抜けて玉がいいね！枠へ移る演出のあと `releaseCleared` を呼ぶと、
 *   1 穴あたりのいいね！がまとめて加算され、穴が空になって次ラウンドが始まる。
 * - 下部ポケットは数字のぶんだけ手持ちを増やし、数字なし（0）はハズレ。
 */
import type { HoleSpec, PocketSpec, StageDefinition } from './stages/types';

export type GameRules = {
	/** 1 人が持ち込む玉の数。 */
	initialBalls: number;
	/** 全埋め 1 回で 1 穴あたり何いいね！か。 */
	likesPerHole: number;
};

export type HoleState = HoleSpec & { ballId: number | null };

export type RoundPhase = 'playing' | 'clearing';

export type RoundState = {
	phase: RoundPhase;
	holes: HoleState[];
	/** 盤面全体の総いいね！。個人別には配らない。 */
	likes: number;
	/** 成立した全埋めの回数。 */
	rounds: number;
	/** 直近に成立した全埋めのいいね！。 */
	lastAward: number;
	/** 直近の下部ポケットの払い出し（0 はハズレ、null はまだ）。 */
	lastPayout: number | null;
};

type StageLike = Pick<StageDefinition, 'holes' | 'pockets' | 'rules'>;

/** 新しいラウンドを始める。 */
export function createRound(stage: StageLike): RoundState {
	return {
		phase: 'playing',
		holes: stage.holes.map((hole) => ({ ...hole, ballId: null })),
		likes: 0,
		rounds: 0,
		lastAward: 0,
		lastPayout: null
	};
}

export function filledCount(state: RoundState): number {
	return state.holes.filter((hole) => hole.ballId !== null).length;
}

export function isFull(state: RoundState): boolean {
	return state.holes.length > 0 && filledCount(state) === state.holes.length;
}

/** 判定の許容差。玉の中心が口の内側に入ったら捕捉する（乱数は使わない）。 */
export const CAPTURE_EPSILON = 1e-9;

/**
 * その座標で玉の中心が口の内側に入っている、まだ埋まっていない穴の番号。
 * `slack` は口の半径から差し引く余白（玉の半径ぶん内側で判定したいときに使う）。
 */
export function holeAt(
	state: RoundState,
	x: number,
	z: number,
	slack = 0
): number {
	for (let i = 0; i < state.holes.length; i++) {
		const hole = state.holes[i];
		if (hole.ballId !== null) continue;
		const radius = hole.radius - slack;
		if (Math.hypot(x - hole.x, z - hole.z) <= radius + CAPTURE_EPSILON) return i;
	}
	return -1;
}

/**
 * 玉を穴にハマらせる。
 *
 * 埋まっている穴・`clearing` 中の穴は受け付けない（二度ハマりを数えない）。
 * `cleared` は「この 1 個で全穴が埋まった」ときだけ true になる。
 */
export function captureBall(
	state: RoundState,
	ballId: number,
	holeIndex: number
): { state: RoundState; captured: boolean; cleared: boolean } {
	const hole = state.holes[holeIndex];
	if (state.phase !== 'playing' || !hole || hole.ballId !== null) {
		return { state, captured: false, cleared: false };
	}

	const holes = state.holes.map((entry, index) =>
		index === holeIndex ? { ...entry, ballId } : entry
	);
	const next: RoundState = { ...state, holes };
	const cleared = holes.every((entry) => entry.ballId !== null);
	if (cleared) next.phase = 'clearing';

	return { state: next, captured: true, cleared };
}

/**
 * 裏板が抜けて玉がいいね！枠へ移り終わったら呼ぶ。
 *
 * ここで初めて 1 穴 1 いいね！が加算され、穴が空になって次ラウンドが始まる。
 * `clearing` 以外で呼んでも状態は変えない（演出の二重再生で二重加算しない）。
 */
export function releaseCleared(state: RoundState, likesPerHole: number): RoundState {
	if (state.phase !== 'clearing') return state;

	const award = state.holes.length * likesPerHole;
	return {
		...state,
		phase: 'playing',
		holes: state.holes.map((hole) => ({ ...hole, ballId: null })),
		likes: state.likes + award,
		rounds: state.rounds + 1,
		lastAward: award,
		lastPayout: state.lastPayout
	};
}

/**
 * 下部ポケットの番号。板の手前の縁を越えた玉の x から決める。
 * 範囲外は最後のポケットに寄せる（取りこぼしを出さない）。
 */
export function pocketIndexOf(
	stage: Pick<StageDefinition, 'pockets' | 'board'>,
	x: number
): number {
	const pockets: PocketSpec[] = stage.pockets;
	if (pockets.length === 0) return -1;

	const total = pockets.reduce((sum, pocket) => sum + pocket.width, 0);
	let left = stage.board.pocketSpan?.from ?? -total / 2;
	for (let i = 0; i < pockets.length; i++) {
		const right = left + pockets[i].width;
		if (x < right) return i;
		left = right;
	}
	return pockets.length - 1;
}

/** 下部ポケットの払い出し。数字なしは 0（ハズレ）。 */
export function pocketPayout(stage: Pick<StageDefinition, 'pockets'>, index: number): number {
	return stage.pockets[index]?.payout ?? 0;
}

/** ポケットの払い出しを状態に記録する（手持ちへの加算はサーバー側の担当）。 */
export function notePayout(state: RoundState, payout: number): RoundState {
	return { ...state, lastPayout: payout };
}

/**
 * 手持ちの玉。スクリーン単体で試すときの持ち分で、実際の残数はサーバーが持つ
 * （docs/game-rules.md §4・§8）。最後の 1 個を撃っても、その玉の結果は反映する。
 */
export type BallStock = { balls: number };

export function createStock(rules: GameRules): BallStock {
	return { balls: Math.max(0, Math.trunc(rules.initialBalls)) };
}

/** 1 個撃てるなら減らして true。0 なら撃てない。 */
export function spendBall(stock: BallStock): boolean {
	if (stock.balls <= 0) return false;
	stock.balls -= 1;
	return true;
}

/** ポケットの払い出しを手持ちに足す。 */
export function grantBalls(stock: BallStock, payout: number): void {
	stock.balls += Math.max(0, Math.trunc(payout));
}
