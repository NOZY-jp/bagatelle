import { circleZone, defineStage, gatePair, holeZone, keepClear, nailRow, pocketRow, staggerGrid } from './parts';

const holes = [
	{ id: 'top', x: 0, z: -0.46, radius: 0.13 },
	{ id: 'left', x: -0.57, z: 0.25, radius: 0.125 },
	{ id: 'right', x: 0.57, z: 0.25, radius: 0.125 },
	{ id: 'bottom', x: 0, z: 0.98, radius: 0.125 }
];

const ridge = nailRow({ z: -1.62, fromX: -1.2, count: 11, spacing: 0.24, idPrefix: 'ridge' })
	.map((nail) => ({ ...nail, z: nail.z + 0.48 * Math.abs(nail.x) }));
const gates = [
	...gatePair({ idPrefix: 'upper', x: 0, z: -0.7, halfGap: 0.24 }),
	...gatePair({ idPrefix: 'lower', x: 0, z: 0.68, halfGap: 0.15 })
];
const clearances = [...holes.map(holeZone), ...gates.map((pin) => circleZone(pin.x, pin.z, 0.24))];

export const FUNNEL_NAILS = defineStage({
	id: 'funnel-nails',
	name: 'じょうごの釘盤',
	tagline: '山形の釘を越え、菱形に並ぶ四つの穴を狙う。',
	rules: { initialBalls: 7, likesPerHole: 1 },
	board: {
		innerHalfX: 1.6,
		backZ: -2.5,
		frontZ: 2.1,
		wallThickness: 0.16,
		wallHeight: 0.34,
		launch: { x: 0.57, z: -2.28 },
		launchSpeed: { min: 2.6, max: 6.6 },
		slopeDeg: 16
	},
	holes,
	nails: [
		...ridge,
		...gates,
		...staggerGrid({
			columns: 3,
			rows: 6,
			spacingX: 0.52,
			spacingZ: 0.43,
			z0: -0.86,
			keep: (x, z) => keepClear(x, z, clearances)
		})
	],
	pockets: pocketRow(1.6, [0, 1, 0, 2, 0, 1, 0]),
	bumpers: [],
	guides: []
});
