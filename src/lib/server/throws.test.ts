import { beforeEach, describe, expect, test } from 'bun:test';
import {
	markScreenHeartbeat,
	markSpawned,
	ownerFor,
	publishThrow,
	resetThrows,
	screenConnected,
	SCREEN_TIMEOUT_MS,
	subscribeToThrows,
	throwStatus,
	throwStatuses,
	THROW_TIMEOUT_MS,
	type Throw
} from './throws';

const THROW_ID = '8f1a2c3d-4b5e-4f60-8a71-2c3d4e5f6071';

beforeEach(() => {
	resetThrows();
});

describe('投球の受付（§5.5 の冪等）', () => {
	test('同じ投球 ID の再送は配らない（玉が二重に出ない）', () => {
		const received: Throw[] = [];
		subscribeToThrows((event) => received.push(event));

		const first = publishThrow({ id: THROW_ID, power: 0.4 });
		const second = publishThrow({ id: THROW_ID, power: 0.4 });

		expect(first.duplicate).toBe(false);
		expect(second.duplicate).toBe(true);
		expect(second.event.id).toBe(first.event.id);
		expect(received.length).toBe(1);
	});

	test('同じ ID で強さが違う再送は拒否する', () => {
		publishThrow({ id: THROW_ID, power: 0.4 });
		expect(() => publishThrow({ id: THROW_ID, power: 0.9 })).toThrow();
	});

	test('色の番号は ID から決まり、同じ ID なら変わらない', () => {
		expect(ownerFor(THROW_ID)).toBe(ownerFor(THROW_ID));
		expect(ownerFor(THROW_ID)).toBeGreaterThanOrEqual(0);
		expect(ownerFor(THROW_ID)).toBeLessThan(6);
	});

	test('受付直後は accepted', () => {
		const { event } = publishThrow({ id: THROW_ID, power: 0.5 });
		expect(throwStatus(event.id)).toBe('accepted');
	});
});

describe('10 秒の失効（§5.5）', () => {
	test('画面が spawned を返せば spawned になり、失効しない', () => {
		const { event } = publishThrow({ id: THROW_ID, power: 0.5 });
		expect(markSpawned(event.id)).toBe(true);
		expect(throwStatus(event.id)).toBe('spawned');
		expect(throwStatus(event.id, event.at + THROW_TIMEOUT_MS * 3)).toBe('spawned');
	});

	test('10 秒たっても spawned が来なければ expired', () => {
		const { event } = publishThrow({ id: THROW_ID, power: 0.5 });
		expect(throwStatus(event.id, event.at + THROW_TIMEOUT_MS - 1)).toBe('accepted');
		expect(throwStatus(event.id, event.at + THROW_TIMEOUT_MS)).toBe('expired');
	});

	test('知らない投球 ID は null（勝手に失効を返さない）', () => {
		expect(throwStatus('unknown-id')).toBeNull();
		expect(markSpawned('unknown-id')).toBe(false);
		const statuses = throwStatuses(['unknown-id', THROW_ID]);
		expect(statuses['unknown-id']).toBeUndefined();
	});

	test('複数の投球の状態をまとめて返す', () => {
		const a = publishThrow({ id: 'aaaaaaaa-1111-2222-3333-444444444444', power: 0.2 });
		const b = publishThrow({ id: 'bbbbbbbb-1111-2222-3333-444444444444', power: 0.8 });
		markSpawned(a.event.id);

		const statuses = throwStatuses([a.event.id, b.event.id], b.event.at + THROW_TIMEOUT_MS);
		expect(statuses[a.event.id]).toBe('spawned');
		expect(statuses[b.event.id]).toBe('expired');
	});
});

describe('画面の接続状態（§9.4）', () => {
	test('購読とハートビートの両方がそろって初めて「盤面が繋がっている」', () => {
		expect(screenConnected()).toBe(false);
		const unsubscribe = subscribeToThrows(() => {});
		// 購読だけでは繋がっていると判定しない（タブを閉じた後の解除遅れ対策）。
		expect(screenConnected()).toBe(false);

		const now = 1_000_000;
		markScreenHeartbeat(now);
		expect(screenConnected(now)).toBe(true);
		// 8 秒を過ぎたハートビートは切断とみなす。
		expect(screenConnected(now + SCREEN_TIMEOUT_MS - 1)).toBe(true);
		expect(screenConnected(now + SCREEN_TIMEOUT_MS)).toBe(false);

		unsubscribe();
		expect(screenConnected(now)).toBe(false);
	});
});
