import { describe, expect, test } from 'bun:test';
import { PLAYER_COLORS, playerColor } from './colors';
import {
	ballNumberText,
	colorLabel,
	countParticipants,
	identityLabel,
	ownerKey,
	phoneIdentityLine,
	resolveIdentity
} from './identity';

describe('色の並び（§4.5・§6.1）', () => {
	test('6 色で、赤と緑を使わない（色覚多様性）', () => {
		expect(PLAYER_COLORS).toHaveLength(6);
		expect(PLAYER_COLORS.map((color) => color.name)).toEqual([
			'あお',
			'だいだい',
			'きいろ',
			'むらさき',
			'みずいろ',
			'ももいろ'
		]);

		for (const color of PLAYER_COLORS) {
			expect(color.hex).toMatch(/^#[0-9a-f]{6}$/);
			expect(['あか', 'みどり']).not.toContain(color.name);
		}
	});

	test('色も hex も重複しない', () => {
		expect(new Set(PLAYER_COLORS.map((color) => color.name)).size).toBe(6);
		expect(new Set(PLAYER_COLORS.map((color) => color.hex)).size).toBe(6);
	});

	test('番号 → 色は 6 色を巡回する（範囲外は丸める）', () => {
		expect(playerColor(0).name).toBe('あお');
		expect(playerColor(5).name).toBe('ももいろ');
		expect(playerColor(6)).toEqual(playerColor(0));
		expect(playerColor(-1)).toEqual(playerColor(1));
		expect(playerColor(Number.NaN)).toEqual(playerColor(0));
	});
});

describe('参加者の表記（§6.1・§6.2）', () => {
	test('色名の前に色の番号（1 始まり）を置く', () => {
		expect(colorLabel(0)).toBe('1 あお');
		expect(colorLabel(3)).toBe('4 むらさき');
		expect(colorLabel(6)).toBe('1 あお');
	});

	test('色名と番号を必ず併記する（色だけで意味を伝えない）', () => {
		expect(identityLabel({ color: 0, number: 12 })).toBe('1 あお #12');
		expect(identityLabel({ color: 2, number: 7 })).toBe('3 きいろ #7');
	});

	test('電話の「あなたは …」も同じ表記を使う', () => {
		expect(phoneIdentityLine({ color: 0, number: 12 })).toBe('あなたは 1 あお #12');
	});

	test('玉に描く番号は 2 桁（1 → 01）', () => {
		expect(ballNumberText(1)).toBe('01');
		expect(ballNumberText(9)).toBe('09');
		expect(ballNumberText(12)).toBe('12');
		expect(ballNumberText(99)).toBe('99');
	});
});

describe('持ち主の数え方（§6.1・§6.4）', () => {
	test('同じ色でも番号が違えば別人として数える', () => {
		const balls = [
			{ owner: 0, number: 12 },
			{ owner: 0, number: 12 },
			{ owner: 0, number: 34 },
			{ owner: 1, number: 34 }
		];
		expect(ownerKey(0, 12)).not.toBe(ownerKey(0, 34));
		expect(countParticipants(balls)).toBe(3);
	});

	test('玉が無ければ 0 人', () => {
		expect(countParticipants([])).toBe(0);
	});
});

describe('番号の衝突（§6.3）', () => {
	const base = { color: 0, number: 12 };

	test('使われていれば末尾を 1 つずらす', () => {
		expect(resolveIdentity(base, []).number).toBe(12);
		expect(resolveIdentity(base, [12]).number).toBe(13);
		expect(resolveIdentity(base, [12, 13]).number).toBe(14);
		// 色は変えない（6 色を超えたら色を繰り返し、番号で区別する）。
		expect(resolveIdentity(base, [12, 13]).color).toBe(0);
	});

	test('99 の次は 1 に戻る', () => {
		expect(resolveIdentity({ color: 1, number: 98 }, [98]).number).toBe(99);
		expect(resolveIdentity({ color: 1, number: 99 }, [99]).number).toBe(1);
		expect(resolveIdentity({ color: 1, number: 98 }, [98, 99]).number).toBe(1);
	});
});
