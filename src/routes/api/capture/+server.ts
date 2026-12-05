import type { RequestHandler } from './$types';
import { acceptCaptureExclusive } from '../../../lib/server/game';
import { jsonResponse } from '../../../lib/server/json';

/**
 * 画面が捕捉（穴に入った玉）を知らせる（§9.2 の 4・§9.3）。
 *
 *   POST /api/capture  {playerId, throwId, ballId, pocketId, payout, hot}
 *
 * 払い出しはサーバーが `pocketId` と当たり穴かどうかから決める（画面の `payout` は使わない）。
 * 宛先のプレイヤーはサーバーが持つ投球の記録から引く。同じ捕捉の再送は加算しない。
 * 玉数はここでは返さない（電話が `/api/me` で受け取る）。
 *
 * **信頼境界**: 呼ぶのは会場の画面（信頼できる 1 台）だけ。電話は投球しか送らない。
 * 当たり穴の状態は画面のタイマーが正本（設計 §3.3）なので `hot` は画面の申告を信頼する。
 * サーバーは形だけを検証する（投球記録・1 投球 1 玉・盤面の穴）。
 *
 *   200: 受理（`added` は加算した玉数、`duplicate` は再送）
 *   400: 本文が不正・知らない穴
 *   409: 投球の記録が無い・別の玉 ID
 */
export const POST: RequestHandler = async ({ request }) => {
	let body: Record<string, unknown>;
	try {
		body = (await request.json()) as Record<string, unknown>;
	} catch {
		return jsonResponse({ ok: false, error: 'JSON が不正です' }, 400);
	}

	// 宛先プレイヤー単位で直列化する（同じ玉の再送が二重に加算されないように）。
	const result = await acceptCaptureExclusive(body);
	const status = result.ok
		? 200
		: result.code === 'unknown-pocket' || result.code === 'invalid'
			? 400
			: 409;

	return jsonResponse(
		{
			ok: result.ok,
			added: result.added,
			duplicate: result.duplicate,
			...(result.code ? { code: result.code } : {})
		},
		status
	);
};
