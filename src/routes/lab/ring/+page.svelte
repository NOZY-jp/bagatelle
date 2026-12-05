<script lang="ts">
	import { onMount } from 'svelte';
	import {
		DEFAULT_RING_LAB_CONFIG,
		buildRingLabStage,
		ringDropShot,
		type DropOffset,
		type RingLabConfig,
		type RingLabPreset
	} from '../../../lib/lab/ring/stage';
	import {
		DEFAULT_RING_THICKNESS,
		RING_BALL_DIAMETER,
		type HangingRingState
	} from '../../../lib/screen/stage/hanging-ring';
	import type { StageRuntime } from '../../../lib/screen/stage/runtime';
	import type { HangingRingMaterial, StageDefinition } from '../../../lib/screen/stages/types';

	let host: HTMLDivElement | undefined = $state();
	let canvas: HTMLCanvasElement | undefined = $state();
	let ready = $state(false);
	let failed = $state<string | null>(null);
	let muted = $state(false);

	let preset = $state<RingLabPreset>(DEFAULT_RING_LAB_CONFIG.preset);
	let radius = $state(DEFAULT_RING_LAB_CONFIG.radius);
	let stringLength = $state(DEFAULT_RING_LAB_CONFIG.stringLength);
	let damping = $state(DEFAULT_RING_LAB_CONFIG.damping);
	let material = $state<HangingRingMaterial>(DEFAULT_RING_LAB_CONFIG.material);

	let swingDeg = $state(0);
	let peakSwingDeg = $state(0);
	let tautness = $state(1);
	let ballsOnBoard = $state(0);
	let autoDrop = $state(false);
	let aimX = $state(0);
	let aimZ = $state(-1.2);

	let runtime: StageRuntime | null = null;
	let currentStage: StageDefinition = buildRingLabStage(DEFAULT_RING_LAB_CONFIG);
	let generation = 0;
	let burstTimers: ReturnType<typeof setTimeout>[] = [];
	let autoTimer: ReturnType<typeof setInterval> | null = null;
	let autoSide: 'left' | 'right' = 'left';
	let rebuildTimer: ReturnType<typeof setTimeout> | null = null;
	let mounted = false;

	const PRESETS: Array<{ id: RingLabPreset; label: string }> = [
		{ id: 'single', label: '単体フォーカス' },
		{ id: 'trio', label: '3サイズ比較' },
		{ id: 'cascade', label: '2段 + 千鳥釘' }
	];

	const MATERIALS: Array<{ id: HangingRingMaterial; label: string; swatch: string }> = [
		{ id: 'wood', label: '木製', swatch: '#b96d3b' },
		{ id: 'brass', label: '真鍮', swatch: '#cfa855' },
		{ id: 'resin', label: '樹脂', swatch: '#408787' }
	];

	function currentConfig(): RingLabConfig {
		return {
			preset,
			radius,
			stringLength,
			damping,
			material,
			slopeDeg: DEFAULT_RING_LAB_CONFIG.slopeDeg
		};
	}

	function viewport() {
		return {
			width: Math.max(host?.clientWidth ?? window.innerWidth, 1),
			height: Math.max(host?.clientHeight ?? window.innerHeight, 1)
		};
	}

	function clearBurstTimers() {
		for (const timer of burstTimers) clearTimeout(timer);
		burstTimers = [];
	}

	function stopAutoDrop() {
		autoDrop = false;
		if (autoTimer) {
			clearInterval(autoTimer);
			autoTimer = null;
		}
	}

	function toggleAutoDrop() {
		if (autoDrop) {
			stopAutoDrop();
			return;
		}
		autoDrop = true;
		dropShot(autoSide);
		autoSide = autoSide === 'left' ? 'right' : 'left';
		autoTimer = setInterval(() => {
			if (document.hidden || !runtime) return;
			dropShot(autoSide);
			autoSide = autoSide === 'left' ? 'right' : 'left';
		}, 1800);
	}

	async function startStage() {
		if (!canvas || !mounted) return;
		clearBurstTimers();
		const mine = ++generation;
		runtime?.dispose();
		runtime = null;
		peakSwingDeg = 0;
		swingDeg = 0;
		tautness = 1;
		ballsOnBoard = 0;

		const stage = buildRingLabStage(currentConfig());
		currentStage = stage;

		try {
			const { createStageRuntime } = await import('../../../lib/screen/stage/runtime');
			if (mine !== generation || !canvas || !mounted) return;
			const created = await createStageRuntime({
				canvas,
				stage,
				viewport: viewport()
			});
			if (mine !== generation || !mounted) {
				created.dispose();
				return;
			}
			runtime = created;
			created.setMuted(muted);
			ready = true;
			failed = null;
			(window as unknown as { __bagatelleRingLab?: { runtime: StageRuntime; stage: StageDefinition } })
				.__bagatelleRingLab = { runtime: created, stage };
		} catch (error: unknown) {
			if (mine !== generation || !mounted) return;
			stopAutoDrop();
			failed = error instanceof Error ? error.message : String(error);
		}
	}

	function scheduleRebuild(immediate = false) {
		if (rebuildTimer) clearTimeout(rebuildTimer);
		if (immediate) {
			rebuildTimer = null;
			void startStage();
			return;
		}
		rebuildTimer = setTimeout(() => {
			rebuildTimer = null;
			void startStage();
		}, 90);
	}

	function selectPreset(next: RingLabPreset) {
		if (preset === next) return;
		preset = next;
		scheduleRebuild(true);
	}

	function selectMaterial(next: HangingRingMaterial) {
		if (material === next) return;
		material = next;
		scheduleRebuild(true);
	}

	function primaryRingIndex(): number {
		return preset === 'trio' ? 1 : 0;
	}

	function dropShot(offset: DropOffset, ringIndex = primaryRingIndex()) {
		if (!runtime) return;
		const shot = ringDropShot(currentStage, offset, ringIndex);
		runtime.drop(shot.x, shot.z, shot.vx, shot.vz);
	}

	function dropBurst() {
		if (!runtime) return;
		clearBurstTimers();
		const ringCount = currentStage.hangingRings?.length ?? 1;
		const sequence: Array<{ delay: number; offset: DropOffset; index: number }> =
			preset === 'trio'
				? [
						{ delay: 0, offset: 'left', index: 0 },
						{ delay: 220, offset: 'right', index: 1 },
						{ delay: 440, offset: 'left', index: 2 },
						{ delay: 980, offset: 'left', index: 1 }
					]
				: [
						{ delay: 0, offset: 'left', index: 0 },
						{ delay: 480, offset: 'right', index: 0 },
						{ delay: 960, offset: 'left', index: ringCount > 1 ? 1 : 0 },
						{ delay: 1420, offset: 'right', index: ringCount > 2 ? 2 : 0 }
					];

		for (const item of sequence) {
			const timer = setTimeout(() => {
				dropShot(item.offset, item.index);
			}, item.delay);
			burstTimers.push(timer);
		}
	}

	function launchLane() {
		runtime?.launch(0.76, 0);
	}

	function resetBoard() {
		stopAutoDrop();
		clearBurstTimers();
		peakSwingDeg = 0;
		swingDeg = 0;
		runtime?.reset();
	}

	function toggleMute() {
		muted = !muted;
		runtime?.setMuted(muted);
	}

	function onBoardClick(event: MouseEvent) {
		if (!runtime) return;
		const point = runtime.boardPointAt(event.clientX, event.clientY);
		if (!point) return;
		aimX = point.x;
		aimZ = point.z;
		runtime.drop(point.x, point.z, 0, 0.35);
	}

	function nudgeAim(dx: number, dz: number) {
		const maxX = Math.max(0.2, currentStage.board.innerHalfX - 0.25);
		const minZ = currentStage.board.backZ + 0.4;
		const maxZ = currentStage.board.frontZ - 0.35;
		aimX = Math.max(-maxX, Math.min(maxX, +(aimX + dx).toFixed(2)));
		aimZ = Math.max(minZ, Math.min(maxZ, +(aimZ + dz).toFixed(2)));
	}

	function dropAtAim() {
		runtime?.drop(aimX, aimZ, 0, 0.35);
	}

	function telemetryTarget(rings: HangingRingState[]): HangingRingState | null {
		return rings[primaryRingIndex()] ?? rings[0] ?? null;
	}

	onMount(() => {
		mounted = true;
		void startStage();

		let raf = 0;
		const poll = () => {
			if (runtime) {
				const target = telemetryTarget(runtime.hangingRings());
				if (target) {
					const deg = (target.swingAngle * 180) / Math.PI;
					swingDeg = deg;
					const absDeg = Math.abs(deg);
					if (absDeg > peakSwingDeg) peakSwingDeg = absDeg;
					tautness = target.tautness;
				}
				ballsOnBoard = runtime.state().ballsOnBoard;
			}
			raf = requestAnimationFrame(poll);
		};
		raf = requestAnimationFrame(poll);

		const observer = new ResizeObserver(() => {
			runtime?.resize(viewport());
		});
		if (host) observer.observe(host);

		const onKeyDown = (event: KeyboardEvent) => {
			if (event.ctrlKey || event.metaKey || event.altKey) return;
			if (event.repeat) return;
			const target = event.target;
			if (
				target instanceof HTMLInputElement ||
				target instanceof HTMLTextAreaElement ||
				target instanceof HTMLSelectElement ||
				(target instanceof HTMLElement && target.isContentEditable)
			) {
				return;
			}
			const onInteractive =
				target instanceof HTMLButtonElement || target instanceof HTMLAnchorElement;
			const key = event.key.toLowerCase();
			if (key === 'a') dropShot('left');
			else if (key === 's') dropShot('center');
			else if (key === 'd') dropShot('right');
			else if (key === 'b') dropBurst();
			else if (key === 't') toggleAutoDrop();
			else if (key === 'r') resetBoard();
			else if (key === 'm') toggleMute();
			else if (!onInteractive && event.key === 'ArrowLeft') {
				event.preventDefault();
				nudgeAim(-0.12, 0);
			} else if (!onInteractive && event.key === 'ArrowRight') {
				event.preventDefault();
				nudgeAim(0.12, 0);
			} else if (!onInteractive && event.key === 'ArrowUp') {
				event.preventDefault();
				nudgeAim(0, -0.12);
			} else if (!onInteractive && event.key === 'ArrowDown') {
				event.preventDefault();
				nudgeAim(0, 0.12);
			} else if (!onInteractive && event.key === 'Enter') {
				event.preventDefault();
				dropAtAim();
			} else if (event.code === 'Space' && !onInteractive) {
				event.preventDefault();
				launchLane();
			}
		};
		window.addEventListener('keydown', onKeyDown);

		return () => {
			mounted = false;
			cancelAnimationFrame(raf);
			stopAutoDrop();
			clearBurstTimers();
			if (rebuildTimer) clearTimeout(rebuildTimer);
			observer.disconnect();
			window.removeEventListener('keydown', onKeyDown);
			runtime?.dispose();
			runtime = null;
			delete (window as unknown as { __bagatelleRingLab?: unknown }).__bagatelleRingLab;
		};
	});
