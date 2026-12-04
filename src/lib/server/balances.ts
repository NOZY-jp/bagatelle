/**
 * プロセス内の玉数の正本（サーバー側の控え。§9.2）。
 *
 * Cookie は「再起動をまたぐ控え」で、稼働中はここが正になる。理由:
 * 電話は 1 秒ごとの `GET /api/me` と投球の `POST /api/throw` を並行に送る。どちらも
 * リクエストの Cookie（同じ古い値）から読み書きすると、後から書いた側が先の更新を消す
 * （例: 保留 +1 を `/api/me` が玉数 10 にした直後に、投球が 9 から 1 減らして 8 を書く）。
 * ここを正にすれば、どちらが先でも結果は同じ 9 になる。
 *
 * 追い出すのは**プレイヤー数**の上限を超えたときだけ（時間では捨てない）。
 * 追い出されたプレイヤーは次に来たとき Cookie の値から戻る（Cookie は最後に書いた値を持つ）。
 * サーバー再起動でこの表は消えるが、Cookie から戻る。
 */
import { normalizeBalls } from './player';

/** 同時に玉数を持つプレイヤーの上限（超えたら最後に触っていない順に追い出す）。 */
export const MAX_BALANCED_PLAYERS = 1000;

const balances = new Map<string, number>();

/** いまの玉数。表に無ければ Cookie の値を正として取り込む。 */
export function currentBalls(id: string, cookieBalls: number): number {
	const known = balances.get(id);
	if (known !== undefined) {
		touch(id, known);
		return known;
	}

	const seeded = normalizeBalls(cookieBalls);
	touch(id, seeded);
	evictOldest();
	return seeded;
}

/** 玉数を確定する（0 以上の整数に丸める）。戻り値は確定した値。 */
export function commitBalls(id: string, balls: number): number {
	const next = normalizeBalls(balls);
	touch(id, next);
	evictOldest();
	return next;
}

function touch(id: string, balls: number): void {
	// 挿入順を「最後に触った順」に更新する。
	balances.delete(id);
	balances.set(id, balls);
}

function evictOldest(): void {
	while (balances.size > MAX_BALANCED_PLAYERS) {
		const oldest = balances.keys().next();
		if (oldest.done) break;
		balances.delete(oldest.value);
	}
}

/** テスト用: 表を空にする。 */
export function resetBalances(): void {
	balances.clear();
}
