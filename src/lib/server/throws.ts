/**
 * 投球の中継。`/phone` から受け取った投球を、SSE で購読している `/screen` に配る。
 *
 * 投球は電話が生成した `throwId`（UUID）で冪等にする（§5.5）。同じ ID の再送は
 * 新しい玉を出さず、受付済みの記録をそのまま返す。
 * 画面が 10 秒以内に `spawned` を返さない投球は失効として扱い、電話からの問い合わせに
 * `expired` を返す（玉数の返却は #15）。
 *
 * 保存はプロセスのメモリだけ（§9.2 の「保留は短い Map」）。再起動で消えてよい。
 */

export type ThrowStatus = 'accepted' | 'spawned' | 'expired';

export type Throw = {
	/** 電話が生成した投球 ID（UUID）。 */
	id: string;
	/** 0..1 の強さ。 */
	power: number;
	/** プレイヤーの色の番号（0..5）。`player.ts` の `identityFor` が決める。 */
	owner: number;
	/** 投げたプレイヤーの ID（#15。払い出しを Cookie の玉数へ戻すのに使う）。 */
	playerId?: string;
	/** 色の番号（`owner` と同じ値。電話と画面で同じ名前を使う）。 */
	color?: number;
	/** 玉に描く番号（1..99）。 */
	number?: number;
	/** 受付時刻（epoch ms）。 */
	at: number;
};

export type ThrowRecord = Throw & { status: ThrowStatus; spawnedAt: number | null };

export type ThrowListener = (event: Throw) => void;

/** 画面が `spawned` を返すまでの猶予（§5.5 の 10 秒）。 */
export const THROW_TIMEOUT_MS = 10_000;

/** 保持する投球の数（古いものから捨てる）。 */
const MAX_RECORDS = 200;

/**
 * 投球の記録を保持する時間。失効の判定（10 秒）と払い出しの対応付けが済んだら十分。
 * 無制限に溜めないための上限（§9.2 の「短い Map」）。
 */
export const RECORD_RETENTION_MS = 60_000;

/** 色の数（§4.5 の6色）。 */
export const OWNER_COLORS = 6;

const listeners = new Set<ThrowListener>();
const records = new Map<string, ThrowRecord>();

/**
 * 画面が最後に生きていると知らせた時刻（ハートビート）。
 * SSE の購読が残ったままブラウザのタブが閉じても、ハートビートが止まれば切断と分かる。
 */
let lastScreenHeartbeatAt = 0;

/**
 * 画面のハートビートがこれ以上来なければ切断とみなす（ms）。
 * 画面は SSE の `ping`（5 秒ごと）でハートビートを返すので、2 回分の余裕を取る。
 */
export const SCREEN_TIMEOUT_MS = 12000;

/** 投球 ID から色の番号を決める（同じ ID なら常に同じ色）。 */
export function ownerFor(id: string): number {
	let hash = 2166136261;
	for (let i = 0; i < id.length; i++) {
		hash ^= id.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0) % OWNER_COLORS;
}

/** 購読する。戻り値は購読解除の関数。 */
export function subscribeToThrows(listener: ThrowListener): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** 投球を受け付けて購読者に配る。同じ ID の再送は配らない（冪等）。 */
export function publishThrow(input: {
	id: string;
	power: number;
	/** 同じ ID で強さが違う再送を受け付けるか。既定は拒否（§realtime.md）。 */
	allowPowerChange?: boolean;
	/** 投げたプレイヤーの ID（#15）。 */
	playerId?: string;
	/** 色の番号。省略すると投球 ID から決める（#13 までの動き）。 */
	owner?: number;
	/** 玉に描く番号。 */
	number?: number;
	/** 受付時刻（epoch ms）。省略すると現在時刻。テストで時刻を固定するために使う。 */
	at?: number;
}): { event: Throw; duplicate: boolean } {
	const now = input.at ?? Date.now();
	const existing = records.get(input.id);

	if (existing) {
		if (!input.allowPowerChange && Math.abs(existing.power - input.power) > 1e-6) {
			throw new Error('同じ投球 ID で強さが違います');
		}
		return { duplicate: true, event: toThrow(existing) };
	}

	const owner = input.owner ?? ownerFor(input.id);
	const event: Throw = {
		id: input.id,
		power: input.power,
		owner,
		color: owner,
		at: now,
		...(input.playerId ? { playerId: input.playerId } : {}),
		...(input.number !== undefined ? { number: input.number } : {})
	};

	records.set(event.id, { ...event, status: 'accepted', spawnedAt: null });
	pruneRecords(now);

	for (const listener of listeners) {
		try {
			listener(event);
		} catch {
			// 1 つの購読者が落ちても他へ配る
		}
	}

	return { event, duplicate: false };
}

