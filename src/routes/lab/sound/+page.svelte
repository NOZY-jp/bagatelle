<script lang="ts">
	import { onMount } from 'svelte';
	import type { SoundStudy } from '../../../lib/lab/sound/study';

	let host: HTMLDivElement | undefined = $state();
	let ready = $state(false);
	let failed = $state<string | null>(null);
	let muted = $state(false);
	let strength = $state(0.6);
	let lastAction = $state<string | null>(null);
	let study: SoundStudy | undefined;
	let marbleAudio: { unlock: () => void; impact: (s: number, r: number, k: string) => void; setMuted: (m: boolean) => void; dispose: () => void } | undefined;
	let comparing = $state(false);

	const lockHint = $state({ shown: true });

	const unlock = (): void => {
		lockHint.shown = false;
		study?.__debug.audio.unlock();
	};

	const doSingle = (): void => {
		study?.playSingle(strength);
		lastAction = '釘単発';
		lockHint.shown = false;
	};

	const doRow = (): void => {
		study?.playRow();
		lastAction = '釘を連続で';
		lockHint.shown = false;
	};

	const doWood = (): void => {
		study?.playWood(strength);
		lastAction = '木にカラン';
		lockHint.shown = false;
	};

	const doDynamic = (): void => {
		study?.playDynamic();
		lastAction = '強弱';
		lockHint.shown = false;
	};

	const doCompare = async (): Promise<void> => {
		lockHint.shown = false;
		if (!marbleAudio) {
			try {
				const { MarbleAudio } = await import('../../../lib/lab/marble/audio');
				const created = new MarbleAudio();
				created.setMuted(muted);
				marbleAudio = created as unknown as typeof marbleAudio;
			} catch (error) {
				failed = error instanceof Error ? error.message : String(error);
				return;
			}
		}
		marbleAudio?.unlock();
		study?.playSingle(strength);
		window.setTimeout(() => {
			marbleAudio?.impact(3.4, 0.29, `cmp:${Math.random()}`);
		}, 420);
		window.setTimeout(() => {
			study?.playWood(strength);
		}, 780);
		window.setTimeout(() => {
			marbleAudio?.impact(2.8, 0.24, `cmp2:${Math.random()}`);
		}, 1180);
		comparing = true;
		lastAction = 'ビー玉同士と聴き比べ';
	};

	const toggleMute = (): void => {
		muted = !muted;
		study?.setMuted(muted);
		marbleAudio?.setMuted(muted);
	};

	const onKeydown = (event: KeyboardEvent): void => {
		if (event.metaKey || event.ctrlKey || event.altKey) return;
		if (event.key === '1') doSingle();
		else if (event.key === '2') doRow();
		else if (event.key === '3') doWood();
		else if (event.key === '4') doDynamic();
		else if (event.key === '5') void doCompare();
		else if (event.key === 'm' || event.key === 'M') toggleMute();
	};

	onMount(() => {
		const element = host;
		if (!element) return;

		let disposed = false;

		import('../../../lib/lab/sound/study')
			.then(({ createSoundStudy }) => {
				if (disposed) return;
				const created = createSoundStudy(element);
				if (disposed) {
					created.dispose();
					return;
				}
				study = created;
				created.setMuted(muted);
				(window as unknown as { __bagatelleSound?: SoundStudy }).__bagatelleSound = created;
				ready = true;
			})
			.catch((error: unknown) => {
				failed = error instanceof Error ? error.message : String(error);
			});

		return () => {
			disposed = true;
			study?.dispose();
			study = undefined;
			marbleAudio?.dispose();
			marbleAudio = undefined;
			delete (window as unknown as { __bagatelleSound?: SoundStudy }).__bagatelleSound;
		};
	});

	$effect(() => {
		study?.setStrength(strength);
	});
</script>

<svelte:head>
	<title>釘のピロ、木のカラン。— bagatelle sound study</title>
	<meta
		name="description"
		content="コリントゲームのビー玉が釘に当たる音と木の板に落ちる音を、実録音から切り出して試聴する Three.js なしの音の試作。"
	/>
</svelte:head>

<svelte:window onkeydown={onKeydown} onpointerdown={unlock} />

