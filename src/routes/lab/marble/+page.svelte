<script lang="ts">
	import { onMount } from 'svelte';
	import type { MarbleStudy } from '../../../lib/lab/marble/study';

	let host: HTMLDivElement | undefined = $state();
	let ready = $state(false);
	let failed = $state<string | null>(null);
	let muted = $state(false);
	let study: MarbleStudy | undefined;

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

		import('../../../lib/lab/marble/study')
			.then(async ({ createMarbleStudy }) => {
				const created = await createMarbleStudy(element);
				if (disposed) {
					created.dispose();
					return;
				}
				study = created;
				created.setMuted(muted);
				// A handle for the lab's browser checks; harmless outside them.
				(window as unknown as { __bagatelle?: MarbleStudy }).__bagatelle = created;
				ready = true;
			})
			.catch((error: unknown) => {
				failed = error instanceof Error ? error.message : String(error);
			});

		return () => {
			disposed = true;
			study?.dispose();
			study = undefined;
			delete (window as unknown as { __bagatelle?: MarbleStudy }).__bagatelle;
		};
	});
</script>

<svelte:head>
	<title>ガラス玉と、静かな光。— bagatelle visual study</title>
	<meta
		name="description"
		content="世界のアソビ大全51のビジュアルテイストを手がかりにした、bagatelle の Three.js 試作画面。固定のスタジオ照明と厚みのあるガラス玉。"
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
					<span class="chip">01</span>
					<div class="titles">
						<p class="eyebrow">BAGATELLE / VISUAL STUDY</p>
						<h1>ガラス玉と、静かな光。</h1>
					</div>
				</div>

				<p class="note">
					<span class="note-lead">木の盤面に、ガラス玉。</span>
					玉をつかんで投げると、木の盤を転がってペグや縁で跳ね返ります。盤面を軽くつつけば近くの玉が転がります。落ち着いたスタジオ照明のもと、厚みのあるガラスと使い込んだ表面を眺める試作です。世界のアソビ大全51
					の、やわらかな照明と手に取れそうな質感を手がかりにしています。
				</p>
			</div>

			<div class="hint">
				<span class="dot" aria-hidden="true"></span>
				<span class="hint-text">ドラッグで投げる / 盤面をつつく</span>
				<a class="back" href="/">雛形へ戻る</a>
			</div>
		</header>

		<footer class="bottom">
			<div class="controls">
				<p class="meta">GLASS / WOOD / LIGHT — 試作 02</p>
				<button
					class="sound"
					type="button"
					onclick={toggleSound}
					aria-pressed={muted}
					title={muted ? '音を出す' : '音を消す'}
				>
					{#if muted}
						<svg class="sound-icon" viewBox="0 0 16 16" aria-hidden="true">
							<path d="M2.5 6h2.1l3-2.5v9l-3-2.5H2.5z" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" />
							<path d="M10.6 6.2l2.8 3.6M13.4 6.2l-2.8 3.6" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" />
						</svg>
						<span>音を出す</span>
					{:else}
						<svg class="sound-icon" viewBox="0 0 16 16" aria-hidden="true">
							<path d="M2.5 6h2.1l3-2.5v9l-3-2.5H2.5z" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" />
							<path d="M10.2 5.6a3.2 3.2 0 0 1 0 4.8M12.1 3.9a5.6 5.6 0 0 1 0 8.2" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" />
						</svg>
						<span>音を消す</span>
					{/if}
				</button>
				<button class="reset" type="button" onclick={reset} title="R">
					<svg class="reset-icon" viewBox="0 0 16 16" aria-hidden="true">
						<path
							d="M13.2 8a5.2 5.2 0 1 1-1.75-3.9"
							fill="none"
							stroke="currentColor"
							stroke-width="1.15"
							stroke-linecap="round"
						/>
						<path
							d="M13.1 1.6v3.1H10"
							fill="none"
							stroke="currentColor"
							stroke-width="1.15"
							stroke-linecap="round"
							stroke-linejoin="round"
						/>
					</svg>
					<span>配置を戻す</span>
					<span class="key" aria-hidden="true">R</span>
				</button>
			</div>
		</footer>
	</div>

	{#if failed}
		<p class="failure">WebGL シーンを初期化できませんでした: {failed}</p>
	{/if}
</div>

<style>
	.stage {
		--paper: #f1eadf;
		--ink: #221e18;
		--muted: #7b7264;
		--line: rgba(34, 30, 24, 0.16);
		--accent: #d9503a;
		position: fixed;
		inset: 0;
		overflow: hidden;
		background: var(--paper);
		color: var(--ink);
		font-family:
			'Hiragino Sans', 'Hiragino Kaku Gothic ProN', 'Noto Sans JP', system-ui, sans-serif;
		-webkit-font-smoothing: antialiased;
	}

	.canvas {
		position: absolute;
		inset: 0;
		opacity: 0;
		transition: opacity 1.1s ease;
	}

	.ready .canvas {
		opacity: 1;
	}

	.vignette {
		position: absolute;
		inset: 0;
		pointer-events: none;
		background: radial-gradient(125% 95% at 50% 44%, transparent 58%, rgba(58, 45, 29, 0.09) 100%);
	}

	.ui {
		position: absolute;
		inset: 0;
		padding: clamp(18px, 2.6vw, 34px) clamp(18px, 3.2vw, 44px) clamp(20px, 2.8vw, 36px);
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		pointer-events: none;
		opacity: 0;
		transition: opacity 0.9s ease 0.25s;
	}

	.ready .ui {
		opacity: 1;
	}

	.top {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 24px;
		padding-bottom: clamp(12px, 1.4vw, 18px);
		border-bottom: 1px solid var(--line);
	}

	/* On a narrow or short window the rule lands on the board and reads as a
	   seam cut through the glass. Drop it there rather than draw a line
	   across the scene. */
	@media (max-width: 1000px), (max-height: 700px) {
		.top {
			border-bottom-color: transparent;
		}
	}

	.lede {
		max-width: 42ch;
		min-width: 0;
	}

	.identity {
		display: flex;
		align-items: center;
		gap: 14px;
		min-width: 0;
	}

	.chip {
		display: inline-grid;
		place-items: center;
		width: 32px;
		height: 32px;
		background: var(--ink);
		color: var(--paper);
		font-family: ui-monospace, 'SFMono-Regular', Menlo, monospace;
		font-size: 12px;
		letter-spacing: 0.04em;
		flex: none;
	}

	.eyebrow {
		margin: 0;
		font-size: 9px;
		font-weight: 600;
		letter-spacing: 0.26em;
		color: var(--muted);
		line-height: 1;
	}

	h1 {
		margin: 7px 0 0;
		font-size: clamp(17px, 1.7vw, 22px);
		font-weight: 600;
		letter-spacing: 0.06em;
		line-height: 1.2;
		white-space: nowrap;
	}

	.hint {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 11px;
		letter-spacing: 0.06em;
		color: var(--muted);
		padding-top: 4px;
		white-space: nowrap;
	}

	.dot {
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background: var(--accent);
	}

	.back {
		pointer-events: auto;
		margin-left: 14px;
		color: var(--ink);
		text-decoration: none;
		border-bottom: 1px solid var(--line);
		padding-bottom: 2px;
		transition: border-color 0.25s ease;
	}

	.back:hover {
		border-color: var(--ink);
	}

	.bottom {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 32px;
	}

	.note {
		margin: 16px 0 0;
		max-width: 40ch;
		font-size: 11px;
		line-height: 1.9;
		letter-spacing: 0.01em;
		color: #6e6557;
	}

	.note-lead {
		display: block;
		margin-bottom: 4px;
		color: var(--ink);
		font-weight: 600;
		letter-spacing: 0.03em;
	}

	.meta {
		margin: 0;
		white-space: nowrap;
		font-family: ui-monospace, 'SFMono-Regular', Menlo, monospace;
		font-size: 9px;
		letter-spacing: 0.18em;
		color: var(--muted);
	}

	.controls {
		display: flex;
		align-items: center;
		gap: 18px;
		flex-wrap: wrap;
	}

	.reset,
	.sound {
		pointer-events: auto;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 8px 12px 8px 11px;
		border: 1px solid var(--line);
		border-radius: 2px;
		background: rgba(243, 237, 227, 0.5);
		color: var(--ink);
		font: inherit;
		font-size: 11px;
		letter-spacing: 0.06em;
		line-height: 1;
		cursor: pointer;
		backdrop-filter: blur(6px);
		transition:
			border-color 0.25s ease,
			background 0.25s ease,
			color 0.25s ease;
	}

	.sound[aria-pressed='true'] {
		color: var(--muted);
	}

	.reset:hover,
	.sound:hover {
		border-color: rgba(34, 30, 24, 0.4);
		background: rgba(252, 248, 241, 0.82);
	}

	.reset:active,
	.sound:active {
		transform: translateY(1px);
	}

	.reset:focus-visible,
	.sound:focus-visible {
		outline: 1px solid var(--accent);
		outline-offset: 3px;
	}

	.reset-icon,
	.sound-icon {
		width: 13px;
		height: 13px;
		flex: none;
		color: var(--muted);
	}

	.key {
		font-family: ui-monospace, 'SFMono-Regular', Menlo, monospace;
		font-size: 8.5px;
		letter-spacing: 0.06em;
		color: var(--muted);
		border: 1px solid var(--line);
		border-radius: 2px;
		padding: 3px 4px 2px;
		line-height: 1;
	}

	.failure {
		position: absolute;
		inset: auto 24px 96px;
		margin: 0;
		font-size: 12px;
		line-height: 1.7;
		color: #8c2f1f;
	}

	@media (max-width: 720px) {
		.top {
			align-items: flex-end;
		}

		h1 {
			font-size: 16px;
		}

		.eyebrow {
			font-size: 8px;
			letter-spacing: 0.2em;
		}

		.hint-text {
			display: none;
		}

		.back {
			margin-left: 0;
		}

		.note {
			max-width: 30ch;
			font-size: 10.5px;
			line-height: 1.8;
			margin-top: 12px;
		}

		.meta {
			font-size: 8px;
			letter-spacing: 0.12em;
		}

		.dot {
			display: none;
		}
	}
</style>
