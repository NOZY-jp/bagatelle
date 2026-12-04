import adapter from '@sveltejs/adapter-bun';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		sveltekit({
			// /phone から /screen へ投球を送るために remote function（command）を使う
			experimental: { remoteFunctions: true },

			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},

			// 常駐する Bun サーバーを生成する。起動は `bun ./build`。
			// 配備は自宅サーバーの Bun 1 プロセスを第一候補とする（docs/infra.md）。
			adapter: adapter()
		})
	]
});
