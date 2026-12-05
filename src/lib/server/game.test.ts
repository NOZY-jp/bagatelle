import { beforeEach, describe, expect, test } from 'bun:test';
import { createTestJar, type TestJar } from './testJar';
import { loadPlayer, PLAYER_COOKIE, STARTING_BALLS } from './player';
import {
	acceptCapture,
	payoutForPocket,
	pollPlayer,
	requestThrow,
	resetGame,
	resetPlayer,
	withPlayer
} from './game';
import { markSpawned, resetThrows, subscribeToThrows, THROW_TIMEOUT_MS, type Throw } from './throws';

const T0 = 1_760_000_000_000;
const at = (offsetMs: number) => T0 + offsetMs;

function newThrowId(seed: number): string {
	return `00000000-0000-4000-8000-${String(seed).padStart(12, '0')}`;
}

let jar: TestJar;

beforeEach(() => {
	jar = createTestJar();
	resetGame();
	resetThrows();
});

describe('投球と玉数（§9.2）', () => {
	test('初回 10 球から 1 減り、Cookie に残る', () => {
		const result = requestThrow(jar, { throwId: newThrowId(1), power: 0.5 }, at(0));

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.balls).toBe(9);
		expect(pollPlayer(jar, at(0)).balls).toBe(9);
	});

	test('投球イベントに playerId・色・番号・投球 ID が乗る（画面が誰の玉か分かる）', () => {
		const events: Throw[] = [];
		subscribeToThrows((event) => events.push(event));

		const result = requestThrow(jar, { throwId: newThrowId(2), power: 0.7 }, at(0));
		expect(result.ok).toBe(true);

		const me = pollPlayer(jar, at(0));
		expect(events.length).toBe(1);
		expect(events[0].id).toBe(newThrowId(2));
		expect(events[0].playerId).toBe(me.id);
		expect(events[0].color).toBe(me.color);
		expect(events[0].number).toBe(me.number);
		expect(events[0].owner).toBe(me.color);
	});

	test('同じ throwId の再送は二重に減らさない', () => {
		const first = requestThrow(jar, { throwId: newThrowId(3), power: 0.5 }, at(0));
		const second = requestThrow(jar, { throwId: newThrowId(3), power: 0.5 }, at(500));

		expect(first.ok && first.duplicate).toBe(false);
		expect(second.ok && second.duplicate).toBe(true);
		if (!first.ok || !second.ok) return;
		expect(second.balls).toBe(first.balls);
		expect(second.balls).toBe(9);
	});

	test('玉が 0 なら受け付けず「玉がありません」を返す', () => {
		// 10 球すべて投げる
		for (let i = 0; i < STARTING_BALLS; i++) {
			const result = requestThrow(jar, { throwId: newThrowId(100 + i), power: 0.5 }, at(i));
			expect(result.ok).toBe(true);
		}

		const rejected = requestThrow(jar, { throwId: newThrowId(200), power: 0.5 }, at(20));
		expect(rejected.ok).toBe(false);
		if (rejected.ok) return;
		expect(rejected.code).toBe('no-balls');
		expect(rejected.balls).toBe(0);
		expect(pollPlayer(jar, at(20)).balls).toBe(0);
	});

	test('投球 ID・パワーが不正なら玉数を減らさない', () => {
		for (const bad of [
			{ throwId: '', power: 0.5 },
			{ throwId: 'x', power: 0.5 },
			{ throwId: newThrowId(4), power: Number.NaN },
			{ throwId: newThrowId(4), power: Number.POSITIVE_INFINITY }
		]) {
			const result = requestThrow(jar, bad, at(0));
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.code).toBe('invalid');
		}
		expect(pollPlayer(jar, at(0)).balls).toBe(10);
	});
});

