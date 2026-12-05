import { archClearance, archLayout, archOuterEdge, laneCoverEdge } from '../stage/arch';
import { FIRST_BOARD } from './first-board';
import { BALL_DIAMETER, defineStage, lanePockets, pocketRow, staggerGrid } from './parts';
import { BALL_RADIUS, NAIL_RADIUS, type HoleSpec, type NailSpec } from './types';

const arch = archLayout(FIRST_BOARD.board);
const pocketSpan = lanePockets(FIRST_BOARD.board, arch);
const centre = (pocketSpan.from + pocketSpan.to) / 2;
const board = { ...FIRST_BOARD.board, pocketSpan, launchSpeed: { min: 4.04, max: 5.9 } };
const passage = BALL_DIAMETER + NAIL_RADIUS;
// 埋まった球の半径 + 釘の半径 + 後続球の直径。沈み込みに頼らず通れる余白。
const occupiedHoleClearance = BALL_RADIUS + NAIL_RADIUS + BALL_DIAMETER + 0.015;

const ROWS = [-0.95, -0.25, 0.45, 1.15].map((z, row) => ({
	z,
	columns: row % 2 === 0 ? [-0.42, 0.42] : [-0.84, 0, 0.84]
}));

// 2・3・2・3 の千鳥配置。上下で穴を半ピッチずらし、狙う通り道を変える。
const holes: HoleSpec[] = ROWS.flatMap(({ z, columns }, row) =>
	columns.map((x, column) => ({
		id: `hole-${row + 1}-${column + 1}`,
		x: centre + x,
		z,
		radius: 0.13
	}))
);

// 千鳥を滑らかにうねらせる。直線の列や同じ囲いの反復を作らず、
// 斜めの密な流れと、穴の周りを回り込む抜け道を混ぜる。
const nails: NailSpec[] = [];
for (const pin of staggerGrid({
	spacingX: 0.27,
	spacingZ: 0.265,
	columns: 7,
	rows: 15,
	x0: centre,
	z0: -2.1
})) {
	const x = pin.x + 0.09 * Math.sin(pin.z * 2.8) + 0.04 * Math.cos((pin.x - centre) * 3);
	const z = pin.z + 0.16 * Math.cos((pin.x - centre) * 2 + pin.z * 0.8);
	if (
		x < -board.innerHalfX + passage + 0.03 ||
		x > laneCoverEdge(arch) - passage - 0.03 ||
		z > 1.62 ||
		z < (archOuterEdge(arch, x) ?? Infinity) ||
		archClearance(arch, x, z) < passage + 0.035 ||
		holes.some((hole) => Math.hypot(x - hole.x, z - hole.z) < occupiedHoleClearance) ||
		// 曲げたあとも、釘どうしの間に玉 1 個と余裕を残す。
		nails.some((nail) => Math.hypot(x - nail.x, z - nail.z) < BALL_DIAMETER + 2 * NAIL_RADIUS + 0.03)
	) continue;
	nails.push({ ...pin, x, z });
}

export const STAGGERED_HOLES = defineStage({
	id: 'staggered-holes',
	name: '千鳥十穴の釘盤',
	tagline: '密な釘を抜けて、互い違いの10穴へ。「2」が3つ、両端は「1」。',
	rules: { initialBalls: 8, likesPerHole: 1 },
	board,
	holes,
	nails,
	pockets: pocketRow(board.innerHalfX, [1, 2, 0, 2, 0, 2, 1], pocketSpan),
	bumpers: [],
	guides: []
});
