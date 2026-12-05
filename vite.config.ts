import adapter from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	// ngrok 経由で一時公開するときに Host ヘッダーで弾かれないようにする
	server: {
		allowedHosts: ['.ngrok-free.app', '.ngrok-free.dev', '.ngrok.app', '.ngrok.io']
	},
	plugins: [
		sveltekit({
			// /phone から /screen へ投球を送るために remote function（command）を使う
			experimental: { remoteFunctions: true },

			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},

			// Worker entry と Static Assets は adapter が生成する。
			adapter: adapter()
		})
	]
});
