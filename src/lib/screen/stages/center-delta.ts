/**
 * 「大三角バンパーと釘の森」。
 *
 * 盤面のど真ん中に大きめの三角バンパーを 1 基、その下の左右に短いバーを
 * 1 本ずつ。三角の 3 辺の外側に 3 つ、下段に 2 つの穴を置き、まわりを
 * 濃い千鳥釘で埋める。
 */
import {
	bumper2,
	bumper3,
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
	{ id: 'above', x: 0, z: -1.24, radius: 0.12 },
	{ id: 'left', x: -1.24, z: 0.06, radius: 0.12 },
	{ id: 'right', x: 1.24, z: 0.06, radius: 0.12 },
	{ id: 'low-left', x: -0.78, z: 1.44, radius: 0.12 },
	{ id: 'low-right', x: 0.78, z: 1.44, radius: 0.12 }
];

const BUMPERS: BumperSpec[] = [
	bumper3({
		id: 'delta',
		label: '大三角',
		tint: '#c07a2a',
		a: { x: -0.56, z: 0.46 },
		b: { x: 0.56, z: 0.46 },
		c: { x: 0, z: -0.4 }
	}),
	bumper2({ id: 'bar-left', label: '左のバー', tint: '#b9772c', a: { x: -1.34, z: 1.26 }, b: { x: -0.6, z: 1.54 } }),
	bumper2({ id: 'bar-right', label: '右のバー', tint: '#c4832f', a: { x: 0.6, z: 1.54 }, b: { x: 1.34, z: 1.26 } })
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
	circleZone(0, 1.94, 0.34)
];

export const CENTER_DELTA: StageDefinition = defineStage({
	id: 'center-delta',
	name: '大三角バンパーと釘の森',
	tagline: '真ん中の大三角ゴムが玉を弾く。周りの穴と釘の森。',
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
	pockets: pocketRow(1.6, [1, 0, 2, 0, 2, 0, 1]),
	nails: dedupeNails([
		...ANCHORS,
		...[
		...skewRows(staggerGrid({
			columns: 5,
			rows: 10,
			spacingX: 0.34,
			spacingZ: 0.3,
			z0: -1.98,
			keep: (x, z) => Math.abs(x) < 1.3 && keepClear(x, z, ZONES)
		})),
		...HOLES.flatMap((hole) => [
			{ x: hole.x - 0.22, z: hole.z - 0.3, id: `${hole.id}-mouth-l` },
			{ x: hole.x + 0.22, z: hole.z - 0.3, id: `${hole.id}-mouth-r` }
		])
		].filter((nail) => Math.abs(nail.x) < 1.338 && keepClear(nail.x, nail.z, ZONES))
	]),
	bumpers: BUMPERS,
	guides: []
});
