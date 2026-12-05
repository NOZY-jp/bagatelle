import { STAGES } from './stages';
import { createStageScene, type StageScene, type Viewport } from './stage/scene';
import { createConfetti } from './stage/confetti';

/** Circular distance keeps only the nearby cabinets in the camera's frustum. */
export function circularOffset(index: number, position: number, count: number): number {
	return ((index - position + count / 2) % count + count) % count - count / 2;
}

export function stageIndex(index: number): number {
	return ((index % STAGES.length) + STAGES.length) % STAGES.length;
}

export const SLIDE_SECONDS = 0.65;
export function slideProgress(elapsed: number): number {
	const t = Math.min(1, Math.max(0, elapsed / SLIDE_SECONDS));
	return t * t * (3 - 2 * t);
}

export async function createCarousel(canvas: HTMLCanvasElement, viewport: Viewport, initial: number) {
	const scenes: StageScene[] = [];
	let disposed = false;
	let position = initial;
	let selected = stageIndex(initial);
	let spacing = 1;
	let motion: { from: number; to: number; start: number; done: () => void } | null = null;
	let frame = 0;
	let last = performance.now();

	try {
		// One WebGL context, one lighting setup, and one render per frame. Preparing
		// every skin up front avoids shader compilation on the first phone throw.
		for (const stage of STAGES) {
			const scene = createStageScene(canvas, stage, viewport, scenes[0]?.view.renderer);
			scenes.push(scene);
			await scene.prepare();
		}
	} catch (error) {
		for (const scene of [...scenes].reverse()) scene.dispose();
		throw error;
	}
	const main = scenes[0];
	// Screen-space celebration survives the outgoing cabinet's reset/disposal.
	const confetti = createConfetti(viewport);
	for (const scene of scenes.slice(1)) main.view.world.add(scene.view.boardGroup);

	function layout() {
		for (let i = 0; i < scenes.length; i++) {
			const group = scenes[i].view.boardGroup;
			group.position.x = circularOffset(i, position, scenes.length) * spacing;
			// Only the center and its immediate neighbors need draw calls/shadows.
			group.visible = Math.abs(group.position.x) < spacing * 1.9;
		}
	}

	function resize(next: Viewport) {
		confetti.resize(next);
		for (const scene of scenes) scene.resize(next);
		const { camera, framePoints } = main.view;
		camera.updateMatrixWorld();
		const halfWidth = Math.max(...framePoints.map(p => Math.abs(p.x)));
		const projected = Math.max(...framePoints.map(p => Math.abs(p.clone().project(camera).x)));
		// Put the inner edge of either neighbor at 90% of the half viewport.
		spacing = Math.max(halfWidth * 2 + 0.12, halfWidth * (1 + 0.90 / projected));
		layout();
	}
	resize(viewport);

	function loop(now: number) {
		if (disposed) return;
		const dt = Math.min(0.05, (now - last) / 1000);
		last = now;
		if (motion) {
			const t = slideProgress((now - motion.start) / 1000);
			position = motion.from + (motion.to - motion.from) * t;
			layout();
			if (t === 1) {
				const done = motion.done;
				position = selected;
				motion = null;
				layout();
				done();
			}
		}
		if (selected !== 0) scenes[selected].render(dt, false);
		main.render(dt);
		confetti.render(main.view.renderer, dt);
		frame = requestAnimationFrame(loop);
	}
	frame = requestAnimationFrame(loop);

	return {
		stageIds: STAGES.map(stage => stage.id),
		celebrate: () => confetti.burst(),
		scene(index: number) { return scenes[stageIndex(index)]; },
		resize,
		async slide(direction: -1 | 1) {
			if (motion || disposed) return;
			selected = stageIndex(selected + direction);
			scenes[selected].reset();
			await new Promise<void>(done => {
				motion = { from: position, to: position + direction, start: performance.now(), done };
			});
		},
		debug() { return { position, selected, spacing, sliding: motion !== null }; },
		dispose() {
			disposed = true;
			cancelAnimationFrame(frame);
			motion?.done();
			motion = null;
			confetti.dispose();
			for (const scene of [...scenes].reverse()) scene.dispose();
		}
	};
}

export type Carousel = Awaited<ReturnType<typeof createCarousel>>;
