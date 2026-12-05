/**
 * 参加者の識別（§6.1・§6.2）。
 *
 * 色と番号から「誰の玉か」を表す。純関数だけ（Cookie・Rapier・Three に依存しない）。
 *
 * - 表記は「1 あお #12」（色の番号・色名・番号）。**色だけで意味を伝えない**ので、
 *   色名と番号は必ず併記する。
 * - 同じ色でも番号が違えば別人。参加人数は玉の持ち主を (色, 番号) で数える。
 * - 番号がぶつかったら末尾を 1 つずらす（99 の次は 1）。ずらすのは `player.ts` の
 *   `assignIdentity`（ID から決める 1 か所）。
 */
import { PLAYER_COLOR_COUNT, playerColor } from './colors';

/** 誰の玉か。`color` は 0..5（`colors.ts` の並び）、`number` は 1..99。 */
export type Identity = { color: number; number: number };

/** 番号の上限（2 桁）。 */
export const MAX_NUMBER = 99;

/** 色の番号と色名。「1 あお」。 */
export function colorLabel(color: number): string {
	const index = Number.isFinite(color) ? Math.abs(Math.trunc(color)) : 0;
	return `${(index % PLAYER_COLOR_COUNT) + 1} ${playerColor(index).name}`;
}

/** 参加者の表記。「1 あお #12」。 */
export function identityLabel(identity: Identity): string {
	return `${colorLabel(identity.color)} #${identity.number}`;
}

/** 電話の「あなたは …」（§6.1・§8.2）。 */
export function phoneIdentityLine(identity: Identity): string {
	return `あなたは ${identityLabel(identity)}`;
}

/** 玉に描く番号（2 桁。1 → 01）。 */
export function ballNumberText(number: number): string {
	const safe = Number.isFinite(number) ? Math.trunc(number) : 0;
	const wrapped = ((safe % MAX_NUMBER) + MAX_NUMBER) % MAX_NUMBER;
	return String(wrapped === 0 ? MAX_NUMBER : wrapped).padStart(2, '0');
}

/** 持ち主の同一性キー（色の番号と番号の組）。同じ色でも番号が違えば別。 */
export function ownerKey(owner: number, number: number): string {
	return `${owner}:${number}`;
}

/**
 * 盤面の玉の持ち主の数（§6.1「参加人数は盤面の玉の持ち主の数」）。
 * 玉の `owner` は色の番号（`colors.ts` の並び）、`number` は玉に描く番号。
 */
export function countParticipants(balls: Iterable<{ owner: number; number: number }>): number {
	const owners = new Set<string>();
	for (const ball of balls) owners.add(ownerKey(ball.owner, ball.number));
	return owners.size;
}

/** 番号を 1 つ進める（99 の次は 1）。 */
export function nextNumber(number: number): number {
	return number >= MAX_NUMBER ? 1 : number + 1;
}

/**
 * 番号が既に使われていれば、空いている番号まで 1 つずつずらす（§6.3）。
 * 色は変えない（6 色を超えたら色を繰り返し、番号で区別する）。
 * 99 人ぶんすべて使われていたら、ずらさずにそのまま返す。
 */
export function resolveIdentity(base: Identity, taken: Iterable<number>): Identity {
	const used = new Set(taken);
	let number = base.number;
	for (let tries = 0; tries < MAX_NUMBER; tries++) {
		if (!used.has(number)) return { color: base.color, number };
		number = nextNumber(number);
	}
	return { color: base.color, number: base.number };
}
