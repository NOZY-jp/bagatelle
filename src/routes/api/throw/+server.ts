import type { RequestHandler } from './$types';
import { jsonResponse } from '../../../lib/server/json';
import { requestThrow, withPlayer } from '../../../lib/server/game';

/**
 * 電話の投球（§9.2）。玉数を 1 減らして Cookie を更新し、SSE で画面へ配る。
 *
 *   POST /api/throw  {throwId, power}
 *
 * 同じ `throwId` の再送は玉数を減らさずに今の玉数を返す（§5.5 の冪等）。
 * 玉数が 0 のときは受け付けず 409 で「玉がありません」を返す（§3.1）。
 */
export const POST: RequestHandler = async ({ request, cookies }) => {
	let body: { throwId?: unknown; power?: unknown };
	try {
		body = (await request.json()) as { throwId?: unknown; power?: unknown };
	} catch {
		return jsonResponse({ ok: false, error: 'JSON が不正です' }, 400);
	}

	// 同じプレイヤーの `/api/me` と交差しないよう、Cookie の読み書きを直列化する。
	const result = await withPlayer(cookies, () =>
		requestThrow(cookies, {
			throwId: typeof body.throwId === 'string' ? body.throwId : '',
			power: Number(body.power)
		})
	);

	if (!result.ok) {
		if (result.code === 'no-balls') {
			return jsonResponse({ ok: false, error: '玉がありません', balls: 0 }, 409);
		}
		return jsonResponse({ ok: false, error: '投球 ID か強さが不正です', balls: result.balls }, 400);
	}

	return jsonResponse({
		ok: true,
		throwId: result.throwId,
		playerId: result.playerId,
		balls: result.balls,
		color: result.color,
		number: result.number,
		duplicate: result.duplicate
	});
};
