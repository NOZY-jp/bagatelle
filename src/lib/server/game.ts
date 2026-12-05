/**
 * 玉数の流れ（§9.2）のサーバー側。ルートハンドラはここだけを呼ぶ。
 *
 *   投球: 玉数を 1 減らして Cookie を更新し、SSE で画面へ配る。
 *   失効: 10 秒たっても `spawned` が来ない投球は 1 球戻す（保留に入れて `/api/me` で反映）。
 *   捕捉: 穴の払い出しを `pending[playerId]` に足す。
 *   ポーリング: 保留を Cookie の玉数に足し、色・番号・直近 3 投を返す。
 *   補充: 玉数が 0 のときだけ 10 球に戻す。
 *
 * 時刻は引数で受け取る（テストで 10 秒の失効と 60 秒の TTL を通すため）。
 */
import { BOARD, HOT_POCKET_ORDER } from '../board/data';
import { HOT_PAYOUT, payoutSpeech } from '../board/payout';
import {
	addPendingPayoutOnce,
	addPendingRefund,
	claimBallForThrow,
	recentFor,
	recordOutcome,
	resetBallStore,
	takePending,
	type RecentOutcome
} from './ballStore';
import {
	addBalls,
	assignIdentity,
	loadPlayer,
	playerView,
	resetIdentities,
	savePlayer,
	spendBall,
	STARTING_BALLS,
	type Player,
	type PlayerCookieJar,
	type PlayerView
} from './player';
import { currentBalls, commitBalls, resetBalances } from './balances';
import { parsePlayerCookie, PLAYER_COOKIE } from './player';
import { runExclusive } from './playerQueue';
import { getThrow, publishThrow, settleExpiredThrows } from './throws';

/** 投球 ID の形（UUID 相当。長さと文字だけを見る）。 */
export const THROW_ID_PATTERN = /^[a-zA-Z0-9-]{8,64}$/;

export type ThrowInput = { throwId: string; power: number };

export type ThrowOutcome =
	| {
			ok: true;
			playerId: string;
			throwId: string;
			balls: number;
			color: number;
			number: number;
			/** 再送で届いた同じ投球。玉は減らしていない。 */
			duplicate: boolean;
	  }
	| { ok: false; code: 'invalid' | 'no-balls'; balls: number };

export type PlayerState = PlayerView & { recent: RecentOutcome[] };

export type ResetOutcome = { ok: true; reset: boolean; balls: number };

export type CaptureInput = {
	/** 画面が投球イベントで受け取ったプレイヤー ID（記録と照合するだけ）。 */
	playerId?: unknown;
	throwId?: unknown;
	ballId?: unknown;
	pocketId?: unknown;
	/** サーバーは穴から払い出しを決める（§9.3）。画面の値は使わない。 */
	payout?: unknown;
	hot?: unknown;
};

/** 捕捉を受け付けなかった理由（`/api/capture` のステータスに使う）。 */
export type CaptureCode = 'invalid' | 'unknown-throw' | 'unknown-pocket' | 'ball-mismatch';

export type CaptureOutcome = {
	ok: boolean;
	added: number;
	duplicate: boolean;
	playerId: string | null;
	/** 受け付けなかったときの理由。 */
	code?: CaptureCode;
};

/**
 * 穴 ID と「当たり穴か」から払い出しを決める（§3.2・§9.3）。知らない穴は `null`。
 *
 * **当たり穴の状態（どの穴が 6 秒間 +2 か）は画面のタイマーが正本**で、サーバーは持たない
 * （設計 §3.3）。サーバーは `hot` を信頼したうえで、穴の種類による**上限だけ**を掛ける:
 * 当たり穴になれるのは中穴（`HOT_POCKET_ORDER`）だけで、額は「その穴の基礎 + 1」を上限にする
 * （中穴の +1 → +2）。底穴・増玉穴・チューリップに `hot: true` が付いても基礎額のまま。
 */
export function payoutForPocket(pocketId: string, hot: boolean): number | null {
	const element = BOARD.elements.find(
		(candidate) =>
			candidate.id === pocketId && (candidate.kind === 'pocket' || candidate.kind === 'tulip')
	);
	if (!element) return null;

	const base = Math.max(0, Math.trunc(element.payout ?? 0));
	if (!hot) return base;
	if (!HOT_POCKET_ORDER.includes(element.id)) return base;

	return Math.min(HOT_PAYOUT, base + 1);
}

