/**
 * 「輪ゴムバウンド盤」。
 *
 * 釘の列の間に輪ゴムを張る。玉はゴムに当たると弾かれ、穴を狙うほど跳ね返される。
 * バンパーの掛かり（輪ゴムの掛かる釘）は普通の立ち真鍮釘なので、
 * `bumperZone` の余白だけ空けておけば格子と共存できる。
 */
import type { NailSpec, StageDefinition } from './types';
import {
	bumper2,
	bumper3,
	bumperZone,
	circleZone,
	defineStage,
	holeZone,
	keepClear,
	pocketRow,
	staggerGrid
} from './parts';

const HOLES = [
	{ id: 'hole-far-left', x: -1.08, z: 0.34, radius: 0.125 },
	{ id: 'hole-mid-left', x: -0.36, z: 0.34, radius: 0.125 },
	{ id: 'hole-mid-right', x: 0.36, z: 0.34, radius: 0.125 },
	{ id: 'hole-far-right', x: 1.08, z: 0.34, radius: 0.125 }
];

const BUMPERS = [
	bumper2({
		id: 'band-top',
		label: '上のバー',
		tint: '#c07a2a',
		a: { x: -0.62, z: -1.5 },
		b: { x: 0.62, z: -1.5 }
	}),
	bumper3({
		id: 'band-left',
		label: '左の三角',
		tint: '#b9772c',
		a: { x: -1.34, z: 1.02 },
		b: { x: -0.78, z: 1.02 },
		c: { x: -1.06, z: 1.46 }
	}),
	bumper3({
		id: 'band-right',
		label: '右の三角',
		tint: '#c4832f',
		a: { x: 0.78, z: 1.02 },
		b: { x: 1.34, z: 1.02 },
		c: { x: 1.06, z: 1.46 }
	})
];

/** 輪ゴムの掛かりは、そのまま立ち真鍮釘として打つ。 */
const ANCHORS: NailSpec[] = BUMPERS.flatMap((bumper) =>
	bumper.points.map((point, index) => ({
		x: point.x,
		z: point.z,
		id: `${bumper.id}-anchor-${index}`
	}))
);

const ZONES = [
	...HOLES.map(holeZone),
	...BUMPERS.flatMap(bumperZone),
	circleZone(0, 1.75, 0.45),
	circleZone(0.95, -2.42, 0.55)
];

export const RUBBER_BOARD: StageDefinition = defineStage({
	id: 'rubber-board',
	name: '輪ゴムバウンド盤',
	tagline: 'ゴムのバンパーが玉を跳ね返す。穴は 4 つ。',
	rules: {
		initialBalls: 7,
		likesPerHole: 1
	},
	board: {
		innerHalfX: 1.7,
		backZ: -2.7,
		frontZ: 2.1,
		wallThickness: 0.16,
		wallHeight: 0.34,
		slopeDeg: 18,
		launch: { x: 0.95, z: -2.5 },
		launchSpeed: { min: 2.6, max: 5.4 }
	},
	holes: HOLES,
	pockets: pocketRow(1.7, [0, 1, 0, 3, 0, 1, 0]),
	nails: [
		...ANCHORS,
		...staggerGrid({
			spacingX: 0.34,
			spacingZ: 0.3,
			columns: 5,
			rows: 12,
			z0: -2.32,
			keep: (x, z) => Math.abs(x) < 1.5 && z < 1.14 && keepClear(x, z, ZONES)
		})
	],
	bumpers: BUMPERS,
	guides: []
});
