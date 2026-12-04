/**
 * プレイヤー単位の直列化（プロセス内）。
 *
 * 同じプレイヤーの Cookie 読み書き・保留の消費・払い出しの加算を、リクエストの到着順に
 * 1 つずつ実行する。`GET /api/me`（1 秒ごと）と `POST /api/throw` は電話から並行に届くので、
 * 交差しないようにする。
 *
 * ロックは Promise の鎖。前の処理が終わるまで次は待つ。鎖が空になったら表から消す。
 */
const tails = new Map<string, Promise<void>>();

export async function runExclusive<T>(key: string, task: () => T | Promise<T>): Promise<T> {
	const previous = tails.get(key) ?? Promise.resolve();

	let release = () => {};
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});

	const tail = previous.then(() => gate);
	tails.set(key, tail);

	// 前の処理が失敗しても待つ（失敗は呼び出し元へ返し、鎖は止めない）。
	await previous.catch(() => {});

	try {
		return await task();
	} finally {
		release();
		if (tails.get(key) === tail) tails.delete(key);
	}
}

/** テスト用: 待ち行列を空にする（処理中のものを止めない）。 */
export function resetPlayerQueue(): void {
	tails.clear();
}
