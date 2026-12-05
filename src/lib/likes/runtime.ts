/**
 * `/likes` の実行。枠の物理（`likes/physics`）と描画（`likes/scene`）を
 * つなぎ、`/screen` からの通知（`/api/likes-stream` の SSE）で玉を落とす。
 *
 * `/screen` は筐体だけの画面なので、全埋めで抜けた玉はそこで消える。
 * 抜けた数だけがサーバーを経由してここへ来て、**上から本物の重力で
 * 落ちてきて、本物の床と壁のあいだで溜まる**。
 */
import { createLikesWorld, MAX_MARBLES, type LikesWorld } from './physics';
import { createLikesScene, type LikesScene } from './scene';

export type LikesState = { balls: number; limit: number; received: number };

export type LikesRuntime = {
	/** 受け取った玉を落とす待ちに積む（SSE のハンドラから）。 */
	enqueue(count: number): void;
	/** すぐに n 個落とす（検証・手動用）。 */
	drop(count?: number): void;
	/** 画面の大きさが変わったとき（カメラを寄せ直す）。 */
	resize(viewport: { width: number; height: number }): void;
	state(): LikesState;
	dispose(): void;
};

export type LikesRuntimeOptions = {
	canvas: HTMLCanvasElement;
	viewport: { width: number; height: number };
	/** 落ちた玉の数が変わったとき（画面の表示用）。 */
	onState?: (state: LikesState) => void;
};

/** 受け取った玉を 1 個ずつ落とす間隔（秒）。まとめて落とすと団子になる。 */
const DROP_INTERVAL = 0.12;

export async function createLikesRuntime(options: LikesRuntimeOptions): Promise<LikesRuntime> {
	const physics: LikesWorld = await createLikesWorld();
	const scene: LikesScene = createLikesScene(options.canvas, options.viewport);

	/** 落とす待ちの数。 */
	let queue = 0;
	let received = 0;
	let cooldown = 0;

	function push(): void {
		options.onState?.({ balls: physics.ballCount(), limit: MAX_MARBLES, received });
	}

	function enqueue(count: number): void {
		const n = Math.max(0, Math.trunc(count));
		if (n === 0) return;
		queue += n;
		received += n;
		push();
	}

	function drop(count = 1): void {
		const n = Math.max(0, Math.trunc(count));
		for (let i = 0; i < n; i++) physics.drop();
		received += n;
		push();
	}

	let frame = 0;
	let last = performance.now();
	const loop = (now: number) => {
		const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
		last = now;

		// 受け取った玉は一定の間隔で 1 個ずつ落とす（全埋めは数個まとめて来る）。
		cooldown -= dt;
		if (queue > 0 && cooldown <= 0) {
			queue -= 1;
			physics.drop();
			cooldown = DROP_INTERVAL;
			push();
		}

		physics.step(dt);
		scene.sync(physics.balls());
		scene.render(dt);
		frame = requestAnimationFrame(loop);
	};
	frame = requestAnimationFrame(loop);
	push();

	// 動作確認用のフック（SSE を待たずに玉を落とす）。
	const debug = {
		enqueue,
		drop,
		resize,
		state,
		dispose() {}
	};
	(window as unknown as { __bagatelleLikes?: typeof debug }).__bagatelleLikes = debug;

	function state(): LikesState {
		return { balls: physics.ballCount(), limit: MAX_MARBLES, received };
	}

	function resize(next: { width: number; height: number }): void {
		scene.resize(next);
	}

	return {
		enqueue,
		drop,
		resize,
		state,
		dispose() {
			cancelAnimationFrame(frame);
			physics.destroy();
			scene.dispose();
			delete (window as unknown as { __bagatelleLikes?: LikesRuntime }).__bagatelleLikes;
		}
	};
}
