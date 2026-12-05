/**
 * 「振り子と振り分けの連鎖盤」。
 *
 * 上段左に真鍮のリング、右に木のリング。玉はリングに弾かれて軌道を変える。
 * 下段の 2 基の鹿威しが、落ちてきた玉を左右へ振り分ける。
 *
 * 上左の「ring-shot」は振り子ショット用の穴。通常の掃引では入らず、
 * リングが揺れているあいだだけ入る（リングを栓として使う案は、既存の
 * 「全穴が 8 方向から捕獲できる」テストと両立しないため採用していない）。
 */
import { archClearance, archLayout, archOuterEdge, laneCoverEdge } from '../stage/arch';
import {
	BALL_DIAMETER,
	circleZone,
	dedupeNails,
	defineStage,
	guideZone,
	hangingRing,
	hangingRingZone,
	holeZone,
	keepClear,
	pocketRow,
	screenBoard,
	shishiOdoshi,
	staggerGrid,
	type Zone
} from './parts';
import { NAIL_RADIUS, type GuideSpec, type HoleSpec, type NailSpec } from './types';

const board = screenBoard();
const arch = archLayout(board);
const pocketSpan = board.pocketSpan!;

/** 上段の吊りリング。真鍮は重く、玉に押されても簡単には動かない。 */
const RINGS = [
	hangingRing({
		id: 'brass-plug',
		x: -0.62,
		z: -1.1,
		radius: 0.2,
		stringLength: 0.34,
		material: 'brass',
		mass: 2.4,
		damping: 0.3
	}),
	hangingRing({
		id: 'wood-swing',
		x: 0.86,
		z: -1.1,
		radius: 0.17,
		stringLength: 0.3,
		material: 'wood'
	})
];

/** 下段の鹿威し 2 基。上流の仕切りで V 字の底への直撃を外す。 */
const SHISHI_PIVOTS = [
	{ x: -0.72, z: 0.92 },
	{ x: 0.74, z: 1.06 }
];

const SHISHI = SHISHI_PIVOTS.map((pivot, index) => {
	const { shishi, nails } = shishiOdoshi({
		id: `shishi-${index + 1}`,
		x: pivot.x,
		z: pivot.z,
		tint: index === 0 ? '#9fdcb4' : '#bda8e8'
	});
	return { shishi, nails };
});

/** 裏穴（振り子ショット専用穴）。真鍮リングの栓の真下。 */
const RING_SHOT = { x: -1.22, z: 0.5, radius: 0.14 };

/**
 * 鹿威しの V 字の底（羽根の軸の真上）へ玉が真っ直ぐ落ちると、玉と羽根が
 * 噛み合ったまま止まる（実測）。軸の上流を縦の壁で仕切り、必ず左右の
 * 斜路から少し外れた位置で V 字に入れさせる。
 */
function shishiDivider(pivot: { x: number; z: number }, index: number) {
	return {
		guides: [
			{
				id: `shishi-divider-${index}`,
				from: { x: pivot.x, z: pivot.z - 1.16 },
				to: { x: pivot.x, z: pivot.z - 0.38 },
				thickness: 0.07,
				height: 0.3
			},
			{
				id: `shishi-chute-left-${index}`,
				from: { x: pivot.x - 0.25, z: pivot.z - 0.72 },
				to: { x: pivot.x - 0.25, z: pivot.z - 0.37 },
				thickness: 0.07,
				height: 0.3
			},
			{
				id: `shishi-chute-right-${index}`,
				from: { x: pivot.x + 0.25, z: pivot.z - 0.72 },
				to: { x: pivot.x + 0.25, z: pivot.z - 0.37 },
				thickness: 0.07,
				height: 0.3
			}
		] as GuideSpec[],
		nails: [
			{ x: pivot.x, z: pivot.z - 0.38, id: `shishi-divider-tip-${index}` },
			{ x: pivot.x - 0.25, z: pivot.z - 0.37, id: `shishi-chute-tip-left-${index}` },
			{ x: pivot.x + 0.25, z: pivot.z - 0.37, id: `shishi-chute-tip-right-${index}` }
		] as NailSpec[]
	};
}

