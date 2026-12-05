import { describe, expect, test } from 'bun:test';
import type { CaptureEvent } from './physics/world';
import { clockLabel, formatCaptureLine, pocketName, playerLabel } from './commentary';

const event = (over: Partial<CaptureEvent> = {}): CaptureEvent => ({
	ballId: 1,
	throwId: null,
	owner: 0,
	number: 12,
	pocketId: 'pocket-mid-2',
	payout: 1,
	hot: false,
	...over
});

describe('実況の文面（§6.2・§6.4）', () => {
	test('時刻は 2 桁ずつ（HH:MM:SS）', () => {
		expect(clockLabel(new Date(2026, 0, 2, 3, 4, 5))).toBe('03:04:05');
	});

	test('プレイヤー表記は「色の番号 色名 #番号」（#16 で仮表記を置換）', () => {
		expect(playerLabel(0, 12)).toBe('1 あお #12');
		expect(playerLabel(3, 7)).toBe('4 むらさき #7');
	});

	test('穴の呼び名は盤面定義から決める', () => {
		expect(pocketName('pocket-mid-1')).toBe('中穴');
		expect(pocketName('pocket-bottom-center')).toBe('底穴');
		expect(pocketName('pocket-bonus-left')).toBe('増玉穴');
		expect(pocketName('tulip-center')).toBe('チューリップ');
	});

	test('中穴 +1球', () => {
		expect(formatCaptureLine(event(), new Date(2026, 0, 2, 12, 0, 1))).toBe(
			'12:00:01 1 あお #12 中穴 +1球'
		);
	});

	test('当たり! +2球（色名と #番号 は必ず併記する）', () => {
		expect(
			formatCaptureLine(
				event({ pocketId: 'pocket-mid-1', payout: 2, hot: true }),
				new Date(2026, 0, 2, 12, 0, 3)
			)
		).toBe('12:00:03 1 あお #12 当たり! +2球');
	});

	test('底穴 0球（点は出さない）', () => {
		expect(
			formatCaptureLine(
				event({ pocketId: 'pocket-bottom-2', payout: 0 }),
				new Date(2026, 0, 2, 12, 0, 5)
			)
		).toBe('12:00:05 1 あお #12 底穴 0球');
	});
});
