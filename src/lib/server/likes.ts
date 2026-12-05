/**
 * 全埋めで盤の下へ抜けた玉の中継。`/screen` から受け取り、SSE で購読して
 * いる `/likes` に配る（`throws.ts` と同じ形のメモリ上の中継）。
 *
 * `/screen` は筐体だけを見せる画面なので、抜けた玉は盤の上に残さない。
 * 「何個抜けたか」だけをここへ送り、枠（`/likes`）がその数だけ玉を
 * **上から落として**物理で溜める。玉の見た目（色）は枠側で決める。
 */

export type LikesDrop = {
	/** 通し番号。`/likes` の `Last-Event-ID` の代わりに使う。 */
	id: number;
	/** 1 回の全埋めで抜けた玉の数。 */
	count: number;
	/** 全埋め 1 回ぶんのいいね！（`rules.likesPerHole × 穴の数`）。 */
	likes: number;
	/** 受け付けた時刻（epoch ms）。 */
	at: number;
};

export type LikesDropListener = (event: LikesDrop) => void;

const listeners = new Set<LikesDropListener>();
let nextId = 1;

/** 購読する。戻り値は購読解除の関数。 */
export function subscribeToLikesDrops(listener: LikesDropListener): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** 抜けた玉を受け付けて購読者に配る。 */
export function publishLikesDrop(input: { count: number; likes: number }): LikesDrop {
	const event: LikesDrop = {
		id: nextId++,
		count: Math.max(0, Math.trunc(input.count)),
		likes: Math.max(0, Math.trunc(input.likes)),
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

export function likesSubscriberCount(): number {
	return listeners.size;
}
