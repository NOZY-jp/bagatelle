import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { publishLikesDrop, likesSubscriberCount } from '../../../lib/server/likes';

/** 受け付ける全埋めの上限（1 回で抜ける玉は穴の数なので、それより十分大きい）。 */
const MAX_COUNT = 64;

/**
 * `/screen` が「全埋めで盤の下へ抜けた玉の数」を送る先。
 *
 * `/screen` は筐体だけを見せる画面なので、抜けた玉を盤の上に残さない。
 * 抜けた数だけをここへ送り、枠（`/likes`）が SSE で受け取って
 * 上から落とす。本文は `{ count, likes }`（どちらも 0 以上の整数）。
 */
export const POST: RequestHandler = async ({ request }) => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json({ ok: false, error: 'invalid json' }, { status: 400 });
	}

	const raw = (body ?? {}) as { count?: unknown; likes?: unknown };
	const count = Number(raw.count ?? 0);
	const likes = Number(raw.likes ?? count);

	if (!Number.isFinite(count) || !Number.isFinite(likes) || count < 0 || count > MAX_COUNT) {
		return json({ ok: false, error: 'invalid count' }, { status: 400 });
	}

	const event = publishLikesDrop({ count, likes });
	return json({ ok: true, id: event.id, subscribers: likesSubscriberCount() });
};
