import { beforeEach, describe, expect, test } from 'bun:test';
import {
	addBalls,
	assignIdentity,
	baseIdentityFor,
	COOKIE_MAX_AGE_SECONDS,
	identityFor,
	loadPlayer,
	parsePlayerCookie,
	PLAYER_COOKIE,
	playerView,
	resetIdentities,
	savePlayer,
	serializePlayerCookie,
	spendBall,
	STARTING_BALLS
} from './player';
import { createTestJar } from './testJar';

let jar: ReturnType<typeof createTestJar>;

beforeEach(() => {
	jar = createTestJar();
	resetIdentities();
});

describe('player Cookie（§9.2）', () => {
	test('初回は 10 球で、HttpOnly・SameSite=Lax・Path=/・30 日で発行する', () => {
		const player = loadPlayer(jar);

		expect(player.balls).toBe(STARTING_BALLS);
		expect(STARTING_BALLS).toBe(10);
		expect(player.id).toMatch(/^[0-9a-f-]{36}$/);

		expect(jar.writes.length).toBe(1);
		const write = jar.writes[0];
		expect(write.name).toBe(PLAYER_COOKIE);
		expect(write.options.httpOnly).toBe(true);
		expect(write.options.sameSite).toBe('lax');
		expect(write.options.path).toBe('/');
		expect(write.options.maxAge).toBe(30 * 24 * 60 * 60);
		expect(COOKIE_MAX_AGE_SECONDS).toBe(30 * 24 * 60 * 60);
	});

	test('2 回目は同じ ID と同じ玉数を読み、Cookie を書き直さない', () => {
		const first = loadPlayer(jar);
		const second = loadPlayer(jar);

		expect(second).toEqual(first);
		expect(jar.writes.length).toBe(1);
	});

	test('保存した玉数は次のリクエストで読み戻せる（再読み込み・スリープ復帰）', () => {
		const player = loadPlayer(jar);
		savePlayer(jar, { ...player, balls: 3 });

		expect(loadPlayer(jar).balls).toBe(3);
		expect(loadPlayer(jar).id).toBe(player.id);
	});

	test('壊れた値・個人情報らしい値は読み捨てて、新しい ID で 10 球を発行する', () => {
		for (const broken of ['', 'abc', 'no-balls', 'id:abc', 'id:-1', 'id:1.5']) {
			const local = createTestJar({ [PLAYER_COOKIE]: broken });
			const player = loadPlayer(local);
			expect(player.balls).toBe(10);
			expect(player.id).toMatch(/^[0-9a-f-]{36}$/);
		}
	});

	test('値は ID と玉数だけで、往復しても変わらない（個人情報を持たない）', () => {
		const player = loadPlayer(jar);
		const raw = jar.writes[0].value;

		expect(raw).toBe(serializePlayerCookie(player));
		expect(parsePlayerCookie(raw)).toEqual(player);
		expect(Object.keys(player).sort()).toEqual(['balls', 'id']);
	});

	test('玉数は整数で、マイナスにならない', () => {
		const player = { id: 'a'.repeat(36), balls: 1 };

		expect(spendBall(player).balls).toBe(0);
		expect(spendBall({ ...player, balls: 0 }).balls).toBe(0);
		expect(addBalls(player, -5).balls).toBe(0);
		expect(addBalls({ ...player, balls: 2 }, 2.7).balls).toBe(4);
	});
});

describe('色と番号（§6.1。導出は 1 か所）', () => {
	test('色は 0..5、番号は 1..99 に収まり、同じ ID なら変わらない', () => {
		for (const id of [
			'8f1a2c3d-4b5e-4f60-8a71-2c3d4e5f6071',
			'00000000-0000-4000-8000-000000000000',
			'ffffffff-ffff-4fff-8fff-ffffffffffff'
		]) {
			const identity = identityFor(id);
			expect(identity).toEqual(identityFor(id));
			expect(identity.color).toBeGreaterThanOrEqual(0);
			expect(identity.color).toBeLessThan(6);
			expect(identity.number).toBeGreaterThanOrEqual(1);
			expect(identity.number).toBeLessThanOrEqual(99);
		}
	});

	test('番号は ID の末尾 2 桁（16 進）から決まる', () => {
		expect(identityFor('8f1a2c3d-4b5e-4f60-8a71-2c3d4e5f6071').number).toBe(1 + (0x71 % 99));
		expect(identityFor('8f1a2c3d-4b5e-4f60-8a71-2c3d4e5f6005').number).toBe(6);
	});

	test('電話に返す形は id・色・番号・玉数だけ', () => {
		const player = { id: 'b'.repeat(36), balls: 7 };
		expect(playerView(player)).toEqual({
			id: player.id,
			color: identityFor(player.id).color,
			number: identityFor(player.id).number,
			balls: 7
		});
	});

	test('色は 6 色を巡回する（0..5 に散らし、6 色を超えたら繰り返す）', () => {
		const colors = new Set<number>();
		for (let i = 0; i < 60; i++) {
			const identity = identityFor(`player-${i}-0000-4000-8000-0000000000aa`);
			colors.add(identity.color);
			expect(identity.number).toBeGreaterThanOrEqual(1);
			expect(identity.number).toBeLessThanOrEqual(99);
		}
		expect(colors.size).toBe(6);
	});

	test('番号が衝突したらサーバーが末尾を 1 つずらし、同じ ID は同じ番号のまま', () => {
		// 末尾 2 桁 0c / 6f / d2 は 1 + (tail % 99) が同じ 13 になる（意図的に衝突させる）。
		const ids = [
			'10000000-0000-4000-8000-00000000000c',
			'20000000-0000-4000-8000-00000000006f',
			'30000000-0000-4000-8000-0000000000d2',
			'40000000-0000-4000-8000-000000000011',
			'50000000-0000-4000-8000-000000000022',
			'60000000-0000-4000-8000-000000000033',
			'70000000-0000-4000-8000-000000000044',
			'80000000-0000-4000-8000-000000000055',
			'90000000-0000-4000-8000-000000000066',
			'a0000000-0000-4000-8000-000000000077'
		];

		// 前提: 基準の導出だけでは衝突する（ずらしが効いていることを確かめられる）。
		expect(new Set(ids.map((id) => identityFor(id).number)).size).toBeLessThan(ids.length);

		const assigned = ids.map((id) => assignIdentity(id));
		expect(new Set(assigned.map((identity) => identity.number)).size).toBe(ids.length);
		// 色は 6 色のまま（繰り返してよい）。番号で区別できる。
		expect(assigned.every((identity) => identity.color >= 0 && identity.color < 6)).toBe(true);

		// 同じ ID は何度呼んでも同じ色・番号（参加のたびに変わらない）。
		expect(ids.map((id) => assignIdentity(id))).toEqual(assigned);
		expect(assignIdentity(ids[0])).toEqual(baseIdentityFor(ids[0]));
	});
});
