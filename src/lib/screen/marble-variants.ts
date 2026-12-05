/**
 * ビー玉のバリエーション（Issue #42）。
 *
 * 8 色（赤・緑・青・琥珀・紫・桃・墨・水色）× 6 カテゴリ = 36 種類。
 * カテゴリは質感の違い:
 *
 * 1. `clear`        クリアガラスで、中と外が同じ色（8 色）
 * 2. `matte-white`  マットな白（1 種）
 * 3. `patterned`    マットな白に外模様（5 種）
 * 4. `matte`        マットな 8 色（8 種）
 * 5. `clear-inner`  無色透明ガラスに七色の中模様（7 種）
 * 6. `dark`         暗いシェーダーの七色（7 種）
 *
 * このファイルは three.js に依存しない（物理・テストから読める）。
 */

export type MarbleKind = 'clear' | 'matte-white' | 'patterned' | 'matte' | 'clear-inner' | 'dark';

export type MarbleColor = {
	id: string;
	name: string;
	/** ガラス・陶器の地の色。 */
	body: string;
	/** 中のリボンの主色。 */
	ribbonA: string;
	/** 中のリボンの差し色。 */
	ribbonB: string;
};

/** 八色（七色＋水色）。墨は `#4a4642`。 */
export const MARBLE_COLORS: readonly MarbleColor[] = [
	{ id: 'red', name: '赤', body: '#e86a4a', ribbonA: '#e44f3b', ribbonB: '#f4b24a' },
	{ id: 'green', name: '緑', body: '#4fb79a', ribbonA: '#2fa88f', ribbonB: '#cfe86a' },
	{ id: 'blue', name: '青', body: '#2f6fbf', ribbonA: '#2a63c0', ribbonB: '#7fb6f0' },
	{ id: 'amber', name: '琥珀', body: '#e9b23f', ribbonA: '#efb43a', ribbonB: '#f7e6b2' },
	{ id: 'purple', name: '紫', body: '#a06fc6', ribbonA: '#9a5fc4', ribbonB: '#e78fc0' },
	{ id: 'pink', name: '桃', body: '#e2788a', ribbonA: '#e06178', ribbonB: '#f7c2a0' },
	{ id: 'ink', name: '墨', body: '#4a4642', ribbonA: '#3a3632', ribbonB: '#8a8078' },
	{ id: 'aqua', name: '水色', body: '#8fdfea', ribbonA: '#6fd0e2', ribbonB: '#d8f6fb' }
];

/** 七色（水色を除く）。 */
export const SEVEN_COLORS = MARBLE_COLORS.filter((color) => color.id !== 'aqua');

/** マットな白に乗せる外模様の色（5 色）。 */
export const OUTER_PATTERNS: readonly { id: string; name: string; color: string }[] = [
	{ id: 'red', name: '赤', color: '#c0392b' },
	{ id: 'navy', name: '紺', color: '#2b3f6b' },
	{ id: 'brown', name: '茶', color: '#6b4a2f' },
	{ id: 'forest', name: '深緑', color: '#2f5b46' },
	{ id: 'black', name: '黒', color: '#22201e' }
];

export type MarbleVariant = {
	/** 0..35。ビー玉の `skin` にそのまま使う。 */
	index: number;
	id: string;
	name: string;
	kind: MarbleKind;
	/** 地の色（マットな白系は白）。 */
	body: string;
	ribbonA: string;
	ribbonB: string;
	/** 外模様の色（`patterned` のみ）。 */
	patternColor?: string;
	seed: number;
};

const MATTE_WHITE = '#efe9dd';

function build(): MarbleVariant[] {
	const variants: MarbleVariant[] = [];
	let seed = 1.2;

	// 1. クリアガラス・中と外が同じ色（8）
	for (const color of MARBLE_COLORS) {
		variants.push({
			index: variants.length,
			id: `clear-${color.id}`,
			name: `${color.name}のクリア`,
			kind: 'clear',
			body: color.body,
			ribbonA: color.ribbonA,
			ribbonB: color.ribbonB,
			seed: (seed += 0.37)
		});
	}

	// 2. マットな白（1）
	variants.push({
		index: variants.length,
		id: 'matte-white',
		name: 'マットな白',
		kind: 'matte-white',
		body: MATTE_WHITE,
		ribbonA: MATTE_WHITE,
		ribbonB: MATTE_WHITE,
		seed: (seed += 0.37)
	});

	// 3. マットな白＋外模様（5）
	for (const outer of OUTER_PATTERNS) {
		variants.push({
			index: variants.length,
			id: `patterned-${outer.id}`,
			name: `白地に${outer.name}模様`,
			kind: 'patterned',
			body: MATTE_WHITE,
			ribbonA: MATTE_WHITE,
			ribbonB: MATTE_WHITE,
			patternColor: outer.color,
			seed: (seed += 0.37)
		});
	}

	// 4. マットな八色（8）
	for (const color of MARBLE_COLORS) {
		variants.push({
			index: variants.length,
			id: `matte-${color.id}`,
			name: `${color.name}のマット`,
			kind: 'matte',
			body: color.body,
			ribbonA: color.ribbonA,
			ribbonB: color.ribbonB,
			seed: (seed += 0.37)
		});
	}

	// 5. 無色透明＋七色の中模様（7）
	for (const color of SEVEN_COLORS) {
		variants.push({
			index: variants.length,
			id: `inner-${color.id}`,
			name: `透明に${color.name}の中模様`,
			kind: 'clear-inner',
			body: '#ffffff',
			ribbonA: color.ribbonA,
			ribbonB: color.ribbonB,
			seed: (seed += 0.37)
		});
	}

	// 6. 暗いシェーダーの七色（7）
	for (const color of SEVEN_COLORS) {
		variants.push({
			index: variants.length,
			id: `dark-${color.id}`,
			name: `${color.name}の暗いガラス`,
			kind: 'dark',
			body: color.body,
			ribbonA: color.ribbonA,
			ribbonB: color.ribbonB,
			seed: (seed += 0.37)
		});
	}

	return variants;
}

export const MARBLE_VARIANTS: readonly MarbleVariant[] = build();
export const MARBLE_VARIANT_COUNT = MARBLE_VARIANTS.length;

/** 番号から 1 種類を引く（範囲外・負数は循環する）。 */
export function marbleVariant(index: number): MarbleVariant {
	const n = MARBLE_VARIANT_COUNT;
	return MARBLE_VARIANTS[((Math.trunc(index) % n) + n) % n];
}

/** 表示名。 */
export function marbleVariantName(variant: MarbleVariant): string {
	return variant.name;
}

/** カテゴリごとの見出し（一覧の並び順）。 */
export const MARBLE_CATEGORIES: readonly { kind: MarbleKind; name: string }[] = [
	{ kind: 'clear', name: 'クリアガラス（中と外が同じ色）' },
	{ kind: 'matte-white', name: 'マットな白' },
	{ kind: 'patterned', name: 'マットな白＋外模様' },
	{ kind: 'matte', name: 'マットな八色' },
	{ kind: 'clear-inner', name: '無色透明＋中模様' },
	{ kind: 'dark', name: '暗いガラス' }
];
