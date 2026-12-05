<script lang="ts">
	import { onMount } from 'svelte';
	import type { TrayStudy } from '../../../lib/lab/tray/study';

	let host: HTMLDivElement | undefined = $state();
	let ready = $state(false);
	let failed = $state<string | null>(null);
	let muted = $state(false);
	let study: TrayStudy | undefined;

	const reset = (): void => {
		study?.reset();
	};

	const toggleSound = (): void => {
		muted = !muted;
		study?.setMuted(muted);
	};

	const onKeydown = (event: KeyboardEvent): void => {
		if (event.metaKey || event.ctrlKey || event.altKey) return;
		if (event.key === 'r' || event.key === 'R') {
			event.preventDefault();
			reset();
		}
	};

	onMount(() => {
		const element = host;
		if (!element) return;

		let disposed = false;

		import('../../../lib/lab/tray/study')
			.then(async ({ createTrayStudy }) => {
				const created = await createTrayStudy(element);
				if (disposed) {
					created.dispose();
					return;
				}
				study = created;
				created.setMuted(muted);
				(window as unknown as { __bagatelleTray?: TrayStudy }).__bagatelleTray = created;
				ready = true;
			})
			.catch((error: unknown) => {
				failed = error instanceof Error ? error.message : String(error);
			});

		return () => {
			disposed = true;
			study?.dispose();
			study = undefined;
			delete (window as unknown as { __bagatelleTray?: TrayStudy }).__bagatelleTray;
		};
	});
</script>

<svelte:head>
	<title>木の器と、真鍮の釘と、ビー玉。— bagatelle visual study</title>
	<meta
		name="description"
		content="工作で作った四角い無垢木の器に、立ち真鍮釘と完成版のガラスビー玉、実録音の衝突音を合わせた Three.js 試作。"
	/>
</svelte:head>

<svelte:window onkeydown={onKeydown} />

