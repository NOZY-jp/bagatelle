import type { RequestHandler } from './$types';
import { markSpawned } from '../../../lib/server/throws';

/**
 * 画面が「投球の玉をリフトに出した」ことを知らせる（§5.5 の spawned）。
 * 10 秒以内にこれが来ない投球はサーバーが失効させる。
 */
export const POST: RequestHandler = async ({ request }) => {
	let body: { throwId?: unknown };
	try {
		body = (await request.json()) as { throwId?: unknown };
	} catch {
		return new Response(JSON.stringify({ ok: false, error: 'JSON が不正です' }), {
			status: 400,
			headers: { 'content-type': 'application/json' }
		});
	}

	const id = typeof body.throwId === 'string' ? body.throwId.trim() : '';
	if (!id) {
		return new Response(JSON.stringify({ ok: false, error: 'throwId がありません' }), {
			status: 400,
			headers: { 'content-type': 'application/json' }
		});
	}

	const known = markSpawned(id);
	return new Response(JSON.stringify({ ok: known, throwId: id }), {
		status: known ? 200 : 404,
		headers: { 'content-type': 'application/json' }
	});
};
