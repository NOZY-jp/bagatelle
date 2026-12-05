/**
 * ビー玉のバリエーション（Issue #42）。
 *
 * ガラスの地の色 7 色 × 中の模様（リボン）の色 6 色 = 42 種類。地の色は
 * `/lab/tray` のビー玉の 7 色を基準にし、青と見分けづらい水色（青緑）だけ
 * 墨に差し替えている。模様の色は中のリボンの 2 色。
 * このファイルは three.js に依存しない（物理・テストから読める）。
 */

export type MarbleBaseColor = {
	/** 安定した識別子（保存や割り当てに使う）。 */
	id: string;
	/** 画面に出す名前。 */
	name: string;
	/** ガラスが厚みで色づく色。 */
	attenuation: string;
};

export type MarblePatternColor = {
	id: string;
	name: string;
	/** リボンの主色。 */
	a: string;
	/** リボンの差し色。 */
	b: string;
};

/** `/lab/tray` の 7 色。水色（#2f8fa6）は青と紛らわしいので墨に差し替えた。 */
export const MARBLE_BASE_COLORS: readonly MarbleBaseColor[] = [
	{ id: 'ruby', name: '赤', attenuation: '#e86a4a' },
	{ id: 'emerald', name: '緑', attenuation: '#4fb79a' },
	{ id: 'sapphire', name: '青', attenuation: '#5b93d6' },
	{ id: 'amber', name: '琥珀', attenuation: '#e9b23f' },
	{ id: 'amethyst', name: '紫', attenuation: '#a06fc6' },
	{ id: 'rose', name: '桃', attenuation: '#e2788a' },
	{ id: 'ink', name: '墨', attenuation: '#4a4642' }
];

export const MARBLE_PATTERN_COLORS: readonly MarblePatternColor[] = [
	{ id: 'snow', name: '雪白', a: '#f5f0e6', b: '#cfc6b4' },
	{ id: 'gold', name: '金', a: '#efb43a', b: '#f7e6b2' },
	{ id: 'sky', name: '空', a: '#9fd7f2', b: '#d8f2fb' },
	{ id: 'crimson', name: '紅', a: '#e44f3b', b: '#f4b24a' },
	{ id: 'leaf', name: '若草', a: '#cfe86a', b: '#e4f2a2' },
	{ id: 'peach', name: '桃', a: '#e78fc0', b: '#fbe0ec' }
];

/** 42 種類。地の色が外側、模様の色が内側のループ。 */
export const MARBLE_VARIANT_COUNT = MARBLE_BASE_COLORS.length * MARBLE_PATTERN_COLORS.length;

export type MarbleVariant = {
	/** 0..35。ビー玉の `skin` にそのまま使う。 */
	index: number;
	base: MarbleBaseColor;
	pattern: MarblePatternColor;
	/** リボンの向きを決める種。組み合わせごとに固定。 */
	seed: number;
};

/** 組み合わせの番号から 1 種類を引く（範囲外は循環する）。 */
export function marbleVariant(index: number): MarbleVariant {
	const n = MARBLE_VARIANT_COUNT;
	const wrapped = ((Math.trunc(index) % n) + n) % n;
	const base = MARBLE_BASE_COLORS[wrapped % MARBLE_BASE_COLORS.length];
	const pattern = MARBLE_PATTERN_COLORS[Math.floor(wrapped / MARBLE_BASE_COLORS.length) % MARBLE_PATTERN_COLORS.length];
	return { index: wrapped, base, pattern, seed: 1.3 + wrapped * 0.37 };
}

/** 42 種類すべて（重複なし）。 */
export const MARBLE_VARIANTS: readonly MarbleVariant[] = Array.from(
	{ length: MARBLE_VARIANT_COUNT },
	(_, index) => marbleVariant(index)
);

/** 「ルビー×金」のような表示名。 */
export function marbleVariantName(variant: MarbleVariant): string {
	return `${variant.base.name}×${variant.pattern.name}`;
}