describe('10 秒の失効で 1 球戻る（§5.5・§9.2）', () => {
	test('画面が spawned を返さない投球は 1 球戻り、二重には戻らない', () => {
		requestThrow(jar, { throwId: newThrowId(5), power: 0.5 }, at(0));
		expect(pollPlayer(jar, at(1000)).balls).toBe(9);

		// 10 秒経過で失効 → 1 球戻る
		expect(pollPlayer(jar, at(THROW_TIMEOUT_MS + 1)).balls).toBe(10);
		// 何度ポーリングしても戻り続けない
		expect(pollPlayer(jar, at(THROW_TIMEOUT_MS + 2000)).balls).toBe(10);
		expect(pollPlayer(jar, at(THROW_TIMEOUT_MS + 4000)).balls).toBe(10);
	});

	test('画面が spawned を返した投球は失効しない（玉は戻らない）', () => {
		const result = requestThrow(jar, { throwId: newThrowId(6), power: 0.5 }, at(0));
		expect(result.ok).toBe(true);
		expect(markSpawned(newThrowId(6))).toBe(true);

		expect(pollPlayer(jar, at(THROW_TIMEOUT_MS * 3)).balls).toBe(9);
	});

	test('失効のあとに spawned が遅れて届いても玉は戻したまま', () => {
		requestThrow(jar, { throwId: newThrowId(7), power: 0.5 }, at(0));
		expect(pollPlayer(jar, at(THROW_TIMEOUT_MS + 1)).balls).toBe(10);

		expect(markSpawned(newThrowId(7))).toBe(true);
		expect(pollPlayer(jar, at(THROW_TIMEOUT_MS + 3000)).balls).toBe(10);
	});

	test('60 秒たった投球の履歴は捨てる（失効の判定回数が増えない）', () => {
		requestThrow(jar, { throwId: newThrowId(8), power: 0.5 }, at(0));
		expect(pollPlayer(jar, at(THROW_TIMEOUT_MS + 1)).balls).toBe(10);
		// 履歴が消えても、もう 1 球戻ることはない
		expect(pollPlayer(jar, at(61_000)).balls).toBe(10);
	});
});

