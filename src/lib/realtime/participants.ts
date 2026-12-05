import { MARBLE_VARIANT_COUNT } from '../screen/marble-variants';

/** Choose among least used active variants; avoid the previous page's if possible. */
export function allocateVariant(active: number[], avoid = -1, random = Math.random): number {
 const counts = Array<number>(MARBLE_VARIANT_COUNT).fill(0);
 for (const variant of active) counts[variant]++;
 const min = Math.min(...counts);
 let candidates = counts.flatMap((n, i) => n === min ? [i] : []);
 const other = candidates.filter(i => i !== avoid);
 if (other.length) candidates = other;
 return candidates[Math.floor(random() * candidates.length)];
}
