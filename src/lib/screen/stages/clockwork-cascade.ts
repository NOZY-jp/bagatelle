/**
 * 「二段からくり時計盤」。
 *
 * 上段は 4 枚羽根と 6 枚羽根の歯車、中段左に樹脂の振り子リング、
 * 中段右に鹿威し（上流に散らし釘）、下段中央に小さな三角の輪ゴムと
 * 密な千鳥釘。穴は 5 つ。ガイド木片は使わない。
 */
import { archClearance, archLayout, archOuterEdge, laneCoverEdge } from '../stage/arch';
import {
	BALL_DIAMETER,
	bumper3,
	circleZone,
	dedupeNails,
	defineStage,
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
import { NAIL_RADIUS, type HoleSpec, type NailSpec } from './types';

const board = screenBoard();
const arch = archLayout(board);
const pocketSpan = board.pocketSpan!;

const SPINNERS = [
	{ id: 'gear-four', x: -0.62, z: -1.7, radius: 0.14, bladeCount: 4 as const, tint: '#f3d383', angle: 0.3 },
	{ id: 'gear-six', x: 0.58, z: -1.85, radius: 0.13, bladeCount: 6 as const, tint: '#8cc9ec', angle: 0.9 }
];

/** 中段左の樹脂の振り子リング。 */
const RINGS = [
	hangingRing({
		id: 'resin-ring',
		x: -0.92,
		z: -0.5,
		radius: 0.18,
		stringLength: 0.3,
		material: 'resin'
	})
];

/** 中段右の鹿威し。上流の散らし釘（仕切りの先端）で V 字の底を外す。 */
const SHISHI_PIVOT = { x: 0.74, z: 1.02 };

const { shishi, nails: shishiNails } = shishiOdoshi({
	id: 'shishi-clock',
	x: SHISHI_PIVOT.x,
	z: SHISHI_PIVOT.z,
	tint: '#f08fab'
});

/** 鹿威しの V 字の底へ真っ直ぐ落ちないよう、軸の上流を縦の壁で仕切る。 */
const SHISHI_GUIDES = [
	{
		id: 'shishi-divider',
		from: { x: SHISHI_PIVOT.x, z: SHISHI_PIVOT.z - 1.16 },
		to: { x: SHISHI_PIVOT.x, z: SHISHI_PIVOT.z - 0.38 },
		thickness: 0.07,
		height: 0.3
	},
	{
		id: 'shishi-chute-left',
		from: { x: SHISHI_PIVOT.x - 0.25, z: SHISHI_PIVOT.z - 0.72 },
		to: { x: SHISHI_PIVOT.x - 0.25, z: SHISHI_PIVOT.z - 0.37 },
		thickness: 0.07,
		height: 0.3
	},
	{
		id: 'shishi-chute-right',
		from: { x: SHISHI_PIVOT.x + 0.25, z: SHISHI_PIVOT.z - 0.72 },
		to: { x: SHISHI_PIVOT.x + 0.25, z: SHISHI_PIVOT.z - 0.37 },
		thickness: 0.07,
		height: 0.3
	}
];

/** 下段中央の小さな三角の輪ゴム。 */
const TRIANGLE = bumper3({
	id: 'triangle-band',
	label: '三角ゴム',
	tint: '#d9b382',
	a: { x: -0.34, z: 1.18 },
	b: { x: 0.3, z: 1.28 },
	c: { x: -0.02, z: 1.62 }
});

const HOLES: HoleSpec[] = [
	{ id: 'left-mid', x: -1.42, z: 0.34, radius: 0.13 },
	{ id: 'right-mid', x: 0.86, z: 0.34, radius: 0.14 },
	{ id: 'left-low', x: -1.02, z: 1.5, radius: 0.12 },
	{ id: 'right-low', x: 1.08, z: 1.3, radius: 0.12 },
	{ id: 'centre-bottom', x: 0.02, z: 1.86, radius: 0.14 }
];

const ZONES: Zone[] = [
	...HOLES.map(holeZone),
	...SPINNERS.map((spinner) => circleZone(spinner.x, spinner.z, spinner.radius + BALL_DIAMETER + NAIL_RADIUS + 0.02)),
	...RINGS.flatMap((ring) => hangingRingZone(ring)),
	circleZone(SHISHI_PIVOT.x, SHISHI_PIVOT.z, 0.46),
	// 三角ゴムの内側は玉の通り道。バンパー自身の帯は bumperZone で避ける。
	circleZone(-0.02, 1.36, 0.16)
];

/** アーチの外側とレーンの上は玉の通り道なので打たない。 */
function insideBoard(x: number, z: number): boolean {
	const edge = archOuterEdge(arch, x);
	if (edge !== null && z - NAIL_RADIUS < edge + 0.09) return false;
	return x < laneCoverEdge(arch) - 0.02;
}

const nailfield: NailSpec[] = [
	// 鹿威しの上流の散らし釘（仕切りの先端）と、三角ゴムの 3 本の掛け釘。
	{ x: SHISHI_PIVOT.x, z: SHISHI_PIVOT.z - 0.38, id: 'shishi-scatter' },
	// 仕切りの上流端。平らな端に玉が寄りかからないよう釘で丸める。
	{ x: SHISHI_PIVOT.x - 0.25, z: SHISHI_PIVOT.z - 0.37, id: 'shishi-chute-tip-left' },
	{ x: SHISHI_PIVOT.x + 0.25, z: SHISHI_PIVOT.z - 0.37, id: 'shishi-chute-tip-right' },

	// 上段の外周。
	...staggerGrid({
		columns: 6,
		rows: 3,
		spacingX: 0.3,
		spacingZ: 0.28,
		z0: -2.15,
		keep: (x, z) => Math.abs(x) < 1.4 && keepClear(x, z, ZONES)
	}),
	// 中段は疎らに。玉の流れを殺さず、穴のまわりだけ開ける。
	...staggerGrid({
		columns: 5,
		rows: 2,
		spacingX: 0.42,
		spacingZ: 0.36,
		z0: -0.62,
		keep: (x, z) => Math.abs(x) < 1.4 && keepClear(x, z, ZONES)
	}),
	// 下段の密な千鳥。
	...staggerGrid({
		columns: 5,
		rows: 4,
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

const nails: NailSpec[] = dedupeNails([...shishiNails, ...nailfield], 0.193);

export const CLOCKWORK_CASCADE = defineStage({
	id: 'clockwork-cascade',
	name: '二段からくり時計盤',
	tagline: '歯車と振り子、鹿威しがからむ二段の仕掛け。五つの穴を埋めきれるか。',
	rules: { initialBalls: 9, likesPerHole: 1 },
	board,
	holes: HOLES,
	nails,
	pockets: pocketRow(board.innerHalfX, [1, 0, 2, 0, 2, 0, 1], pocketSpan),
	bumpers: [],
	spinners: SPINNERS,
	guides: SHISHI_GUIDES,
	hangingRings: RINGS,
	shishi: [shishi]
});