describe('捕捉と払い出し（§9.3）', () => {
	test('捕捉は pending に溜まり、/api/me で 1 回だけ玉数に足される', () => {
		const result = requestThrow(jar, { throwId: newThrowId(20), power: 0.5 }, at(0));
		expect(result.ok).toBe(true);

		const capture = acceptCapture(
			{ throwId: newThrowId(20), ballId: 1, pocketId: 'pocket-mid-1', hot: false },
			at(2000)
		);
		expect(capture.ok).toBe(true);
		expect(capture.added).toBe(1);

		expect(pollPlayer(jar, at(3000)).balls).toBe(10); // 10 - 1 + 1
		// 足したあとは pending が 0 に戻るので、二重に足されない
		expect(pollPlayer(jar, at(4000)).balls).toBe(10);
	});

	test('同じ玉を別の穴 ID で送り直しても加算しない（冪等キーは穴を含まない）', () => {
		requestThrow(jar, { throwId: newThrowId(25), power: 0.5 }, at(0));
		const throwId = newThrowId(25);

		const first = acceptCapture({ throwId, ballId: 1, pocketId: 'pocket-mid-1', hot: false }, at(1000));
		const second = acceptCapture(
			{ throwId, ballId: 1, pocketId: 'pocket-bonus-left', hot: false },
			at(1100)
		);
		const third = acceptCapture({ throwId, ballId: 1, pocketId: 'pocket-bonus-right', hot: false }, at(1200));

		expect(first.added).toBe(1);
		expect(second.added).toBe(0);
		expect(second.duplicate).toBe(true);
		expect(third.added).toBe(0);
		// 投球1個から払い出されるのは 1 球だけ（10 - 1 + 1）
		expect(pollPlayer(jar, at(2000)).balls).toBe(10);
	});

	test('同じ捕捉の再送は加算しない（冪等）', () => {
		requestThrow(jar, { throwId: newThrowId(21), power: 0.5 }, at(0));
		const input = {
			throwId: newThrowId(21),
			ballId: 7,
			pocketId: 'pocket-bonus-left',
			hot: false
		} as const;

		expect(acceptCapture(input, at(2000)).added).toBe(2);
		const again = acceptCapture(input, at(2100));
		expect(again.ok).toBe(true);
		expect(again.duplicate).toBe(true);
		expect(again.added).toBe(0);

		// 同時に 2 件来たように見えても 1 回だけ
		expect(pollPlayer(jar, at(3000)).balls).toBe(11);
	});

	test('払い出しはサーバーが穴から決める（画面の自己申告は使わない）', () => {
		requestThrow(jar, { throwId: newThrowId(22), power: 0.5 }, at(0));
		const capture = acceptCapture(
			{
				throwId: newThrowId(22),
				ballId: 3,
				pocketId: 'pocket-bonus-right',
				// 画面が 99 と言っても信じない
				payout: 99,
				hot: false
			},
			at(2000)
		);

		expect(capture.added).toBe(2);
		expect(pollPlayer(jar, at(3000)).balls).toBe(11);
	});

	test('当たり穴は中穴だけで +2、それ以外は基礎額のまま（知らない穴は null）', () => {
		expect(payoutForPocket('pocket-mid-1', false)).toBe(1);
		expect(payoutForPocket('pocket-mid-1', true)).toBe(2);
		expect(payoutForPocket('pocket-bonus-left', false)).toBe(2);
		// hot が付いても中穴以外は基礎額（上限は「基礎 + 1」かつ HOT_PAYOUT まで）
		expect(payoutForPocket('pocket-bonus-left', true)).toBe(2);
		expect(payoutForPocket('pocket-bottom-center', true)).toBe(1);
		expect(payoutForPocket('pocket-bottom-1', true)).toBe(0);
		expect(payoutForPocket('tulip-center', true)).toBe(3);
		expect(payoutForPocket('pocket-does-not-exist', false)).toBeNull();
	});

	test('0球の捕捉も記録する（底穴→中穴の順に同じ玉を送っても増えない）', () => {
		requestThrow(jar, { throwId: newThrowId(30), power: 0.5 }, at(0));
		const throwId = newThrowId(30);

		const bottom = acceptCapture({ throwId, ballId: 4, pocketId: 'pocket-bottom-1', hot: false }, at(1000));
		const mid = acceptCapture({ throwId, ballId: 4, pocketId: 'pocket-mid-1', hot: true }, at(1100));

		expect(bottom.ok).toBe(true);
		expect(bottom.added).toBe(0);
		expect(bottom.duplicate).toBe(false);
		expect(mid.ok).toBe(true);
		expect(mid.added).toBe(0);
		expect(mid.duplicate).toBe(true);
		// 0球で受理した玉は、あとから中穴として送り直しても玉にならない
		expect(pollPlayer(jar, at(2000)).balls).toBe(9);
	});

	test('中穴→底穴の順でも払い出しは 1 球だけ', () => {
		requestThrow(jar, { throwId: newThrowId(31), power: 0.5 }, at(0));
		const throwId = newThrowId(31);

		expect(acceptCapture({ throwId, ballId: 5, pocketId: 'pocket-mid-1', hot: false }, at(1000)).added).toBe(1);
		const second = acceptCapture({ throwId, ballId: 5, pocketId: 'pocket-bottom-1', hot: false }, at(1100));
		expect(second.added).toBe(0);
		expect(second.duplicate).toBe(true);
		expect(pollPlayer(jar, at(2000)).balls).toBe(10);
	});

	test('同じ投球に別の玉 ID を送ると拒否する（1 投球 1 玉）', () => {
		requestThrow(jar, { throwId: newThrowId(32), power: 0.5 }, at(0));
		const throwId = newThrowId(32);

		expect(acceptCapture({ throwId, ballId: 10, pocketId: 'pocket-mid-1', hot: false }, at(1000)).added).toBe(1);
		const other = acceptCapture({ throwId, ballId: 11, pocketId: 'pocket-mid-1', hot: false }, at(1100));

		expect(other.ok).toBe(false);
		expect(other.code).toBe('ball-mismatch');
		expect(other.added).toBe(0);
		expect(pollPlayer(jar, at(2000)).balls).toBe(10);
	});

	test('知らない穴は受け付けない（玉を増やさない）', () => {
		requestThrow(jar, { throwId: newThrowId(33), power: 0.5 }, at(0));
		const capture = acceptCapture(
			{ throwId: newThrowId(33), ballId: 20, pocketId: 'pocket-does-not-exist', hot: true },
			at(1000)
		);

		expect(capture.ok).toBe(false);
		expect(capture.code).toBe('unknown-pocket');
		expect(capture.added).toBe(0);
		expect(pollPlayer(jar, at(2000)).balls).toBe(9);
	});

	test('中穴以外に hot を付けても基礎額のまま（増玉穴 +2・底穴 0）', () => {
		requestThrow(jar, { throwId: newThrowId(34), power: 0.5 }, at(0));
		requestThrow(jar, { throwId: newThrowId(35), power: 0.5 }, at(1));

		expect(
			acceptCapture({ throwId: newThrowId(34), ballId: 30, pocketId: 'pocket-bonus-left', hot: true }, at(1000))
				.added
		).toBe(2);
		expect(
			acceptCapture({ throwId: newThrowId(35), ballId: 31, pocketId: 'pocket-bottom-2', hot: true }, at(1000))
				.added
		).toBe(0);
		// 8 - 0 + 2
		expect(pollPlayer(jar, at(2000)).balls).toBe(10);
	});

	test('投球の記録が無い捕捉は加算しない（pending を汚さない）', () => {
		const capture = acceptCapture(
			{ throwId: newThrowId(23), ballId: 1, pocketId: 'pocket-mid-1', hot: false },
			at(0)
		);
		expect(capture.ok).toBe(false);
		expect(capture.code).toBe('unknown-throw');
		expect(capture.added).toBe(0);
		expect(pollPlayer(jar, at(1000)).balls).toBe(10);
	});

	test('保留の払い出しは時間で消えない（60 秒放置しても /api/me で受け取れる）', () => {
		requestThrow(jar, { throwId: newThrowId(24), power: 0.5 }, at(0));
		markSpawned(newThrowId(24));
		acceptCapture(
			{ throwId: newThrowId(24), ballId: 2, pocketId: 'pocket-mid-1', hot: false },
			at(1000)
		);

		// 電話が 61 秒ポーリングしなくても、成立した払い出しは残る（設計 §9.2 の受取まで保持）。
		expect(pollPlayer(jar, at(61_000)).balls).toBe(10);
		// もっと放置しても同じ。
		expect(pollPlayer(jar, at(600_000)).balls).toBe(10);
		// 受け取ったあとは 0 に戻る（二重に増えない）。
		expect(pollPlayer(jar, at(601_000)).balls).toBe(10);
	});
});

