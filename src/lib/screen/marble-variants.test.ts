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
	test('ガラスの地の色は 7 色、色も名前も重複しない', () => {
		expect(MARBLE_BASE_COLORS).toHaveLength(7);
		expect(new Set(MARBLE_BASE_COLORS.map((base) => base.id)).size).toBe(7);
		expect(new Set(MARBLE_BASE_COLORS.map((base) => base.attenuation)).size).toBe(7);
		// 水色（#2f8fa6）は青と見分けづらいので使わない。
		expect(MARBLE_BASE_COLORS.some((base) => base.attenuation === '#2f8fa6')).toBe(false);
	});

	test('中の模様の色は 6 色、色も名前も重複しない', () => {
		expect(MARBLE_PATTERN_COLORS).toHaveLength(6);
		expect(new Set(MARBLE_PATTERN_COLORS.map((pattern) => pattern.id)).size).toBe(6);
		expect(new Set(MARBLE_PATTERN_COLORS.map((pattern) => pattern.a)).size).toBe(6);
	});

	test('7 × 6 = 42 種類で、組み合わせに重複がない', () => {
		expect(MARBLE_VARIANT_COUNT).toBe(42);
		expect(MARBLE_VARIANTS).toHaveLength(42);
		const seen = new Set(MARBLE_VARIANTS.map((variant) => marbleVariantName(variant)));
		expect(seen.size).toBe(42);
		// 地の色は 6 回ずつ、模様の色は 7 回ずつ登場する（総当たり）。
		for (const base of MARBLE_BASE_COLORS) {
			expect(MARBLE_VARIANTS.filter((variant) => variant.base.id === base.id)).toHaveLength(6);
		}
		for (const pattern of MARBLE_PATTERN_COLORS) {
			expect(MARBLE_VARIANTS.filter((variant) => variant.pattern.id === pattern.id)).toHaveLength(7);
		}
	});

	test('番号から引くと決まった組み合わせが返り、範囲外は循環する', () => {
		expect(marbleVariant(0)).toEqual(MARBLE_VARIANTS[0]);
		expect(marbleVariant(41)).toEqual(MARBLE_VARIANTS[41]);
		expect(marbleVariant(42)).toEqual(MARBLE_VARIANTS[0]);
		expect(marbleVariant(-1)).toEqual(MARBLE_VARIANTS[41]);
		// 全 42 種類が一度ずつ出る。
		const ids = new Set(Array.from({ length: 42 }, (_, i) => marbleVariant(i).index));
		expect(ids.size).toBe(42);
	});

	test('リボンの向きの種は組み合わせごとに違う', () => {
		const seeds = new Set(MARBLE_VARIANTS.map((variant) => variant.seed));
		expect(seeds.size).toBe(42);
	});
});
