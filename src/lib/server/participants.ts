import { MARBLE_VARIANT_COUNT } from '../screen/marble-variants';

export type Assignment = { sessionId: string; variant: number };
export type Refill = { id: number; count: number };
type Connection = { send: (event: string, data: unknown) => void; close: () => void };
type Participant = Assignment & { seen: number; connections: Set<Connection> };
const LEASE_MS = 45_000;
const REMEMBER_MS = 24 * 60 * 60 * 1000;

/** Process-local like the throw stream. Disconnected identities remember their skin, not a slot. */
export class Participants {
 private people = new Map<string, Participant>();
 private awards = new Map<number, string>();
 connect(sessionId: string, avoid: number, connection: Connection, now = Date.now()) {
  this.expire(now);
  let person = this.people.get(sessionId);
  if (!person) {
   const counts = Array<number>(MARBLE_VARIANT_COUNT).fill(0);
   for (const p of this.people.values()) if (p.connections.size) counts[p.variant]++;
   // Prefer any unused skin except the previous reload's. Only use a shared skin
   // when every variant is occupied; among those choose the least used.
   let candidates = counts.flatMap((n, i) => n === 0 ? [i] : []);
   if (!candidates.length) {
    const min = Math.min(...counts);
    candidates = counts.flatMap((n, i) => n === min ? [i] : []);
   }
   const different = candidates.filter(i => i !== avoid);
   if (different.length) candidates = different;
   const variant = candidates[Math.floor(Math.random() * candidates.length)];
   person = { sessionId, variant, seen: now, connections: new Set() };
   this.people.set(sessionId, person);
  }
  // A reconnect replaces the same page's old transport, including a half-open
  // socket which has not delivered FIN yet. It never claims another slot.
  for (const previous of [...person.connections]) previous.close();
  person.seen = now;
  person.connections.add(connection);
  const release = () => { person.connections.delete(connection); };
  return { assignment: { sessionId, variant: person.variant }, release };
 }
 touch(sessionId: string, now = Date.now()) {
  const person = this.people.get(sessionId);
  if (!person?.connections.size) return false;
  person.seen = now;
  return true;
 }
 assignment(sessionId: string): Assignment | undefined {
  const p = this.people.get(sessionId);
  return p?.connections.size ? { sessionId, variant: p.variant } : undefined;
 }
 track(throwId: number, sessionId: string) {
  this.awards.set(throwId, sessionId);
  if (this.awards.size > 4096) this.awards.delete(this.awards.keys().next().value!);
 }
 award(throwId: number, count: number) {
  const sessionId = this.awards.get(throwId);
  if (!sessionId || !Number.isInteger(count) || count < 0 || count > 100) return false;
  this.awards.delete(throwId); // Multiple screens/retries must not pay twice.
  const person = this.people.get(sessionId);
  if (count && person) for (const connection of [...person.connections]) {
   try { connection.send('refill', { id: throwId, count } satisfies Refill); }
   catch { connection.close(); }
  }
  return true;
 }
 expire(now = Date.now()) {
  for (const [id, person] of this.people) {
   if (now - person.seen > LEASE_MS)
    for (const connection of [...person.connections]) connection.close();
   if (!person.connections.size && now - person.seen > REMEMBER_MS) this.people.delete(id);
  }
 }
}
export const participants = new Participants();
export function validSessionId(id: unknown): id is string {
 return typeof id === 'string' && /^[a-zA-Z0-9-]{16,128}$/.test(id);
}
