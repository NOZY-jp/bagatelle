<script lang="ts">
	import { onMount } from 'svelte';
	import type { MarbleGallery } from '../../../lib/lab/marbles/gallery';
	import { MARBLE_VARIANTS, marbleVariantName } from '../../../lib/screen/marble-variants';

	let host: HTMLDivElement | undefined = $state();
	let gallery: MarbleGallery | undefined;
	let failed = $state<string | null>(null);

	const reset = (): void => gallery?.reset();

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

		import('../../../lib/lab/marbles/gallery')
			.then(({ createMarbleGallery }) => {
				if (disposed) return;
				gallery = createMarbleGallery(element);
			})
			.catch((error: unknown) => {
				failed = error instanceof Error ? error.message : String(error);
			});

		return () => {
			disposed = true;
			gallery?.dispose();
			gallery = undefined;
		};
	});
</script>

<svelte:window on:keydown={onKeydown} />

<div class="page">
	<header>
		<p class="eyebrow">LAB — MARBLES 7</p>
		<h1>ビー玉 7 色</h1>
		<p class="lede">
			`/lab/tray` と同じビー玉の 7 色です。中のリボンも地の色と同じ色味で、水色も入っています。玉はドラッグでそのまま動かせます（R で元の並び）。
		</p>
		<div class="legend">
			<div>
				<span class="label">色</span>
				<ul>
					{#each MARBLE_VARIANTS as variant (variant.id)}
						<li><i style="background: {variant.attenuation}"></i>{variant.index + 1} {variant.name}</li>
					{/each}
				</ul>
			</div>
		</div>
		<button type="button" onclick={reset}>並びを戻す (R)</button>
		{#if failed}<p class="failed">描画できませんでした: {failed}</p>{/if}
	</header>

	<div class="stage" bind:this={host}></div>

	<footer>
		<ol class="list">
			{#each MARBLE_VARIANTS as variant (variant.index)}
				<li>
					<span class="no">{String(variant.index + 1).padStart(2, '0')}</span>
					<i style="background: {variant.attenuation}"></i>
					{marbleVariantName(variant)}
				</li>
			{/each}
		</ol>
	</footer>
</div>

<style>
	.page {
		min-height: 100vh;
		display: grid;
		grid-template-columns: minmax(0, 1fr) 18rem;
		grid-template-rows: auto minmax(28rem, 1fr) auto;
		grid-template-areas:
			'head head'
			'stage legend'
			'list list';
		gap: 1.2rem 1.6rem;
		padding: 1.4rem 1.8rem 2rem;
		background: #efe9dd;
		color: #2b2118;
		font-family: 'Zen Kaku Gothic New', system-ui, sans-serif;
	}
	header {
		grid-area: head;
		max-width: 70rem;
	}
	.eyebrow {
		margin: 0 0 0.2rem;
		font-size: 0.7rem;
		letter-spacing: 0.18em;
		color: #8a7256;
	}
	h1 {
		margin: 0 0 0.4rem;
		font-size: 1.5rem;
		letter-spacing: 0.02em;
	}
	.lede {
		margin: 0 0 0.8rem;
		font-size: 0.85rem;
		line-height: 1.7;
		color: #5b4a38;
	}
	.legend {
		display: flex;
		gap: 2.4rem;
		margin-bottom: 0.9rem;
	}
	.label {
		font-size: 0.72rem;
		letter-spacing: 0.08em;
		color: #8a7256;
	}
	.legend ul {
		margin: 0.3rem 0 0;
		padding: 0;
		list-style: none;
		display: grid;
		gap: 0.15rem;
		font-size: 0.8rem;
	}
	.legend li {
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}
	i {
		width: 0.85rem;
		height: 0.85rem;
		border-radius: 999px;
		border: 1px solid rgba(0, 0, 0, 0.12);
		display: inline-block;
	}
	button {
		font: inherit;
		font-size: 0.8rem;
		padding: 0.4rem 0.9rem;
		border-radius: 999px;
		border: 1px solid #b9a184;
		background: #fffdf8;
		color: #3a2c20;
		cursor: pointer;
	}
	button:hover {
		background: #fff;
	}
	.stage {
		grid-area: stage;
		justify-self: center;
		width: 100%;
		max-width: 56rem;
		aspect-ratio: 1.25;
		min-height: 24rem;
		border-radius: 0.6rem;
		overflow: hidden;
		background: #e9dfcd;
	}
	.legend {
		grid-area: legend;
	}
	footer {
		grid-area: list;
	}
	.list {
		margin: 0;
		padding: 0;
		list-style: none;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
		gap: 0.28rem 1.2rem;
		font-size: 0.78rem;
	}
	.list li {
		display: flex;
		align-items: center;
		gap: 0.35rem;
	}
	.no {
		font-variant-numeric: tabular-nums;
		color: #8a7256;
		width: 1.2rem;
	}
	.failed {
		color: #a03030;
		font-size: 0.8rem;
	}
	@media (max-width: 980px) {
		.page {
			grid-template-columns: minmax(0, 1fr);
			grid-template-areas:
				'head'
				'legend'
				'stage'
				'list';
		}
	}
</style>
