import type { RequestHandler } from './$types';
import { pollPlayer } from '../../../lib/server/game';
import { jsonResponse } from '../../../lib/server/json';

/**
 * 電話の状態（§9.2 の 6）。1 秒ごとに呼ばれる。
 *
 *   GET /api/me  →  {id, color, number, balls, recent[]}
 *
 * 保留の払い出しと失効の返却を Cookie の玉数に足し、Cookie を更新してから返す。
 * `recent` は直近 3 投の結果（新しい順）。
 */
export const GET: RequestHandler = ({ cookies }) => {
	const state = pollPlayer(cookies);
	return jsonResponse(state);
};
