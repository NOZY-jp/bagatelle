/**
 * 「木片の羽根盤」。
 *
 * 短い木片（羽根）を斜めに立てて、互い違いに散らす。羽根に当たった玉は
 * 傾きの向きへ流され、隣の羽根へ受け渡される。釘より大きく玉の向きを
 * 変えるので、同じ強さでも羽根のどちら側に当たるかで行き先が大きく変わる。
 * 台の傾きは他の盤と同じ 16°（`screenBoard()`）。
 */
import type { GuideSpec, NailSpec, StageDefinition } from './types';
import {
	circleZone,
	defineStage,
	guideZone,
	holeZone,
	keepClear,
	pocketRow,
	screenBoard,
	staggerGrid
} from './parts';
import { archLayout } from '../stage/arch';
import { guardNail, onPlayfield, wallKicker, wallKickerLane } from './playfield';

const BOARD = screenBoard();

const ARCH = archLayout(BOARD);
const POCKETS = BOARD.pocketSpan!;

/** 羽根の半分の長さと、傾き。 */
const VANE_HALF = 0.19;
const VANE_DEG = 30;

/**
 * 羽根を 1 枚。`down` は低い側（玉が流れていく側）。
 */
function vane(id: string, x: number, z: number, down: 'left' | 'right'): GuideSpec {
	const a = (VANE_DEG * Math.PI) / 180;
	const dx = Math.cos(a) * VANE_HALF;
	const dz = Math.sin(a) * VANE_HALF;
	const s = down === 'right' ? 1 : -1;
	return { id, from: { x: x - s * dx, z: z - dz }, to: { x: x + s * dx, z: z + dz } };
}

const KICKER = wallKicker(BOARD, ARCH);

const GUIDES: GuideSpec[] = [
	vane('vane-1a', -0.78, -1.32, 'right'),
	vane('vane-1b', 0.36, -1.32, 'left'),
	vane('vane-2b', 0.02, -0.4, 'left'),
	vane('vane-2c', 0.86, -0.34, 'right'),
	vane('vane-3a', -0.5, 0.42, 'left'),
	vane('vane-3b', 0.58, 0.46, 'left'),
	vane('vane-4a', -1.08, 1.12, 'right'),
	// 高い端をレーンの仕切りに付ける（仕切りとのあいだに玉が座らない）。
	vane('vane-4b', 1.1, 1.14, 'left'),
	// 左の壁沿いに落ちてくる玉を、盤の真ん中から右へ投げ出す（playfield.ts）。
	KICKER
];

const HOLES = [
	{ id: 'between-upper', x: -0.22, z: -0.86, radius: 0.125 },
	{ id: 'left-middle', x: -0.68, z: -0.02, radius: 0.125 },
	{ id: 'right-middle', x: 0.5, z: 0.04, radius: 0.125 },
	{ id: 'lower-left', x: -0.88, z: 0.82, radius: 0.125 },
	{ id: 'lower-right', x: 0.18, z: 0.86, radius: 0.125 }
];

/**
 * 天釘。右下以外の 4 つの穴の斜め上に 1 本ずつ打ち、羽根からこぼれた玉が
 * そのまま吸い込まれないようにする。展示で 1 ラウンドが数人ぶんの手持ちで
 * 埋まる難しさにする調整（全部の穴に打つと難しすぎた）。
 */
const GUARD_SIDES: Record<string, -1 | 1> = {
	'between-upper': -1,
	'left-middle': 1,
	'right-middle': -1,
	// 右に打つと中段の羽根（vane-3a）の先と近すぎ、玉が挟まる。
	'lower-left': -1
};
const GUARDS: NailSpec[] = HOLES.filter((hole) => hole.id in GUARD_SIDES).map((hole) =>
	guardNail(hole, GUARD_SIDES[hole.id])
);

const ZONES = [
	...HOLES.map(holeZone),
	...GUIDES.map(guideZone),
	wallKickerLane(KICKER),
	...GUARDS.map((guard) => circleZone(guard.x, guard.z, 0.24)),
	circleZone(0, 1.7, 0.45)
];

export const PLANK_VANES: StageDefinition = defineStage({
	id: 'plank-vanes',
	name: '木片の羽根盤',
	tagline: '斜めの羽根が玉を受け渡す。当たる側で行き先が変わる。',
	rules: { initialBalls: 7, likesPerHole: 1 },
	board: BOARD,
	holes: HOLES,
	// 1 人が約 16 球撃て、展示（51 秒ごとに 1 人）で 1 ラウンド約 4〜5 分。
	pockets: pocketRow(BOARD.innerHalfX, [1, 0, 1, 0, 1, 0, 2], POCKETS),
	nails: [
		...GUARDS,
		...staggerGrid({
			spacingX: 0.36,
			spacingZ: 0.32,
			columns: 5,
			rows: 10,
			z0: -2.0,
			keep: (x, z) => z < 1.3 && keepClear(x, z, ZONES) && onPlayfield(BOARD, ARCH, x, z)
		})
	],
	bumpers: [],
	guides: GUIDES
});
