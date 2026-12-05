import { describe, expect, test } from 'bun:test';
import { Participants } from './participants';
import { MARBLE_VARIANT_COUNT } from '../screen/marble-variants';

function connect(p: Participants, id: string, avoid = -1, now = 0) {
 const events: { event: string; data: unknown }[] = [];
 let closed = false;
 const result = p.connect(id, avoid, { send: (event, data) => events.push({ event, data }),
  close: () => { closed = true; result.release(); } }, now);
 return { ...result, events, closed: () => closed };
}
describe('phone participant allocations and targeted payouts', () => {
 test('all 36 active players differ; overflow uses the least occupied skin', () => {
  const p = new Participants();
  const players = Array.from({ length: MARBLE_VARIANT_COUNT }, (_, i) => connect(p, String(i)));
  expect(new Set(players.map(c => c.assignment.variant)).size).toBe(MARBLE_VARIANT_COUNT);
  const overflow = connect(p, 'overflow');
  const next = connect(p, 'next');
  expect(next.assignment.variant).not.toBe(overflow.assignment.variant);
  players[0].release();
  const rejoined = connect(p, 'reload', players[0].assignment.variant);
  expect(rejoined.assignment.variant).toBeGreaterThanOrEqual(0);
 });
 test('disconnect frees the slot; reload avoids previous and transient reconnect keeps it', () => {
  const p = new Participants();
  const first = connect(p, 'first');
  first.release();
  const reload = connect(p, 'reload', first.assignment.variant);
  expect(reload.assignment.variant).not.toBe(first.assignment.variant);
  reload.release();
  expect(connect(p, 'reload').assignment).toEqual(reload.assignment);
  expect(p.assignment('first')).toBeUndefined();
 });
 test('same-session reconnect closes a half-open old transport without changing skin', () => {
  const p = new Participants();
  const old = connect(p, 'same');
  const next = connect(p, 'same', old.assignment.variant, 100);
  expect(old.closed()).toBe(true);
  expect(next.assignment).toEqual(old.assignment);
  old.release();
  expect(p.assignment('same')).toEqual(next.assignment);
 });
 test('released slots are chosen before shared variants', () => {
  const p = new Participants();
  const players = Array.from({ length: 36 }, (_, i) => connect(p, String(i)));
  players[3].release();
  expect(connect(p, 'new').assignment.variant).toBe(players[3].assignment.variant);
 });
 test('a silent half-open connection expires, while client heartbeats renew its lease', () => {
  const p = new Participants();
  const sleeping = connect(p, 'sleep');
  const live = connect(p, 'live');
  p.touch('live', 30_000);
  p.expire(46_000);
  expect(sleeping.closed()).toBe(true);
  expect(p.assignment('sleep')).toBeUndefined();
  expect(live.closed()).toBe(false);
  expect(connect(p, 'sleep', -1, 47_000).assignment).toEqual(sleeping.assignment);
 });
 test('only the shooter receives a pocket payout, once across screens and retries', () => {
  const p = new Participants();
  const a = connect(p, 'a'), b = connect(p, 'b');
  p.track(101, 'a'); p.track(102, 'b');
  expect(p.award(101, 2)).toBe(true);
  expect(p.award(101, 2)).toBe(false);
  expect(a.events).toEqual([{ event: 'refill', data: { id: 101, count: 2 } }]);
  expect(b.events).toEqual([]);
  p.award(102, 1);
  expect(b.events).toEqual([{ event: 'refill', data: { id: 102, count: 1 } }]);
  expect(p.award(103, 1)).toBe(false);
 });
});
