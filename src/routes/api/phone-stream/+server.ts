import type { RequestHandler } from './$types';
import { participants, validSessionId } from '../../../lib/server/participants';

export const GET: RequestHandler = ({ request, url }) => {
 const sessionId = url.searchParams.get('sessionId');
 if (!validSessionId(sessionId)) return new Response('Invalid session', { status: 400 });
 const encoder = new TextEncoder();
 let cleanup = () => {};
 const stream = new ReadableStream<Uint8Array>({
  start(controller) {
   let closed = false;
   let release = () => {};
   let heartbeat: ReturnType<typeof setInterval>;
   cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    request.signal.removeEventListener('abort', cleanup);
    release();
    try { controller.close(); } catch { /* already cancelled */ }
   };
   const write = (chunk: string) => {
    try { controller.enqueue(encoder.encode(chunk)); }
    catch { cleanup(); }
   };
   const connected = participants.connect(sessionId, Number(url.searchParams.get('avoid') ?? -1), {
    send: (event, data) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
    close: cleanup
   });
   release = connected.release;
   request.signal.addEventListener('abort', cleanup, { once: true });
   if (request.signal.aborted) { cleanup(); return; }
   write(`event: assignment\ndata: ${JSON.stringify(connected.assignment)}\n\n`);
   if (closed) return;
   heartbeat = setInterval(() => {
    participants.expire();
    if (!closed) write(': ping\n\n');
   }, 10_000);
  },
  cancel() { cleanup(); }
 });
 return new Response(stream, { headers: {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive', 'x-accel-buffering': 'no'
 } });
};

/** A client liveness lease also frees half-open TCP connections after phone sleep. */
export const POST: RequestHandler = async ({ request }) => {
 const body = await request.json().catch(() => null);
 if (!validSessionId(body?.sessionId)) return new Response(null, { status: 400 });
 return new Response(null, { status: participants.touch(body.sessionId) ? 204 : 404 });
};
