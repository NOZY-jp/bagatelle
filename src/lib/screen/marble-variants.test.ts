import { describe, expect, test } from 'bun:test';
import {
	MARBLE_BASE_COLORS,
	MARBLE_PATTERN_COLORS,
	MARBLE_VARIANTS,
	MARBLE_VARIANT_COUNT,
	marbleVariant,
	marbleVariantName
} from './marble-variants';

describe('ビー玉のバリエーション（Issue #42）', () => {
	test('ガラスの地の色は 6 色、色も名前も重複しない', () => {
		expect(MARBLE_BASE_COLORS).toHaveLength(6);
		expect(new Set(MARBLE_BASE_COLORS.map((base) => base.id)).size).toBe(6);
		expect(new Set(MARBLE_BASE_COLORS.map((base) => base.attenuation)).size).toBe(6);
	});

	test('中の模様の色は 6 色、色も名前も重複しない', () => {
		expect(MARBLE_PATTERN_COLORS).toHaveLength(6);
		expect(new Set(MARBLE_PATTERN_COLORS.map((pattern) => pattern.id)).size).toBe(6);
		expect(new Set(MARBLE_PATTERN_COLORS.map((pattern) => pattern.a)).size).toBe(6);
	});

	test('6 × 6 = 36 種類で、組み合わせに重複がない', () => {
		expect(MARBLE_VARIANT_COUNT).toBe(36);
		expect(MARBLE_VARIANTS).toHaveLength(36);
		const seen = new Set(MARBLE_VARIANTS.map((variant) => marbleVariantName(variant)));
		expect(seen.size).toBe(36);
		// 地の色も模様の色も 6 回ずつ登場する（総当たり）。
		for (const base of MARBLE_BASE_COLORS) {
			expect(MARBLE_VARIANTS.filter((variant) => variant.base.id === base.id)).toHaveLength(6);
		}
		for (const pattern of MARBLE_PATTERN_COLORS) {
			expect(MARBLE_VARIANTS.filter((variant) => variant.pattern.id === pattern.id)).toHaveLength(6);
		}
	});

	test('番号から引くと決まった組み合わせが返り、範囲外は循環する', () => {
		expect(marbleVariant(0)).toEqual(MARBLE_VARIANTS[0]);
		expect(marbleVariant(35)).toEqual(MARBLE_VARIANTS[35]);
		expect(marbleVariant(36)).toEqual(MARBLE_VARIANTS[0]);
		expect(marbleVariant(-1)).toEqual(MARBLE_VARIANTS[35]);
		// 全 36 種類が一度ずつ出る。
		const ids = new Set(Array.from({ length: 36 }, (_, i) => marbleVariant(i).index));
		expect(ids.size).toBe(36);
	});

	test('リボンの向きの種は組み合わせごとに違う', () => {
		const seeds = new Set(MARBLE_VARIANTS.map((variant) => variant.seed));
		expect(seeds.size).toBe(36);
	});
});
