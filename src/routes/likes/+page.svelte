<script lang="ts">
	import { onMount } from 'svelte';
	import { trackConnection } from '../../lib/realtime/connection';
	import type { LikesRuntime } from '../../lib/likes/runtime';

	let canvas: HTMLCanvasElement | undefined = $state();
	let host: HTMLDivElement | undefined = $state();
	let status: 'loading' | 'ready' | 'error' = $state('loading');
	let failure = $state('');

	function viewport() {
		return {
			width: Math.max(host?.clientWidth ?? window.innerWidth, 1),
			height: Math.max(host?.clientHeight ?? window.innerHeight, 1)
		};
	}

	onMount(() => {
		const element = host;
		const surface = canvas;
		if (!element || !surface) return;

		let runtime: LikesRuntime | null = null;
		let disposed = false;
		let releaseStream = () => {};

		import('../../lib/likes/runtime')
			.then(async ({ createLikesRuntime }) => {
				// 枠だけを見せる画面なので、数や文字は出さない（状態は検証用に
				// `window.__bagatelleLikes.state()` から読める）。
				const created = await createLikesRuntime({
					canvas: surface,
					viewport: viewport()
				});
				if (disposed) {
					created.dispose();
					return;
				}
				runtime = created;
				status = 'ready';

				// `/screen` の全埋めで抜けた玉の数が、サーバー経由でここへ来る。
				const joined = await fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'viewer' }) });
				if (!joined.ok) throw new Error('表示セッションを作成できませんでした');
				if (disposed) return;
				const seen = new Set<number>();
				const stream = new EventSource('/api/likes-stream');
				releaseStream = trackConnection(stream, 'viewer');
				stream.addEventListener('likes', (event: MessageEvent<string>) => {
					try {
						const data = JSON.parse(event.data) as { id: number; count: number; at: number };
						if (seen.has(data.id) || Date.now() - data.at > 60_000) return;
						seen.add(data.id);
						if (seen.size > 4096) seen.delete(seen.values().next().value!);
						created.enqueue(Number(data.count ?? 0));
					} catch {
						// 壊れたイベントは捨てる
					}
				});
			})
			.catch((error: unknown) => {
				status = 'error';
				failure = error instanceof Error ? error.message : String(error);
			});

		const observer = new ResizeObserver(() => {
			// リサイズは実行の内部（scene.resize）へ渡す。
			runtime?.resize(viewport());
		});
		observer.observe(element);

		return () => {
			disposed = true;
			observer.disconnect();
			releaseStream();
			runtime?.dispose();
			runtime = null;
		};
	});
</script>

<svelte:head>
	<title>いいね！ | bagatelle</title>
</svelte:head>

<div class="likes" bind:this={host}>
	<canvas bind:this={canvas} class="tray"></canvas>

	{#if status === 'error'}
		<p class="failure">読み込みに失敗しました: {failure}</p>
	{/if}
</div>

<style>
	.likes {
		position: fixed;
		inset: 0;
		background: #e6dfd3;
		overflow: hidden;
	}

	.tray {
		display: block;
		width: 100%;
		height: 100%;
	}

	.failure {
		position: absolute;
		left: 24px;
		bottom: 20px;
		margin: 0;
		font: 14px/1.5 system-ui, sans-serif;
		color: #7a3a26;
	}
</style>
