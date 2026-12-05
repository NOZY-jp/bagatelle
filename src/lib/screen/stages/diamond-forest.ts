/**
 * 「千本釘のダイヤ盤」。
 *
 * 盤面の上から下まで細かい千鳥の釘を敷き詰め、ダイヤ型に並べた 5 つの穴を
 * 狙う。各穴の斜め上には緩やかな受け釘を置き、密な釘の間を縫って落ちてきた
 * 玉を受け止める。ピンの多さで最後まで玉が跳ね回る。
 */
import {
	circleZone,
	defineStage,
	gatePair,
	holeZone,
	keepClear,
	pocketRow,
	staggerGrid,
	type Zone
} from './parts';

const HOLES = [
	{ id: 'top', x: 0, z: -0.48, radius: 0.13 },
	{ id: 'mid-left', x: -0.74, z: 0.36, radius: 0.125 },
	{ id: 'mid-right', x: 0.74, z: 0.36, radius: 0.125 },
	{ id: 'low-left', x: -0.96, z: 1.2, radius: 0.125 },
	{ id: 'low-right', x: 0.96, z: 1.2, radius: 0.125 }
];

/** 穴の斜め上を開けて、玉が穴へ落ちる通り道を作る。 */
const ZONES: Zone[] = [
	...HOLES.map(holeZone),
	...HOLES.map((hole) => circleZone(hole.x, hole.z - 0.34, 0.36))
];

export const DIAMOND_FOREST = defineStage({
	id: 'diamond-forest',
	name: '千本釘のダイヤ盤',
	tagline: '細かい千本釘の森。ダイヤに並ぶ五つの穴を縫って狙う。',
	rules: { initialBalls: 8, likesPerHole: 1 },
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
	holes: HOLES,
	nails: [
		...staggerGrid({
			columns: 4,
			rows: 12,
			spacingX: 0.36,
			spacingZ: 0.32,
			z0: -1.98,
			keep: (x, z) => Math.abs(x) < 1.48 && keepClear(x, z, ZONES)
		}),
		// 各穴の斜め上に緩やかな受け釘。
		...HOLES.flatMap((hole) => gatePair({
			idPrefix: `${hole.id}-mouth`,
			x: hole.x,
			z: hole.z - 0.3,
			halfGap: 0.22
		}))
	].filter((nail) => keepClear(nail.x, nail.z, ZONES)),
	pockets: pocketRow(1.6, [0, 1, 0, 2, 0, 1, 0]),
	bumpers: [],
	guides: []
});
