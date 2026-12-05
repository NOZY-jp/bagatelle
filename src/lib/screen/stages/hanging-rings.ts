import { buildRingLabStage, DEFAULT_RING_LAB_CONFIG, type RingLabPreset } from '../../lab/ring/stage';
import { defineStage, screenBoard } from './parts';
import { BALL_RADIUS, NAIL_RADIUS } from './types';

/** Keep the three existing lab layouts, adding goals for the production round. */
function ringBoard(preset: RingLabPreset, name: string) {
	const layout = buildRingLabStage({ ...DEFAULT_RING_LAB_CONFIG, preset });
	const holes = [
		{ id: 'left', x: -0.95, z: 1.5, radius: 0.13 },
		{ id: 'middle', x: 0, z: 1.15, radius: 0.13 },
		{ id: 'right', x: 0.85, z: 1.5, radius: 0.13 }
	];
	return defineStage({
		...layout,
		id: `hanging-ring-${preset}`,
		name,
		tagline: '糸で吊るされたリングの間を抜けて、3つの穴を埋める。',
		board: screenBoard(),
		rules: { initialBalls: 9, likesPerHole: 1 },
		holes,
		nails: layout.nails.filter(nail => holes.every(hole =>
			Math.hypot(nail.x - hole.x, nail.z - hole.z) > hole.radius + BALL_RADIUS + NAIL_RADIUS + 0.03
		))
	});
}

export const HANGING_RING_SINGLE = ringBoard('single', 'ひとつの吊りリング盤');
export const HANGING_RING_TRIO = ringBoard('trio', '三つの吊りリング盤');
export const HANGING_RING_CASCADE = ringBoard('cascade', '段違い吊りリングと釘の盤');
