import type { RequestHandler } from './$types';
import { screenConnected, throwStatuses } from '../../../lib/server/throws';

/**
 * 電話が自分の投球の状態を確かめる（§5.5・§8.3）。
 *
 *   GET /api/throw-status?ids=<throwId>,<throwId>
 *
 * 返すもの:
 *   screen: 盤面（画面）が SSE で繋がっているか。false なら投球しても玉は出ない。
 *   throws: throwId → accepted | spawned | expired
 *
 * 失効は読むときに判定する（受付から 10 秒たっても spawned が来ていない）。
 */
export const GET: RequestHandler = ({ url }) => {
	const ids = (url.searchParams.get('ids') ?? '')
		.split(',')
		.map((id) => id.trim())
		.filter((id) => id.length > 0)
		.slice(-20);

	return new Response(
		JSON.stringify({
			screen: screenConnected(),
			throws: throwStatuses(ids)
		}),
		{
			headers: {
				'content-type': 'application/json',
				'cache-control': 'no-store'
			}
		}
	);
};
