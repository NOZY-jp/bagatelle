<script lang="ts">
	import { onMount } from 'svelte';
	import { DEFAULT_STAGE_ID, STAGES, stageById, nextStage } from '../../lib/screen/stages';
	import type { StageRuntime } from '../../lib/screen/stage/runtime';
	import type { StageDefinition } from '../../lib/screen/stages/types';

	let canvas: HTMLCanvasElement | undefined = $state();
	let host: HTMLDivElement | undefined = $state();
	let status: 'loading' | 'ready' | 'error' = $state('loading');
	let failure = $state('');

	/**
	 * いまのステージ。UI のカードは置かない（盤と枠だけを見せる）ので、
	 * 切り替えは `S` キーと `?stage=<id>` で行う。
	 */
	let stageId = $state(DEFAULT_STAGE_ID);
	/** 盤面全体のいいね！総数。ステージを切り替えても持ち越す。 */
	let likesTotal = 0;
	let charging = false;
	let charge = 0;

	/** SSE の投球を、いまのステージの実行に渡す。 */
	let deliver: ((power: number, angle: number, randomness: number) => void) | null = null;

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
					likesTotal = state.likes;
				}
			});
			if (mine !== generation) {
				created.dispose();
				return;
			}
			runtime = created;
			status = 'ready';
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
		// `pickStage` が `stageId` を先に書き換えるので、次を 1 回だけ決める。
		const next = nextStage(stageId).id;
		pickStage(next);
		// 選んだステージを URL に残す（カードが無いので、これが唯一の表示）。
		const url = new URL(window.location.href);
		url.searchParams.set('stage', next);
		window.history.replaceState(null, '', url);
	}

	onMount(() => {
		const element = host;
		if (!element || !canvas) return;

		let disposed = false;
		let frame = 0;
		let source: EventSource | null = null;

		// `?stage=<id>` でステージを指定できる（カードを置かない代わりの入口）。
		const requested = new URLSearchParams(window.location.search).get('stage');
		const initial = (requested && stageById(requested)) || stageById(DEFAULT_STAGE_ID) || STAGES[0];
		stageId = initial.id;
		void startStage(initial);

		// 画面単体で試せる操作: クリックで玉を落とす、Space 長押しで引き絞って発射。
		const onPointerDown = (event: PointerEvent) => {
			if (!runtime) return;
			const point = runtime.boardPointAt(event.clientX, event.clientY);
			if (!point) return;
			runtime.drop(point.x, point.z, 0, 0);
		};
		element.addEventListener('pointerdown', onPointerDown);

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
				deliver?.(power, angle, randomness);
			} catch {
				// 壊れたイベントは捨てる
			}
		});

		const tick = () => {
			if (charging) charge = Math.min(1, charge + 1 / 60);
			// 引き絞りをプランジャーに見せる（Space を押している間だけ後ろへ）。
			runtime?.setPull(charging ? charge : 0);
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


	{#if status === 'error'}
		<p class="failure">読み込みに失敗しました: {failure}</p>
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

	.failure {
		position: absolute;
		left: 24px;
		bottom: 20px;
		margin: 0;
		font: 14px/1.5 system-ui, sans-serif;
		color: #7a3a26;
	}
</style>
