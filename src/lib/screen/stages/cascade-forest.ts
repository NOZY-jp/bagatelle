/**
 * 「大瀑布の乱釘盤」。
 *
 * 5 面のうち最も濃い千鳥釘を盤面全域に敷き詰める。穴は逆ピラミッド型に
 * 6 つ（上 3 → 中 2 → 下 1）。密な釘の間を縫って落ちる玉が、上の穴から
 * 順に埋めていく。
 */
import {
	circleZone,
	defineStage,
	diagonalRow,
	gatePair,
	holeZone,
	keepClear,
	pocketRow,
	screenBoard,
	staggerGrid,
	type Zone
} from './parts';

const HOLES = [
	{ id: 'top-left', x: -0.92, z: 0.02, radius: 0.12 },
	{ id: 'top-centre', x: 0, z: 0.02, radius: 0.12 },
	{ id: 'top-right', x: 0.92, z: 0.02, radius: 0.12 },
	{ id: 'mid-left', x: -0.46, z: 0.86, radius: 0.12 },
	{ id: 'mid-right', x: 0.9, z: 0.4, radius: 0.12 },
	{ id: 'bottom', x: -0.28, z: 1.6, radius: 0.125 }
];

const ZONES: Zone[] = [
	...HOLES.map(holeZone),
	...HOLES.map((hole) => circleZone(hole.x, hole.z - 0.3, 0.32))
];

const BOARD = screenBoard();

export const CASCADE_FOREST = defineStage({
	id: 'cascade-forest',
	name: '大瀑布の乱釘盤',
	tagline: '一番濃い乱釘の滝。逆ピラミッドの六つの穴へ落とす。',
	rules: { initialBalls: 9, likesPerHole: 1 },
	board: BOARD,
	holes: HOLES,
	nails: [
		...staggerGrid({
			columns: 5,
			rows: 8,
			spacingX: 0.31,
			spacingZ: 0.33,
			z0: -1.94,
			keep: (x, z) => Math.abs(x) < 1.49 && keepClear(x, z, ZONES)
		}),
		// 最下段の穴へ集める V 字の受け。左右から中央へ流れを寄せる。
		...diagonalRow({
			idPrefix: 'bottom-v-left',
			from: { x: -1.36, z: 1.2 },
			to: { x: -0.16, z: 1.78 },
			count: 6
		}).map((nail, i) => ({ ...nail, z: nail.z + (i % 2 === 0 ? 0.045 : -0.045) })),
		...diagonalRow({
			idPrefix: 'bottom-v-right',
			from: { x: 1.36, z: 1.2 },
			to: { x: 0.16, z: 1.78 },
			count: 6
		}).map((nail, i) => ({ ...nail, z: nail.z + (i % 2 === 0 ? -0.045 : 0.045) })),
		...HOLES.flatMap((hole) => gatePair({
			idPrefix: `${hole.id}-mouth`,
			x: hole.x,
			z: hole.z - 0.28,
			halfGap: 0.21
		})),
		// 左の壁ぎわ。玉が左へ流れたときの最後のひと跳ね。
		{ x: -1.4, z: 0.75, id: 'west-1' },
		{ x: -1.15, z: 0.72, id: 'west-2' }
	].filter((nail) => Math.abs(nail.x) < 1.49 && keepClear(nail.x, nail.z, ZONES)),
	pockets: pocketRow(1.6, [1, 0, 2, 0, 2, 0, 1]),
	bumpers: [],
	guides: []
});
