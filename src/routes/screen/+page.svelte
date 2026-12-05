<script lang="ts">
	import { onMount } from 'svelte';
	import { DEFAULT_STAGE_ID, STAGES, stageById, nextStage } from '../../lib/screen/stages';
	import type { ScreenState } from '../../lib/screen/stage/runtime';
	import type { StageRuntime } from '../../lib/screen/stage/runtime';
	import type { StageDefinition } from '../../lib/screen/stages/types';

	let canvas: HTMLCanvasElement | undefined = $state();
	let host: HTMLDivElement | undefined = $state();
	let connected = $state(false);
	let received = $state(0);
	let status: 'loading' | 'ready' | 'error' = $state('loading');
	let failure = $state('');

	let stageId = $state(DEFAULT_STAGE_ID);
	let hud = $state<ScreenState | null>(null);
	/** 盤面全体のいいね！総数。ステージを切り替えても持ち越す。 */
	let likesTotal = 0;
	let charging = $state(false);
	let charge = $state(0);

	/** SSE の投球を、いまのステージの実行に渡す。 */
	let deliver: ((power: number, angle: number, randomness: number) => void) | null = null;

	const stage: StageDefinition = $derived(stageById(stageId) ?? STAGES[0]);

	let runtime: StageRuntime | null = null;
	let generation = 0;

	function viewport() {
		return {
			width: Math.max(host?.clientWidth ?? window.innerWidth, 1),
			height: Math.max(host?.clientHeight ?? window.innerHeight, 1)
		};
	}

	async function startStage(next: StageDefinition, keepLikes = true) {
		const mine = ++generation;
		runtime?.dispose();
		runtime = null;
		hud = null;
		status = 'loading';
		const carried = keepLikes ? (likesTotal ?? 0) : 0;

		try {
			const [{ createStageRuntime }] = await Promise.all([import('../../lib/screen/stage/runtime')]);
			if (mine !== generation || !canvas) return;
			const created = await createStageRuntime({
				canvas,
				stage: next,
				viewport: viewport(),
				initialLikes: carried,
				onState: (state) => {
					if (mine !== generation) return;
					hud = state;
					likesTotal = state.likes;
				}
			});
			if (mine !== generation) {
				created.dispose();
				return;
			}
			runtime = created;
			status = 'ready';
			hud = created.state();
			likesTotal = created.state().likes;
			// 動作確認用のフック（Playwright から穴へ落とす・全埋めを進める）。
			(window as unknown as { __bagatelleScreen?: { runtime: StageRuntime; stageId: string } })
				.__bagatelleScreen = { runtime: created, stageId: next.id };
			deliver = (power, angle, randomness) => {
				// 既存の SSE の角度（0 = 真上、右肩上がり）を、盤面の左右の振りへ写す。
				const maxAngle = Math.PI / 2;
				const aim = -Math.min(1, Math.max(0, angle / maxAngle)) * (0.4 + randomness * 0.6);
				created.launch(power, aim);
			};
		} catch (error) {
			status = 'error';
			failure = error instanceof Error ? error.message : String(error);
		}
	}

	function pickStage(id: string) {
		if (id === stageId) return;
		stageId = id;
		const next = stageById(id);
		if (next) void startStage(next);
	}

	function cycleStage() {
		pickStage(nextStage(stageId).id);
	}

	onMount(() => {
		const element = host;
		if (!element || !canvas) return;

		let disposed = false;
		let frame = 0;
		let source: EventSource | null = null;

		void startStage(stageById(DEFAULT_STAGE_ID) ?? STAGES[0]);

		// 画面単体で試せる操作: クリックで玉を落とす、Space 長押しで引き絞って発射。
		const onPointerDown = (event: PointerEvent) => {
			if (!runtime) return;
			const rect = element.getBoundingClientRect();
			const x = event.clientX - rect.left;
			const y = event.clientY - rect.top;
			const point = toBoard(x, y);
			if (!point) return;
			runtime.drop(point.x, point.z, 0, 0.6);
		};
		element.addEventListener('pointerdown', onPointerDown);

		/**
		 * 画面座標を板面座標へ。盤は傾いて置かれているので、正射影の近似として
		 * 画面の高さを板の z に、幅を x に比例させる。厳密な拾い上げより、
		 * 「押したあたりに落ちる」手触りを優先する。
		 */
		function toBoard(px: number, py: number) {
			const width = element!.clientWidth || 1;
			const height = element!.clientHeight || 1;
			const nx = px / width - 0.5;
			const ny = py / height - 0.5;
			const board = stage.board;
			const x = nx * (board.innerHalfX * 2 + 1.4);
			const z = board.backZ + (ny + 0.5) * (board.frontZ - board.backZ + 0.7);
			if (Math.abs(x) > board.innerHalfX - 0.05) return null;
			if (z < board.backZ + 0.1 || z > board.frontZ + 0.4) return null;
			return { x, z };
		}

		const onKeyDown = (event: KeyboardEvent) => {
			if (event.code === 'Space' && !event.repeat) {
				event.preventDefault();
				charging = true;
			}
			if (event.key === 's' || event.key === 'S') cycleStage();
		};
		const onKeyUp = (event: KeyboardEvent) => {
			if (event.code !== 'Space') return;
			event.preventDefault();
			charging = false;
			const power = 0.3 + charge * 0.7;
			charge = 0;
			runtime?.launch(power, 0);
		};
		window.addEventListener('keydown', onKeyDown);
		window.addEventListener('keyup', onKeyUp);

		const observer = new ResizeObserver(() => {
			const size = viewport();
			runtime?.resize(size);
		});
		observer.observe(element);

		const sourceRef = new EventSource('/api/stream');
		source = sourceRef;
		sourceRef.addEventListener('open', () => {
			connected = true;
		});
		sourceRef.addEventListener('error', () => {
			connected = false;
		});
		sourceRef.addEventListener('throw', (event: MessageEvent<string>) => {
			try {
				const data = JSON.parse(event.data) as {
					power?: number;
					angle?: number;
					randomness?: number;
				};
				const power = Number(data.power ?? 0.8);
				const angle = Number(data.angle ?? 0);
				const randomness = Number(data.randomness ?? 0);
				received += 1;
				deliver?.(power, angle, randomness);
			} catch {
				// 壊れたイベントは捨てる
			}
		});

		const tick = () => {
			if (charging) charge = Math.min(1, charge + 1 / 60);
			frame = requestAnimationFrame(tick);
		};
		frame = requestAnimationFrame(tick);

		return () => {
			disposed = true;
			cancelAnimationFrame(frame);
			observer.disconnect();
			sourceRef.close();
			element.removeEventListener('pointerdown', onPointerDown);
			window.removeEventListener('keydown', onKeyDown);
			window.removeEventListener('keyup', onKeyUp);
			runtime?.dispose();
			runtime = null;
			deliver = null;
			void disposed;
		};
	});