/** 画面が玉を出したことを記録する。知らない ID は false。 */
export function markSpawned(id: string): boolean {
	const record = records.get(id);
	if (!record) return false;
	// 失効のあとに遅れて届いた確認で状態を戻さない（§realtime.md）。玉は戻したまま。
	if (record.status === 'expired') return true;
	record.status = 'spawned';
	record.spawnedAt = Date.now();
	return true;
}

/** 記録を外へ出す形（内部の status は含めない）。 */
function toThrow(record: ThrowRecord): Throw {
	return {
		id: record.id,
		power: record.power,
		owner: record.owner,
		color: record.color ?? record.owner,
		at: record.at,
		...(record.playerId ? { playerId: record.playerId } : {}),
		...(record.number !== undefined ? { number: record.number } : {})
	};
}

/** 投球の記録。知らない ID は null（払い出しの宛先を調べるのに使う）。 */
export function getThrow(id: string, now = Date.now()): Throw | null {
	const record = records.get(id);
	if (!record) return null;
	if (now - record.at >= RECORD_RETENTION_MS) return null;
	return toThrow(record);
}

/**
 * 受付から 10 秒たっても `spawned` が来ていない投球を失効させる。
 * **失効は 1 回だけ返す**（記録の status を `expired` に変えるので、次の呼び出しでは返らない）。
 * 玉数の返却は呼び出し側（`ballStore` の保留）が行う。
 */
export function settleExpiredThrows(now = Date.now()): Throw[] {
	const expired: Throw[] = [];
	for (const record of records.values()) {
		if (record.status === 'accepted' && now - record.at >= THROW_TIMEOUT_MS) {
			record.status = 'expired';
			expired.push(toThrow(record));
		}
	}
	pruneRecords(now);
	return expired;
}

/**
 * 投球の今の状態。受付から 10 秒たっても `spawned` が来ていなければ失効。
 * 知らない ID は null。
 */
export function throwStatus(id: string, now = Date.now()): ThrowStatus | null {
	const record = records.get(id);
	if (!record) return null;
	if (record.status === 'accepted' && now - record.at >= THROW_TIMEOUT_MS) return 'expired';
	return record.status;
}

/** 複数の投球の状態をまとめて返す（電話のポーリング用）。 */
export function throwStatuses(ids: string[], now = Date.now()): Record<string, ThrowStatus> {
	const result: Record<string, ThrowStatus> = {};
	for (const id of ids) {
		const status = throwStatus(id, now);
		if (status) result[id] = status;
	}
	return result;
}

/**
 * 盤面（画面）が生きているか。SSE の購読があり、かつハートビートが 8 秒以内。
 * 購読だけを見ると、タブを閉じた後にサーバー側の解除が遅れたときに繋がっていると誤判定する。
 */
export function screenConnected(now = Date.now()): boolean {
	if (listeners.size === 0) return false;
	return now - lastScreenHeartbeatAt < SCREEN_TIMEOUT_MS;
}

/** 画面からのハートビートを受ける（§9.4 の 15 秒ハートビートの代わりに 3 秒で送る）。 */
export function markScreenHeartbeat(now = Date.now()): void {
	lastScreenHeartbeatAt = now;
}

export function subscriberCount(): number {
	return listeners.size;
}

/** 記録を古い順に捨てる。60 秒を超えたものも捨てる（無制限に溜めない）。 */
function pruneRecords(now = Date.now()) {
	for (const [id, record] of records) {
		if (now - record.at >= RECORD_RETENTION_MS) records.delete(id);
	}
	while (records.size > MAX_RECORDS) {
		const oldest = records.keys().next();
		if (oldest.done) break;
		records.delete(oldest.value);
	}
}

/** テスト用: 記録を空にする。 */
export function resetThrows() {
	records.clear();
	listeners.clear();
	lastScreenHeartbeatAt = 0;
}
