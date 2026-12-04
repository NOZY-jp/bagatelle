import type { RequestHandler } from './$types';
import { resetPlayer } from '../../../lib/server/game';
import { jsonResponse } from '../../../lib/server/json';

/**
 * 補充（§9.2 の 8）。玉数が 0 のときだけ 10 球に戻す。0 でなければ何もしない。
 *
 *   POST /api/reset  →  {ok, reset, balls}
 *
 * 玉数が残っているうちに呼ばれても増やさない（補充で無限に遊べないようにする）。
 */
export const POST: RequestHandler = ({ cookies }) => {
	const result = resetPlayer(cookies);
	return jsonResponse(result);
};
