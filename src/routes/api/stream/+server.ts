import type { RequestHandler } from './$types';
import { subscribeToThrows, type Throw } from '../../../lib/server/throws';

/**
 * ハートビートの間隔。画面はこの `ping` を受けたら `/api/screen/heartbeat` を叩く。
 * 画面を裏のタブに置いてもタイマーが絞られないよう、画面の生存確認はこのイベントで行う。
 */
const HEARTBEAT_MS = 5000;

/**
 * `/screen` が購読する SSE。投球が来たら `event: throw` で 1 件ずつ流す。
 * 15 秒ごとにコメント行を送って、途中のプロキシに切られないようにする。
 *
 * 投球イベントの `id` は電話が生成した投球 ID（UUID）。画面はこれを `spawned` で返す。
 * 購読中はサーバーが「盤面が繋がっている」と判断し、電話にその状態を返す。
 */
export const GET: RequestHandler = ({ request }) => {
	const encoder = new TextEncoder();
	let cleanup = () => {};

	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			const write = (chunk: string) => {
				controller.enqueue(encoder.encode(chunk));
			};

			write(': connected\n\n');

			const unsubscribe = subscribeToThrows((event: Throw) => {
				write(`event: throw\ndata: ${JSON.stringify(event)}\n\n`);
			});

			const heartbeat = setInterval(() => {
				try {
					write('event: ping\ndata: {}\n\n');
				} catch {
					// 切断済み
				}
			}, HEARTBEAT_MS);

			const abort = () => cleanup();

			request.signal.addEventListener('abort', abort);

			cleanup = () => {
				clearInterval(heartbeat);
				request.signal.removeEventListener('abort', abort);
				unsubscribe();
				try {
					controller.close();
				} catch {
					// すでに閉じている
				}
			};
		},
		cancel() {
			cleanup();
		}
	});

	return new Response(stream, {
		headers: {
			'content-type': 'text/event-stream; charset=utf-8',
			'cache-control': 'no-cache, no-transform',
			connection: 'keep-alive',
			'x-accel-buffering': 'no'
		}
	});
};
