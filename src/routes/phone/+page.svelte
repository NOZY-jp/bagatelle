<script lang="ts">
	import { fire } from './board.remote';

	let angleDeg = $state(10);
	let powerPct = $state(70);
	let randomPct = $state(0);
	let side = $state<'left' | 'right'>('right');
	let status = $state('向きと強さを決めて、下の面をタップしてください');
	let busy = $state(false);
	let sent = $state(0);

	async function launch() {
		if (busy) return;
		busy = true;
		try {
			const result = await fire({
				angle: (angleDeg * Math.PI) / 180,
				power: powerPct / 100,
				randomness: randomPct / 100,
				side
			});
			sent += 1;
			status = `送信しました（#${result.id}）`;
		} catch (error) {
			status = `送信に失敗しました: ${error instanceof Error ? error.message : String(error)}`;
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head>
	<title>発射台 | bagatelle</title>
	<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
</svelte:head>

<main class="phone">
	<h1>発射台</h1>

	<div class="controls">
		<div class="row side">
			<span>入れる側</span>
			<div class="sides">
				<button
					type="button"
					class:active={side === 'left'}
					onclick={() => (side = 'left')}
					data-testid="side-left"
				>
					左
				</button>
				<button
					type="button"
					class:active={side === 'right'}
					onclick={() => (side = 'right')}
					data-testid="side-right"
				>
					右
				</button>
			</div>
		</div>

		<label class="row">
			<span>向き</span>
			<input
				type="range"
				min="0"
				max="45"
				step="1"
				bind:value={angleDeg}
				data-testid="angle"
			/>
			<output>{angleDeg}°</output>
		</label>

		<label class="row">
			<span>強さ</span>
			<input
				type="range"
				min="40"
				max="100"
				step="1"
				bind:value={powerPct}
				data-testid="power"
			/>
			<output>{powerPct}%</output>
		</label>

		<label class="row">
			<span>ぶれ</span>
			<input
				type="range"
				min="0"
				max="100"
				step="1"
				bind:value={randomPct}
				data-testid="randomness"
			/>
			<output>{randomPct}%</output>
		</label>
		<p class="note" data-testid="randomness-note">
			ぶれ {randomPct}%（100% で角度 ±14°・強さ ±15%）
		</p>
	</div>

	<button class="fire" onclick={launch} disabled={busy} data-testid="fire">
		<span class="fire-label">タップして発射</span>
		<span class="fire-count">送信 {sent} 回</span>
	</button>

	<p class="status" data-testid="status">{status}</p>
</main>

<style>
	:global(html, body) {
		margin: 0;
		height: 100%;
		background: #0b0e14;
	}

	.phone {
		display: flex;
		flex-direction: column;
		gap: 20px;
		box-sizing: border-box;
		min-height: 100dvh;
		padding: 24px 20px calc(24px + env(safe-area-inset-bottom));
		color: #e6ebf5;
		font: 16px/1.5 system-ui, sans-serif;
	}

	h1 {
		margin: 0;
		font-size: 20px;
		font-weight: 600;
		letter-spacing: 0.04em;
	}

	.controls {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	.row {
		display: grid;
		grid-template-columns: 3.5em 1fr 4em;
		align-items: center;
		gap: 12px;
	}

	.row span {
		opacity: 0.7;
		font-size: 14px;
	}

	.row output {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}

	.sides {
		display: flex;
		grid-column: 2 / -1;
		gap: 8px;
	}

	.sides button {
		flex: 1;
		min-height: 44px;
		border: 1px solid #2b3a54;
		border-radius: 12px;
		background: #121a27;
		color: #e6ebf5;
		font: inherit;
	}

	.sides button.active {
		border-color: #4cc9f0;
		background: #1a2536;
	}

	.note {
		margin: 0;
		font-size: 13px;
		opacity: 0.6;
	}

	input[type='range'] {
		width: 100%;
		height: 44px;
		accent-color: #4cc9f0;
	}

	.fire {
		display: flex;
		flex: 1;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 6px;
		min-height: 45dvh;
		border: 2px solid #2b3a54;
		border-radius: 24px;
		background: #121a27;
		color: #e6ebf5;
		font: inherit;
		touch-action: manipulation;
	}

	.fire:active {
		background: #1a2536;
	}

	.fire:disabled {
		opacity: 0.6;
	}

	.fire-label {
		font-size: 22px;
		font-weight: 600;
	}

	.fire-count {
		font-size: 13px;
		opacity: 0.6;
	}

	.status {
		margin: 0;
		min-height: 1.5em;
		font-size: 14px;
		opacity: 0.75;
	}
</style>
