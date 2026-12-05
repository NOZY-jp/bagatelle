import type { RequestHandler } from './$types';
import { room } from '../../../../lib/server/realtime';
export const GET: RequestHandler = event => room(event, '/throw/' + encodeURIComponent(event.params.throwId));
