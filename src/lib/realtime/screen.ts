import type { Throw } from './protocol';
import { trackConnection } from './connection';

async function post(path: string, data: unknown, timeout?: number) {
 return fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data), signal: timeout === undefined ? undefined : AbortSignal.timeout(timeout) });
}
/** One instance per screen page; each physical world gets a fresh generation. */
export function createScreenRelay() {
 let generation = '';
 let revision = 0;
 let frames = 0;
 let clock: { server: number; started: number } | undefined;
 // Use a conservative server clock bound; the display's wall clock may be wrong.
 const serverNow = () => clock ? clock.server + performance.now() - clock.started : Infinity;
 let disposed = false;
 let registrations: Promise<void> = Promise.resolve();
 let source: EventSource | null = null;
 let releaseStream = () => {};
 let deliver: ((event: Throw) => boolean) | null = null;
 const generated = new Set<string>();
 const pending = new Map<string, { path: string; body: unknown; until: number; done?: () => void }>();
 let flushing = false;
 const authenticated = post('/api/session', { role: 'screen', token: new URLSearchParams(location.search).get('token') });
 // Remove an operator token from browser history after exchanging it for a Cookie.
 if (new URLSearchParams(location.search).has('token')) {
  const url = new URL(location.href); url.searchParams.delete('token'); history.replaceState(null, '', url);
 }
 async function flush() {
  if (flushing) return;
  flushing = true;
  try {
   for (const [id, item] of pending) {
    if (item.until < Date.now()) { pending.delete(id); item.done?.(); continue; }
    try {
     const response = await post(item.path, item.body, 3000);
     if (response.ok || response.status === 410) { pending.delete(id); item.done?.(); }
    } catch { /* Keep the original operation ID on retry. */ }
   }
  } finally { flushing = false; }
 }
 function queue(id: string, path: string, body: unknown, ttl = 60_000, done?: () => void) {
  if (!generation || disposed || pending.size >= 512) { done?.(); return; }
  pending.set(id, { path, body: { ...body as object, generation }, until: Date.now() + ttl, done });
  void flush();
 }
 function connect() {
  releaseStream();
  if (!generation || disposed || document.hidden || !deliver) return;
  const world = generation;
  source = new EventSource(`/api/stream?generation=${encodeURIComponent(world)}`);
  releaseStream = trackConnection(source, 'screen');
  source.addEventListener('throw', (message: MessageEvent<string>) => {
   try {
    const event = JSON.parse(message.data) as Throw;
    if (generation !== world || event.screenGeneration !== world || event.expiresAt <= serverNow() || document.hidden || !deliver) return;
    if (!generated.has(event.throwId)) {
     if (!deliver(event)) return;
     generated.add(event.throwId);
    }
    queue(event.throwId, '/api/throw/ack', { throwId: event.throwId }, Math.max(0, event.expiresAt - serverNow()));
   } catch { /* Malformed events never reach physics. */ }
  });
 }
 async function heartbeat() {
  const world = generation;
  if (!world || disposed) return;
  try {
   const started = performance.now();
   const response = await post('/api/screen/heartbeat', { generation: world, ready: !!deliver, visible: !document.hidden, progress: frames });
   if (generation !== world) return;
   if (response.ok) {
    const result = await response.json() as { now: number };
    if (generation !== world) return;
    clock = { server: result.now, started };
    if (!source && deliver && !document.hidden) connect();
   }
   // A DO eviction drops streams but retains the generation; EventSource reconnects.
   if (response.status === 409 && generation === world) { releaseStream(); deliver = null; }
  } catch { /* Lease expires closed. */ }
 }
 function suspend() {
  deliver = null;
  releaseStream(); source = null;
  if (generation) void post('/api/screen/heartbeat', { generation, ready: false, visible: false, progress: frames }).catch(() => {});
 }
 function pause() {
  revision++;
  suspend();
  generation = '';
  clock = undefined;
  generated.clear();
  for (const item of pending.values()) item.done?.();
  pending.clear();
 }
 async function ready(callback: (event: Throw) => boolean) {
  const mine = revision;
  let world: string = crypto.randomUUID();
  const response = await authenticated;
  if (!response.ok) throw new Error('運営スクリーンの認証に失敗しました');
  if (disposed || mine !== revision) return;
  const registration = registrations.then(async () => {
   if (disposed || mine !== revision) return;
   const registered = await post('/api/screen/register', { generation: world });
   if (!registered.ok) throw new Error('スクリーンを登録できませんでした');
   world = (await registered.json() as { generation: string }).generation;
  });
  registrations = registration.catch(() => {});
  await registration;
  if (disposed || mine !== revision) return;
  generation = world; deliver = callback;
  // Calibrate before opening SSE; the DO also requires that subscription for intake.
  await heartbeat();
 }
 const visibility = () => { if (document.hidden) { releaseStream(); source = null; } else connect(); void heartbeat(); };
 document.addEventListener('visibilitychange', visibility);
 const timer = setInterval(() => { void heartbeat(); void flush(); }, 2_000);
 return {
  pause, suspend, ready,
  frame() { frames++; },
  escape(event: { count: number; likes: number }) {
   const operationId = crypto.randomUUID();
   return new Promise<void>(resolve => queue(operationId, '/api/likes', { ...event, operationId }, 60_000, resolve));
  },
  pocket(event: { throwId: number; count: number }) { queue(`pocket-${event.throwId}`, '/api/pocket', event); },
  dispose() { pause(); disposed = true; clearInterval(timer); document.removeEventListener('visibilitychange', visibility); }
 };
}
