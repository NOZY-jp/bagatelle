<script lang="ts">
	import { onMount } from 'svelte';
	import { createCeiling, createPegLayout } from '../../lib/screen/config';

	let canvas: HTMLCanvasElement | undefined = $state();
	let count = $state(0);
	let received = $state(0);
	let connected = $state(false);
	let status: 'loading' | 'ready' | 'error' = $state('loading');
	let message = $state('');

	onMount(() => {
		if (!canvas) return;

		const element = canvas;
		let disposed = false;
		let cleanup = () => {};

		const viewport = () => ({
			width: Math.max(element.clientWidth, 1),
			height: Math.max(element.clientHeight, 1)
		});

		(async () => {
			try {
				// Rapier の WASM を含むため、ブラウザでのみ読み込む
				const [{ createBoardWorld }, { createBoardScene }] = await Promise.all([
					import('../../lib/screen/physics/world'),
					import('../../lib/screen/render/scene')
				]);
				if (disposed) return;

				const start = viewport();
				const pegs = createPegLayout(start.width, start.height);
				const ceiling = createCeiling(start.width, start.height);

				const scene = createBoardScene(element, pegs, ceiling, start);
				const world = await createBoardWorld({
					pegs,
					ceiling,
					width: start.width,
					height: start.height
				});
				if (disposed) {
					scene.destroy();
					world.destroy();
					return;
				}

				const onPointerDown = (event: PointerEvent) => {
					const rect = element.getBoundingClientRect();
					const x = event.clientX - rect.left - rect.width / 2;
					const y = rect.height / 2 - (event.clientY - rect.top);
					if (world.spawn(x, y)) count = world.ballCount();
				};
				element.addEventListener('pointerdown', onPointerDown);

				const observer = new ResizeObserver(() => scene.resize(viewport()));
				observer.observe(element);

				// サーバーからの投球を SSE で受ける
				const source = new EventSource('/api/stream');
				source.addEventListener('open', () => {
					connected = true;
				});
				source.addEventListener('error', () => {
					connected = false;
				});
				const onThrow = (event: MessageEvent<string>) => {
					try {
						const data = JSON.parse(event.data) as { power: number; angle: number };
						world.launch(data.power, data.angle);
						received += 1;
						count = world.ballCount();
					} catch {
						// 壊れたイベントは捨てる
					}
				};
				source.addEventListener('throw', onThrow);

				let frame = 0;
				let last = performance.now();

				const loop = (now: number) => {
					const dt = (now - last) / 1000;
					last = now;

					world.step(dt);
					const current = viewport();
					world.cull(current.width, current.height);

					scene.sync(world.balls());
					scene.render();

					const next = world.ballCount();
					if (next !== count) count = next;

					frame = requestAnimationFrame(loop);
				};
				frame = requestAnimationFrame(loop);
				status = 'ready';

				cleanup = () => {
					cancelAnimationFrame(frame);
					observer.disconnect();
					source.close();
					element.removeEventListener('pointerdown', onPointerDown);
					world.destroy();
					scene.destroy();
				};
			} catch (error) {
				status = 'error';
				message = error instanceof Error ? error.message : String(error);
			}
		})();

		return () => {
			disposed = true;
			cleanup();
		};
	});
</script>

<svelte:head>
	<title>盤面 | bagatelle</title>
</svelte:head>

<div class="board">
	<canvas bind:this={canvas}></canvas>

	<div class="hud">
		<p class="hint">クリックで玉を落とす / スマホから投球できます</p>
		<p class="count" data-testid="ball-count">玉 {count} 個</p>
		<p class="count" data-testid="throw-count">
			受信 {received} 件 / {connected ? '接続中' : '未接続'}
		</p>
	</div>

	{#if status !== 'ready'}
		<div class="overlay">
			{#if status === 'loading'}
				読み込み中…
			{:else}
				読み込みに失敗しました: {message}
			{/if}
		</div>
	{/if}
</div>

<style>
	.board {
		position: fixed;
		inset: 0;
		background: #0b0e14;
		overflow: hidden;
	}

	canvas {
		display: block;
		width: 100%;
		height: 100%;
		cursor: crosshair;
	}

	.hud {
		position: absolute;
		top: 16px;
		left: 20px;
		display: flex;
		flex-direction: column;
		gap: 4px;
		color: #c9d1e0;
		font: 14px/1.5 system-ui, sans-serif;
		pointer-events: none;
	}

	.hint {
		margin: 0;
		opacity: 0.65;
	}

	.count {
		margin: 0;
		font-variant-numeric: tabular-nums;
	}

	.overlay {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		color: #c9d1e0;
		font: 15px/1.6 system-ui, sans-serif;
		background: rgba(11, 14, 20, 0.85);
	}
</style>
