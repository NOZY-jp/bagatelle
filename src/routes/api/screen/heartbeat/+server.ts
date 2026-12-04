import type { RequestHandler } from './$types';
import { markScreenHeartbeat, screenConnected } from '../../../../lib/server/throws';

/**
 * 画面が「投球を受けられる状態」を知らせる（§9.4）。
 *
 * 電話は `/api/throw-status` の `screen` を見て、盤面が繋がっていなければ引く操作を止める。
 * SSE の購読だけでは、タブを閉じた後の解除が遅れたときに誤判定するので、画面は 3 秒ごとに
 * ここへ来る。8 秒来なければ切断として扱う。
 */
export const POST: RequestHandler = () => {
	markScreenHeartbeat();
	return new Response(JSON.stringify({ ok: true, screen: screenConnected() }), {
		headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
	});
};
