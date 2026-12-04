/**
 * プレイヤーの Cookie（§9.2・§9.6）。
 *
 * 玉数はサーバーの DB ではなく Cookie に持つ。値は「ID と玉数」だけで、個人情報は持たない。
 * **Cookie の文字列を読み書きするのはこのファイルだけ**。ルートハンドラは `loadPlayer` /
 * `savePlayer` を通す（値の形式や属性をルートで組み立てない）。
 *
 * 属性: HttpOnly（JS から読めない）・SameSite=Lax・Path=/・30 日。
 */

/** Cookie 名。 */
export const PLAYER_COOKIE = 'player';

/** 初回の玉数（§3.1）。 */
export const STARTING_BALLS = 10;

/** Cookie の寿命（秒）。30 日。 */
export const COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

/** 玉数として受け付ける上限。壊れた値で巨大な数を持ち込ませないための歯止め。 */
const MAX_BALLS = 1_000_000;

export type Player = {
	/** 推測困難な ID（UUID）。個人情報は持たない。 */
	id: string;
	/** 残りの玉数（0 以上の整数）。 */
	balls: number;
};

/**
 * Cookie の読み書きに必要な最小の口。SvelteKit の `cookies` がそのまま入る。
 * テストでは同じ形の入れ物を渡す。
 */
export type PlayerCookieJar = {
	get(name: string): string | undefined;
	set(
		name: string,
		value: string,
		options: {
			httpOnly?: boolean;
			sameSite?: 'lax' | 'strict' | 'none';
			path?: string;
			maxAge?: number;
			secure?: boolean;
		}
	): void;
};

/** 電話に返すプレイヤーの見え方（/api/me）。 */
export type PlayerView = { id: string; color: number; number: number; balls: number };

/** ID の形。UUID と、将来の短い ID の両方を受ける。 */
const ID_PATTERN = /^[0-9a-zA-Z-]{8,64}$/;

/** Cookie の値の形。`<id>:<balls>`。 */
const VALUE_PATTERN = /^([0-9a-zA-Z-]{8,64}):(\d{1,7})$/;

/** 玉数を 0 以上の整数に丸める。 */
export function normalizeBalls(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.min(Math.max(Math.trunc(value), 0), MAX_BALLS);
}

/** Cookie の値を読む。壊れていれば null（呼び出し側が新しい ID を発行する）。 */
export function parsePlayerCookie(raw: string | undefined | null): Player | null {
	if (!raw) return null;
	const match = VALUE_PATTERN.exec(raw);
	if (!match) return null;

	const [, id, balls] = match;
	if (!ID_PATTERN.test(id)) return null;

	return { id, balls: normalizeBalls(Number(balls)) };
}

/** Cookie の値を作る。 */
export function serializePlayerCookie(player: Player): string {
	return `${player.id}:${normalizeBalls(player.balls)}`;
}

/** 新しい ID を作る（推測困難な UUID）。 */
function newPlayerId(): string {
	return crypto.randomUUID();
}

/** 初回のプレイヤー。 */
export function createPlayer(): Player {
	return { id: newPlayerId(), balls: STARTING_BALLS };
}

/**
 * Cookie からプレイヤーを読む。無い・壊れていれば新しく作って Cookie を発行する。
 * 有効な Cookie があるときは書き直さない（無駄な Set-Cookie を出さない）。
 */
export function loadPlayer(jar: PlayerCookieJar): Player {
	const existing = parsePlayerCookie(jar.get(PLAYER_COOKIE));
	if (existing) return existing;

	const player = createPlayer();
	savePlayer(jar, player);
	return player;
}

/** Cookie にプレイヤーを書く。玉数は 0 以上の整数に丸める。 */
export function savePlayer(jar: PlayerCookieJar, player: Player): Player {
	const next = { id: player.id, balls: normalizeBalls(player.balls) };
	jar.set(PLAYER_COOKIE, serializePlayerCookie(next), {
		httpOnly: true,
		sameSite: 'lax',
		path: '/',
		maxAge: COOKIE_MAX_AGE_SECONDS,
		// 会場は http の LAN で動かす（設計書は Secure を求めていない。値は玉数だけ）。
		secure: false
	});
	return next;
}

/** 1 球使う。0 球なら減らさない（マイナスにしない）。 */
export function spendBall(player: Player): Player {
	return { id: player.id, balls: Math.max(normalizeBalls(player.balls) - 1, 0) };
}

/** 玉数を足す（負の値で減らす）。0 未満にはしない。 */
export function addBalls(player: Player, delta: number): Player {
	return { id: player.id, balls: normalizeBalls(normalizeBalls(player.balls) + delta) };
}

/**
 * 色と番号を ID から決める（§6.1）。
 * 色は 6 色の番号（0..5）、番号は ID の末尾 2 桁（16 進）から 1..99。
 * #16 でパレットと番号規則を詰めるときは、この関数だけを差し替える。
 */
export function identityFor(id: string): { color: number; number: number } {
	let hash = 2166136261;
	for (let i = 0; i < id.length; i++) {
		hash ^= id.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}

	const hex = id.replace(/[^0-9a-f]/gi, '').toLowerCase();
	const tail = Number.parseInt(hex.slice(-2), 16);

	return {
		color: (hash >>> 0) % 6,
		number: Number.isFinite(tail) ? 1 + (tail % 99) : 1
	};
}

/** 電話に返す形（§8.2）。 */
export function playerView(player: Player): PlayerView {
	const identity = identityFor(player.id);
	return { id: player.id, color: identity.color, number: identity.number, balls: player.balls };
}
