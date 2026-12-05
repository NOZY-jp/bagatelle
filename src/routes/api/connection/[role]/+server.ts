import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { room, readBody } from '../../../../lib/server/realtime';
export const POST: RequestHandler = async event => {
 if (!['screen', 'phone', 'viewer'].includes(event.params.role)) error(400, 'Invalid role');
 return room(event, `/connection/${event.params.role}`, await readBody(event));
};
