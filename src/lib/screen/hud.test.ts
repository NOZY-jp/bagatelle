import { describe, expect, test } from 'bun:test';
import {
	HUD,
	ballCountCh,
	commentaryContrast,
	composite,
	contrastRatio,
	headerContrast,
	relativeLuminance
} from './hud';

describe('HUD の読みやすさ（#18）', () => {
	test('1920×1080 で 実況 30px 以上・ルール 28px 以上・玉数 36px 以上', () => {
		expect(HUD.commentaryPx).toBeGreaterThanOrEqual(30);
		expect(HUD.rulePx).toBeGreaterThanOrEqual(28);
		expect(HUD.ballCountPx).toBeGreaterThanOrEqual(36);
		expect(HUD.commentaryPx).toBeGreaterThanOrEqual(HUD.minCommentaryPx);
		expect(HUD.rulePx).toBeGreaterThanOrEqual(HUD.minRulePx);
		expect(HUD.ballCountPx).toBeGreaterThanOrEqual(HUD.minBallCountPx);
	});

	test('実況 3 行が帯（92px）に収まる', () => {
		expect(HUD.commentaryLines).toBe(3);
		expect(HUD.commentaryLines * HUD.commentaryPx).toBeLessThanOrEqual(HUD.commentaryBandPx);
	});

	test('コントラスト比は 4.5:1 以上', () => {
		expect(HUD.minContrast).toBe(4.5);
		expect(commentaryContrast()).toBeGreaterThanOrEqual(HUD.minContrast);
		expect(headerContrast()).toBeGreaterThanOrEqual(HUD.minContrast);
		// 実況の帯は、盤面のクリームの上でも暗さを保つ。
		expect(commentaryContrast('#f7f1e6')).toBeGreaterThanOrEqual(HUD.minContrast);
	});

	test('コントラストの計算（白黒は 21:1、同色は 1:1）', () => {
		expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
		expect(contrastRatio('#f7f1e6', '#f7f1e6')).toBeCloseTo(1, 5);
		expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 6);
		expect(relativeLuminance('#000000')).toBeCloseTo(0, 6);
		// 半透明を背景に重ねると、重ねた色になる。
		expect(composite('rgba(0, 0, 0, 0.5)', '#ffffff')).toBe('#808080');
	});

	test('玉数は 3 桁ぶんの幅を確保する（桁が増えても揺れない）', () => {
		expect(HUD.ballDigits).toBe(3);
		expect(ballCountCh()).toBe('3ch');
	});
});
