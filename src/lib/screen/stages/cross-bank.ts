/**
 * 「クロス跳ね返り盤」。
 *
 * 左右の壁際に、内側斜め上を向いた輪ゴムバーを 2 段ずつ張る。玉はバンクに
 * 当たって反対側へ大きくクロスし、中央と左右奥の 5 つの穴を狙う。
 */
import {
	bumper2,
	bumperZone,
	circleZone,
	dedupeNails,
	defineStage,
	holeZone,
	keepClear,
	pocketRow,
	staggerGrid,
	type Zone
} from './parts';
import type { BumperSpec, NailSpec, StageDefinition } from './types';

const HOLES = [
	{ id: 'back-left', x: -0.84, z: -1.04, radius: 0.12 },
	{ id: 'back-right', x: 1.02, z: -1.1, radius: 0.12 },
	{ id: 'centre', x: 0, z: 0.34, radius: 0.125 },
	{ id: 'low-left', x: -0.96, z: 1.44, radius: 0.12 },
	{ id: 'low-right', x: 0.96, z: 1.44, radius: 0.12 }
];

const BUMPERS: BumperSpec[] = [
	bumper2({ id: 'bank-left-upper', label: '左のバンク（上）', tint: '#c07a2a', a: { x: -1.40, z: -0.62 }, b: { x: -1.08, z: -0.16 } }),
	bumper2({ id: 'bank-left-lower', label: '左のバンク（下）', tint: '#b9772c', a: { x: -1.40, z: 0.72 }, b: { x: -1.02, z: 1.14 } }),
	bumper2({ id: 'bank-right-upper', label: '右のバンク（上）', tint: '#c07a2a', a: { x: 1.40, z: -0.62 }, b: { x: 1.08, z: -0.16 } }),
	bumper2({ id: 'bank-right-lower', label: '右のバンク（下）', tint: '#b9772c', a: { x: 1.40, z: 0.72 }, b: { x: 1.02, z: 1.14 } })
];

const ANCHORS: NailSpec[] = BUMPERS.flatMap((bumper) =>
	bumper.points.map((point, index) => ({ x: point.x, z: point.z, id: `${bumper.id}-anchor-${index}` }))
);

/** 千鳥の列を少しずつずらし、玉が釘の真上で止まらないようにする。 */
function skewRows(nails: NailSpec[]): NailSpec[] {
	return nails.map((nail) => {
		const row = Number(nail.id?.split('-')[1] ?? 0);
		return { ...nail, x: nail.x + (row % 3) * 0.045 };
	});
}

const ZONES: Zone[] = [
	...HOLES.map(holeZone),
	...BUMPERS.flatMap(bumperZone),
	circleZone(0, 1.88, 0.42)
];

export const CROSS_BANK: StageDefinition = defineStage({
	id: 'cross-bank',
	name: 'クロス跳ね返り盤',
	tagline: '壁際のバンクで反対側へ。大きくクロスする跳ね返り。',
	rules: { initialBalls: 8, likesPerHole: 1 },
	board: {
		innerHalfX: 1.6,
		backZ: -2.5,
		frontZ: 2.1,
		wallThickness: 0.16,
		wallHeight: 0.34,
		launch: { x: 0.57, z: -2.28 },
		launchSpeed: { min: 2.4, max: 5 },
		slopeDeg: 16
	},
	holes: HOLES,
	pockets: pocketRow(1.6, [0, 1, 0, 2, 0, 1, 0]),
	nails: dedupeNails([
		...ANCHORS,
		...[
		...skewRows(staggerGrid({
			columns: 4,
			rows: 8,
			spacingX: 0.36,
			spacingZ: 0.32,
			z0: -1.98,
			keep: (x, z) => Math.abs(x) < 1.3 && keepClear(x, z, ZONES)
		})),
		...HOLES.flatMap((hole) => [
			{ x: hole.x - 0.22, z: hole.z - 0.3, id: `${hole.id}-mouth-l` },
			{ x: hole.x + 0.22, z: hole.z - 0.3, id: `${hole.id}-mouth-r` }
		])
		].filter((nail) => Math.abs(nail.x) < 1.334 && keepClear(nail.x, nail.z, ZONES))
	]),
	bumpers: BUMPERS,
	guides: []
});
