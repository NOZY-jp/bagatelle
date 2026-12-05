import { archClearance, archLayout, archOuterEdge, laneCoverEdge } from '../stage/arch';
import { FIRST_BOARD } from './first-board';
import { BALL_DIAMETER, circleZone, defineStage, holeZone, keepClear, lanePockets, pocketRow, staggerGrid } from './parts';
import { NAIL_RADIUS, type HoleSpec, type SpinnerSpec } from './types';

const arch = archLayout(FIRST_BOARD.board);
const pocketSpan = lanePockets(FIRST_BOARD.board, arch);
const centre = (pocketSpan.from + pocketSpan.to) / 2;
const board = { ...FIRST_BOARD.board, pocketSpan, launchSpeed: { min: 4.04, max: 5.9 } };
const marbleClearance = BALL_DIAMETER + NAIL_RADIUS;

const holes: HoleSpec[] = [
	{ id: 'left-target', x: centre - 0.93, z: 0.43, radius: 0.13 },
	{ id: 'centre-target', x: centre, z: 0.668, radius: 0.13 },
	{ id: 'right-target', x: centre + 0.93, z: 0.43, radius: 0.13 }
];

function spinnerPair(spinner: SpinnerSpec & { angle: number }): SpinnerSpec[] {
	return [
		{ ...spinner, id: `${spinner.id}-left`, x: centre - spinner.x },
		{ ...spinner, id: `${spinner.id}-right`, x: centre + spinner.x, angle: -spinner.angle, mirrored: true }
	];
}

const spinners: SpinnerSpec[] = [
	...spinnerPair({ id: 'upper', x: 0.72, z: -0.88, radius: 0.41, bladeCount: 3, tint: '#408787', angle: 0.32 }),
	...spinnerPair({ id: 'lower', x: 0.93, z: 1.19, radius: 0.29, bladeCount: 4, tint: '#b06a2a', angle: 0.68 }),
	{ id: 'centre-star', x: centre, z: -0.30, radius: 0.23, bladeCount: 6, tint: '#5d779d', angle: Math.PI / 2 },
	{ id: 'crescent', x: centre, z: 1.35, radius: 0.38, shape: 'crescent', tint: '#896583', angle: -Math.PI / 2 }
];
// 穴の真上を受け釘で切って、斜めに入ってくる玉を拾う。
const guards = holes.flatMap(({ id, x, z }) => {
	if (x === centre) return [{ id: `guard-${id}`, x, z: z - 0.235 }];
	const outward = Math.sign(x - centre);
	// 正面と外側を釘の弧でふさぎ、内側の斜めから入る隙間を残す。
	return [
		{ id: `guard-${id}-0`, x, z: z - 0.169 },
		{ id: `guard-${id}-1`, x: x + outward * 0.12, z: z - 0.12 },
		{ id: `guard-${id}-2`, x: x + outward * 0.17, z },
		{ id: `guard-${id}-3`, x: x - outward * 0.16, z: z - 0.015 }
	];
});
const clearance = [
	...holes.map(holeZone),
	...guards.map(({ x, z }) => circleZone(x, z, 0.215)),
	...spinners.map(({ x, z, radius }) => circleZone(x, z, radius + marbleClearance + 0.01))
];

const nails = [
	// アーチを抜けた玉を山形の千鳥で受け、風車と穴の周りには余白を残す。
	...staggerGrid({ idPrefix: 'upper', spacingX: 0.33, spacingZ: 0.24, columns: 5, rows: 6, x0: centre, z0: -2.02 })
		.map((pin) => ({ ...pin, z: pin.z + 0.10 * Math.abs(pin.x - centre) }))
		.filter(({ z }) => z < -0.72),
	...staggerGrid({ idPrefix: 'middle', spacingX: 0.34, spacingZ: 0.27, columns: 5, rows: 4, x0: centre, z0: -0.50 }),
	...staggerGrid({ idPrefix: 'lower', spacingX: 0.32, spacingZ: 0.27, columns: 5, rows: 5, x0: centre, z0: 0.66 })
].filter(({ x, z }) => [x, 2 * centre - x].every((side) =>
	side > -board.innerHalfX + marbleClearance + 0.025 &&
	side < laneCoverEdge(arch) - marbleClearance - 0.025 &&
	z > (archOuterEdge(arch, side) ?? Infinity) &&
	archClearance(arch, side, z) > marbleClearance + 0.032 &&
	keepClear(side, z, clearance)
));

const centreWidth = 0.29;
const nearCentreWidth = (pocketSpan.to - pocketSpan.from - centreWidth - 2 * (0.48 + 0.44)) / 2;
const widths = [0.48, 0.44, nearCentreWidth, centreWidth, nearCentreWidth, 0.44, 0.48];
const pockets = pocketRow(board.innerHalfX, [0, 1, 0, 3, 0, 1, 0], pocketSpan).map((pocket, index) => ({
	...pocket,
	width: widths[index]
}));

export const TWIN_WINDMILLS = defineStage({
	id: 'twin-windmills-rounded',
	name: '双翼の風車盤',
	tagline: '大きな風車を抜けて3つの穴へ。下段の三日月を回して「3」を狙う。',
	rules: { initialBalls: 8, likesPerHole: 1 },
	board,
	holes,
	nails: [...nails, ...guards],
	pockets,
	spinners,
	bumpers: [],
	guides: []
});
