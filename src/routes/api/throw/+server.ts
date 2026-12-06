import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { acceptThrow, readBody } from '../../../lib/server/realtime';
export const POST: RequestHandler = async event => json(await acceptThrow(event, await readBody(event)), { headers: { 'cache-control': 'no-store' } });
