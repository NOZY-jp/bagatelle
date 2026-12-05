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
	lanePockets,
	pocketRow,
	segmentZone,
	staggerGrid
} from './parts';
import { archClearance, archLayout, archOuterEdge } from '../stage/arch';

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
		// 水平なバーは玉を上で受け止め、跳ねが収まると永久に支えてしまう。
		// 左下がりに張り、弾いた後の玉をレーンから離れる方へ流す。
		a: { x: -0.62, z: -1.15 },
		b: { x: 0.62, z: -1.85 }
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

/** 盤の寸法。レーンの寸法（釘の余白）を先に決めるのに要る。 */
const BOARD = {
	innerHalfX: 1.7,
	backZ: -2.7,
	frontZ: 2.1,
	wallThickness: 0.16,
	wallHeight: 0.34,
	slopeDeg: 18,
	launch: { x: 1.62, z: -2.5 },
	launchSpeed: { min: 4.65, max: 6.6 }
} as const;

/** レーンとポケットの取り合いは寸法から決める。 */
const ARCH = archLayout(BOARD);
const POCKETS = lanePockets(BOARD, ARCH);

const ZONES = [
	...HOLES.map(holeZone),
	...BUMPERS.flatMap(bumperZone),
	// 弾いた玉がバーと釘に挟まらず、斜面に沿って抜ける余白。
	segmentZone(BUMPERS[0].points[0], BUMPERS[0].points[1], 0.32),
	circleZone(0, 1.75, 0.45),
	// 発射レーンと、その下の待機位置。
	circleZone(ARCH.lane.centreX, ARCH.lane.startZ, 0.55)
];

export const RUBBER_BOARD: StageDefinition = defineStage({
	id: 'rubber-board',
	name: '輪ゴムバウンド盤',
	tagline: 'ゴムのバンパーが玉を跳ね返す。穴は 4 つ。',
	rules: {
		initialBalls: 7,
		likesPerHole: 1
	},
	board: { ...BOARD, pocketSpan: POCKETS },
	holes: HOLES,
	pockets: pocketRow(BOARD.innerHalfX, [0, 1, 0, 3, 0, 1, 0], POCKETS),
	nails: [
		...ANCHORS,
		...staggerGrid({
			spacingX: 0.34,
			spacingZ: 0.3,
			columns: 5,
			rows: 12,
			z0: -2.32,
			keep: (x, z) =>
				Math.abs(x) < 1.5 &&
				z < 1.14 &&
				keepClear(x, z, ZONES) &&
				// 右のレーンと曲げ木アーチには釘を置かない（アーチは玉を運ぶ道）。
				x < ARCH.lane.wallX - 0.3 &&
				// 弱打がアーチから下りる右側を空け、釘でレーンへ打ち戻さない。
				!(x > 0.6 && z < 0.5) &&
				(archOuterEdge(ARCH, x) === null || z > archOuterEdge(ARCH, x)! + 0.09) &&
				archClearance(ARCH, x, z) > 0.25
		})
	],
	bumpers: BUMPERS,
	guides: []
});
