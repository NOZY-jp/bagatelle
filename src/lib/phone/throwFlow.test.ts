import { describe, expect, test } from 'bun:test';
import { applyThrowStatuses } from './throwFlow';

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
