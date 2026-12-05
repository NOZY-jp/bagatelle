import { DurableObject } from 'cloudflare:workers';
import { allocateVariant } from '../../../src/lib/realtime/participants';
import { ACK_MS, REMEMBER_MS, REPLAY_MS, SCREEN_LEASE_MS, PHONE_LEASE_MS, type Throw, type LikesDrop, type Refill } from '../../../src/lib/realtime/protocol';

type Person = { variant: number; seen: number; expiresAt: number; refills: Refill[] };
type RecordThrow = Throw & { requestId: string; fingerprint: string; paid?: number };
type Screen = { subject: string; generation: string; registrationId: string; seen: number; progress: number; ready: boolean };
type State = { sequence: number; screen?: Screen; people: Record<string, Person>; throws: Record<string, RecordThrow>; likes: LikesDrop[] };
type Connection = { id: string; seen: number; role: string; subject: string; generation: string; send: (event: string, data: unknown, id?: number) => void; close: () => void };
const fresh = (): State => ({ sequence: 0, people: {}, throws: {}, likes: [] });
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
class Failure extends Error { constructor(readonly status: number, message: string) { super(message); } }
function requireValue(ok: unknown, status: number, message: string): asserts ok { if (!ok) throw new Failure(status, message); }
const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9-]{16,128}$/.test(v);

