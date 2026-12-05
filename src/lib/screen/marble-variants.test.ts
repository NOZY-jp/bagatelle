import { describe, expect, test } from 'bun:test';
import {
	MARBLE_CATEGORIES,
	MARBLE_COLORS,
	MARBLE_VARIANTS,
	MARBLE_VARIANT_COUNT,
	SEVEN_COLORS,
	marbleVariant,
	marbleVariantName
} from './marble-variants';

describe('ビー玉のバリエーション（Issue #42）', () => {
	test('八色に墨（#4a4642）と水色を含む', () => {
		expect(MARBLE_COLORS).toHaveLength(8);
		expect(new Set(MARBLE_COLORS.map((color) => color.id)).size).toBe(8);
		expect(MARBLE_COLORS.find((color) => color.id === 'ink')?.body).toBe('#4a4642');
		expect(MARBLE_COLORS.some((color) => color.id === 'aqua')).toBe(true);
		expect(SEVEN_COLORS).toHaveLength(7);
		expect(SEVEN_COLORS.some((color) => color.id === 'aqua')).toBe(false);
	});

	test('6 カテゴリ 36 種類で、重複がない', () => {
		expect(MARBLE_VARIANT_COUNT).toBe(36);
		expect(MARBLE_VARIANTS).toHaveLength(36);
		expect(new Set(MARBLE_VARIANTS.map((variant) => variant.id)).size).toBe(36);
		expect(new Set(MARBLE_VARIANTS.map((variant) => variant.name)).size).toBe(36);
		const kinds = new Set(MARBLE_VARIANTS.map((variant) => variant.kind));
		expect(kinds.size).toBe(6);
		expect(MARBLE_CATEGORIES).toHaveLength(6);
	});

	test('カテゴリごとの数は 8 + 1 + 5 + 8 + 7 + 7', () => {
		const count = (kind: string) => MARBLE_VARIANTS.filter((variant) => variant.kind === kind).length;
		expect(count('clear')).toBe(8);
		expect(count('matte-white')).toBe(1);
		expect(count('patterned')).toBe(5);
		expect(count('matte')).toBe(8);
		expect(count('clear-inner')).toBe(7);
		expect(count('dark')).toBe(7);
	});

	test('番号から引くと決まった色が返り、範囲外・負数も循環する', () => {
		expect(marbleVariant(0)).toEqual(MARBLE_VARIANTS[0]);
		expect(marbleVariant(35)).toEqual(MARBLE_VARIANTS[35]);
		expect(marbleVariant(36)).toEqual(MARBLE_VARIANTS[0]);
		expect(marbleVariant(-1)).toEqual(MARBLE_VARIANTS[35]);
		expect(marbleVariant(-36)).toEqual(MARBLE_VARIANTS[0]);
		// 36 種類が一度ずつ出る。
		const ids = new Set(Array.from({ length: 36 }, (_, i) => marbleVariant(i).index));
		expect(ids.size).toBe(36);
	});

	test('青と水色は人が一目で見分けられる色差がある（Lab ΔE）', () => {
		const toLab = (hex: string): [number, number, number] => {
			const n = Number.parseInt(hex.slice(1), 16);
			const channel = (c: number) => {
				const v = c / 255;
				return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
			};
			const [r, g, b] = [channel((n >> 16) & 255), channel((n >> 8) & 255), channel(n & 255)];
			const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
			const y = r * 0.2126 + g * 0.7152 + b * 0.0722;
			const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
			const t = (v: number) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
			const [fx, fy, fz] = [t(x), t(y), t(z)];
			return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
		};
		const deltaE = (a: string, b: string) => {
			const [l1, a1, b1] = toLab(a);
			const [l2, a2, b2] = toLab(b);
			return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
		};
		const blue = MARBLE_COLORS.find((color) => color.id === 'blue')!;
		const aqua = MARBLE_COLORS.find((color) => color.id === 'aqua')!;
		// 40 以上なら並べたときに一目で別の色と分かる（20 前後は似て見えやすい）。
		expect(deltaE(blue.body, aqua.body)).toBeGreaterThan(40);
		expect(deltaE(blue.ribbonA, aqua.ribbonA)).toBeGreaterThan(40);
		// 八色のどの 2 色も、少なくとも別の色と分かる差を保つ。
		for (let i = 0; i < MARBLE_COLORS.length; i++) {
			for (let j = i + 1; j < MARBLE_COLORS.length; j++) {
				expect(
					deltaE(MARBLE_COLORS[i].body, MARBLE_COLORS[j].body),
					MARBLE_COLORS[i].name + ' と ' + MARBLE_COLORS[j].name
				).toBeGreaterThan(25);
			}
		}
	});

	test('名前が付いていて、クリア同色系は中と外が同じ色味', () => {
		for (const variant of MARBLE_VARIANTS) {
			expect(marbleVariantName(variant).length).toBeGreaterThan(0);
		}
		const hue = (hex: string) => {
			const n = Number.parseInt(hex.slice(1), 16);
			return Math.atan2(Math.sqrt(3) * ((n & 0xff) - ((n >> 16) & 0xff)), 2 * ((n >> 8) & 0xff) - ((n >> 16) & 0xff) - (n & 0xff));
		};
		for (const variant of MARBLE_VARIANTS.filter((entry) => entry.kind === 'clear')) {
			const diff = Math.abs(hue(variant.body) - hue(variant.ribbonA));
			expect(Math.min(diff, Math.PI * 2 - diff)).toBeLessThan(0.35);
		}
	});
});
