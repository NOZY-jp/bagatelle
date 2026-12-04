/**
 * テスト専用の Cookie の入れ物（アプリからは import しない）。
 *
 * SvelteKit の `cookies` と同じ `get` / `set` だけを持つ。`set` に渡された属性を
 * `writes` に残すので、HttpOnly・SameSite・Path・Max-Age をテストで確かめられる。
 */
import type { PlayerCookieJar } from './player';

export type TestJar = PlayerCookieJar & {
	writes: { name: string; value: string; options: Record<string, unknown> }[];
	read(name: string): string | undefined;
};

export function createTestJar(initial: Record<string, string> = {}): TestJar {
	const store = new Map(Object.entries(initial));
	const writes: { name: string; value: string; options: Record<string, unknown> }[] = [];

	return {
		writes,
		get(name) {
			return store.get(name);
		},
		set(name, value, options) {
			writes.push({ name, value, options: options as Record<string, unknown> });
			store.set(name, value);
		},
		read(name) {
			return store.get(name);
		}
	};
}
