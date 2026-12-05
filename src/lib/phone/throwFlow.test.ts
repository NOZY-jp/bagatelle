import { describe, expect, test } from 'bun:test';
import { applyThrowStatuses, createThrowId, formatUuid } from './throwFlow';

describe('投球状態の遷移（電話）', () => {
	test('受付中は保留に残し、主表示は変えない', () => {
		const update = applyThrowStatuses(['a'], { a: 'accepted' });
		expect(update.remaining).toEqual(['a']);
		expect(update.events).toEqual([]);
		expect(update.main).toBe('none');
	});

	test('spawned は成功。保留から外れる', () => {
		const update = applyThrowStatuses(['a'], { a: 'spawned' });
		expect(update.remaining).toEqual([]);
		expect(update.events).toEqual([{ id: 'a', result: 'spawned' }]);
		expect(update.main).toBe('success');
	});

	test('expired は失効。主表示は失敗になり、成功に上書きされない', () => {
		const update = applyThrowStatuses(['a'], { a: 'expired' });
		expect(update.remaining).toEqual([]);
		expect(update.events).toEqual([{ id: 'a', result: 'expired' }]);
		expect(update.main).toBe('expired');
		// 「失効したのに主表示が成功」という矛盾を作らない（QA 指摘 #2）。
		expect(update.main).not.toBe('success');
	});

	test('同じ応答に成功と失効が混ざったら失敗を優先する', () => {
		const update = applyThrowStatuses(['a', 'b'], { a: 'spawned', b: 'expired' });
		expect(update.events).toEqual([
			{ id: 'a', result: 'spawned' },
			{ id: 'b', result: 'expired' }
		]);
		expect(update.main).toBe('expired');
	});

	test('知らない ID と応答に無い ID は保留のまま', () => {
		const update = applyThrowStatuses(['a', 'b'], { a: 'spawned', unknown: 'expired' } as never);
		expect(update.remaining).toEqual(['b']);
		expect(update.events).toEqual([{ id: 'a', result: 'spawned' }]);
		expect(update.main).toBe('success');
	});

	test('連続するポーリングで、失効の後に成功へ戻らない', () => {
		// 1 回目で失効、2 回目は別の投球が成功。主表示は 2 回目で「成功」に変わるが、
		// 失効した投球が結果欄に残り、その回の主表示が失効だったことを取り違えない。
		const first = applyThrowStatuses(['a', 'b'], { a: 'expired' });
		expect(first.main).toBe('expired');
		expect(first.remaining).toEqual(['b']);

		const second = applyThrowStatuses(first.remaining, { b: 'spawned' });
		expect(second.main).toBe('success');
		expect(second.events).toEqual([{ id: 'b', result: 'spawned' }]);

		// 2 回目の応答に a: expired が再び現れても、保留に無いので状態を戻さない。
		const third = applyThrowStatuses(second.remaining, { a: 'expired' });
		expect(third.main).toBe('none');
		expect(third.remaining).toEqual([]);
	});

	test('保留が空なら何も起きない', () => {
		const update = applyThrowStatuses([], { a: 'expired' });
		expect(update.remaining).toEqual([]);
		expect(update.events).toEqual([]);
		expect(update.main).toBe('none');
	});

	test('順序を保つ（古い投球から処理する）', () => {
		const update = applyThrowStatuses(['old', 'new'], { new: 'spawned' });
		expect(update.events).toEqual([{ id: 'new', result: 'spawned' }]);
		expect(update.remaining).toEqual(['old']);
	});
});

describe('投球 ID（§5.5 の冪等キー）', () => {
	const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

	test('16 バイトから UUID v4 の形を作る', () => {
		const bytes = Uint8Array.from(Array.from({ length: 16 }, (_, i) => i * 16));
		const id = formatUuid(bytes);
		expect(id).toMatch(UUID);
		expect(id).toHaveLength(36);
		expect(id.slice(0, 8)).toBe('00102030');
	});

	test('crypto.randomUUID が無い http の会場でも投球 ID を作れる（落ちない）', () => {
		const fake = { getRandomValues: (array: Uint8Array) => array.fill(0xab) as Uint8Array };
		const id = createThrowId(fake);
		expect(id).toMatch(UUID);
		expect(createThrowId(fake)).toMatch(UUID);
	});

	test('crypto.randomUUID があればそれを使う（サーバーの検証と同じ形）', () => {
		const fixed = '8f1a2c3d-4b5e-4f60-8a71-2c3d4e5f6071';
		expect(createThrowId({ randomUUID: () => fixed })).toBe(fixed);
	});
});
