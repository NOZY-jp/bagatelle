/**
 * ビー玉の色（Issue #42）。
 *
 * `/lab/tray` のビー玉と同じ 7 色。ガラスの地の色と中のリボンは同じ色味で
 * 揃えており（中と外で色を分けない）、水色も含む。このファイルは three.js に
 * 依存しない（物理・テストから読める）。
 */

export type MarbleVariant = {
	/** 0..6。ビー玉の `skin` にそのまま使う。 */
	index: number;
	id: string;
	name: string;
	/** ガラスが厚みで色づく色。 */
	attenuation: string;
	/** 中のリボンの主色。地の色と同じ色味。 */
	ribbonA: string;
	/** 中のリボンの差し色。 */
	ribbonB: string;
	/** リボンの向きを決める種。色ごとに固定。 */
	seed: number;
};

/** `/lab/tray` の 7 色（水色を含む）。 */
export const MARBLE_VARIANTS: readonly MarbleVariant[] = [
	{ index: 0, id: 'red', name: '赤', attenuation: '#e86a4a', ribbonA: '#e44f3b', ribbonB: '#f4b24a', seed: 1.2 },
	{ index: 1, id: 'green', name: '緑', attenuation: '#4fb79a', ribbonA: '#2fa88f', ribbonB: '#cfe86a', seed: 2.4 },
	{ index: 2, id: 'blue', name: '青', attenuation: '#5b93d6', ribbonA: '#3f7fd0', ribbonB: '#9fd7f2', seed: 3.6 },
	{ index: 3, id: 'amber', name: '琥珀', attenuation: '#e9b23f', ribbonA: '#efb43a', ribbonB: '#f7e6b2', seed: 4.1 },
	{ index: 4, id: 'purple', name: '紫', attenuation: '#a06fc6', ribbonA: '#9a5fc4', ribbonB: '#e78fc0', seed: 5.3 },
	{ index: 5, id: 'pink', name: '桃', attenuation: '#e2788a', ribbonA: '#e06178', ribbonB: '#f7c2a0', seed: 6.2 },
	{ index: 6, id: 'aqua', name: '水色', attenuation: '#3f9bb0', ribbonA: '#2f8fa6', ribbonB: '#a9e5d6', seed: 7.4 }
];

export const MARBLE_VARIANT_COUNT = MARBLE_VARIANTS.length;

/** 番号から 1 種類を引く（範囲外は循環する）。 */
export function marbleVariant(index: number): MarbleVariant {
	const n = MARBLE_VARIANT_COUNT;
	return MARBLE_VARIANTS[((Math.trunc(index) % n) + n) % n];
}

/** 表示名。 */
export function marbleVariantName(variant: MarbleVariant): string {
	return variant.name;
}
