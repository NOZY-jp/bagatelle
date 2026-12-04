/**
 * JSON の応答を組み立てる（ルートハンドラ共通）。
 * 玉数の応答は毎ポーリングで返すので、`no-store` を必ず付ける。
 */
export function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			'content-type': 'application/json',
			'cache-control': 'no-store'
		}
	});
}
