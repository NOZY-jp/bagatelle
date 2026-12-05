import { describe, expect, test } from 'bun:test';
import { circularOffset, slideProgress, SLIDE_SECONDS, stageIndex } from './carousel';
import { STAGES } from './stages';

describe('cabinet carousel', () => {
	test('every registered cabinet has a neighbor on both sides, including the seam', () => {
		for (let i = 0; i < STAGES.length; i++) {
			expect(circularOffset(stageIndex(i - 1), i, STAGES.length)).toBe(-1);
			expect(circularOffset(stageIndex(i + 1), i, STAGES.length)).toBe(1);
		}
	});
	test('the destination travels continuously across either loop seam', () => {
		for (const direction of [-1, 1]) {
			const start = direction === -1 ? 0 : STAGES.length - 1;
			const destination = stageIndex(start + direction);
			for (const fraction of [0, 0.1, 0.5, 0.9, 1]) {
				expect(circularOffset(destination, start + direction * fraction, STAGES.length))
					.toBeCloseTo(direction * (1 - fraction));
			}
		}
	});
	test('slide has bounded, monotonic easing with no jump at either endpoint', () => {
		expect(slideProgress(-1)).toBe(0);
		expect(slideProgress(SLIDE_SECONDS * 2)).toBe(1);
		expect(slideProgress(SLIDE_SECONDS / 2)).toBeCloseTo(0.5);
		let previous = 0;
		for (let i = 0; i <= 100; i++) {
			const next = slideProgress(SLIDE_SECONDS * i / 100);
			expect(next).toBeGreaterThanOrEqual(previous);
			previous = next;
		}
	});
});
