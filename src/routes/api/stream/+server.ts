import type { RequestHandler } from './$types';
import { room, readBody } from '../../../lib/server/realtime';
export const GET: RequestHandler = event => room(event, '/stream' + event.url.search);
