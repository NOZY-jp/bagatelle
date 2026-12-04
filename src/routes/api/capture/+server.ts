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
	return jsonResponse({
		ok: result.ok,
		added: result.added,
		duplicate: result.duplicate
	});
};
