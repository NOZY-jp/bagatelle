import { expect, test } from 'bun:test';
import { PhoneSession, PHONE } from './session';

for (const hz of [30, 60, 120]) test(`pocket stock falls, bounces and joins an occupied pile at ${hz} Hz`, () => {
 const s = new PhoneSession();
 for (let i = 0; i < hz * 2; i++) s.step(1 / hz);
 const original = new Set(s.stock.map(b => b.id));
 s.addStock(2, -1);
 s.addStock(1, -1); // Consecutive awards must not spawn coincident disks.
 expect(s.stock.length).toBe(PHONE.stock + 3);
 const additions = s.stock.filter(b => !original.has(b.id));
 expect(additions.every(b => b.z < 0 && b.vz === 0)).toBe(true);
 const start = additions.map(b => b.z);
 for (let i = 0; i < hz / 2; i++) s.step(1 / hz);
 additions.forEach((b, i) => {
  expect(b.z).toBeGreaterThan(start[i] + 1);
  expect(b.vz).toBeGreaterThan(5);
 });
 let bounced = false;
 for (let i = 0; i < hz * 4; i++) {
  s.step(1 / hz);
  if (additions.some(b => b.vz < -0.5)) bounced = true;
 }
 expect(bounced).toBe(true);
 expect(s.stock.length).toBe(PHONE.stock + 3);
 expect(new Set(s.stock.map(b => b.id)).size).toBe(s.stock.length);
 expect(s.stock.every(b => Number.isFinite(b.x + b.z) && b.z < 9)).toBe(true);
 expect(s.begin()).toBe(true);
 s.draw(PHONE.pull); s.end();
 for (let i = 0; i < hz * 4; i++) s.step(1 / hz);
 expect(s.counts.exits).toBe(1);
 expect(s.stock.length).toBe(PHONE.stock + 2);
});