describe('並行リクエスト（§9.2 の read-modify-write）', () => {
	test('並行した /api/me と /api/throw で玉数が消えない（同じ古い Cookie から始めても 9）', async () => {
		// 9 球 + 保留 +1 の状態を作る。
		const thrown = requestThrow(jar, { throwId: newThrowId(900), power: 0.5 }, at(0));
		expect(thrown.ok && thrown.balls).toBe(9);
		markSpawned(newThrowId(900));
		acceptCapture(
			{ throwId: newThrowId(900), ballId: 1, pocketId: 'pocket-mid-1', hot: false },
			at(1000)
		);

		// 同じ（古い）Cookie を持つ 2 つのリクエスト。電話の 1 秒ポーリングと投球はこの形で並ぶ。
		const stale = jar.read(PLAYER_COOKIE);
		expect(stale).toContain(':9');
		const jarMe = createTestJar({ [PLAYER_COOKIE]: stale ?? '' });
		const jarThrow = createTestJar({ [PLAYER_COOKIE]: stale ?? '' });

		const [me, next] = await Promise.all([
			withPlayer(jarMe, () => pollPlayer(jarMe, at(2000))),
			withPlayer(jarThrow, () =>
				requestThrow(jarThrow, { throwId: newThrowId(901), power: 0.5 }, at(2000))
			)
		]);

		expect(me.balls).toBeGreaterThanOrEqual(8);
		expect(next.ok).toBe(true);
		// 保留 +1 と投球 -1 が両方効いて、最後は必ず 9（10 - 1 + 1 - 1）。
		expect(pollPlayer(jarMe, at(3000)).balls).toBe(9);
		expect(pollPlayer(jarThrow, at(3000)).balls).toBe(9);
	});

	test('同じ投球 ID の並行再送でも二重に減らない', async () => {
		const throwId = newThrowId(910);
		const jarA = createTestJar();
		const base = loadPlayer(jarA);
		const cookie = jarA.read(PLAYER_COOKIE) ?? '';
		void base;

		const jarB = createTestJar({ [PLAYER_COOKIE]: cookie });
		const [a, b] = await Promise.all([
			withPlayer(jarA, () => requestThrow(jarA, { throwId, power: 0.5 }, at(0))),
			withPlayer(jarB, () => requestThrow(jarB, { throwId, power: 0.5 }, at(0)))
		]);

		expect(a.ok && b.ok).toBe(true);
		expect(pollPlayer(jarA, at(1000)).balls).toBe(9);
	});
});

