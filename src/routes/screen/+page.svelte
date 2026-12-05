<script lang="ts">
	import { onMount } from 'svelte';
	import { dev } from '$app/env';
	import { renderSVG } from 'uqr';
	import { BOARD } from '../../lib/board/data';
	import { buildDebugModel } from '../../lib/board/debug';
	import { countParticipants, identityLabel } from '../../lib/board/identity';
	import { clockLabel, formatCaptureLine } from '../../lib/screen/commentary';
	import {
		computeStageSize,
		createBoardLayout,
		DESIGN_WIDTH,
		type Viewport
	} from '../../lib/screen/config';
	import { HUD } from '../../lib/screen/hud';

	let canvas: HTMLCanvasElement | undefined = $state();
	let stage: HTMLDivElement | undefined = $state();
	let count = $state(0);
	let participants = $state(0);
	let connected = $state(false);
	let status: 'loading' | 'ready' | 'error' = $state('loading');
	let message = $state('');
	/** ステージの実幅 / 1920。HUD の文字と余白はこの倍率で設計座標の寸法を再現する。 */
	let scale = $state(1);
	let debugOn = $state(false);
	let qr = $state('');
	let commentary = $state<string[]>(['盤面を準備しています', '', '']);
	/**
	 * 会場は HTTPS 前提（§6.1。スマホのカメラから開く）。http のときは案内を出す。
	 * 運用の詰めは #19。
	 */
	let httpsHint = $state(false);

	const RULE = '穴に入れると玉が増える。光った穴は+2、チューリップは+3。';

	/** 盤面に同時に置く玉の上限（§9.5。超えたら古い玉から間引く）。 */
	const BALL_LIMIT = 40;

	/** 実況の 3 行。新しいものが下。 */
	function pushCommentary(line: string) {
		commentary = [...commentary.slice(-2), line];
	}

	/** 実況の時刻。文面は commentary.ts（#16 で差し替える 1 か所）に集める。 */
	function timeLabel(at = new Date()): string {
		return clockLabel(at);
	}

	onMount(() => {
		if (!canvas || !stage) return;

		const canvasElement = canvas;
		const stageElement = stage;
		let disposed = false;
		let cleanup = () => {};

		httpsHint = window.location.protocol !== 'https:';
		qr = renderSVG(`${window.location.origin}/phone`, {
			ecc: 'M',
			border: 2,
			blackColor: '#1b1204',
			whiteColor: '#f7f1e6'
		});

		// 開発時だけ。`?debug=1` でデバッグ表示を開いた状態にする。
		const wantsDebug = new URLSearchParams(window.location.search).get('debug') === '1';

		// CSS の min() と同じ式で実寸を確定する（ウィンドウの大きさが変わったら引き直す）。
		const applyStageSize = () => {
			const size = computeStageSize({ width: window.innerWidth, height: window.innerHeight });
			stageElement.style.width = `${size.width}px`;
			stageElement.style.height = `${size.height}px`;
		};
		applyStageSize();
		window.addEventListener('resize', applyStageSize);

		(async () => {
			try {
				// Rapier の WASM を含むため、ブラウザでのみ読み込む
				const [{ createBoardWorld }, { createBoardScene }] = await Promise.all([
					import('../../lib/screen/physics/world'),
					import('../../lib/screen/render/scene')
				]);
				if (disposed) return;

				const layout = createBoardLayout(BOARD);
				const scene = createBoardScene(canvasElement, BOARD);
				const world = await createBoardWorld(layout);
				if (disposed) {
					scene.destroy();
					world.destroy();
					return;
				}

				// ステージの実サイズ（ResizeObserver）をカメラの縮尺に使う。
				const applyViewport = (width: number, height: number) => {
					const viewport: Viewport = { width: Math.max(width, 1), height: Math.max(height, 1) };
					scene.resize(viewport);
					scale = viewport.width / DESIGN_WIDTH;
				};
				applyViewport(stageElement.clientWidth, stageElement.clientHeight);

				const observer = new ResizeObserver((entries) => {
					const rect = entries[0]?.contentRect;
					const size = rect
						? { width: rect.width, height: rect.height }
						: { width: stageElement.clientWidth, height: stageElement.clientHeight };
					applyViewport(size.width, size.height);
				});
				observer.observe(stageElement);

				// 開発時だけ: クリックした位置に玉を落とす。
				const onPointerDown = (event: PointerEvent) => {
					if (!dev) return;
					const rect = canvasElement.getBoundingClientRect();
					const designX = ((event.clientX - rect.left) / Math.max(rect.width, 1)) * BOARD.dimensions.width;
					const designY = ((event.clientY - rect.top) / Math.max(rect.height, 1)) * BOARD.dimensions.height;
					world.spawn(designX - BOARD.dimensions.width / 2, BOARD.dimensions.height / 2 - designY);
					count = world.ballCount();
				};
				if (dev) canvasElement.addEventListener('pointerdown', onPointerDown);

				// 同じ投球 ID を二度処理しない（§5.5 の冪等。SSE の再送でも玉は 1 個）。
				const handled = new Set<string>();
				// 投球 ID → プレイヤー ID（捕捉を払い出しへ送るときの宛先。#15）。
				const throwPlayers = new Map<string, string>();

				// 盤面が生きていることを知らせる。電話はこれが 12 秒途切れると接続断とみなして
				// 引く操作を止める（§5.4 の「つながり直しています」）。
				// 裏のタブではタイマーが絞られるため、SSE の ping（5 秒ごと）でも返す。
				const heartbeat = () => {
					void fetch('/api/screen/heartbeat', { method: 'POST', keepalive: true }).catch(() => {});
				};
				heartbeat();
				const heartbeatTimer = setInterval(heartbeat, 3000);
				const onVisible = () => {
					if (document.visibilityState === 'visible') heartbeat();
				};
				document.addEventListener('visibilitychange', onVisible);

				// サーバーからの投球を SSE で受ける
				const source = new EventSource('/api/stream');
				source.addEventListener('open', () => {
					connected = true;
				});
				source.addEventListener('error', () => {
					connected = false;
				});
				source.addEventListener('ping', heartbeat);

				const onThrow = (event: MessageEvent<string>) => {
					try {
						const data = JSON.parse(event.data) as {
							id?: string;
							power: number;
							owner?: number;
							number?: number;
							playerId?: string;
						};
						const throwId = typeof data.id === 'string' ? data.id : '';
						if (!throwId || handled.has(throwId)) return;
						handled.add(throwId);
						if (handled.size > 500) handled.delete(handled.values().next().value as string);

						const owner = Number.isFinite(data.owner) ? Number(data.owner) : 0;
						// 玉に描く番号（§6.2）。古い投球（番号なし）は色だけで識別する。
						const ballNumber = Number.isFinite(data.number) ? Number(data.number) : 1;
						if (typeof data.playerId === 'string' && data.playerId) {
							throwPlayers.set(throwId, data.playerId);
							if (throwPlayers.size > 500) {
								const oldest = throwPlayers.keys().next().value;
								if (typeof oldest === 'string') throwPlayers.delete(oldest);
							}
						}
						// 盤面が重ければ先に間引く。投球は拒否しない（§9.5）。
						world.trim(BALL_LIMIT - 1);
						const shot = world.lift(data.power, owner, throwId, ballNumber);
						if (!shot) {
							pushCommentary(`${timeLabel()} 玉を出せませんでした（盤面が上限）`);
							return;
						}
						count = world.ballCount();

						// 玉をリフトに出したことをサーバーへ返す（10 秒以内に返さないと失効）。
						void fetch('/api/spawned', {
							method: 'POST',
							headers: { 'content-type': 'application/json' },
							body: JSON.stringify({ throwId }),
							keepalive: true
						}).catch(() => {
							// 失効はサーバーが判定する。画面は投球を止めない。
						});

						pushCommentary(
							`${timeLabel()} ${identityLabel({ color: owner, number: ballNumber })} 投球（強さ ${Math.round(data.power * 100)}%）`
						);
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
					world.cull();
					world.trim(BALL_LIMIT);

					// 捕捉（穴に入った玉）を実況に出し、払い出しをサーバーへ送る（§9.2 の 4）。
					// 宛先はサーバーが投球 ID から引く。画面は払い出しを計算しない。
					for (const capture of world.takeCaptures()) {
						pushCommentary(formatCaptureLine(capture));
						if (!capture.throwId) continue;
						void fetch('/api/capture', {
							method: 'POST',
							headers: { 'content-type': 'application/json' },
							body: JSON.stringify({
								playerId: throwPlayers.get(capture.throwId) ?? '',
								throwId: capture.throwId,
								ballId: capture.ballId,
								pocketId: capture.pocketId,
								payout: capture.payout,
								hot: capture.hot
							}),
							keepalive: true
						}).catch(() => {
							// 送れなかった払い出しは消える（設計 §9.2 で許容）。
						});
					}

					// 盤面の玉の持ち主（色 + 番号）から参加人数を数える（§6.1。サーバーに参加者リストは無い）。
					const board = world.view();

					// 開発時だけ: チューリップの開閉を外から読めるようにする（目視確認と QA 用）。
					if (dev) {
						(globalThis as { __bagatelleTulip?: unknown }).__bagatelleTulip = board.tulip;
					}

					scene.sync(board);
					scene.render();

					const next = world.ballCount();
					if (next !== count) count = next;
					const owners = countParticipants(board.balls);
					if (owners !== participants) participants = owners;

					frame = requestAnimationFrame(loop);
				};
				frame = requestAnimationFrame(loop);
				status = 'ready';
				pushCommentary(`${timeLabel()} 盤面の準備ができました`);

				// 開発時だけ: 1 フレームの描画 + 物理の実測（FPS の代わりに 1 フレームの仕事を測る）。
				// 会場の Chrome ウィンドウが遮蔽されて rAF が 1Hz に絞られる環境でも、
				// 「60fps に収まるか」を同じ描画経路で確かめられるようにする。
				if (dev) {
					(
						globalThis as {
							__bagatelleBench?: (options?: { frames?: number; keepBalls?: number }) => {
								frames: number;
								avgMs: number;
								p95Ms: number;
								maxMs: number;
								fps: number;
								balls: number;
								minBalls: number;
							};
						}
					).__bagatelleBench = (options = {}) => {
						const frames = Math.max(1, Math.round(options.frames ?? 120));
						const keepBalls = Math.max(0, Math.round(options.keepBalls ?? 0));
						const times: number[] = [];
						let minBalls = Number.POSITIVE_INFINITY;
						for (let i = 0; i < frames; i++) {
							// 盤面の玉数を保つ（間引きと同じ上限で切る）。
							while (keepBalls > 0 && world.ballCount() < keepBalls) {
								world.spawn(Math.random() * 1500 - 750, 540 - (320 + Math.random() * 160));
							}
							if (keepBalls > 0) world.trim(keepBalls);
							minBalls = Math.min(minBalls, world.ballCount());
							const started = performance.now();
							world.step(1 / 60);
							world.cull();
							world.trim(BALL_LIMIT);
							scene.sync(world.view());
							scene.render();
							times.push(performance.now() - started);
						}
						const sorted = [...times].sort((a, b) => a - b);
						const avgMs = times.reduce((a, b) => a + b, 0) / times.length;
						return {
							frames,
							avgMs: Number(avgMs.toFixed(2)),
							p95Ms: Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))].toFixed(2)),
							maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
							fps: Number((1000 / avgMs).toFixed(1)),
							balls: world.ballCount(),
							minBalls: Number.isFinite(minBalls) ? minBalls : world.ballCount()
						};
					};
				}

				// デバッグ表示（開発時のみ）。
				const setDebug = (on: boolean) => {
					debugOn = on;
					scene.setDebug(on ? buildDebugModel(BOARD) : null);
				};
				if (dev && wantsDebug) setDebug(true);
				(globalThis as { __bagatelleDebug?: (on: boolean) => void }).__bagatelleDebug = dev
					? setDebug
					: undefined;

				cleanup = () => {
					cancelAnimationFrame(frame);
					clearInterval(heartbeatTimer);
					document.removeEventListener('visibilitychange', onVisible);
					window.removeEventListener('resize', applyStageSize);
					observer.disconnect();
					source.close();
					canvasElement.removeEventListener('pointerdown', onPointerDown);
					(globalThis as { __bagatelleDebug?: (on: boolean) => void }).__bagatelleDebug = undefined;
					(
						globalThis as { __bagatelleBench?: unknown }
					).__bagatelleBench = undefined;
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

	function toggleDebug() {
		const toggle = (globalThis as { __bagatelleDebug?: (on: boolean) => void }).__bagatelleDebug;
		if (toggle) toggle(!debugOn);
	}
</script>

<svelte:head>
	<title>盤面 | bagatelle</title>
</svelte:head>

<div class="viewport">
	<!--
	文字の大きさ・行数は HUD（lib/screen/hud.ts）から CSS 変数で渡す。#18 の実測値を 1 か所に持つ。
-->
<div
	class="stage"
	bind:this={stage}
	style={`--s: ${scale}; --fs-title: ${HUD.titlePx}px; --fs-rule: ${HUD.rulePx}px; --fs-commentary: ${HUD.commentaryPx}px; --fs-participants: ${HUD.participantsPx}px; --fs-balls: ${HUD.ballCountPx}px; --fs-balls-unit: ${HUD.ballCountUnitPx}px; --fs-connection: ${HUD.connectionPx}px; --balls-ch: ${HUD.ballDigits}ch; --line-height-commentary: ${HUD.commentaryPx}px`}
	data-testid="stage"
>
		<canvas bind:this={canvas} data-testid="board"></canvas>

		<div class="hud">
			<header class="header">
				<div class="brand">
					<h1>bagatelle</h1>
					<p class="rule" data-testid="rule">{RULE}</p>
				</div>
				<div class="right">
					<div class="counts">
						<p class="participants" data-testid="participants">参加 <b>{participants}</b> 人</p>
						<p class="balls" data-testid="ball-count">盤面の玉 <b>{count}</b></p>
					</div>
					<div class="qr-wrap">
						<div class="qr" data-testid="qr" aria-label="スマホで参加するQRコード">
							<!-- svelte-ignore a11y_missing_attribute -->
							{@html qr}
						</div>
						{#if httpsHint}
							<p class="qr-note" data-testid="qr-note">
								HTTPS でないため、スマホから開けない場合があります
							</p>
						{/if}
					</div>
				</div>
			</header>

			<div class="commentary" data-testid="commentary">
				{#each commentary as line, index (index)}
					<p class="line">{line || ' '}</p>
				{/each}
				<p class="connection" data-testid="connection">{connected ? '接続中' : '再接続中'}</p>
			</div>

			{#if dev}
				<button class="debug" type="button" onclick={toggleDebug} data-testid="debug-toggle">
					デバッグ {debugOn ? 'ON' : 'OFF'}
				</button>
			{/if}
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
</div>

<style>
	:global(html),
	:global(body) {
		margin: 0;
		padding: 0;
		height: 100%;
		background: #000;
		overflow: hidden;
	}

	.viewport {
		position: fixed;
		inset: 0;
		display: grid;
		place-items: center;
		background: #000;
		overflow: hidden;
	}

	/*
	 * 16:9 固定ステージ。幅 = min(100vw, 100vh × 16/9)、外側は黒。
	 * 実寸は JS（computeStageSize）でも同じ式で計算し、ResizeObserver で実サイズを描画に渡す。
	 */
	.stage {
		position: relative;
		width: min(100vw, calc(100vh * 16 / 9));
		height: min(100vh, calc(100vw * 9 / 16));
		overflow: hidden;
		background: #241a12;
	}

	canvas {
		display: block;
		width: 100%;
		height: 100%;
		cursor: default;
	}

	.hud {
		position: absolute;
		inset: 0;
		pointer-events: none;
		color: #f7f1e6;
		font-family:
			'Yu Gothic UI', 'Hiragino Sans', 'Noto Sans JP', system-ui, sans-serif;
		text-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
	}

	.header {
		position: absolute;
		inset: 0 0 auto 0;
		height: calc(300 / 1080 * 100%);
	}

	.brand {
		position: absolute;
		left: calc(46px * var(--s));
		top: calc(22px * var(--s));
	}

	h1 {
		margin: 0;
		font-size: calc(var(--fs-title) * var(--s));
		line-height: 1.05;
		letter-spacing: 0.04em;
		font-weight: 700;
	}

	.rule {
		margin: calc(8px * var(--s)) 0 0;
		font-size: calc(var(--fs-rule) * var(--s));
		line-height: 1.15;
		white-space: nowrap;
	}

	.right {
		position: absolute;
		right: calc(40px * var(--s));
		top: calc(20px * var(--s));
		display: flex;
		align-items: flex-start;
		gap: calc(26px * var(--s));
	}

	.counts {
		text-align: right;
		line-height: 1.25;
	}

	.participants {
		margin: 0;
		font-size: calc(var(--fs-participants) * var(--s));
		font-variant-numeric: tabular-nums;
		opacity: 0.95;
	}

	.balls {
		margin: calc(6px * var(--s)) 0 0;
		font-size: calc(var(--fs-balls-unit) * var(--s));
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	/*
	 * 玉数は 3 桁ぶんの幅を先に確保する（桁が増えてもヘッダーが揺れない）。
	 * 数字は等幅（tabular-nums）。
	 */
	.balls b {
		display: inline-block;
		min-width: calc(var(--balls-ch) + 0.15em);
		text-align: right;
		font-size: calc(var(--fs-balls) * var(--s));
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.qr-wrap {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: calc(6px * var(--s));
	}

	.qr {
		width: calc(136px * var(--s));
		height: calc(136px * var(--s));
		padding: calc(6px * var(--s));
		box-sizing: border-box;
		background: #f7f1e6;
		border-radius: calc(10px * var(--s));
		box-shadow: 0 calc(4px * var(--s)) calc(14px * var(--s)) rgba(0, 0, 0, 0.35);
	}

	.qr-note {
		margin: 0;
		max-width: calc(220px * var(--s));
		font-size: calc(16px * var(--s));
		line-height: 1.25;
		text-align: right;
		opacity: 0.85;
	}

	.qr :global(svg) {
		display: block;
		width: 100%;
		height: 100%;
	}

	.commentary {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: calc(92px * var(--s));
		padding: 0 calc(40px * var(--s));
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: calc(1px * var(--s));
		background: rgba(20, 14, 10, 0.82);
	}

	/* 3 行が実況フィード（設計 92px）に収まり、下端に文字が触れない高さ。 */
	.line {
		margin: 0;
		min-height: calc(var(--line-height-commentary) * var(--s));
		font-size: calc(var(--fs-commentary) * var(--s));
		line-height: 1;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.connection {
		position: absolute;
		right: calc(40px * var(--s));
		bottom: calc(6px * var(--s));
		margin: 0;
		font-size: calc(var(--fs-connection) * var(--s));
		opacity: 0.8;
	}

	.debug {
		position: absolute;
		right: calc(24px * var(--s));
		bottom: calc(102px * var(--s));
		padding: calc(6px * var(--s)) calc(14px * var(--s));
		font: calc(20px * var(--s)) / 1 'Yu Gothic UI', system-ui, sans-serif;
		color: #f7f1e6;
		background: rgba(20, 14, 10, 0.85);
		border: 1px solid rgba(247, 241, 230, 0.5);
		border-radius: calc(6px * var(--s));
		pointer-events: auto;
		cursor: pointer;
	}

	.overlay {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		color: #f7f1e6;
		font: 24px/1.6 'Yu Gothic UI', system-ui, sans-serif;
		background: rgba(20, 14, 10, 0.85);
	}
</style>