<div class="stage" class:ready>
	<div class="canvas" bind:this={host}></div>
	<div class="vignette" aria-hidden="true"></div>

	<div class="ui">
		<header class="top">
			<div class="lede">
				<div class="identity">
					<span class="chip">03</span>
					<div class="titles">
						<p class="eyebrow">BAGATELLE / VISUAL STUDY</p>
						<h1>木の器と、真鍮の釘と、ビー玉。</h1>
					</div>
				</div>

				<p class="note">
					<span class="note-lead">工作の木箱に、真鍮の釘とガラス玉。</span>
					底板と四辺の枠板をそれぞれ切り出して組んだ無垢木の器に、コリント盤と同じ立ち真鍮釘を十三本。完成版のビー玉をドラッグで投げると、玉同士はガラスの音、釘は「ピロ」、木の板は「カラン」と鳴ります。底板をつついても転がせます。
				</p>
			</div>

			<div class="hint">
				<span class="dot" aria-hidden="true"></span>
				<span class="hint-text">ドラッグで投げる / 底板をつつく</span>
				<a class="back" href="/lab/marble">01 ビー玉</a>
				<a class="back" href="/lab/wood">02 木片</a>
			</div>
		</header>

		<footer class="bottom">
			<div class="controls">
				<p class="meta">CRAFT TRAY + BRASS PINS + MARBLES — 試作 03</p>
				<button
					class="btn"
					type="button"
					onclick={toggleSound}
					aria-pressed={muted}
					title={muted ? '音を出す' : '音を消す'}
				>
					{muted ? '音を出す' : '音を消す'}
				</button>
				<button class="btn" type="button" onclick={reset}>
					配置を戻す <kbd>R</kbd>
				</button>
			</div>
		</footer>
	</div>

	{#if failed}
		<div class="error" role="alert">
			<p>描画を初期化できませんでした</p>
			<code>{failed}</code>
		</div>
	{/if}
</div>

<style>
	:global(html, body) {
		margin: 0;
		padding: 0;
		width: 100%;
		height: 100%;
		overflow: hidden;
		background: #e6dfd3;
		color: #241e18;
		font-family:
			'Hiragino Kaku Gothic ProN',
			'Yu Gothic',
			-apple-system,
			BlinkMacSystemFont,
			sans-serif;
		-webkit-font-smoothing: antialiased;
	}

	.stage {
		position: relative;
		width: 100vw;
		height: 100vh;
		overflow: hidden;
		--ink: #241e18;
		--muted: #7b7264;
		--line: rgba(36, 30, 24, 0.13);
		--vermillion: #d94c38;
	}

	.canvas {
		position: absolute;
		inset: 0;
		opacity: 0;
		transition: opacity 0.35s ease;
	}

	.stage.ready .canvas {
		opacity: 1;
	}

	.vignette {
		position: absolute;
		inset: 0;
		pointer-events: none;
		background: radial-gradient(
			ellipse 80% 75% at 50% 52%,
			transparent 55%,
			rgba(36, 26, 16, 0.08) 100%
		);
	}

	.ui {
		position: absolute;
		inset: 0;
		pointer-events: none;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		padding: 28px 36px 26px;
		box-sizing: border-box;
	}

	.top {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 24px;
		padding-bottom: 18px;
		border-bottom: 1px solid var(--line);
	}

	@media (max-width: 1000px), (max-height: 700px) {
		.top {
			border-bottom: none;
		}
	}

	.lede {
		max-width: 400px;
	}

	.identity {
		display: flex;
		align-items: center;
		gap: 14px;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 30px;
		height: 30px;
		background: var(--ink);
		color: #f3ede2;
		font-family: ui-monospace, 'SF Mono', Menlo, monospace;
		font-size: 11px;
		letter-spacing: 0.06em;
	}

	.eyebrow {
		margin: 0 0 2px;
		font-family: ui-monospace, 'SF Mono', Menlo, monospace;
		font-size: 10px;
		letter-spacing: 0.14em;
		color: var(--muted);
	}

	h1 {
		margin: 0;
		font-size: 19px;
		font-weight: 600;
		letter-spacing: 0.04em;
		line-height: 1.2;
	}

	.note {
		margin: 14px 0 0;
		font-size: 12px;
		line-height: 1.75;
		color: var(--muted);
	}

	.note-lead {
		display: block;
		margin-bottom: 4px;
		color: var(--ink);
		font-weight: 600;
	}

	.hint {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: 12px;
		color: var(--muted);
		pointer-events: auto;
	}

	.dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--vermillion);
	}

	.back {
		margin-left: 8px;
		color: var(--ink);
		text-decoration: none;
		padding-bottom: 2px;
		border-bottom: 1px solid rgba(36, 30, 24, 0.35);
	}

	.back:hover {
		border-bottom-color: var(--ink);
	}

	.bottom {
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
	}

	.controls {
		display: flex;
		align-items: center;
		gap: 12px;
		pointer-events: auto;
		flex-wrap: wrap;
	}

	.meta {
		margin: 0 6px 0 0;
		font-family: ui-monospace, 'SF Mono', Menlo, monospace;
		font-size: 10px;
		letter-spacing: 0.14em;
		color: var(--muted);
	}

	.btn {
		appearance: none;
		border: 1px solid var(--line);
		background: rgba(246, 241, 232, 0.65);
		backdrop-filter: blur(6px);
		color: var(--ink);
		font: inherit;
		font-size: 12px;
		padding: 6px 12px;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		transition: background 0.15s ease, border-color 0.15s ease;
	}

	.btn:hover {
		background: rgba(250, 246, 239, 0.92);
		border-color: rgba(36, 30, 24, 0.32);
	}

	kbd {
		font-family: ui-monospace, 'SF Mono', Menlo, monospace;
		font-size: 10px;
		padding: 1px 4px;
		border: 1px solid var(--line);
		color: var(--muted);
	}

	.error {
		position: absolute;
		inset: 0;
		display: grid;
		place-content: center;
		gap: 8px;
		background: rgba(230, 223, 211, 0.92);
		text-align: center;
	}
</style>