describe('補充（§9.2 の 8）', () => {
	test('玉数が 0 のときだけ 10 球に戻す', () => {
		const full = resetPlayer(jar, at(0));
		expect(full.ok).toBe(true);
		expect(full.reset).toBe(false);
		expect(full.balls).toBe(10);

		for (let i = 0; i < STARTING_BALLS; i++) {
			requestThrow(jar, { throwId: newThrowId(300 + i), power: 0.5 }, at(i));
		}
		expect(pollPlayer(jar, at(20)).balls).toBe(0);

		const refilled = resetPlayer(jar, at(30));
		expect(refilled.reset).toBe(true);
		expect(refilled.balls).toBe(10);
		expect(pollPlayer(jar, at(30)).balls).toBe(10);
	});

	test('補充のあとにもう一度 0 にできる（何度でも遊べる）', () => {
		for (let i = 0; i < STARTING_BALLS; i++) {
			requestThrow(jar, { throwId: newThrowId(400 + i), power: 0.5 }, at(i));
		}
		expect(resetPlayer(jar, at(50)).balls).toBe(10);
		for (let i = 0; i < STARTING_BALLS; i++) {
			expect(requestThrow(jar, { throwId: newThrowId(500 + i), power: 0.5 }, at(100 + i)).ok).toBe(
				true
			);
		}
		expect(pollPlayer(jar, at(200)).balls).toBe(0);
	});
});

describe('直近の結果（§8.2）', () => {
	test('捕捉の結果を新しい順に 3 件まで返し、同じ投球は 1 件にまとめる', () => {
		for (let i = 0; i < 3; i++) {
			requestThrow(jar, { throwId: newThrowId(600 + i), power: 0.5 }, at(i));
		}
		acceptCapture(
			{ throwId: newThrowId(600), ballId: 1, pocketId: 'pocket-mid-1', hot: false },
			at(10)
		);
		acceptCapture(
			{ throwId: newThrowId(601), ballId: 2, pocketId: 'pocket-bonus-left', hot: false },
			at(11)
		);
		acceptCapture(
			{ throwId: newThrowId(602), ballId: 3, pocketId: 'pocket-bottom-2', hot: false },
			at(12)
		);

		const recent = pollPlayer(jar, at(20)).recent;
		expect(recent.length).toBe(3);
		expect(recent.map((entry) => entry.text)).toEqual(['0球', '+2球', '+1球']);
	});

	test('失効した投球は結果に「失効」として残る', () => {
		requestThrow(jar, { throwId: newThrowId(700), power: 0.5 }, at(0));
		const me = pollPlayer(jar, at(THROW_TIMEOUT_MS + 1));

		expect(me.recent[0].throwId).toBe(newThrowId(700));
		expect(me.recent[0].text).toBe('失効');
	});
});