/** All mutable relay state belongs to one named room, including idempotency. */
export class GameRoom extends DurableObject {
 private connections = new Set<Connection>();
 private cached?: State;
 private committed = new Map<string, string>();
 private async load(): Promise<State> {
  if (this.cached) return this.cached;
  const records = await this.ctx.storage.list<unknown>();
  const s = fresh();
  this.committed.clear();
  for (const [key, value] of records) {
   this.committed.set(key, JSON.stringify(value));
   if (key === 'meta') Object.assign(s, value);
   else if (key.startsWith('person:')) s.people[key.slice(7)] = value as Person;
   else if (key.startsWith('throw:')) s.throws[key.slice(6)] = value as RecordThrow;
   else if (key.startsWith('likes:')) s.likes.push(value as LikesDrop);
  }
  s.likes.sort((a,b) => a.id-b.id);
  this.cached = s;
  return s;
 }
 async fetch(request: Request): Promise<Response> {
  // A rejected blockConcurrencyWhile resets the object: handle expected errors inside it.
  return this.ctx.blockConcurrencyWhile(async () => {
   try { return await this.handle(request); }
   catch (error) {
    if (error instanceof Failure) return json({ error: error.message }, error.status);
    this.cached = undefined; this.committed.clear();
    console.error('room request failed', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'Room storage unavailable' }, 503);
   }
  });
 }
 private expire(s: State, now: number) {
  for (const t of Object.values(s.throws)) {
   if (t.state === 'accepted' && (t.expiresAt <= now || t.screenGeneration !== s.screen?.generation)) t.state = 'expired';
   if (t.at + REMEMBER_MS <= now) delete s.throws[t.throwId];
  }
  s.likes = s.likes.filter(t => t.at + REMEMBER_MS > now);
  for (const [id, p] of Object.entries(s.people)) {
   p.refills = p.refills.filter(r => r.at + REPLAY_MS > now);
   if (p.expiresAt <= now) delete s.people[id];
  }
  for (const c of [...this.connections]) {
   if (c.role === 'phone' && (!s.people[c.subject] || now - s.people[c.subject].seen > PHONE_LEASE_MS)) c.close();
  }
 }
 async alarm() {
  await this.ctx.blockConcurrencyWhile(async () => {
   const s = await this.load();
   this.expire(s, Date.now());
   await this.save(s);
  });
 }
 private async save(s: State) {
  // Commit before sending any success response or event. Alarm cleans inactive rooms too.
  const entries = new Map<string, unknown>([['meta', { sequence: s.sequence, screen: s.screen }]]);
  for (const [id, p] of Object.entries(s.people)) entries.set(`person:${id}`, p);
  for (const [id, t] of Object.entries(s.throws)) entries.set(`throw:${id}`, t);
  for (const t of s.likes) entries.set(`likes:${t.id}`, t);
  const serialized = new Map([...entries].map(([key, value]) => [key, JSON.stringify(value)]));
  try {
   await this.ctx.storage.transaction(async txn => {
    for (const [key, value] of entries) if (serialized.get(key) !== this.committed.get(key)) await txn.put(key, value);
    for (const key of this.committed.keys()) if (!entries.has(key)) await txn.delete(key);
    if (Object.keys(s.people).length || Object.keys(s.throws).length || s.likes.length) await txn.setAlarm(Date.now() + 10_000);
   });
   this.committed = serialized;
   this.cached = s;
  } catch (error) { this.cached = undefined; this.committed.clear(); throw error; }
 }
 private publish(role: string, event: string, data: unknown, id: number, subject?: string) {
  for (const c of [...this.connections]) if (c.role === role && (!subject || c.subject === subject)) c.send(event, data, id);
 }
 private stream(request: Request, s: State, role: string, subject: string, generation: string) {
  if (this.connections.size >= 256) throw new Failure(503, 'Connection limit');
  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
   start: controller => {
    let closed = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    const connection: Connection = {
     id: request.headers.get('x-room-connection') ?? '', seen: Date.now(), role, subject, generation,
     close: () => cleanup(),
     send: (event, data, id) => write(`${id === undefined ? '' : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    };
    cleanup = () => {
     if (closed) return;
     closed = true;
     if (timer !== undefined) clearInterval(timer);
     this.connections.delete(connection);
     request.signal.removeEventListener('abort', cleanup);
     try { controller.close(); } catch { /* canceled */ }
    };
    const write = (text: string) => {
     if (closed) return;
     // Byte-sized queue: a slow reader cannot retain unbounded broadcasts.
     const bytes = encoder.encode(text);
     if ((controller.desiredSize ?? 0) < bytes.byteLength) { cleanup(); return; }
     try { controller.enqueue(bytes); } catch { cleanup(); }
    };
    if (role === 'phone' || role === 'screen')
     for (const old of [...this.connections]) if (old.role === role && old.subject === subject) old.close();
    this.connections.add(connection);
    request.signal.addEventListener('abort', cleanup, { once: true });
    if (request.signal.aborted) { cleanup(); return; }
    write(': connected\n\n');
    connection.send('connection', { connectionId: connection.id });
    const cursor = Number(request.headers.get('last-event-id') ?? 0);
    if (role === 'phone') {
     connection.send('assignment', { sessionId: subject, variant: s.people[subject].variant });
     for (const r of s.people[subject].refills) if (r.sequence > cursor) connection.send('refill', r, r.sequence);
    } else if (role === 'likes') {
     for (const t of s.likes) if (t.id > cursor && t.at + REPLAY_MS > Date.now()) connection.send('likes', t, t.id);
    } else {
     // Delivery cursor is not a generation ACK; replay all still-valid pending throws.
     for (const t of Object.values(s.throws).sort((a,b) => a.sequence - b.sequence))
      if (t.state === 'accepted' && t.screenGeneration === generation) connection.send('throw', t, t.sequence);
    }
    if (!closed) timer = setInterval(() => {
     if (Date.now() - connection.seen > PHONE_LEASE_MS) cleanup();
     else write(': ping\n\n');
    }, 10_000);
   },
   cancel: () => cleanup()
  }, { highWaterMark: 256 * 1024, size: chunk => chunk.byteLength });
  return new Response(stream, { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform' } });
 }
 private async handle(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const subject = request.headers.get('x-room-subject') ?? '';
  const role = request.headers.get('x-room-role') ?? '';
  requireValue(validId(subject), 401, 'Missing verified subject');
  const s = await this.load();
  const now = Date.now();
  this.expire(s, now);
  const b = request.method === 'POST' ? await request.json() as Record<string, any> : {};
  const screenOnly = () => requireValue(role === 'screen', 403, 'Screen authority required');
  const currentScreen = (generation: unknown) => {
   screenOnly();
   requireValue(s.screen?.subject === subject && s.screen.generation === generation, 409, 'Stale screen generation');
  };
  if (path.startsWith('/connection/')) {
   requireValue(['touch', 'close'].includes(b.action) && validId(b.connectionId), 400, 'Invalid connection control');
   const c = [...this.connections].find(c => c.id === b.connectionId && c.subject === subject && c.role === (role === 'viewer' ? 'likes' : role));
   if (c) { if (b.action === 'close') c.close(); else c.seen = now; }
   return new Response(null, { status: 204 });
  }
  if (path === '/disconnect') {
   const id = request.headers.get('x-room-connection');
   for (const c of [...this.connections]) if (c.id === id && c.subject === subject && c.role === (role === 'viewer' ? 'likes' : role)) c.close();
   return new Response(null, { status: 204 });
  }
  if (path === '/screen/register') {
   screenOnly();
   requireValue(validId(b.generation), 400, 'Invalid generation');
   // Retry registration must not invalidate throws in the same physical world.
   if (s.screen?.subject !== subject || s.screen.registrationId !== b.generation) {
    s.screen = { subject, generation: crypto.randomUUID(), registrationId: b.generation, seen: now, progress: -1, ready: false };
    this.expire(s, now);
    for (const c of [...this.connections]) if (c.role === 'screen') c.close();
   }
   await this.save(s);
   return json({ generation: s.screen.generation });
  }
  if (path === '/screen/heartbeat') {
   currentScreen(b.generation);
   const screen = s.screen!;
   requireValue(Number.isFinite(b.progress), 400, 'Invalid frame progress');
   if (b.progress > screen.progress) screen.seen = now;
   screen.progress = Math.max(screen.progress, b.progress);
   screen.ready = b.ready === true && b.visible === true;
   for (const c of this.connections) if (c.role === 'screen' && c.subject === subject) c.seen = now;
   await this.save(s);
   return json({ ready: screen.ready, now });
  }
  if (path === '/phone-stream' && request.method === 'GET') {
   requireValue(role === 'phone', 403, 'Participant required');
   let p = s.people[subject];
   if (!p) {
    requireValue(Object.keys(s.people).length < 4096, 503, 'Participant limit');
    const active = [...this.connections].filter(c => c.role === 'phone' && s.people[c.subject]).map(c => s.people[c.subject].variant);
    const variant = allocateVariant(active, Number(url.searchParams.get('avoid') ?? -1));
    p = s.people[subject] = { variant, seen: now, expiresAt: now + REMEMBER_MS, refills: [] };
   }
   p.seen = now;
   await this.save(s);
   return this.stream(request, s, 'phone', subject, '');
  }
  if (path === '/phone-stream' && request.method === 'POST') {
   requireValue(role === 'phone' && s.people[subject], 404, 'Participant expired');
   s.people[subject].seen = now;
   for (const c of this.connections) if (c.role === 'phone' && c.subject === subject) c.seen = now;
   await this.save(s);
   return new Response(null, { status: 204 });
  }
  if (path === '/stream' || path === '/likes-stream') {
   const generation = url.searchParams.get('generation') ?? '';
   if (path === '/stream') currentScreen(generation);
   await this.save(s);
   return this.stream(request, s, path === '/stream' ? 'screen' : 'likes', subject, generation);
  }
  if (path === '/throw') {
   requireValue(role === 'phone', 403, 'Participant required');
   const p = s.people[subject];
   requireValue(p && now - p.seen < PHONE_LEASE_MS, 410, 'Participant expired');
   requireValue(validId(b.requestId), 400, 'Invalid requestId');
   requireValue(Number.isFinite(b.power) && Number.isFinite(b.angle) && Number.isFinite(b.randomness ?? 0), 400, 'Invalid input');
   const input = { angle: Math.max(0, Math.min(Math.PI/2, b.angle)), power: Math.max(0, Math.min(1, b.power)), randomness: Math.max(0, Math.min(1, b.randomness ?? 0)) };
   const fingerprint = JSON.stringify(input);
   const old = Object.values(s.throws).find(t => t.sessionId === subject && t.requestId === b.requestId);
   if (old) {
    requireValue(old.fingerprint === fingerprint, 409, 'requestId reused with different input');
    await this.save(s);
    requireValue(old.state !== 'expired', 410, 'Throw expired');
    return json(old);
   }
   requireValue(b.variant === undefined || b.variant === p.variant, 409, 'Assignment changed');
   const screen = s.screen;
   requireValue(screen?.ready && now - screen.seen < SCREEN_LEASE_MS && [...this.connections].some(c => c.role === 'screen' && c.generation === screen.generation), 503, 'Waiting for screen');
   const recent = Object.values(s.throws).filter(t => now - t.at < 1000);
   requireValue(recent.length < 100 && recent.filter(t => t.sessionId === subject).length < 10 && Object.keys(s.throws).length < 8192, 429, 'Throw limit');
   const sequence = ++s.sequence;
   const t: RecordThrow = { ...input, id: sequence, sequence, throwId: crypto.randomUUID(), sessionId: subject, variant: p.variant, screenGeneration: screen.generation, at: now, expiresAt: now + ACK_MS, state: 'accepted', requestId: b.requestId, fingerprint };
   s.throws[t.throwId] = t;
   await this.save(s);
   this.publish('screen', 'throw', t, sequence);
   return json(t);
  }
  if (path.startsWith('/throw/') && path !== '/throw/ack') {
   const t = s.throws[path.slice('/throw/'.length)];
   requireValue(t && t.sessionId === subject && role === 'phone', 404, 'Throw not found');
   await this.save(s);
   return json(t);
  }
  if (path === '/throw/ack') {
   currentScreen(b.generation);
   const t = s.throws[b.throwId];
   requireValue(t && t.screenGeneration === b.generation && t.state !== 'expired', 410, 'Throw expired');
   t.state = 'generated';
   await this.save(s);
   return json({ state: t.state });
  }
  if (path === '/pocket') {
   currentScreen(b.generation);
   const t = Object.values(s.throws).find(t => t.id === b.throwId);
   requireValue(t && t.screenGeneration === b.generation && t.state === 'generated', 409, 'Unknown generated throw');
   requireValue(Number.isInteger(b.count) && b.count >= 0 && b.count <= 100, 400, 'Invalid count');
   requireValue(t.paid === undefined || t.paid === b.count, 409, 'Conflicting pocket retry');
   if (t.paid !== undefined) return new Response(null, { status: 204 });
   t.paid = b.count;
   const p = s.people[t.sessionId];
   const r: Refill = { id: t.id, sequence: ++s.sequence, count: b.count, at: now };
   if (p) p.refills.push(r);
   await this.save(s);
   this.publish('phone', 'refill', r, r.sequence, t.sessionId);
   return new Response(null, { status: 204 });
  }
  if (path === '/likes') {
   currentScreen(b.generation);
   requireValue(validId(b.operationId) && Number.isInteger(b.count) && b.count >= 0 && b.count <= 64 && Number.isInteger(b.likes) && b.likes >= 0 && b.likes <= 100000, 400, 'Invalid likes');
   const old = s.likes.find(t => t.operationId === b.operationId);
   if (old) {
    requireValue(old.count === b.count && old.likes === b.likes, 409, 'Conflicting likes retry');
    requireValue(old.at + REPLAY_MS > now, 410, 'Likes replay expired');
    return json({ ok: true, id: old.id });
   }
   requireValue(s.likes.length < 4096, 429, 'Likes limit');
   const t: LikesDrop = { id: ++s.sequence, count: b.count, likes: b.likes, operationId: b.operationId, at: now };
   s.likes.push(t);
   await this.save(s);
   this.publish('likes', 'likes', t, t.id);
   return json({ ok: true, id: t.id, subscribers: [...this.connections].filter(c => c.role === 'likes').length });
  }
  return json({ error: 'Not found' }, 404);
 }
}

// This Worker has no public routes; the namespace binding is its only entry.
export default { fetch: () => new Response('Not found', { status: 404 }) };
