/**
 * 電話の投球状態の遷移（純関数）。
 *
 * `/api/throw-status` の応答を、保留中の投球 ID に当てはめて「何が起きたか」と
 * 「主表示に出す結果」を決める。失敗（失効）が 1 つでもあれば、主表示は失敗にする。
 * 同じポーリングに成功と失効が混ざったときに、成功で上書きしないため。
 */

export type ThrowState = 'accepted' | 'spawned' | 'expired';

/** 主表示に出す結果。expired は success より優先する（失敗を成功で上書きしない）。 */
export type ThrowMainResult = 'success' | 'expired' | 'none';

export type ThrowEvent = { id: string; result: 'spawned' | 'expired' };

export type ThrowFlowUpdate = {
	/** まだ結果が出ていない投球（順序は保つ）。 */
	remaining: string[];
	/** 今回確定した投球（古い順）。 */
	events: ThrowEvent[];
	main: ThrowMainResult;
};

/**
 * 保留中の投球に、サーバーの状態を当てはめる。
 *
 * - `accepted`: まだ結果待ち。保留に残す。
 * - `spawned`: 盤面に玉が出た。
 * - `expired`: 10 秒以内に `spawned` が来なかった（失効）。
 * - 知らない ID・応答に無い ID は無視する。
 */
export function applyThrowStatuses(
	pending: string[],
	statuses: Record<string, ThrowState>
): ThrowFlowUpdate {
	const remaining: string[] = [];
	const events: ThrowEvent[] = [];

	for (const id of pending) {
		const state = statuses[id];
		if (state === 'spawned') events.push({ id, result: 'spawned' });
		else if (state === 'expired') events.push({ id, result: 'expired' });
		else remaining.push(id);
	}

	const main: ThrowMainResult = events.some((event) => event.result === 'expired')
		? 'expired'
		: events.some((event) => event.result === 'spawned')
			? 'success'
			: 'none';

	return { remaining, events, main };
}

/** 乱数の口（ブラウザの `crypto`。テストでは偽物を渡す）。 */
export type ThrowIdCrypto = {
	randomUUID?: () => string;
	getRandomValues?: (array: Uint8Array) => Uint8Array;
};

/**
 * 16 バイトから UUID v4 の文字列を作る（`xxxxxxxx-xxxx-4xxx-[89ab]xxx-xxxxxxxxxxxx`）。
 * `crypto.randomUUID` が無い環境（HTTPS でない会場の http）でも投球 ID を作るため。
 */
export function formatUuid(bytes: Uint8Array): string {
	const hex = Array.from(bytes)
		.map((byte) => byte.toString(16).padStart(2, '0'))
		.join('')
		.padEnd(32, '0');
	const variant = ((Number.parseInt(hex[16] ?? '0', 16) & 0x3) | 0x8).toString(16);
	const v4 = `${hex.slice(0, 12)}4${hex.slice(13, 16)}${variant}${hex.slice(17, 32)}`;
	return `${v4.slice(0, 8)}-${v4.slice(8, 12)}-${v4.slice(12, 16)}-${v4.slice(16, 20)}-${v4.slice(20, 32)}`;
}

/**
 * 投球 ID（§5.5 の冪等キー）を作る。
 *
 * `crypto.randomUUID` は**安全なコンテキスト（HTTPS か localhost）でしか無い**。
 * 会場は HTTPS 前提だが（#19）、http の LAN や検証中でも投球を止めないよう
 * `crypto.getRandomValues` から組み立てる道を残す（投球 ID は推測困難である必要はなく、重ならなければよい）。
 */
export function createThrowId(source: ThrowIdCrypto | undefined = globalThis.crypto): string {
	if (source && typeof source.randomUUID === 'function') return source.randomUUID();

	const bytes = new Uint8Array(16);
	if (source && typeof source.getRandomValues === 'function') {
		source.getRandomValues(bytes);
	} else {
		for (let index = 0; index < bytes.length; index++) bytes[index] = Math.floor(Math.random() * 256);
	}
	return formatUuid(bytes);
}