/**
 * いまのプレイヤー。玉数はプロセス内の正本（`balances.ts`）を読み、表に無ければ Cookie から戻す。
 * Cookie は再起動をまたぐ控えで、稼働中は古い Cookie の値で上書きしない。
 */
function currentPlayer(jar: PlayerCookieJar): Player {
	const cookiePlayer = loadPlayer(jar);
	return { id: cookiePlayer.id, balls: currentBalls(cookiePlayer.id, cookiePlayer.balls) };
}

/** 玉数を確定する（正本と Cookie の両方）。 */
function commitPlayer(jar: PlayerCookieJar, player: Player): Player {
	const balls = commitBalls(player.id, player.balls);
	return savePlayer(jar, { id: player.id, balls });
}

/** 玉数の保留（払い出し・失効の返却）を玉数へ反映したプレイヤーを返す。 */
function syncPlayer(jar: PlayerCookieJar, now: number): Player {
	const player = currentPlayer(jar);

	// 画面が玉を出さなかった投球を失効させ、返却を保留へ入れる（同じ投球で 1 回だけ）。
	for (const expired of settleExpiredThrows(now)) {
		if (!expired.playerId) continue;
		if (addPendingRefund(expired.playerId, expired.id, now)) {
			recordOutcome(expired.playerId, expired.id, '失効', now);
		}
	}

	const pending = takePending(player.id, now);
	if (pending.gain === 0 && pending.refund === 0) return player;

	return commitPlayer(jar, addBalls(player, pending.gain + pending.refund));
}

/**
 * 投球を受け付ける。玉数が 1 以上なら 1 減らし、SSE で画面へ配る。
 * 同じ `throwId` の再送は玉数を減らさない。玉数 0 は受け付けない。
 */
export function requestThrow(
	jar: PlayerCookieJar,
	input: ThrowInput,
	now = Date.now()
): ThrowOutcome {
	const throwId = typeof input.throwId === 'string' ? input.throwId.trim() : '';
	const power = Number(input.power);

	// 失効の返却と保留の払い出しを先に玉数へ反映してから判定する。
	const player = syncPlayer(jar, now);

	if (!THROW_ID_PATTERN.test(throwId) || !Number.isFinite(power)) {
		return { ok: false, code: 'invalid', balls: player.balls };
	}

	// 色と番号は ID から決める 1 か所（番号の衝突はサーバーがずらす §6.3）。
	const identity = assignIdentity(player.id);

	// 同じ投球の再送（電話のリトライ）。玉は減らさず、今の玉数を返す。
	if (getThrow(throwId, now)) {
		return {
			ok: true,
			playerId: player.id,
			throwId,
			balls: player.balls,
			color: identity.color,
			number: identity.number,
			duplicate: true
		};
	}

	if (player.balls < 1) {
		return { ok: false, code: 'no-balls', balls: 0 };
	}

	const spent = commitPlayer(jar, spendBall(player));

	publishThrow({
		id: throwId,
		power: Math.min(Math.max(power, 0), 1),
		playerId: spent.id,
		owner: identity.color,
		number: identity.number,
		at: now
	});

	return {
		ok: true,
		playerId: spent.id,
		throwId,
		balls: spent.balls,
		color: identity.color,
		number: identity.number,
		duplicate: false
	};
}

/** 電話のポーリング（`/api/me`）。保留を玉数に足して返す。 */
export function pollPlayer(jar: PlayerCookieJar, now = Date.now()): PlayerState {
	const player = syncPlayer(jar, now);
	return { ...playerView(player, assignIdentity(player.id)), recent: recentFor(player.id, now) };
}

/** 補充（`/api/reset`）。玉数が 0 のときだけ 10 球に戻す。 */
export function resetPlayer(jar: PlayerCookieJar, now = Date.now()): ResetOutcome {
	const player = syncPlayer(jar, now);
	if (player.balls > 0) return { ok: true, reset: false, balls: player.balls };

	const refilled = commitPlayer(jar, { id: player.id, balls: STARTING_BALLS });
	return { ok: true, reset: true, balls: refilled.balls };
}

