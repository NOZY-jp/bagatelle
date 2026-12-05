import { describe, expect, test } from 'bun:test';
import { MARBLE_VARIANTS, MARBLE_VARIANT_COUNT, marbleVariant, marbleVariantName } from './marble-variants';

describe('ビー玉の色', () => {
	test('7 色あり、色も名前も重複しない', () => {
		expect(MARBLE_VARIANT_COUNT).toBe(7);
		expect(MARBLE_VARIANTS).toHaveLength(7);
		expect(new Set(MARBLE_VARIANTS.map((variant) => variant.id)).size).toBe(7);
		expect(new Set(MARBLE_VARIANTS.map((variant) => variant.name)).size).toBe(7);
		expect(new Set(MARBLE_VARIANTS.map((variant) => variant.attenuation)).size).toBe(7);
	});

	test('水色を含む（/lab/tray の 7 色）', () => {
		expect(MARBLE_VARIANTS.some((variant) => variant.id === 'aqua')).toBe(true);
	});

	test('地の色と中のリボンは同じ色味（外と中で色を分けない）', () => {
		for (const variant of MARBLE_VARIANTS) {
			const a = Number.parseInt(variant.attenuation.slice(1), 16);
			const b = Number.parseInt(variant.ribbonA.slice(1), 16);
			const hue = (hex: number) => Math.round(Math.atan2(
				Math.sqrt(3) * ((hex & 0xff) - (hex >> 16 & 0xff)),
				2 * (hex >> 8 & 0xff) - (hex >> 16 & 0xff) - (hex & 0xff)
			) * 180 / Math.PI);
			const diff = Math.abs(((hue(a) - hue(b) + 540) % 360) - 180);
			expect(diff, `${variant.name} の地とリボンの色相`).toBeLessThan(20);
		}
	});

	test('番号から引くと決まった色が返り、範囲外は循環する', () => {
		expect(marbleVariant(0)).toEqual(MARBLE_VARIANTS[0]);
		expect(marbleVariant(6)).toEqual(MARBLE_VARIANTS[6]);
		expect(marbleVariant(7)).toEqual(MARBLE_VARIANTS[0]);
		expect(marbleVariant(-1)).toEqual(MARBLE_VARIANTS[6]);
		expect(marbleVariantName(MARBLE_VARIANTS[6])).toBe('水色');
	});
});
