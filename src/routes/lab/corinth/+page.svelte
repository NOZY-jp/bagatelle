<script lang="ts">
	import { onMount } from 'svelte';
	import type { CorinthStudy } from '../../../lib/lab/corinth/study';

	let host: HTMLDivElement | undefined = $state();
	let ready = $state(false);
	let failed = $state<string | null>(null);
	let muted = $state(false);
	let study: CorinthStudy | undefined;

	// Mirrors the board's own state, pushed from the render loop so the gauge and
	// the counter track the physics rather than a guess made here.
	let charge = $state(0);
	let charging = $state(false);
	let shots = $state(0);
	let score = $state(0);
	let live = $state(0);

	const launch = (): void => {
		study?.launch();
	};

	const reset = (): void => {
		study?.reset();
	};

	const toggleSound = (): void => {
		muted = !muted;
		study?.setMuted(muted);
	};

	onMount(() => {
		const element = host;
		if (!element) return;

		let disposed = false;

		import('../../../lib/lab/corinth/study')
			.then(async ({ createCorinthStudy }) => {
				const created = await createCorinthStudy(element, (hud) => {
					charge = hud.charge;
					charging = hud.charging;
					shots = hud.shots;
					score = hud.score;
					live = hud.live;
				});
				if (disposed) {
					created.dispose();
					return;
				}
				study = created;
				created.setMuted(muted);
				(window as unknown as { __bagatelleCorinth?: CorinthStudy }).__bagatelleCorinth = created;
				ready = true;
			})
			.catch((error: unknown) => {
				failed = error instanceof Error ? error.message : String(error);
			});

		return () => {
			disposed = true;
			study?.dispose();
			study = undefined;
			delete (window as unknown as { __bagatelleCorinth?: CorinthStudy }).__bagatelleCorinth;
		};
	});

</script>

<svelte:head>
	<title>工作コリントゲーム — bagatelle visual study</title>
	<meta
		name="description"
		content="工作木材で組んだ縦長コリントゲームの筐体試作。曲げ木のアーチに沿って流れる木目、真鍮の丸頭釘、輪ゴムのバンパー、丸シールの得点ポケット。"
	/>
</svelte:head>

<div class="stage" class:ready>
	<div class="canvas" bind:this={host}></div>
	<div class="vignette" aria-hidden="true"></div>

	<div class="ui">
		<header class="top">
			<div class="lede">
				<div class="identity">
					<span class="chip">04</span>
					<div class="titles">
						<p class="eyebrow">BAGATELLE / VISUAL STUDY</p>
						<h1>工作コリントゲーム。</h1>
					</div>
				</div>

				<p class="note">
					<span class="note-lead">曲げ木のアーチを、真鍮の釘が待つ。</span>
					縦長の工作木枠に、薄い板を曲げたアーチと、丸頭の真鍮釘を打った盤面。右のレーンから撃ち出したビー玉がアーチを回り、輪ゴムのバンパーと釘に弾かれて丸シールのポケットへ落ちます。押し続けた長さで発射の強さが変わり、撃つたびに次の色玉がレーンへ自動で装填されます。R でリセット。
				</p>
			</div>

			<div class="hint">
				<span class="dot" aria-hidden="true"></span>
				<span class="hint-text">押し続けて離す / Space 長押しで発射</span>
				<a class="back" href="/lab/tray">03 木の器</a>
				<a class="back" href="/lab/wood">02 木片</a>
			</div>
		</header>

		<footer class="bottom">
			<div class="controls">
				<div class="gauge" class:live={charging} aria-hidden="true">
					<span class="gauge-fill" style="--charge:{charge}"></span>
				</div>
				<p class="meta">
					CRAFT CORINTH — 試作 04{shots > 0 ? ` / ${shots} 発` : ''}{live > 0
						? ` / 盤上 ${live}`
						: ''}{score > 0 ? ` / ${score} 点` : ''}
				</p>
				<button class="btn" type="button" onclick={launch}>発射 <kbd>Space</kbd></button>
				<button
					class="btn"
					type="button"
					onclick={toggleSound}
					aria-pressed={muted}
					title={muted ? '音を出す' : '音を消す'}
				>
					{muted ? '音を出す' : '音を消す'}
				</button>
				<button class="btn" type="button" onclick={reset}>リセット <kbd>R</kbd></button>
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
		background: #e5ded2;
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

	.canvas :global(canvas) {
		cursor: pointer;
	}

	.vignette {
		position: absolute;
		inset: 0;
		pointer-events: none;
		background: radial-gradient(
			ellipse 82% 78% at 50% 52%,
			transparent 56%,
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
		max-width: 352px;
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
		font-size: 20px;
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
		flex-wrap: wrap;
		justify-content: flex-end;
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

	.gauge {
		position: relative;
		width: 92px;
		height: 8px;
		border: 1px solid var(--line);
		background: rgba(246, 241, 232, 0.6);
		overflow: hidden;
		flex: 0 0 auto;
	}

	.gauge-fill {
		position: absolute;
		inset: 0;
		transform-origin: left center;
		transform: scaleX(var(--charge, 0));
		background: var(--muted);
		transition: background 0.1s ease;
	}

	.gauge.live .gauge-fill {
		background: var(--vermillion);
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
		background: rgba(229, 222, 210, 0.92);
		text-align: center;
	}
</style>