<div class="stage">
	<div class="board" bind:this={host}></div>
	<div class="vignette" aria-hidden="true"></div>

	<div class="ui">
		<header class="top">
			<div class="lede">
				<div class="identity">
					<span class="chip">03</span>
					<div class="titles">
						<p class="eyebrow">BAGATELLE / SOUND STUDY</p>
						<h1>釘のピロ、木のカラン。</h1>
					</div>
				</div>

				<p class="note">
					<span class="note-lead">軽くて、ドライで、手元で鳴る。</span>
					参考にした工作動画（コリントゲームの作り方 / Nicoto Studio）の実音を波形と FFT
					で分解すると、釘は「金属のガチャン」ではなく 4.5〜6 kHz
					のごく短いクリックに、0.1〜2 kHz の板鳴りが小さく重なる音でした。木に落ちる音は
					1〜2 kHz の板モードが主役で、4.5 kHz より上はほぼありません。ここでは
					CC0 の実録音から切り出した単発ヒットを、その実測プロファイルに合わせて鳴らしています。
				</p>
			</div>

			<div class="hint">
				<span class="dot" aria-hidden="true"></span>
				<span class="hint-text">1〜5 で試聴 / M で消音</span>
				<button type="button" class="btn ghost" onclick={toggleMute}>
					{muted ? '音を出す' : '音を消す'}
				</button>
			</div>
		</header>

		<footer class="bottom">
			<div class="controls">
				<p class="meta">
					REAL RECORDINGS / MEASURED EQ — 試作 01{lastAction ? ` · ${lastAction}` : ''}
				</p>

				<div class="row">
					<button type="button" class="btn primary" onclick={doSingle}>
						釘単発 <kbd>1</kbd>
					</button>
					<button type="button" class="btn primary" onclick={doRow}>
						釘を連続でピロピロ <kbd>2</kbd>
					</button>
					<button type="button" class="btn primary" onclick={doWood}>
						木にカラン <kbd>3</kbd>
					</button>
					<button type="button" class="btn" onclick={doDynamic}>
						強弱を聴く <kbd>4</kbd>
					</button>
					<button type="button" class="btn" class:active={comparing} onclick={() => void doCompare()}>
						ビー玉同士と聴き比べ <kbd>5</kbd>
					</button>
				</div>

				<div class="slider">
					<label for="strength">当たる強さ</label>
					<input
						id="strength"
						type="range"
						min="0"
						max="1"
						step="0.01"
						bind:value={strength}
						oninput={() => study?.setStrength(strength)}
					/>
					<span class="value">{Math.round(strength * 100)}</span>
				</div>

				<p class="legend">
					<span class="swatch nail"></span>釘（ピロ / 4.5–6 kHz のクリック + 低い板鳴り）
					<span class="swatch wood"></span>木の板（カラン / 1–2 kHz が主役）
				</p>
			</div>

			<div class="specs">
				<p class="spec-head">実測（参考動画 244–311 s の 46 打 / 84 打の中央値）</p>
				<table>
					<thead>
						<tr><th></th><th>釘</th><th>木</th></tr>
					</thead>
					<tbody>
						<tr><td>0–0.2 kHz</td><td>4.3%</td><td>10.8%</td></tr>
						<tr><td>0.5–1 kHz</td><td>3.2%</td><td>16.1%</td></tr>
						<tr><td>1–2 kHz</td><td>6.9%</td><td class="hi">34.1%</td></tr>
						<tr><td>2–3 kHz</td><td>0.8%</td><td>4.2%</td></tr>
						<tr><td>3–4.5 kHz</td><td>1.8%</td><td>1.4%</td></tr>
						<tr><td>4.5–6 kHz</td><td class="hi">10.5%</td><td>0.2%</td></tr>
						<tr><td>6–8 kHz</td><td>4.4%</td><td>0.1%</td></tr>
						<tr><td>8–12 kHz</td><td>2.8%</td><td>0.1%</td></tr>
						<tr><td>-20 dB まで</td><td>18.6 ms</td><td>12.4 ms</td></tr>
					</tbody>
				</table>
			</div>
		</footer>
	</div>

	{#if lockHint.shown && ready}
		<div class="toast" role="status">
			<p>クリックかキー入力で音が出ます（ブラウザの自動再生制限）</p>
		</div>
	{/if}

	{#if failed}
		<div class="error" role="alert">
			<p>音の初期化に失敗しました</p>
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
		background: #ece3d4;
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
		--muted: #7b7264;
		--line: rgba(36, 30, 24, 0.13);
		--vermillion: #d94c38;
	}

	.board {
		position: absolute;
		inset: 0;
	}

	.vignette {
		position: absolute;
		inset: 0;
		pointer-events: none;
		background: radial-gradient(
			ellipse 78% 72% at 50% 42%,
			transparent 52%,
			rgba(36, 26, 16, 0.1) 100%
		);
	}

	.ui {
		position: absolute;
		inset: 0;
		pointer-events: none;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		padding: 28px 36px 26px;
		box-sizing: border-box;
	}

	.top {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 24px;
		padding-bottom: 18px;
		border-bottom: 1px solid var(--line);
	}

	@media (max-width: 1000px), (max-height: 760px) {
		.top {
			border-bottom: none;
		}
	}

	.lede {
		max-width: 430px;
	}

	.identity {
		display: flex;
		align-items: center;
		gap: 14px;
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
		margin: 14px 0 0;
		font-size: 12px;
		line-height: 1.8;
		color: #5d5449;
		text-shadow:
			0 0 10px rgba(236, 227, 212, 0.95),
			0 0 22px rgba(236, 227, 212, 0.85);
	}

	.note-lead {
		display: block;
		margin-bottom: 4px;
		color: var(--ink);
		font-weight: 600;
	}

	.hint {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: 12px;
		color: var(--muted);
		pointer-events: auto;
		flex-shrink: 0;
		white-space: nowrap;
	}

	.dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--vermillion);
	}

	.bottom {
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		gap: 26px;
	}

	.controls {
		display: flex;
		flex-direction: column;
		gap: 12px;
		pointer-events: auto;
	}

	.meta {
		margin: 0;
		font-family: ui-monospace, 'SF Mono', Menlo, monospace;
		font-size: 10px;
		letter-spacing: 0.14em;
		color: var(--muted);
	}

	.row {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
		max-width: 640px;
	}

	.btn {
		appearance: none;
		border: 1px solid var(--line);
		background: rgba(246, 241, 232, 0.72);
		backdrop-filter: blur(6px);
		color: var(--ink);
		font: inherit;
		font-size: 12px;
		padding: 7px 13px;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		transition: background 0.15s ease, border-color 0.15s ease, transform 0.05s ease;
	}

	.btn.primary {
		border-color: rgba(36, 30, 24, 0.3);
		background: rgba(252, 248, 241, 0.9);
		font-weight: 600;
	}

	.btn:hover {
		background: rgba(255, 252, 247, 0.96);
		border-color: rgba(36, 30, 24, 0.4);
	}

	.btn:active {
		transform: translateY(1px);
	}

	.btn.active {
		border-color: var(--vermillion);
		color: var(--vermillion);
	}

	.btn.ghost {
		background: transparent;
	}

	kbd {
		font-family: ui-monospace, 'SF Mono', Menlo, monospace;
		font-size: 10px;
		padding: 1px 4px;
		border: 1px solid var(--line);
		color: var(--muted);
	}

	.slider {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: 12px;
		color: var(--muted);
	}

	.slider input {
		width: 190px;
		accent-color: var(--vermillion);
	}

	.slider .value {
		font-family: ui-monospace, 'SF Mono', Menlo, monospace;
		font-size: 11px;
		color: var(--ink);
		width: 2.2em;
	}

	.legend {
		margin: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		font-size: 11px;
		color: var(--muted);
	}

	.swatch {
		display: inline-block;
		width: 8px;
		height: 8px;
	}

	.swatch.nail {
		background: var(--vermillion);
	}

	.swatch.wood {
		background: #8a6b40;
		margin-left: 10px;
	}

	.specs {
		pointer-events: auto;
		min-width: 216px;
		background: rgba(247, 242, 233, 0.82);
		border: 1px solid var(--line);
		backdrop-filter: blur(8px);
		padding: 12px 14px;
	}

	.spec-head {
		margin: 0 0 8px;
		font-size: 10px;
		letter-spacing: 0.06em;
		color: var(--muted);
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 11px;
		font-variant-numeric: tabular-nums;
	}

	th {
		text-align: right;
		font-weight: 500;
		color: var(--muted);
		padding: 2px 0;
		font-size: 10px;
	}

	th:first-child {
		text-align: left;
	}

	td {
		text-align: right;
		padding: 2px 0;
		color: var(--muted);
		border-top: 1px solid rgba(36, 30, 24, 0.07);
	}

	td:first-child {
		text-align: left;
		color: var(--ink);
	}

	td.hi {
		color: var(--vermillion);
		font-weight: 600;
	}

	.toast {
		position: absolute;
		left: 50%;
		top: 46%;
		transform: translate(-50%, -50%);
		background: rgba(36, 30, 24, 0.86);
		color: #f6f1e8;
		padding: 10px 16px;
		font-size: 12px;
		letter-spacing: 0.02em;
		pointer-events: none;
	}

	.toast p {
		margin: 0;
	}

	.error {
		position: absolute;
		inset: 0;
		display: grid;
		place-content: center;
		gap: 8px;
		background: rgba(236, 227, 212, 0.94);
		text-align: center;
	}
</style>
