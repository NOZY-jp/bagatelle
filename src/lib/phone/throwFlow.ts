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
