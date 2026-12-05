<script lang="ts">
	/**
	 * 電話（`/phone`）。Three.js の 3D 発射台（docs/game-design.md §8.1）。
	 *
	 * - ハンドルを下へ引くとパワー。スプリングが縮み、離すと戻って玉が上へ抜ける。
	 * - 離したら投球 ID（UUID）とパワーを送り、300ms の「発射」の間に盤面へ玉が出る。
	 * - 触覚は 1 回だけ。音は一切鳴らさない（§13）。
	 * - 2.5 秒のクールダウン中はリングを出す。
	 * - 盤面（画面）が繋がっていない・失効したときは理由を出し、操作を無効にする。
	 *
	 * 玉数は Cookie（サーバー）が持ち、`/api/me` の 1 秒ポーリングで受け取る（#15）。
	 * 投球は `/api/throw`。玉が 0 ならサーバーが受け付けず、ここで「はじめから」を出す。
	 */
	import { onMount } from 'svelte';
	import { phoneIdentityLine } from '../../lib/board/identity';
	import { createLauncher, type Launcher } from '../../lib/phone/launcher';
	import { applyThrowStatuses, createThrowId } from '../../lib/phone/throwFlow';

	/** クールダウン（§5.4 の 2.5 秒）。 */
	const COOLDOWN_MS = 2500;

	/** 引いた距離 → パワーの係数（これだけ引くと 100%）。 */
	const PULL_PIXELS = 230;

	type Result = { id: string; text: string; tone: 'ok' | 'warn' };

	/** `/api/me` の応答。玉数・色・番号・直近 3 投。 */
	type Me = {
		id: string;
		color: number;
		number: number;
		balls: number;
		recent: { throwId: string; text: string }[];
	};

	let canvas: HTMLCanvasElement | undefined = $state();
	let launcher: Launcher | undefined;
	let balls = $state(10);
	let colorIndex = $state(0);
	let playerNumber = $state(0);
	/** この端末からの投球数（§8.2 の「投球数」。増えるのは受け付けられた投球だけ）。 */
	let thrownCount = $state(0);
	/** 直近 3 投の結果（サーバーが返す）。 */
	let recent = $state<string[]>([]);
	let power = $state(0);
	let dragging = $state(false);
	let status = $state('ハンドルを下へ引いて、離す');
	let connected = $state(true);
	let reason = $state('');
	let launching = $state(false);
	let cooldownLeft = $state(0);
	let results = $state<Result[]>([]);

	let cooldownUntil = 0;
	let rafId = 0;
	let pollId: ReturnType<typeof setInterval> | undefined;
	let disposed = false;
	/** 状態を問い合わせる投球（新しい順、最大 5 件）。 */
	let pending: string[] = [];
	let dragStartY = 0;
	let pointerId: number | null = null;

	const bandName = (value: number) => (value < 1 / 3 ? '弱' : value < 2 / 3 ? '中' : '強');

	function pushResult(result: Result) {
		results = [result, ...results].slice(0, 3);
	}

	function buzz() {
		// 触覚 1 回。音は使わない。
		if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
			try {
				navigator.vibrate(18);
			} catch {
				// 触覚が無い端末では何もしない
			}
		}
	}

	function canPull(): boolean {
		return connected && balls > 0 && cooldownLeft <= 0 && !launching;
	}

	function updateCooldown() {
		const left = Math.max(cooldownUntil - performance.now(), 0);
		cooldownLeft = left;
		launcher?.setIdle(!canPull());
		if (left > 0) rafId = requestAnimationFrame(updateCooldown);
	}

	/** 玉数・色・番号・直近の結果を受け取る（§9.2 の 6）。 */
	async function refreshMe() {
		try {
			const response = await fetch('/api/me', { cache: 'no-store' });
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const data = (await response.json()) as Me;
			balls = Math.max(0, Math.floor(data.balls));
			colorIndex = data.color;
			playerNumber = data.number;
			recent = data.recent.slice(0, 3).map((entry) => entry.text);
		} catch (error) {
			// 玉数が分からないときは引かせない（減らしたのに反映されない事故を避ける）。
			connected = false;
			reason = `玉数を確認できません: ${error instanceof Error ? error.message : String(error)}`;
		}
	}

	async function shoot(powerValue: number) {
		if (!canPull()) {
			// 引いている途中で接続が切れた・クールダウンに入った。黙って捨てない。
			status = '投球しませんでした';
			pushResult({ id: 'skipped', text: reason ? `投球しませんでした（${reason}）` : '投球しませんでした', tone: 'warn' });
			return;
		}
		// HTTPS でない会場でも落ちないようにする（createThrowId が UUID を組み立てる）。
		const throwId = createThrowId();

		launching = true;
		launcher?.launch(powerValue);
		buzz();
		cooldownUntil = performance.now() + COOLDOWN_MS;
		pending = [throwId, ...pending].slice(0, 5);
		status = '発射';
		rafId = requestAnimationFrame(updateCooldown);

		setTimeout(() => {
			launching = false;
			if (disposed) return;
			status = '盤面へ送りました';
			launcher?.setIdle(!canPull());
		}, 300);

		try {
			const response = await fetch('/api/throw', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ throwId, power: powerValue })
			});
			const data = (await response.json()) as {
				ok?: boolean;
				error?: string;
				balls?: number;
				color?: number;
				number?: number;
				duplicate?: boolean;
			};

			if (response.status === 409) {
				// 玉数 0。サーバーは受け付けていない（玉は減らない）。
				balls = 0;
				pending = pending.filter((id) => id !== throwId);
				status = '玉がありません';
				pushResult({ id: throwId, text: '玉がありません', tone: 'warn' });
				launcher?.setIdle(true);
				return;
			}
			if (!response.ok || !data.ok) {
				throw new Error(data.error ?? `HTTP ${response.status}`);
			}

			balls = Math.max(0, Math.floor(data.balls ?? balls));
			if (Number.isFinite(data.color)) colorIndex = Number(data.color);
			if (Number.isFinite(data.number)) playerNumber = Number(data.number);
			if (data.duplicate) {
				// 再送で届いた同じ投球。二重には出さない（§5.5）。
				status = '盤面へ送りました（再送）';
			} else {
				thrownCount += 1;
			}
		} catch (error) {
			connected = false;
			reason = `投球を送れませんでした: ${error instanceof Error ? error.message : String(error)}`;
			status = '送信できませんでした';
			pushResult({ id: throwId, text: '送信失敗', tone: 'warn' });
		}
	}

	async function poll() {
		// 玉数・色・番号・直近の結果（毎秒）。画面の接続は別に見る。
		await refreshMe();

		if (pending.length === 0) {
			// 保留が無くても接続だけは見る（盤面が落ちたら操作を止める）。
			try {
				const response = await fetch('/api/throw-status', { cache: 'no-store' });
				const data = (await response.json()) as { screen: boolean };
				connected = data.screen;
				if (!connected) reason = '盤面が接続されていません（画面を開いてください）';
			} catch {
				connected = false;
				reason = 'サーバーに届きません';
			}
			return;
		}

		try {
			const query = encodeURIComponent(pending.join(','));
			const response = await fetch(`/api/throw-status?ids=${query}`, { cache: 'no-store' });
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const data = (await response.json()) as {
				screen: boolean;
				throws: Record<string, 'accepted' | 'spawned' | 'expired'>;
			};

			connected = data.screen;
			if (!connected) reason = '盤面が接続されていません（画面を開いてください）';

			// 遷移は純関数に任せる。失効が混ざったら成功で上書きしない（QA 指摘 #2）。
			const update = applyThrowStatuses(pending, data.throws);
			pending = update.remaining;
			for (const event of update.events) {
				pushResult(
					event.result === 'spawned'
						? { id: event.id, text: '盤面へ', tone: 'ok' }
						: { id: event.id, text: '失効（盤面が応答しませんでした）', tone: 'warn' }
				);
			}

			if (update.main === 'expired') {
				status = '盤面に届きませんでした';
			} else if (update.main === 'success') {
				status = '玉が盤面に出ました';
				reason = '';
			}
		} catch (error) {
			connected = false;
			reason = `状態を確認できません: ${error instanceof Error ? error.message : String(error)}`;
		}

		// 引いている途中で接続が切れたら、その場でキャンセルして理由を出す。
		if (!connected && dragging) cancelDrag('接続が切れたのでキャンセルしました');

		launcher?.setIdle(!canPull());
	}

	function onPointerDown(event: PointerEvent) {
		if (!canPull()) return;
		pointerId = event.pointerId;
		dragStartY = event.clientY;
		dragging = true;
		power = 0;
		status = '下へ引く';
		try {
			(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
		} catch {
			// 合成イベント（テスト）では捕捉できないことがある。捕捉が無くても動く。
		}
	}

	function cancelDrag(message = 'キャンセルしました') {
		dragging = false;
		pointerId = null;
		power = 0;
		launcher?.update(0);
		if (!launching) status = message;
	}

	function onPointerMove(event: PointerEvent) {
		if (!dragging || event.pointerId !== pointerId) return;
		// 指が画面の外へ出たらキャンセル（§5.4）。
		if (
			event.clientY > window.innerHeight + 8 ||
			event.clientY < -8 ||
			event.clientX < -8 ||
			event.clientX > window.innerWidth + 8
		) {
			cancelDrag('画面の外に出たのでキャンセルしました');
			return;
		}
		const pulled = event.clientY - dragStartY;
		power = Math.min(Math.max(pulled / PULL_PIXELS, 0), 1);
		launcher?.update(power);
		status = power > 0.02 ? `パワー ${bandName(power)}（${Math.round(power * 100)}%）` : '下へ引く';
	}

	function onPointerUp(event: PointerEvent) {
		if (!dragging || event.pointerId !== pointerId) return;
		dragging = false;
		pointerId = null;
		const released = power;
		power = 0;
		launcher?.update(0);
		if (released > 0.02) void shoot(released);
		else status = '引く量が足りません';
	}

	onMount(() => {
		if (!canvas) return;
		launcher = createLauncher(canvas);

		const onResize = () => launcher?.resize();
		window.addEventListener('resize', onResize);
		const onBlur = () => {
			if (dragging) cancelDrag('ウィンドウから離れたのでキャンセルしました');
		};
		window.addEventListener('blur', onBlur);

		void poll();
		pollId = setInterval(() => void poll(), 1000);

		return () => {
			disposed = true;
			cancelAnimationFrame(rafId);
			if (pollId) clearInterval(pollId);
			window.removeEventListener('resize', onResize);
			window.removeEventListener('blur', onBlur);
			launcher?.destroy();
			launcher = undefined;
		};
	});

	const ringRadius = 44;
	const ringLength = 2 * Math.PI * ringRadius;
	const ringOffset = $derived(ringLength * (1 - Math.min(cooldownLeft / COOLDOWN_MS, 1)));

	async function restart() {
		// 玉数 0 のときだけサーバーが 10 球に戻す（§9.2 の 8）。
		try {
			const response = await fetch('/api/reset', { method: 'POST' });
			const data = (await response.json()) as { balls?: number; reset?: boolean };
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			balls = Math.max(0, Math.floor(data.balls ?? balls));
			status = data.reset ? '10球に戻しました' : '玉が残っています';
			recent = [];
		} catch (error) {
			status = `補充できませんでした: ${error instanceof Error ? error.message : String(error)}`;
		}
	}

	/** 「あなたは 1 あお #12」（§6.1）。番号はサーバー（/api/me）が決める。 */
	const who = $derived(phoneIdentityLine({ color: colorIndex, number: playerNumber }));
</script>

<svelte:head>
	<title>発射台 | bagatelle</title>
	<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
	<meta name="theme-color" content="#140d08" />
</svelte:head>

<main class="launcher" class:disabled={!connected || balls === 0}>
	<canvas
		bind:this={canvas}
		class="stage"
		data-testid="launcher"
		onpointerdown={onPointerDown}
		onpointermove={onPointerMove}
		onpointerup={onPointerUp}
		onpointercancel={() => cancelDrag()}
	></canvas>

	<div class="hud top">
		<div class="mine">
			<p class="balls" data-testid="balls">
				<span class="balls-label">玉</span>
				<b>{balls}</b>
			</p>
			<p class="who" data-testid="who">{who}</p>
			<p class="throws" data-testid="throws">投球 {thrownCount}</p>
		</div>
		<p class="how">
			{#if cooldownLeft > 0}
				次の玉まで {Math.ceil(cooldownLeft / 100) / 10} 秒
			{:else if !connected}
				つながり直しています
			{:else}
				ハンドルを下へ引いて離す
			{/if}
		</p>
	</div>

	<!-- クールダウンのリング（§5.4 の 2.5 秒）。 -->
	<svg class="cooldown" viewBox="0 0 100 100" aria-hidden="true" data-testid="cooldown">
		<circle cx="50" cy="50" r={ringRadius} class="track" />
		<circle
			cx="50"
			cy="50"
			r={ringRadius}
			class="progress"
			stroke-dasharray={ringLength}
			stroke-dashoffset={ringOffset}
		/>
	</svg>

	{#if launching}
		<p class="firing" data-testid="firing">発射</p>
	{/if}

	<!-- ハンドルの上の「引っ張れ!!」。引けるときだけ脈打つ（§8.1）。 -->
	{#if !dragging && canPull()}
		<p class="pull" class:ready={true} data-testid="pull">引っ張れ!!</p>
	{/if}

	{#if dragging}
		<div class="power" data-testid="power">
			{#each [{ label: '弱', from: 0, color: '#63c07a' }, { label: '中', from: 1 / 3, color: '#e2b13c' }, { label: '強', from: 2 / 3, color: '#e0553f' }] as band}
				<span
					class="tick"
					class:on={power >= band.from && power < band.from + 1 / 3 + 0.0001}
					style={`--color: ${band.color}`}>{band.label}</span
				>
			{/each}
			<span class="pct">{Math.round(power * 100)}%</span>
		</div>
	{/if}

	<div class="hud bottom">
		<p class="status" data-testid="status">{status}</p>
		{#if recent.length > 0}
			<p class="recent" data-testid="recent">直近 {recent.join(' / ')}</p>
		{/if}
		{#if !connected && reason}
			<p class="reason" data-testid="reason">{reason}</p>
		{/if}
		{#if results.length > 0}
			<ol class="results" data-testid="results">
				{#each results as result (result.id)}
					<li class:warn={result.tone === 'warn'}>{result.text}</li>
				{/each}
			</ol>
		{/if}
	</div>

	{#if !connected}
		<div class="banner" role="status" data-testid="disconnected">
			<strong>つながり直しています</strong>
			<span>{reason || '盤面の接続を待っています'}</span>
		</div>
	{/if}

	{#if balls === 0}
		<div class="empty" role="status" data-testid="empty">
			<strong>玉がなくなりました</strong>
			<button type="button" onclick={restart}>はじめから（10球）</button>
		</div>
	{/if}
</main>

<style>
	:global(html, body) {
		margin: 0;
		height: 100%;
		background: #0d0906;
		overflow: hidden;
	}

	.launcher {
		position: fixed;
		inset: 0;
		overflow: hidden;
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
		color: #f7ecd9;
		font-family: 'Yu Gothic UI', 'Hiragino Sans', 'Noto Sans JP', system-ui, sans-serif;
	}

	.stage {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		display: block;
		cursor: grab;
	}

	.stage:active {
		cursor: grabbing;
	}

	.hud {
		position: absolute;
		left: 0;
		right: 0;
		padding: calc(18px + env(safe-area-inset-top)) 20px 18px;
		pointer-events: none;
		text-shadow: 0 2px 8px rgba(0, 0, 0, 0.6);
	}

	.top {
		top: 0;
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
	}

	.mine {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.balls {
		margin: 0;
		display: flex;
		align-items: baseline;
		gap: 8px;
	}

	.who {
		margin: 0;
		font-size: 15px;
		font-weight: 600;
		opacity: 0.9;
		letter-spacing: 0.04em;
	}

	.throws {
		margin: 0;
		font-size: 12px;
		opacity: 0.65;
		font-variant-numeric: tabular-nums;
	}

	.recent {
		margin: 0;
		font-size: 12px;
		opacity: 0.7;
		font-variant-numeric: tabular-nums;
	}

	.balls-label {
		font-size: 15px;
		opacity: 0.7;
		letter-spacing: 0.14em;
	}

	.balls b {
		font-size: 46px;
		line-height: 1;
		font-variant-numeric: tabular-nums;
		color: #ffd9a1;
	}

	.how {
		margin: 0;
		font-size: 13px;
		line-height: 1.5;
		opacity: 0.72;
		text-align: right;
		max-width: 12em;
	}

	.cooldown {
		position: absolute;
		left: 50%;
		bottom: 21%;
		width: 104px;
		height: 104px;
		transform: translate(-50%, 50%);
		opacity: 0.55;
		pointer-events: none;
	}

	.cooldown circle {
		fill: none;
		stroke-width: 6;
	}

	.track {
		stroke: rgba(247, 236, 217, 0.18);
	}

	.progress {
		stroke: #ffc46b;
		stroke-linecap: round;
		transform: rotate(-90deg);
		transform-origin: 50% 50%;
	}

	.firing {
		position: absolute;
		left: 50%;
		top: 42%;
		margin: 0;
		transform: translate(-50%, -50%);
		font-size: 44px;
		font-weight: 700;
		letter-spacing: 0.2em;
		color: #fff3dc;
		text-shadow: 0 0 24px rgba(255, 190, 90, 0.85);
		pointer-events: none;
	}

	.pull {
		position: absolute;
		left: 50%;
		bottom: 7%;
		margin: 0;
		transform: translateX(-50%) rotate(-4deg);
		font-size: 17px;
		font-weight: 700;
		letter-spacing: 0.08em;
		color: #ff4a3d;
		padding: 3px 10px;
		border-radius: 999px;
		background: rgba(20, 13, 8, 0.62);
		text-shadow: 0 0 12px rgba(255, 59, 47, 0.55);
		pointer-events: none;
		opacity: 0.35;
	}

	.pull.ready {
		animation: pull-pulse 1.1s ease-in-out infinite;
	}

	@keyframes pull-pulse {
		0%,
		100% {
			opacity: 0.55;
			transform: translateX(-50%) rotate(-4deg) scale(1);
		}
		50% {
			opacity: 1;
			transform: translateX(-50%) rotate(-4deg) scale(1.06);
		}
	}

	.power {
		position: absolute;
		left: 50%;
		bottom: 8%;
		display: flex;
		align-items: center;
		gap: 10px;
		transform: translateX(-50%);
		pointer-events: none;
	}

	.tick {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border-radius: 50%;
		border: 2px solid var(--color);
		color: var(--color);
		font-size: 15px;
		font-weight: 700;
		opacity: 0.45;
		background: rgba(13, 9, 6, 0.6);
	}

	.tick.on {
		opacity: 1;
		background: var(--color);
		color: #1a1109;
		box-shadow: 0 0 16px var(--color);
	}

	.pct {
		font-size: 18px;
		font-variant-numeric: tabular-nums;
		opacity: 0.85;
	}

	.bottom {
		bottom: 0;
		padding-bottom: calc(16px + env(safe-area-inset-bottom));
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.status {
		margin: 0;
		font-size: 15px;
	}

	.reason {
		margin: 0;
		font-size: 12px;
		opacity: 0.72;
	}

	.results {
		margin: 2px 0 0;
		padding: 0;
		list-style: none;
		display: flex;
		gap: 10px;
		font-size: 12px;
		opacity: 0.7;
	}

	.results .warn {
		color: #ffb3a1;
		opacity: 1;
	}

	.banner {
		position: absolute;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		display: flex;
		flex-direction: column;
		gap: 6px;
		align-items: center;
		width: max-content;
		max-width: 86vw;
		padding: 16px 20px;
		border-radius: 14px;
		border: 1px solid rgba(255, 190, 120, 0.45);
		background: rgba(20, 13, 8, 0.9);
		font-size: 13px;
		text-align: center;
	}

	.banner strong {
		font-size: 17px;
		white-space: nowrap;
	}

	.empty {
		position: absolute;
		left: 50%;
		bottom: 16%;
		transform: translateX(-50%);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 10px;
		padding: 16px 22px;
		border-radius: 14px;
		background: rgba(20, 13, 8, 0.9);
		border: 1px solid rgba(255, 236, 200, 0.3);
		font-size: 14px;
	}

	.empty button {
		white-space: nowrap;
		padding: 10px 18px;
		border-radius: 999px;
		border: 1px solid #ffc46b;
		background: transparent;
		color: #ffd9a1;
		font: inherit;
		font-weight: 700;
	}

	.disabled .stage {
		filter: saturate(0.5) brightness(0.72);
	}
</style>
