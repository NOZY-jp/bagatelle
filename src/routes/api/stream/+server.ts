import type { RequestHandler } from './$types';
import { subscribeToThrows, type Throw } from '../../../lib/server/throws';

const HEARTBEAT_MS = 15000;

/**
 * `/screen` が購読する SSE。投球が来たら `event: throw` で 1 件ずつ流す。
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

			const unsubscribe = subscribeToThrows((event: Throw) => {
				write(`event: throw\ndata: ${JSON.stringify(event)}\n\n`);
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
