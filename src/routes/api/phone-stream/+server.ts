import type { RequestHandler } from './$types';
import { room, readBody } from '../../../lib/server/realtime';
export const GET: RequestHandler = event => room(event, '/phone-stream' + event.url.search);
export const POST: RequestHandler = async event => room(event, '/phone-stream', await readBody(event));
