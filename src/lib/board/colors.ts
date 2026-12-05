/**
 * プレイヤーの色（§4.5・§6.1 の6色）。
 *
 * 玉の芯、リフトのカップ、放出の閃光、実況の色名に同じ並びを使う。
 * **色の定義はこの配列だけ**。番号 → 色の対応も `playerColor` だけ。
 *
 * 赤と緑は使わない（色覚多様性への配慮。§6.2）。色だけで意味は伝えず、
 * 必ず色名と番号を併記する（表記は `identity.ts`）。
 * 並び順は「1 あお」「2 だいだい」…と 1 始まりの色番号になる。
 */
export const PLAYER_COLORS = [
	{ name: 'あお', hex: '#2f6fd0' },
	{ name: 'だいだい', hex: '#e07a1f' },
	{ name: 'きいろ', hex: '#e8c53a' },
	{ name: 'むらさき', hex: '#8a5fc9' },
	{ name: 'みずいろ', hex: '#46b3d6' },
	{ name: 'ももいろ', hex: '#e095b0' }
] as const;

export const PLAYER_COLOR_COUNT = PLAYER_COLORS.length;

/** 番号 → 色。範囲外は 0..5 に丸める（6 色を超えたら繰り返す）。 */
export function playerColor(index: number): { name: string; hex: string } {
	const safe = Number.isFinite(index) ? Math.abs(Math.trunc(index)) : 0;
	return PLAYER_COLORS[safe % PLAYER_COLOR_COUNT];
}
