import { env, waitUntil } from 'cloudflare:workers';
import { error, type RequestEvent } from '@sveltejs/kit';

type Session = { id: string; role: 'phone' | 'screen' | 'viewer'; expiresAt: number };
const COOKIE = 'bagatelle-session';
const encoder = new TextEncoder();
function local(url: URL) { return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname); }
function secrets() { return env as typeof env & { AUTH_SECRET?: string; SCREEN_TOKEN?: string }; }
async function key(url: URL) {
 const secret = secrets().AUTH_SECRET ?? (local(url) ? 'local-development-only-do-not-deploy' : undefined);
 if (!secret) error(503, 'AUTH_SECRET is not configured');
 return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
function hex(buffer: ArrayBuffer) { return [...new Uint8Array(buffer)].map(v => v.toString(16).padStart(2, '0')).join(''); }
export async function session(event: RequestEvent, role: Session['role']): Promise<Session> {
 const token = event.cookies.get(`${COOKIE}-${role}`);
 if (!token) error(401, 'Join the session first');
 const [payload, signature] = token.split('.');
 if (!payload || !signature || !/^[a-f0-9]{64}$/.test(signature)) error(401, 'Invalid session');
 const bytes = new Uint8Array(signature.match(/../g)!.map(v => parseInt(v,16)));
 if (!await crypto.subtle.verify('HMAC', await key(event.url), bytes, encoder.encode(payload))) error(401, 'Invalid session');
 let result: Session;
 try { result = JSON.parse(atob(payload)); } catch { error(401, 'Invalid session'); }
 if (result.expiresAt <= Date.now()) error(410, 'Session expired; join again');
 return result;
}
export async function join(event: RequestEvent, body: { role?: string; token?: string }) {
 const role = body.role ?? 'phone';
 if (!['phone', 'screen', 'viewer'].includes(role)) error(400, 'Invalid role');
 // Reconnects retain their authenticated subject, including after the URL token is removed.
 let previous: Session | undefined;
 try { previous = await session(event, role as Session['role']); } catch { /* new session */ }
 if (role === 'screen' && previous?.role !== 'screen') {
  const expected = secrets().SCREEN_TOKEN;
  if (expected ? body.token !== expected : !local(event.url)) error(403, 'Screen token required');
 }
 const result: Session = previous?.role === role ? previous : { id: crypto.randomUUID(), role: role as Session['role'], expiresAt: Date.now() + 86_400_000 };
 const payload = btoa(JSON.stringify(result));
 const signature = hex(await crypto.subtle.sign('HMAC', await key(event.url), encoder.encode(payload)));
 event.cookies.set(`${COOKIE}-${role}`, `${payload}.${signature}`, { path: '/', httpOnly: true, secure: !local(event.url), sameSite: 'strict', maxAge: Math.max(0, Math.floor((result.expiresAt-Date.now())/1000)) });
 return { sessionId: result.id, role: result.role };
}
export function checkOrigin(event: RequestEvent) {
 if (event.request.headers.get('origin') !== event.url.origin) error(403, 'Same-origin request required');
}
export async function readBody(event: RequestEvent): Promise<Record<string, unknown>> {
 checkOrigin(event);
 if (Number(event.request.headers.get('content-length')) > 8192) error(413, 'Body too large');
 const reader = event.request.body?.getReader();
 if (!reader) error(400, 'JSON body required');
 let size = 0;
 const chunks: Uint8Array[] = [];
 while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  size += value.byteLength;
  if (size > 8192) { await reader.cancel(); error(413, 'Body too large'); }
  chunks.push(value);
 }
 try {
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  const body = JSON.parse(new TextDecoder().decode(bytes));
  if (!body || typeof body !== 'object' || Array.isArray(body)) error(400, 'JSON object required');
  return body;
 } catch { error(400, 'Invalid JSON'); }
}
export async function room(event: RequestEvent, path: string, body?: unknown): Promise<Response> {
 if (body !== undefined) checkOrigin(event);
 const route = path.split('?')[0];
 const role = route.startsWith('/connection/') ? route.slice('/connection/'.length) as Session['role'] : route === '/likes-stream' ? 'viewer' : route === '/stream' || route.startsWith('/screen/') || ['/likes', '/pocket', '/throw/ack'].includes(route) ? 'screen' : 'phone';
 const identity = await session(event, role);
 if (!env.GAME_ROOM) error(503, 'GAME_ROOM binding is missing');
 // Construct fresh headers; client-supplied internal authority never crosses the boundary.
 const connectionId = crypto.randomUUID();
 const headers = new Headers({ 'x-room-subject': identity.id, 'x-room-role': identity.role, 'x-room-connection': connectionId });
 const cursor = event.request.headers.get('last-event-id');
 if (cursor) headers.set('last-event-id', cursor);
 if (body !== undefined) headers.set('content-type', 'application/json');
 const stub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(env.ROOM_ID));
 const response = await stub.fetch(new Request(`https://room.internal${path}`, {
  method: body === undefined ? 'GET' : 'POST', headers,
  body: body === undefined ? undefined : JSON.stringify(body), signal: event.request.signal
 }));
 const forwarded = new Headers(response.headers);
 const streaming = forwarded.get('content-type')?.includes('text/event-stream');
 forwarded.set('cache-control', streaming ? 'no-store, no-transform' : 'no-store');
 if (!streaming || !response.body) return new Response(response.body, { status: response.status, headers: forwarded });
 forwarded.set('x-realtime-connection', connectionId);
 const reader = response.body.getReader();
 let disconnected = false;
 const disconnect = () => {
  if (disconnected) return;
  disconnected = true;
  // A canceled HTTP body does not reliably cancel an external DO subrequest.
  // Explicitly release that transport, retaining the cleanup after the response ends.
  const cleanupHeaders = new Headers(headers);
  cleanupHeaders.set('content-type', 'application/json');
  waitUntil(stub.fetch('https://room.internal/disconnect', { method: 'POST', headers: cleanupHeaders, body: '{}' }).then(() => {}).catch(() => {}));
 };
 const abort = () => { disconnect(); void reader.cancel().catch(() => {}); };
 const release = () => event.request.signal.removeEventListener('abort', abort);
 event.request.signal.addEventListener('abort', abort, { once: true });
 if (event.request.signal.aborted) abort();
 const stream = new ReadableStream<Uint8Array>({
  async pull(controller) {
   try {
    const { done, value } = await reader.read();
    if (done) { release(); controller.close(); }
    else controller.enqueue(value);
   } catch (cause) { release(); controller.error(cause); }
  },
  async cancel(reason) { disconnect(); release(); await reader.cancel(reason); }
 });
 return new Response(stream, { status: response.status, headers: forwarded });
}
export async function acceptThrow(event: RequestEvent, input: unknown) {
 if (!input || typeof input !== 'object' || JSON.stringify(input).length > 8192) error(400, 'Invalid throw');
 const raw = input as Record<string, unknown>;
 // Public aim is normalized to the existing angle DTO; remote fire keeps angle.
 const response = await room(event, '/throw', { ...raw, angle: raw.angle ?? raw.aim });
 const result = await response.json();
 if (!response.ok) error(response.status, (result as { error: string }).error);
 return result as import('../realtime/protocol').Throw;
}
