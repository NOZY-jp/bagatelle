/**
 * 保留の払い出し・失効の返却・直近の結果（§9.2 の「保留は短い Map」）。
 *
 * 電話の Cookie は画面（`/screen`）のリクエストでは更新できないため、捕捉の払い出しは
 * `pending[playerId]` に溜めておき、電話の `/api/me` が来たときにまとめて玉数へ足す。
 * 逆に、10 秒たっても玉が出なかった投球の返却も同じ保留に入れて、`/api/me` で戻す。
 *
 * すべてメモリだけ。サーバー再起動で数球消えるのは許容（§9.2）。**無制限には増やさない**が、
 * 成立した払い出し（保留の残高）は**時間では捨てない**。電話が 60 秒以上ポーリングしなくても、
 * 次に `/api/me` が来たときに受け取れる。捨てるのは次の 2 つだけ:
 *
 *   - 捕捉の冪等キー（同じ捕捉の再送を見分けるためだけの記録。60 秒で十分）
 *   - 保留を持つプレイヤーが上限を超えたとき（古い順＝最後に触っていない順に追い出す）
 */

/** 冪等キーの寿命（ms）。保留の残高には使わない。 */
export const IDEMPOTENCY_TTL_MS = 60_000;

/** 電話に見せる「直近の結果」の寿命（ms）。表示だけなので 60 秒で消えてよい。 */
export const RECENT_TTL_MS = 60_000;

/** 冪等キーの上限（超えたら古い順に捨てる）。 */
export const MAX_IDEMPOTENCY_KEYS = 500;

/** 結果を覚えておくプレイヤーの上限。 */
export const MAX_RECENT_PLAYERS = 200;

/** 保留を持つプレイヤーの上限（超えたら古い順に捨てる）。 */
export const MAX_PENDING_PLAYERS = 1000;

/** 電話に見せる直近の結果の数（§8.2 の 3 投）。 */
export const MAX_RECENT = 3;

export type PendingBalls = {
	/** 払い出しで増える玉。 */
	gain: number;
	/** 失効で戻る玉（使った 1 球）。 */
	refund: number;
	/** 最後に更新した時刻（epoch ms）。 */
	at: number;
};

export type RecentOutcome = {
	throwId: string;
	text: string;
	at: number;
};

const pending = new Map<string, PendingBalls>();
const idempotency = new Map<string, number>();
const recent = new Map<string, RecentOutcome[]>();

/**
 * 捕捉の再送を見分けるキー。`playerId`＋`throwId`＋`ballId`。
 * **穴 ID は入れない**: 1 つの玉は 1 回しか払い出さない。同じ玉を別の穴で送り直しても加算しない。
 */
export function captureKey(playerId: string, throwId: string, ballId: number): string {
	return `capture|${playerId}|${throwId}|${ballId}`;
}

/** 失効の返却を見分けるキー。同じ投球で 2 回戻さない。 */
export function refundKey(playerId: string, throwId: string): string {
	return `refund|${playerId}|${throwId}`;
}

/** 同じキーを既に見たか。初めてなら記録して false を返す（冪等）。 */
function seen(key: string, now: number): boolean {
	pruneIdempotency(now);
	const at = idempotency.get(key);
	remember(key, now);
	return at !== undefined;
}

/** キーを記録する（古いものから捨てる）。 */
function remember(key: string, now: number): void {
	idempotency.delete(key);
	idempotency.set(key, now);
	pruneIdempotency(now);
}

function pruneIdempotency(now: number): void {
	for (const [key, at] of idempotency) {
		if (idempotency.size <= MAX_IDEMPOTENCY_KEYS && now - at < IDEMPOTENCY_TTL_MS) continue;
		idempotency.delete(key);
	}
}

/**
 * 捕捉の払い出しを、同じ玉で 1 回だけ保留に足す（冪等）。
 * 同じ `playerId`＋`throwId`＋`ballId` の再送は、穴 ID が違っても 0 を返す。
 * 払い出しの額は最初に受理したときの `payout`（呼び出し側が穴から計算した値）で決まる。
 */
export function addPendingPayoutOnce(
	playerId: string,
	throwId: string,
	ballId: number,
	payout: number,
	now = Date.now()
): { added: number; duplicate: boolean } {
	if (payout <= 0) return { added: 0, duplicate: false };
	if (seen(captureKey(playerId, throwId, ballId), now)) {
		return { added: 0, duplicate: true };
	}
	addPending(playerId, { gain: payout, refund: 0 }, now);
	return { added: payout, duplicate: false };
}

/** 失効の返却を保留に足す。同じ投球の返却は 1 回だけ。 */
export function addPendingRefund(playerId: string, throwId: string, now = Date.now()): boolean {
	if (seen(refundKey(playerId, throwId), now)) return false;
	addPending(playerId, { gain: 0, refund: 1 }, now);
	return true;
}

function addPending(
	playerId: string,
	delta: { gain: number; refund: number },
	now: number
): void {
	const current = pending.get(playerId);
	const entry = current ?? { gain: 0, refund: 0, at: now };
	// 挿入順を「最後に触った順」に更新する（上限を超えたとき古い順に追い出す）。
	pending.delete(playerId);
	pending.set(playerId, {
		gain: entry.gain + delta.gain,
		refund: entry.refund + delta.refund,
		at: now
	});
	evictOldestPending();
}

/**
 * 保留の残高は時間で捨てない。上限を超えたときだけ、最後に触っていないプレイヤーから追い出す。
 * 追い出しはサーバー再起動と同じ扱い（その払い出しは失われる。§9.2 で許容）。
 */
function evictOldestPending(): void {
	while (pending.size > MAX_PENDING_PLAYERS) {
		const oldest = pending.keys().next();
		if (oldest.done) break;
		pending.delete(oldest.value);
	}
}

/** 保留を取り出して 0 に戻す（`/api/me` と投球の受付で呼ぶ）。 */
export function takePending(
	playerId: string,
	now = Date.now()
): { gain: number; refund: number } {
	void now;
	const entry = pending.get(playerId);
	pending.delete(playerId);
	return { gain: entry?.gain ?? 0, refund: entry?.refund ?? 0 };
}

/** 直近の結果を記録する。同じ投球は 1 件にまとめ、新しい順に 3 件まで持つ。 */
export function recordOutcome(
	playerId: string,
	throwId: string,
	text: string,
	now = Date.now()
): void {
	const list = (recent.get(playerId) ?? []).filter((entry) => entry.throwId !== throwId);
	recent.set(playerId, [{ throwId, text, at: now }, ...list].slice(0, MAX_RECENT));
	pruneRecent(now);
}

function pruneRecent(now: number): void {
	for (const [playerId, list] of recent) {
		if (recent.size > MAX_RECENT_PLAYERS) {
			recent.delete(playerId);
			continue;
		}
		const fresh = list.filter((entry) => now - entry.at < RECENT_TTL_MS).slice(0, MAX_RECENT);
		if (fresh.length === 0) recent.delete(playerId);
		else if (fresh.length !== list.length) recent.set(playerId, fresh);
	}
}

/** 直近の結果（新しい順）。 */
export function recentFor(playerId: string, now = Date.now()): RecentOutcome[] {
	pruneRecent(now);
	return (recent.get(playerId) ?? []).map((entry) => ({ ...entry }));
}

/** テスト用: 全部空にする。 */
export function resetBallStore(): void {
	pending.clear();
	idempotency.clear();
	recent.clear();
}
