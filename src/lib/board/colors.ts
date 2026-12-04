/**
 * プレイヤーの色（§4.5 の6色）。
 *
 * 玉の芯、リフトのカップ、放出の閃光、実況の色名に同じ並びを使う。
 * #16 で参加者に色と番号を割り当てるときも、この配列を唯一の定義にする。
 */
export const PLAYER_COLORS = [
	{ name: 'あか', hex: '#d1453f' },
	{ name: 'きいろ', hex: '#e0a13a' },
	{ name: 'みどり', hex: '#4c9a63' },
	{ name: 'あお', hex: '#3f7fd0' },
	{ name: 'むらさき', hex: '#8a5fc9' },
	{ name: 'もも', hex: '#cf6a9b' }
] as const;

export const PLAYER_COLOR_COUNT = PLAYER_COLORS.length;

/** 番号 → 色。範囲外は 0..5 に丸める。 */
export function playerColor(index: number): { name: string; hex: string } {
	const safe = Number.isFinite(index) ? Math.abs(Math.trunc(index)) : 0;
	return PLAYER_COLORS[safe % PLAYER_COLOR_COUNT];
}
