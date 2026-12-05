import { archClearance, archLayout, archOuterEdge, laneCoverEdge } from '../stage/arch';
import { FIRST_BOARD } from './first-board';
import { BALL_DIAMETER, circleZone, defineStage, keepClear, pocketRow, staggerGrid } from './parts';
import { NAIL_RADIUS, type SpinnerSpec } from './types';

// Phone's gentle shots must clear the same arch; share its measured speed range.
const board = { ...FIRST_BOARD.board };
const arch = archLayout(board);
const ballPassage = BALL_DIAMETER + NAIL_RADIUS;

// 上段は入口を左右に分け、中段は大きな羽根を中心に、手前は三日月へつなぐ。
// 色はポケットの焼き印を基準にした、くすんだ樹脂色。
const spinners: SpinnerSpec[] = [
	{ id: 'three-blade-large', x: -0.78, z: -0.35, radius: 0.34, bladeCount: 3, tint: '#b06a2a', angle: 2.87 },
	{ id: 'three-blade-small', x: 0.86, z: -0.22, radius: 0.23, bladeCount: 3, tint: '#57836e', angle: Math.PI / 2 },
	{ id: 'cross-large', x: 0.035, z: 0.15, radius: 0.36, bladeCount: 4, tint: '#b88c36', angle: 0.22 },
	{ id: 'cross-small', x: -1.15, z: -1.3, radius: 0.21, bladeCount: 4, tint: '#5d779d', angle: 0.36 },
	{ id: 'star-large', x: 0.64, z: -1.08, radius: 0.32, bladeCount: 6, tint: '#408787', angle: 0.94 },
	{ id: 'star-small', x: -1.03, z: 0.73, radius: 0.22, bladeCount: 6, tint: '#ac6557', angle: Math.PI / 2 },
	{ id: 'crescent', x: 0.49, z: 1.03, radius: 0.35, shape: 'crescent', tint: '#896583', angle: -0.35 }
];
const spinnerClearance = spinners.map(({ x, z, radius }) =>
	circleZone(x, z, radius + ballPassage + 0.015)
);

// 千鳥の列を緩い山形にして、風車の掃過円と玉が通る余白を抜く。
const nails = staggerGrid({
	spacingX: 0.31,
	spacingZ: 0.29,
	columns: 6,
	rows: 12,
	x0: -0.16,
	z0: -1.84
})
	.map((nail) => ({
		...nail,
		x: nail.x + 0.06 * nail.z,
		z: nail.z + 0.1 * Math.abs(nail.x + 0.12)
	}))
	.filter(
		({ x, z }) =>
			x > -board.innerHalfX + ballPassage + 0.045 &&
			x < laneCoverEdge(arch) - ballPassage - 0.03 &&
			z < 1.53 &&
			z > (archOuterEdge(arch, x) ?? Infinity) &&
			archClearance(arch, x, z) > ballPassage + 0.035 &&
			keepClear(x, z, spinnerClearance)
	);

// 玉が集まりやすい両端は無得点。中央は到達が少ないので、2球の間口を広く取る。
const pocketWidths = [0.39, 0.47, 0.30, 0.59, 0.30, 0.47, 0.39];
const pockets = pocketRow(board.innerHalfX, [0, 1, 0, 2, 0, 1, 0], board.pocketSpan).map(
	(pocket, index) => ({ ...pocket, width: pocketWidths[index] })
);

export const NAILS_ONLY = defineStage({
	id: 'nails-only',
	name: '色とりどりの風車盤',
	tagline: '千鳥の釘と風車を抜けて、下の数字付きポケットを狙う。',
	rules: { initialBalls: 8, likesPerHole: 1 },
	board,
	holes: [],
	pockets,
	nails,
	bumpers: [],
	spinners,
	guides: []
});
