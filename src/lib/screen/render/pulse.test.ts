import { describe, expect, test } from 'bun:test';
import { TULIP_WARNING_PULSE_HZ } from '../../board/tulip';
import { PULSE, pulse01, pulseFrequencies } from './pulse';

describe('点滅の周波数（#18）', () => {
	test('画面の点滅はすべて 3Hz 以下', () => {
		expect(PULSE.maxHz).toBe(3);
		for (const hz of pulseFrequencies()) {
			expect(hz).toBeLessThanOrEqual(PULSE.maxHz);
			expect(hz).toBeGreaterThan(0);
		}
	});

	test('当たり穴は 1Hz 弱、チューリップの予告は 2Hz（#17 の 2Hz を維持）', () => {
		expect(PULSE.hotPocketHz).toBeCloseTo(1 / 1.05, 6);
		expect(PULSE.hotPocketHz).toBeLessThanOrEqual(3);
		expect(PULSE.tulipWarningHz).toBe(TULIP_WARNING_PULSE_HZ);
		expect(PULSE.tulipWarningHz).toBe(2);
	});

	test('脈は 1 周期で 0..1 を往復する', () => {
		const hz = PULSE.hotPocketHz;
		expect(pulse01(0, hz)).toBeCloseTo(0, 6);
		expect(pulse01(0.5 / hz, hz)).toBeCloseTo(1, 6);
		expect(pulse01(1 / hz, hz)).toBeCloseTo(0, 6);
		// 点滅しないものは常に 1。
		expect(pulse01(0.123, 0)).toBe(1);
	});
});