const SHISHI_GUARDS = SHISHI_PIVOTS.map((pivot, index) => shishiDivider(pivot, index + 1));

const HOLES: HoleSpec[] = [
	{ id: 'left-top', x: -1.3, z: 0.14, radius: 0.13 },
	{ id: 'right-top', x: 0.9, z: 0.24, radius: 0.13 },
	{ id: 'left-bottom', x: -0.5, z: 1.7, radius: 0.12 },
	{ id: 'right-bottom', x: 0.44, z: 1.74, radius: 0.12 },
	{ id: 'ring-shot', x: RING_SHOT.x, z: RING_SHOT.z, radius: RING_SHOT.radius }
];

const GUIDES: GuideSpec[] = [...SHISHI_GUARDS.flatMap((guard) => guard.guides)];

/** 右中段の穴のまわりは、指摘どおり最寄りの釘を抜いて開ける。 */
const OPEN_MOUTHS: Zone[] = [circleZone(0.9, 0.24, 0.36)];

const ZONES: Zone[] = [
	...HOLES.map(holeZone),
	...OPEN_MOUTHS,
	...GUIDES.map(guideZone),
	...RINGS.flatMap((ring) => hangingRingZone(ring)),
	...SHISHI_PIVOTS.map((pivot) => circleZone(pivot.x, pivot.z, 0.46))
];

/** アーチの外側とレーンの上は玉の通り道なので打たない。 */
function insideBoard(x: number, z: number): boolean {
	const edge = archOuterEdge(arch, x);
	if (edge !== null && z - NAIL_RADIUS < edge + 0.09) return false;
	return x < laneCoverEdge(arch) - 0.02;
}

const nailfield: NailSpec[] = [
	...SHISHI_GUARDS.flatMap((guard) => guard.nails),
	// 上段の外周。
	...staggerGrid({
		columns: 6,
		rows: 4,
		spacingX: 0.3,
		spacingZ: 0.28,
		z0: -2.1,
		keep: (x, z) => Math.abs(x) < 1.4 && keepClear(x, z, ZONES)
	}),
	// 中段。
	...staggerGrid({
		columns: 6,
		rows: 4,
		spacingX: 0.3,
		spacingZ: 0.28,
		z0: -0.42,
		keep: (x, z) => Math.abs(x) < 1.4 && keepClear(x, z, ZONES)
	}),
	// 最下段の密な列。
	...staggerGrid({
		columns: 6,
		rows: 2,
		spacingX: 0.28,
		spacingZ: 0.24,
		z0: 1.5,
		keep: (x, z) => Math.abs(x) < 1.4 && keepClear(x, z, ZONES)
	})
].filter(
	(nail) =>
		keepClear(nail.x, nail.z, ZONES) &&
		Math.abs(nail.x) < board.innerHalfX - NAIL_RADIUS - 0.02 &&
		nail.z > board.backZ + 0.06 &&
		nail.z < board.frontZ - 0.02 &&
		archClearance(arch, nail.x, nail.z) > BALL_DIAMETER + NAIL_RADIUS + 0.05 &&
		insideBoard(nail.x, nail.z)
);

const nails: NailSpec[] = dedupeNails(
	[...SHISHI.flatMap((entry) => entry.nails), ...nailfield],
	0.193
);

export const PENDULUM_BOUNCE = defineStage({
	id: 'pendulum-bounce',
	name: '振り子の栓と振り分けの連鎖盤',
	tagline: '揺れる二つのリングと二基の鹿威し。軌道を読んで五つの穴を狙う。',
	rules: { initialBalls: 9, likesPerHole: 1 },
	board,
	holes: HOLES,
	nails,
	pockets: pocketRow(board.innerHalfX, [0, 1, 0, 2, 0, 1, 0], pocketSpan),
	bumpers: [],
	guides: GUIDES,
	hangingRings: RINGS,
	shishi: SHISHI.map((entry) => entry.shishi)
});
