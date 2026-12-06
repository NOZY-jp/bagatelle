import type { RequestHandler } from './$types';
import { room, readBody } from '../../../../lib/server/realtime';
export const POST: RequestHandler = async event => room(event, '/screen/register', await readBody(event));
