import type { RequestHandler } from './$types';
import { subscribeToLikesDrops, type LikesDrop } from '../../../lib/server/likes';

const HEARTBEAT_MS = 15000;

/**
 * `/likes`（枠の画面）が購読する SSE。全埋めで盤の下へ抜けた玉の数を
 * `event: likes` で 1 件ずつ流す（`/api/stream` と同じ形）。
 * 15 秒ごとにコメント行を送って、途中のプロキシに切られないようにする。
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

			const unsubscribe = subscribeToLikesDrops((event: LikesDrop) => {
				write(`event: likes\ndata: ${JSON.stringify(event)}\n\n`);
			});

			const heartbeat = setInterval(() => {
				try {
					write(': ping\n\n');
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