describe('Cookie と玉数の整合', () => {
	test('ポーリングのたびに Cookie の値が最新の玉数になる', () => {
		requestThrow(jar, { throwId: newThrowId(800), power: 0.5 }, at(0));
		pollPlayer(jar, at(1000));
		expect(jar.read(PLAYER_COOKIE)).toContain(':9');
	});

	test('Cookie を消しても 10 球から始められる（別の ID になる）', () => {
		const first = loadPlayer(jar);
		const freshJar = createTestJar();
		const second = loadPlayer(freshJar);

		expect(second.balls).toBe(10);
		expect(second.id).not.toBe(first.id);
	});
});

describe('参加と識別（§6.1・§6.3）', () => {
	test('電話の色と番号は投球をまたいで変わらない', () => {
		const first = pollPlayer(jar, at(0));

		expect(first.color).toBeGreaterThanOrEqual(0);
		expect(first.color).toBeLessThan(6);
		expect(first.number).toBeGreaterThanOrEqual(1);
		expect(first.number).toBeLessThanOrEqual(99);

		requestThrow(jar, { throwId: newThrowId(900), power: 0.5 }, at(1000));
		const second = pollPlayer(jar, at(2000));

		expect(second.id).toBe(first.id);
		expect(second.color).toBe(first.color);
		expect(second.number).toBe(first.number);
	});

	test('同じ穴に同時に入った 2 球は、それぞれの持ち主に払い出される', () => {
		const jarA = createTestJar();
		const jarB = createTestJar();

		const throwA = requestThrow(jarA, { throwId: newThrowId(910), power: 0.5 }, at(0));
		const throwB = requestThrow(jarB, { throwId: newThrowId(911), power: 0.5 }, at(0));
		expect(throwA.ok).toBe(true);
		expect(throwB.ok).toBe(true);

		// 同じフレームで同じ中穴（当たり穴ではない）に入った 2 球。
		const capA = acceptCapture(
			{ throwId: newThrowId(910), ballId: 1, pocketId: 'pocket-mid-2', hot: false },
			at(1000)
		);
		const capB = acceptCapture(
			{ throwId: newThrowId(911), ballId: 2, pocketId: 'pocket-mid-2', hot: false },
			at(1000)
		);

		expect(capA.added).toBe(1);
		expect(capB.added).toBe(1);

		// 10 - 1 + 1 が両方に入る（片方にまとめて入らない）。
		expect(pollPlayer(jarA, at(2000)).balls).toBe(10);
		expect(pollPlayer(jarB, at(2000)).balls).toBe(10);
		// 払い出しは自分の持ち主だけに 1 回ずつ。
		expect(pollPlayer(jarA, at(3000)).balls).toBe(10);
		expect(pollPlayer(jarB, at(3000)).balls).toBe(10);
	});

	test('別々のプレイヤーの玉数・番号は互いに影響しない', () => {
		const jarA = createTestJar();
		const jarB = createTestJar();

		requestThrow(jarA, { throwId: newThrowId(920), power: 0.5 }, at(0));
		requestThrow(jarA, { throwId: newThrowId(921), power: 0.5 }, at(1));
		pollPlayer(jarB, at(2));

		const a = pollPlayer(jarA, at(10));
		const b = pollPlayer(jarB, at(10));

		expect(a.balls).toBe(8);
		expect(b.balls).toBe(10);
		expect(a.id).not.toBe(b.id);
	});
});
