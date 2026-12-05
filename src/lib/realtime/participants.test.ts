import { expect, test } from 'bun:test';
import { allocateVariant } from './participants';

test('36 active participants receive distinct variants before sharing', () => {
 const active: number[] = [];
 for (let i=0;i<36;i++) active.push(allocateVariant(active, -1, () => 0));
 expect(new Set(active).size).toBe(36);
 expect(allocateVariant([...active, 0], -1, () => 0)).toBe(1);
});
test('avoid the previous reload skin when another least-used variant is available', () => {
 expect(allocateVariant([], 0, () => 0)).toBe(1);
 expect(allocateVariant(Array.from({length:35},(_,i)=>i), 35, () => 0)).toBe(35);
});
test('a disconnected participant does not reserve an active slot', () => {
 const active=Array.from({length:36},(_,i)=>i).filter(i=>i!==7);
 expect(allocateVariant(active, -1, () => 0)).toBe(7);
});