</script>

<svelte:head>
	<title>吊りリング障害物 — bagatelle visual study</title>
	<meta
		name="description"
		content="真鍮釘からタコ糸で吊るされた厚みのあるリング障害物の振り子挙動を検証するラボページ。"
	/>
</svelte:head>

<div class="stage" class:ready bind:this={host}>
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<canvas
		class="canvas"
		bind:this={canvas}
		tabindex="0"
		aria-label="吊りリング検証盤（クリック、または矢印キーで位置を調整し Enter で任意座標へ玉を投入）"
		onclick={onBoardClick}
	></canvas>
	<div class="vignette" aria-hidden="true"></div>

	<div class="ui">
		<header class="top">
			<div class="lede">
				<div class="identity">
					<span class="chip">05</span>
					<div class="titles">
						<p class="eyebrow">BAGATELLE / OBSTACLE STUDY</p>
						<h1>吊りリング振り子。</h1>
					</div>
				</div>

				<p class="note">
					<span class="note-lead">真鍮釘に結んだタコ糸の先で、リングが揺れる。</span>
					玉径（{RING_BALL_DIAMETER.toFixed(2)}）より大きな中空リングを玉径程度の厚み（{DEFAULT_RING_THICKNESS.toFixed(2)}）で挽き、傾斜重力で垂らしています。盤面の好きな場所をクリックしても玉を落とせます。
				</p>

				<div class="telemetry">
					<div class="metric">
						<span class="metric-label">外径 / 玉径</span>
						<strong>{(radius * 2).toFixed(2)} <small>({((radius * 2) / RING_BALL_DIAMETER).toFixed(1)}×)</small></strong>
					</div>
					<div class="metric">
						<span class="metric-label">振れ角</span>
						<strong>{swingDeg >= 0 ? '+' : ''}{swingDeg.toFixed(1)}°</strong>
					</div>
					<div class="metric">
						<span class="metric-label">最大振れ</span>
						<strong>{peakSwingDeg.toFixed(1)}°</strong>
					</div>
					<div class="metric">
						<span class="metric-label">糸の張り</span>
						<strong>{Math.round(Math.min(1, tautness) * 100)}%</strong>
					</div>
				</div>
			</div>

			<div class="hint">
				<span class="dot" aria-hidden="true"></span>
				<span class="hint-text">
					クリック / 矢印+Enter（{aimX.toFixed(2)}, {aimZ.toFixed(2)}）で投入 / 盤上 {ballsOnBoard} 球
				</span>
				<button class="btn compact" type="button" onclick={toggleMute} aria-pressed={muted}>
					{muted ? '音を出す' : '消音'} <kbd>M</kbd>
				</button>
				<button class="btn compact" type="button" onclick={resetBoard}>リセット <kbd>R</kbd></button>
				<a class="back" href="/lab/corinth">04 コリント</a>
				<a class="back" href="/screen">/screen</a>
			</div>
		</header>

		<footer class="bottom">
			<section class="panel" aria-label="リングのパラメータ">
				<div class="row">
					<span class="label">配置</span>
					<div class="seg">
						{#each PRESETS as item}
							<button
								type="button"
								class="seg-btn"
								class:active={preset === item.id}
								aria-pressed={preset === item.id}
								onclick={() => selectPreset(item.id)}
							>
								{item.label}
							</button>
						{/each}
					</div>
				</div>

				<div class="row">
					<span class="label">素材</span>
					<div class="seg">
						{#each MATERIALS as item}
							<button
								type="button"
								class="seg-btn"
								class:active={material === item.id}
								aria-pressed={material === item.id}
								onclick={() => selectMaterial(item.id)}
							>
								<span class="swatch" style="background:{item.swatch}" aria-hidden="true"></span>
								{item.label}
							</button>
						{/each}
					</div>
				</div>

				<div class="sliders">
					<label class="slider">
						<span>外半径 <code>{radius.toFixed(2)}</code> <small>(外径 {(radius * 2).toFixed(2)})</small></span>
						<input
							type="range"
							min="0.13"
							max="0.32"
							step="0.01"
							bind:value={radius}
							oninput={() => scheduleRebuild(false)}
						/>
					</label>

					<label class="slider">
						<span>糸の長さ <code>{stringLength.toFixed(2)}</code></span>
						<input
							type="range"
							min="0.12"
							max="0.52"
							step="0.02"
							bind:value={stringLength}
							oninput={() => scheduleRebuild(false)}
						/>
					</label>

					<label class="slider">
						<span>減衰 <code>{damping.toFixed(2)}</code></span>
						<input
							type="range"
							min="0.15"
							max="1.25"
							step="0.05"
							bind:value={damping}
							oninput={() => scheduleRebuild(false)}
						/>
					</label>
				</div>
			</section>

			<section class="actions" aria-label="玉の投入テスト">
				<button class="btn primary" type="button" onclick={() => dropShot('left')}>
					左オフセット <kbd>A</kbd>
				</button>
				<button class="btn" type="button" onclick={() => dropShot('center')}>
					中央 <kbd>S</kbd>
				</button>
				<button class="btn primary" type="button" onclick={() => dropShot('right')}>
					右オフセット <kbd>D</kbd>
				</button>
				<button class="btn accent" type="button" onclick={dropBurst}>
					連続 4 球 <kbd>B</kbd>
				</button>
				<button class="btn" type="button" onclick={toggleAutoDrop} aria-pressed={autoDrop}>
					{autoDrop ? '自動停止' : '自動投下'} <kbd>T</kbd>
				</button>
				<button class="btn" type="button" onclick={launchLane}>
					レーン発射 <kbd>Space</kbd>
				</button>
			</section>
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
		--muted: #70675a;
		--line: rgba(36, 30, 24, 0.14);
		--surface: rgba(246, 241, 232, 0.78);
		--vermillion: #d94c38;
	}

	.canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		display: block;
		cursor: crosshair;
		opacity: 0;
		transition: opacity 0.3s ease;
	}

	.stage.ready .canvas {
		opacity: 1;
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
		padding: 24px 32px 24px;
		box-sizing: border-box;
	}

	.top {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 20px;
		flex-wrap: wrap;
	}

	.lede {
		max-width: 360px;
	}

	.identity {
		display: flex;
		align-items: center;
		gap: 12px;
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
		margin: 12px 0 0;
		font-size: 12px;
		line-height: 1.7;
		color: var(--muted);
	}

	.note-lead {
		display: block;
		margin-bottom: 3px;
		color: var(--ink);
		font-weight: 600;
	}

	.telemetry {
		margin-top: 12px;
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 6px;
		padding: 10px 12px;
		background: var(--surface);
		backdrop-filter: blur(8px);
		border: 1px solid var(--line);
	}

	.metric {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.metric-label {
		font-size: 10px;
		color: var(--muted);
		letter-spacing: 0.06em;
	}

	.metric strong {
		font-family: ui-monospace, 'SF Mono', Menlo, monospace;
		font-size: 13px;
		font-weight: 600;
		color: var(--ink);
	}

	.metric small {
		font-weight: 400;
		color: var(--muted);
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
		margin-left: 6px;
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
		gap: 16px;
		flex-wrap: wrap;
	}

	.panel {
		pointer-events: auto;
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 12px 14px;
		background: var(--surface);
		backdrop-filter: blur(8px);
		border: 1px solid var(--line);
		min-width: 320px;
		max-width: 440px;
	}

	.row {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.label {
		width: 34px;
		font-size: 11px;
		color: var(--muted);
		flex: 0 0 auto;
	}

	.seg {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}

	.seg-btn {
		appearance: none;
		border: 1px solid var(--line);
		background: rgba(255, 252, 246, 0.65);
		color: var(--ink);
		font: inherit;
		font-size: 11px;
		padding: 4px 9px;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		gap: 5px;
		transition: background 0.14s ease, border-color 0.14s ease;
	}

	.seg-btn:hover {
		background: rgba(255, 252, 246, 0.95);
	}

	.seg-btn.active {
		background: var(--ink);
		color: #f6f1e8;
		border-color: var(--ink);
	}

	.swatch {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		border: 1px solid rgba(0, 0, 0, 0.18);
	}

	.sliders {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 10px;
	}

	.slider {
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 11px;
		color: var(--muted);
	}

	.slider code {
		font-family: ui-monospace, 'SF Mono', Menlo, monospace;
		color: var(--ink);
		font-weight: 600;
	}

	.slider small {
		display: block;
		font-size: 10px;
		color: var(--muted);
	}

	.slider input[type='range'] {
		width: 100%;
		accent-color: var(--ink);
		cursor: pointer;
	}

	.actions {
		pointer-events: auto;
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		justify-content: flex-end;
	}

	.btn {
		appearance: none;
		border: 1px solid var(--line);
		background: var(--surface);
		backdrop-filter: blur(8px);
		color: var(--ink);
		font: inherit;
		font-size: 12px;
		padding: 7px 12px;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		transition: background 0.15s ease, border-color 0.15s ease;
	}

	.btn.compact {
		padding: 5px 9px;
		font-size: 11px;
	}

	.btn:hover {
		background: rgba(252, 248, 241, 0.96);
		border-color: rgba(36, 30, 24, 0.34);
	}

	.btn.primary {
		border-color: rgba(36, 30, 24, 0.28);
		font-weight: 600;
	}

	.btn.accent {
		background: var(--ink);
		color: #f6f1e8;
		border-color: var(--ink);
	}

	.btn.accent:hover {
		background: #3a3128;
	}

	.btn.accent kbd {
		border-color: rgba(246, 241, 232, 0.3);
		color: #e6ddd0;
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

	@media (max-width: 900px) {
		.ui {
			padding: 14px;
			gap: 10px;
		}
		.note {
			display: none;
		}
		.panel {
			min-width: 0;
			width: 100%;
			max-width: 100%;
			box-sizing: border-box;
		}
		.sliders {
			grid-template-columns: 1fr;
		}
	}
</style>
