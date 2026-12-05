import type { RequestHandler } from './$types';
import { participants } from '../../../lib/server/participants';

export const POST: RequestHandler = async ({ request }) => {
 const body = await request.json().catch(() => null);
 if (!Number.isInteger(body?.throwId) || !Number.isInteger(body?.count))
  return new Response(null, { status: 400 });
 participants.award(body.throwId, body.count);
 return new Response(null, { status: 204 });
};
