<script lang="ts">
	import { onMount } from 'svelte';
	import type { Throw } from '../../lib/server/throws';
	import { DEFAULT_STAGE_ID, STAGES, stageById } from '../../lib/screen/stages';
	import type { Carousel } from '../../lib/screen/carousel';
	import type { CelebrationAudio } from '../../lib/screen/stage/celebration-audio';
	import type { StageRuntime } from '../../lib/screen/stage/runtime';
	import type { StageDefinition } from '../../lib/screen/stages/types';

	let canvas: HTMLCanvasElement | undefined = $state();
	let host: HTMLDivElement | undefined = $state();
	let status: 'loading' | 'ready' | 'error' = $state('loading');
	let failure = $state('');

	/**
	 * いまのステージ。UI のカードは置かない（盤と枠だけを見せる）ので、
	 * 左右矢印で隣の筐体へ移る。`?stage=<id>` で開始位置も指定できる。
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
				signal: AbortSignal.timeout(3000),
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
	let carousel: Carousel | null = null;
	let celebrationAudio: CelebrationAudio | null = null;
	let changing = false;
	let destroyed = false;
	let escapeReport: Promise<void> = Promise.resolve();
	let deferredDirection: -1 | 1 | null = null;
	let cancelCharge: (() => void) | null = null;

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
				celebrationAudio: celebrationAudio ?? undefined,
				onCelebrate: () => carousel?.celebrate(),
				scene: carousel?.scene(STAGES.findIndex(stage => stage.id === next.id)),
				onClearComplete: () => {
					queueMicrotask(() => {
						if (mine === generation && !destroyed) void cycleStage(deferredDirection ?? 1);
					});
				},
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
					escapeReport = reportEscape(event);
				}
			});
			if (mine !== generation) {
				created.dispose();
				return;
			}
			runtime = created;
			status = 'ready';
			changing = false;
			likesTotal = created.state().likes;
			// 動作確認用のフック（Playwright から穴へ落とす・全埋めを進める）。
			(window as unknown as { __bagatelleScreen?: { runtime: StageRuntime; stageId: string } })
				.__bagatelleScreen = { runtime: created, stageId: next.id };
			(window as unknown as { __bagatelleCarousel: Carousel }).__bagatelleCarousel = carousel!;
			deliver = (event) => {
				const { power, angle, randomness } = event;
				// 既存の SSE の角度（0 = 真上、右肩上がり）を、盤面の左右の振りへ写す。
				const maxAngle = Math.PI / 2;
				const aim = -Math.min(1, Math.max(0, angle / maxAngle)) * (0.4 + randomness * 0.6);
				created.launch(power, aim, event);
			};
			for (const event of pendingThrows.splice(0)) deliver(event);
		} catch (error) {
			changing = false;
			status = 'error';
			failure = error instanceof Error ? error.message : String(error);
		}
	}

	async function cycleStage(direction: -1 | 1 = 1) {
		if (changing || !runtime || !carousel || destroyed) return;
		// Never interrupt the actual release of the captured marbles or lose its award.
		if (runtime.state().phase === 'clearing') {
			deferredDirection = direction;
			return;
		}
		cancelCharge?.();
		changing = true;
		deferredDirection = null;
		deliver = null;
		await escapeReport;
		if (destroyed) return;
		const index = STAGES.findIndex(stage => stage.id === stageId);
		const next = STAGES[(index + direction + STAGES.length) % STAGES.length];
		runtime.dispose();
		runtime = null;
		await carousel.slide(direction);
		if (destroyed) return;
		carousel.scene(index).reset();
		stageId = next.id;
		const url = new URL(window.location.href);
		url.searchParams.set('stage', next.id);
		window.history.replaceState(null, '', url);
		await startStage(next);
	}

	onMount(() => {
		const element = host;
		if (!element || !canvas) return;

		let frame = 0;

		// `?stage=<id>` でステージを指定できる（カードを置かない代わりの入口）。
		const requested = new URLSearchParams(window.location.search).get('stage');
		const initial = (requested && stageById(requested)) || stageById(DEFAULT_STAGE_ID) || STAGES[0];
		stageId = initial.id;
		void (async () => {
			try {
				const [{ createCarousel }, { CelebrationAudio }] = await Promise.all([
					import('../../lib/screen/carousel'),
					import('../../lib/screen/stage/celebration-audio')
				]);
				const created = await createCarousel(canvas!, viewport(), STAGES.indexOf(initial));
				if (destroyed) { created.dispose(); return; }
				carousel = created;
				celebrationAudio = new CelebrationAudio();
				carousel.resize(viewport());
				await startStage(initial);
			} catch (error) {
				status = 'error';
				failure = error instanceof Error ? error.message : String(error);
			}
		})();

		// 画面単体で試せる操作。
		//
		// **クリックで玉を落とす操作は無い**。盤のどこを押しても、押して
		// いる長さがそのまま発射の強さになり、離すと右の隠されたレーンの
		// 下から弾き上げられる。Space は紙吹雪のデバッグ用。
		let charging = false;
		let chargeAt = 0;

		const beginCharge = () => {
			if (!runtime || changing) return;
			runtime.unlockAudio();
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

		cancelCharge = () => endCharge(false);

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
			if (
				event.target instanceof Element &&
				event.target.closest('input, textarea, select, [contenteditable="true"]')
			) return;
			if (event.code === 'Space') {
				event.preventDefault();
				if (!event.repeat) runtime?.celebrate();
			}
			if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key.toLowerCase() === 's') {
				event.preventDefault();
				if (event.repeat) return;
				endCharge(false);
				void cycleStage(event.key === 'ArrowLeft' ? -1 : 1);
			}
		};
		window.addEventListener('keydown', onKeyDown);

		const observer = new ResizeObserver(() => {
			const size = viewport();
			carousel?.resize(size);
		});
		observer.observe(element);

		const sourceRef = new EventSource('/api/stream');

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
			destroyed = true;
			generation++;
			cancelAnimationFrame(frame);
			observer.disconnect();
			sourceRef.close();
			element.removeEventListener('pointerdown', onPointerDown);
			element.removeEventListener('pointerup', onPointerUp);
			element.removeEventListener('pointercancel', onPointerCancel);
			window.removeEventListener('keydown', onKeyDown);
			runtime?.dispose();
			runtime = null;
			carousel?.dispose();
			carousel = null;
			celebrationAudio?.dispose();
			celebrationAudio = null;
			deliver = null;
			cancelCharge = null;
			pendingThrows.length = 0;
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