/**
 * 捕捉（払い出し）。投球 ID からプレイヤーを引き、穴の払い出しを保留に足す。
 *
 * 宛先はサーバーが持つ投球の記録だけで決める（本文の `playerId` は使わない）。
 * 検証するのは形だけ:
 *   - `throwId` が受付済みの投球（記録が 60 秒以内）であること。無ければ 409。
 *   - `ballId` がその投球の玉であること（1 投球 1 玉。別の `ballId` は 409）。
 *   - `pocketId` が盤面の穴であること。知らない穴は 400。
 *
 * **信頼境界**: `/api/capture` は会場の画面（信頼できる 1 台）だけが呼ぶ。電話は投球だけを送る。
 * 当たり穴の状態（`hot`）は画面のタイマーが正本（§3.3）なので、`hot` は画面の申告を信頼する。
 * サーバー側では「中穴だけが当たり穴になれる」上限で抑える。将来サーバー権威にするときは、
 * `hot` の状態をサーバーへ移し、ここで照合する。
 */
export function acceptCapture(input: CaptureInput, now = Date.now()): CaptureOutcome {
	const throwId = typeof input.throwId === 'string' ? input.throwId.trim() : '';
	const pocketId = typeof input.pocketId === 'string' ? input.pocketId.trim() : '';
	const ballId = Number(input.ballId);

	const id = Math.trunc(ballId);

	if (!THROW_ID_PATTERN.test(throwId) || !pocketId || !Number.isFinite(ballId) || id < 0) {
		return { ok: false, added: 0, duplicate: false, playerId: null, code: 'invalid' };
	}

	const record = getThrow(throwId, now);
	if (!record?.playerId) {
		// 投球の記録が無い（60 秒より前の投球）。宛先が決まらないので加算しない。
		return { ok: false, added: 0, duplicate: false, playerId: null, code: 'unknown-throw' };
	}

	const payout = payoutForPocket(pocketId, input.hot === true);
	if (payout === null) {
		return { ok: false, added: 0, duplicate: false, playerId: record.playerId, code: 'unknown-pocket' };
	}

	// 1 投球 1 玉。同じ投球に別の玉 ID が来たら、その玉は払い出し済みとして扱う。
	if (claimBallForThrow(record.playerId, throwId, id, now) === 'mismatch') {
		return { ok: false, added: 0, duplicate: true, playerId: record.playerId, code: 'ball-mismatch' };
	}

	const applied = addPendingPayoutOnce(record.playerId, throwId, id, payout, now);

	if (applied.added > 0) recordOutcome(record.playerId, throwId, `+${payoutSpeech(applied.added)}`, now);
	else if (!applied.duplicate) recordOutcome(record.playerId, throwId, payoutSpeech(0), now);

	return {
		ok: true,
		added: applied.added,
		duplicate: applied.duplicate,
		playerId: record.playerId
	};
}

/**
 * Cookie を読み書きする API を、プレイヤー単位で直列化して実行する。
 *
 * 電話は 1 秒ごとの `GET /api/me` と投球の `POST /api/throw` を並行に送る。同じプレイヤーの
 * 処理が交差すると保留の消費と Cookie の書き込みが入れ替わるため、`/api/me`・`/api/throw`・
 * `/api/reset`・`/api/capture` をここに通す。Cookie がまだ無い（初回）ときは直列化する相手が
 * いないのでそのまま実行する。
 */
export async function withPlayer<T>(
	jar: PlayerCookieJar,
	run: () => T | Promise<T>
): Promise<T> {
	const id = parsePlayerCookie(jar.get(PLAYER_COOKIE))?.id;
	if (!id) return run();
	return runExclusive(id, run);
}

/** 捕捉を、宛先プレイヤー単位で直列化して受理する（`/api/capture` 用）。 */
export async function acceptCaptureExclusive(
	input: CaptureInput,
	now = Date.now()
): Promise<CaptureOutcome> {
	const throwId = typeof input.throwId === 'string' ? input.throwId.trim() : '';
	const playerId = THROW_ID_PATTERN.test(throwId) ? getThrow(throwId, now)?.playerId : undefined;
	if (!playerId) return acceptCapture(input, now);
	return runExclusive(playerId, () => acceptCapture(input, now));
}

/** テスト用: 保留・履歴・玉数の正本をすべて空にする。 */
export function resetGame(): void {
	resetBallStore();
	resetBalances();
	resetIdentities();
}