</script>

<svelte:head>
	<title>盤面 | bagatelle</title>
</svelte:head>

<div class="screen" bind:this={host}>
	<canvas bind:this={canvas} class="board"></canvas>

	<aside class="hud">
		<header class="title">
			<p class="eyebrow">コリント盤</p>
			<h1 data-testid="stage-name">{stage.name}</h1>
			<p class="tagline">{stage.tagline}</p>
		</header>

		<section class="likes" aria-live="polite">
			<p class="label">いいね！</p>
			<p class="value" data-testid="like-count">{hud?.likes ?? 0}</p>
			<p class="note" data-testid="round-note">
				{#if hud}
					{#if hud.phase === 'clearing'}
						全埋め！ 玉がいいね！枠へ移っています
					{:else if hud.rounds > 0}
						第 {hud.rounds + 1} ラウンド ・ 直前 +{hud.lastAward}
					{:else}
						穴をすべて埋めると 1 穴 1 いいね！
					{/if}
				{:else}
					読み込み中
				{/if}
			</p>
		</section>

		<section class="progress">
			<p class="label">穴</p>
			<p class="value" data-testid="hole-progress">
				{hud ? `${hud.filled} / ${hud.holes}` : '– / –'}
			</p>
			<div class="pips" aria-hidden="true">
				{#each Array(stage.holes.length) as _, index}
					<span class="pip" class:on={(hud?.filled ?? 0) > index}></span>
				{/each}
			</div>
		</section>

		<section class="stock">
			<p class="label">手持ちの玉</p>
			<p class="value" data-testid="stock">{hud?.stock ?? '–'}</p>
		</section>

		<section class="message" data-testid="message">
			{hud?.message ?? (status === 'error' ? failure : '準備中…')}
		</section>

		<section class="stages" aria-label="ステージ切り替え">
			{#each STAGES as entry (entry.id)}
				<button
					type="button"
					class="stage-button"
					class:active={entry.id === stageId}
					data-testid="stage-{entry.id}"
					onclick={() => pickStage(entry.id)}
				>
					{entry.name}
				</button>
			{/each}
			<p class="hint">
				Space 長押しで発射 / クリックで玉を落とす / <kbd>S</kbd> で次のステージ
			</p>
			<p class="hint">
				SSE {connected ? '接続中' : '未接続'} ・ 受信 {received} 件
			</p>
		</section>
	</aside>

	{#if status !== 'ready'}
		<div class="overlay">
			{#if status === 'loading'}
				読み込み中…
			{:else}
				読み込みに失敗しました: {failure}
			{/if}
		</div>
	{/if}
</div>

<style>
	.screen {
		position: fixed;
		inset: 0;
		background: #e6dfd3;
		overflow: hidden;
	}

	.board {
		display: block;
		width: 100%;
		height: 100%;
		cursor: crosshair;
	}

	.hud {
		position: absolute;
		top: 20px;
		right: 22px;
		width: 264px;
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 18px 18px 16px;
		border-radius: 18px;
		background: rgba(255, 251, 244, 0.82);
		box-shadow: 0 10px 30px rgba(60, 40, 20, 0.12);
		color: #33241a;
		font: 14px/1.5 system-ui, sans-serif;
		backdrop-filter: blur(6px);
	}

	.eyebrow {
		margin: 0;
		font-size: 11px;
		letter-spacing: 0.16em;
		text-transform: uppercase;
		opacity: 0.55;
	}

	h1 {
		margin: 2px 0 4px;
		font-size: 19px;
		line-height: 1.25;
	}

	.tagline {
		margin: 0;
		font-size: 12px;
		opacity: 0.7;
	}

	.label {
		margin: 0;
		font-size: 11px;
		letter-spacing: 0.12em;
		opacity: 0.55;
	}

	.value {
		margin: 0;
		font-size: 30px;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		line-height: 1.1;
	}

	.note {
		margin: 2px 0 0;
		font-size: 12px;
		opacity: 0.7;
	}

	.pips {
		display: flex;
		gap: 6px;
		margin-top: 6px;
	}

	.pip {
		width: 14px;
		height: 14px;
		border-radius: 50%;
		border: 1.5px solid rgba(80, 56, 34, 0.35);
		background: transparent;
	}

	.pip.on {
		background: #b06a2a;
		border-color: #b06a2a;
	}

	.message {
		min-height: 38px;
		font-size: 13px;
		padding: 8px 10px;
		border-radius: 10px;
		background: rgba(120, 86, 50, 0.1);
	}

	.stages {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.stage-button {
		appearance: none;
		border: 1px solid rgba(90, 62, 36, 0.25);
		background: rgba(255, 255, 255, 0.6);
		color: inherit;
		font: inherit;
		font-size: 13px;
		text-align: left;
		padding: 7px 11px;
		border-radius: 9px;
		cursor: pointer;
	}

	.stage-button.active {
		background: #b06a2a;
		border-color: #b06a2a;
		color: #fff7ea;
		font-weight: 600;
	}

	.hint {
		margin: 2px 0 0;
		font-size: 11px;
		opacity: 0.6;
	}

	kbd {
		font: inherit;
		padding: 0 4px;
		border: 1px solid rgba(90, 62, 36, 0.3);
		border-radius: 4px;
	}

	.overlay {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		color: #33241a;
		font: 15px/1.6 system-ui, sans-serif;
		background: rgba(230, 223, 211, 0.85);
	}
</style>
