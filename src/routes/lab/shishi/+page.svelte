<script lang="ts">
	import { onMount } from 'svelte';
	import { SHISHI_DEMO_DROP, SHISHI_DEMO_STAGE } from '../../../lib/lab/shishi/stage';
	import type { StageRuntime } from '../../../lib/screen/stage/runtime';

	let canvas: HTMLCanvasElement | undefined = $state();
	let host: HTMLDivElement | undefined = $state();
	let status: 'loading' | 'ready' | 'error' = $state('loading');
	let failure = $state('');
	let auto = $state(false);
	let drops = $state(0);
	let runtime: StageRuntime | null = null;
	let timer: ReturnType<typeof setInterval> | null = null;

	function viewport() {
		return {
			width: Math.max(host?.clientWidth ?? window.innerWidth, 1),
			height: Math.max(host?.clientHeight ?? window.innerHeight, 1)
		};
	}

	function dropBall() {
		runtime?.drop(SHISHI_DEMO_DROP.x, SHISHI_DEMO_DROP.z, 0, 1.2);
		drops += 1;
	}

	function toggleAuto() {
		auto = !auto;
		if (timer) {
			clearInterval(timer);
			timer = null;
		}
		if (auto) {
			dropBall();
			timer = setInterval(dropBall, 1600);
		}
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.code === 'Space') {
			event.preventDefault();
			dropBall();
		}
	}

	onMount(() => {
		const element = canvas;
		if (!element) return;
		let disposed = false;

		import('../../../lib/screen/stage/runtime')
			.then(async ({ createStageRuntime }) => {
				if (disposed) return;
				const created = await createStageRuntime({
					canvas: element,
					stage: SHISHI_DEMO_STAGE,
					viewport: viewport()
				});
				if (disposed) {
					created.dispose();
					return;
				}
				runtime = created;
				status = 'ready';
			})
			.catch((error: unknown) => {
				status = 'error';
				failure = error instanceof Error ? error.message : String(error);
			});

		const onResize = () => runtime?.resize(viewport());
		window.addEventListener('resize', onResize);

		return () => {
			disposed = true;
			window.removeEventListener('resize', onResize);
			if (timer) clearInterval(timer);
			runtime?.dispose();
			runtime = null;
		};
	});
</script>

<svelte:window on:keydown={onKeydown} />

<div class="page" bind:this={host}>
	<canvas bind:this={canvas}></canvas>
	<div class="hud">
		<div class="title">鹿威し — 逆 T 字が玉を左右に交互へ振り分ける</div>
		<div class="hint">
			「玉を落とす」か Space で、羽根の少し横から玉を落とします。動力は
			ありません。玉の重みで羽根が回り、−45°〜+45° のストッパー釘で止まり、
			倒れた側に留まるので、次の玉は反対側へ振り分けられます。
		</div>
		<div class="buttons">
			<button onclick={dropBall} disabled={status !== 'ready'}>玉を落とす</button>
			<button class:on={auto} onclick={toggleAuto} disabled={status !== 'ready'}>
				自動で落とす{auto ? '（停止）' : ''}
			</button>
			<span class="count">落とした玉: {drops}</span>
		</div>
		{#if status === 'loading'}
			<div class="status">準備中…</div>
		{:else if status === 'error'}
			<div class="status error">読み込みに失敗しました: {failure}</div>
		{/if}
	</div>
</div>

<style>
	.page {
		position: fixed;
		inset: 0;
		background: #e6dfd3;
	}
	canvas {
		display: block;
		width: 100%;
		height: 100%;
	}
	.hud {
		position: absolute;
		left: 24px;
		top: 20px;
		display: flex;
		flex-direction: column;
		gap: 10px;
		max-width: 520px;
		font-family: 'Hiragino Sans', 'Noto Sans JP', system-ui, sans-serif;
		color: #3b3228;
	}
	.title {
		font-size: 18px;
		font-weight: 600;
		letter-spacing: 0.02em;
	}
	.hint {
		font-size: 13px;
		line-height: 1.7;
		color: #5a4e40;
		background: rgba(255, 252, 246, 0.72);
		border: 1px solid rgba(90, 78, 64, 0.16);
		border-radius: 10px;
		padding: 10px 12px;
	}
	.buttons {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	button {
		font: inherit;
		font-size: 13px;
		padding: 8px 14px;
		border-radius: 999px;
		border: 1px solid #b9a88f;
		background: #fffdf8;
		color: #4a3f33;
		cursor: pointer;
	}
	button:hover:not(:disabled) {
		background: #f6eee0;
	}
	button.on {
		background: #f7b7c8;
		border-color: #e39ab0;
	}
	button:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.count {
		font-size: 12px;
		color: #6b5c4a;
	}
	.status {
		font-size: 13px;
		color: #6b5c4a;
	}
	.status.error {
		color: #a33a3a;
	}
</style>
