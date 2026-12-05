/**
 * 投球の中継。`/phone` から受け取った投球を、SSE で購読している `/screen` に配る。
 * 初期版はメモリ上だけで扱う（プロセス再起動で消える）。
 */

export type Throw = {
	id: number;
	sessionId?: string;
	variant?: number;
	/** 0..1 の強さ。 */
	power: number;
	/** 0 = 真上、正の値で左向き（ラジアン）。 */
	angle: number;
	/** 0..1 のぶれ幅。0 なら一定、1 で角度 ±14°・強さ ±15%。 */
	randomness: number;
	/** 受付時刻（epoch ms）。 */
	at: number;
};

export type ThrowListener = (event: Throw) => void;

const listeners = new Set<ThrowListener>();
let nextId = 1;

/** 購読する。戻り値は購読解除の関数。 */
export function subscribeToThrows(listener: ThrowListener): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** 投球を受け付けて購読者に配る。 */
export function publishThrow(input: { power: number; angle: number; randomness: number; sessionId?: string; variant?: number }): Throw {
	const event: Throw = {
		id: nextId++,
		sessionId: input.sessionId,
		variant: input.variant,
		power: input.power,
		angle: input.angle,
		randomness: input.randomness,
		at: Date.now()
	};

	for (const listener of listeners) {
		try {
			listener(event);
		} catch {
			// 1 つの購読者が落ちても他へ配る
		}
	}

	return event;
}

export function subscriberCount(): number {
	return listeners.size;
}
