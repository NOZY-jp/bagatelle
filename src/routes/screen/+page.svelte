<script lang="ts">
	import { onMount } from 'svelte';
	import type { Throw } from '../../lib/server/throws';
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

	/**
	 * `/screen` はもういいね！枠を持たない（枠は `/likes`）。
	 * 全埋めで盤の下へ抜けた玉の数だけをサーバーへ送り、`/likes` が
	 * その数だけ玉を上から落とす。
	 */
	async function reportEscape(event: { count: number; likes: number }) {
		try {
			await fetch('/api/likes', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ count: event.count, likes: event.likes })
			});
		} catch {
			// 枠の画面が繋がっていなくても、盤の進行は止めない
		}
	}

	/** SSE の投球を、いまのステージの実行に渡す。 */
	let deliver: ((event: Throw) => void) | null = null;
	const pendingThrows: Throw[] = [];

	let runtime: StageRuntime | null = null;
	let generation = 0;

	function viewport() {
		return {
			width: Math.max(host?.clientWidth ?? window.innerWidth, 1),
			height: Math.max(host?.clientHeight ?? window.innerHeight, 1)
		};
	}

	/**
	 * 押し続けて満タンになるまでの秒数。`/lab/corinth` の 1.2 秒に合わせる。
	 * 短いと「押した瞬間に最強」になり、長いと溜めている実感が出ない。
	 */
	const CHARGE_SECONDS = 1.2;

	async function startStage(next: StageDefinition, keepLikes = true) {
		const mine = ++generation;
		runtime?.dispose();
		runtime = null;
		status = 'loading';
		deliver = null;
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
				},
				onPocket: (event) => {
					void fetch('/api/pocket', {
						method: 'POST', headers: { 'content-type': 'application/json' },
						body: JSON.stringify(event)
					}).catch(() => {});
				},
				onEscape: (event) => {
					if (mine !== generation) return;
					void reportEscape(event);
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
			deliver = (event) => {
				const { power, angle, randomness } = event;
				// 既存の SSE の角度（0 = 真上、右肩上がり）を、盤面の左右の振りへ写す。
				const maxAngle = Math.PI / 2;
				const aim = -Math.min(1, Math.max(0, angle / maxAngle)) * (0.4 + randomness * 0.6);
				created.launch(power, aim, event);
			};
			for (const event of pendingThrows.splice(0)) deliver(event);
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

		// 画面単体で試せる操作。
		//
		// **クリックで玉を落とす操作は無い**。盤のどこを押しても、押して
		// いる長さがそのまま発射の強さになり、離すと右の隠されたレーンの
		// 下から弾き上げられる（Space 長押しも同じ）。`/lab/corinth` と
		// 同じ操作に揃えてある。
		let charging = false;
		let chargeAt = 0;

		const beginCharge = () => {
			if (!runtime) return;
			charging = true;
			chargeAt = performance.now();
		};
		const endCharge = (fire: boolean) => {
			if (!charging) return;
			charging = false;
			const held = (performance.now() - chargeAt) / 1000;
			// 押した瞬間に離しただけでも、弱い一投にはなる（0 にはしない）。
			const power = fire ? Math.min(1, 0.08 + held / CHARGE_SECONDS) : 0;
			runtime?.setPull(0);
			if (fire) runtime?.launch(power, 0);
		};

		const onPointerDown = (event: PointerEvent) => {
			if (event.button !== 0) return;
			event.preventDefault();
			event.currentTarget instanceof Element &&
				(event.currentTarget as Element).setPointerCapture?.(event.pointerId);
			beginCharge();
		};
		const onPointerUp = (event: PointerEvent) => {
			if (event.button !== 0) return;
			endCharge(event.type === 'pointerup');
		};
		const onPointerCancel = () => endCharge(false);

		element.addEventListener('pointerdown', onPointerDown);
		element.addEventListener('pointerup', onPointerUp);
		element.addEventListener('pointercancel', onPointerCancel);

		const onKeyDown = (event: KeyboardEvent) => {
			if (event.code === 'Space') {
				event.preventDefault();
				if (!event.repeat && !charging) beginCharge();
			}
			if (event.key === 's' || event.key === 'S') cycleStage();
		};
		const onKeyUp = (event: KeyboardEvent) => {
			if (event.code !== 'Space') return;
			event.preventDefault();
			endCharge(true);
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
				const data = JSON.parse(event.data) as Throw;
				if (deliver) deliver(data);
				else {
					pendingThrows.push(data);
					if (pendingThrows.length > 128) pendingThrows.shift();
				}
			} catch {
				// 壊れたイベントは捨てる
			}
		});

		const tick = () => {
			if (charging) {
				const held = (performance.now() - chargeAt) / 1000;
				// 溜めは蓋の板が明るくなることで見せる（プランジャーは無い）。
				runtime?.setPull(Math.min(1, 0.08 + held / CHARGE_SECONDS));
			}
			frame = requestAnimationFrame(tick);
		};
		frame = requestAnimationFrame(tick);

		return () => {
			disposed = true;
			cancelAnimationFrame(frame);
			observer.disconnect();
			sourceRef.close();
			element.removeEventListener('pointerdown', onPointerDown);
			element.removeEventListener('pointerup', onPointerUp);
			element.removeEventListener('pointercancel', onPointerCancel);
			window.removeEventListener('keydown', onKeyDown);
			window.removeEventListener('keyup', onKeyUp);
			runtime?.dispose();
			runtime = null;
			deliver = null;
			pendingThrows.length = 0;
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
