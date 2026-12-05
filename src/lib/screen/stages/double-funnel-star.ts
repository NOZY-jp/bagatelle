/**
 * 「二段じょうごの星盤」。
 *
 * 上段は逆 V 字の山形、中段は V 字のじょうごで玉を二段に受け止め、
 * まわりは千鳥の釘で埋める。穴は星型（五角形）に 5 つ。
 */
import {
	circleZone,
	defineStage,
	diagonalRow,
	gatePair,
	holeZone,
	keepClear,
	pocketRow,
	staggerGrid,
	type Zone
} from './parts';

const HOLES = [
	{ id: 'top', x: 0, z: -0.42, radius: 0.13 },
	{ id: 'star-left', x: -0.82, z: 0.34, radius: 0.12 },
	{ id: 'star-right', x: 0.82, z: 0.34, radius: 0.12 },
	{ id: 'low-left', x: -0.46, z: 1.2, radius: 0.12 },
	{ id: 'low-right', x: 0.46, z: 1.2, radius: 0.12 }
];

const ZONES: Zone[] = [
	...HOLES.map(holeZone),
	...HOLES.map((hole) => circleZone(hole.x, hole.z - 0.32, 0.34))
];

export const DOUBLE_FUNNEL_STAR = defineStage({
	id: 'double-funnel-star',
	name: '二段じょうごの星盤',
	tagline: '山形とじょうごの二段構え。星に並ぶ五つの穴へ。',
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
	nails: [
		// 上段: 逆 V 字の山形。強さで左右へ振り分ける。
		...diagonalRow({
			idPrefix: 'peak-left',
			from: { x: 0.14, z: -1.92 },
			to: { x: -1.12, z: -0.92 },
			count: 6
		}).map((nail, i) => ({ ...nail, z: nail.z + (i % 2 === 0 ? 0.045 : -0.045) })),
		...diagonalRow({
			idPrefix: 'peak-right',
			from: { x: -0.14, z: -1.92 },
			to: { x: 1.12, z: -0.92 },
			count: 6
		}).map((nail, i) => ({ ...nail, z: nail.z + (i % 2 === 0 ? -0.045 : 0.045) })),
		// 中段: V 字のじょうご。
		...diagonalRow({
			idPrefix: 'funnel-left',
			from: { x: -1.28, z: -0.28 },
			to: { x: -0.34, z: 0.6 },
			count: 6
		}),
		...diagonalRow({
			idPrefix: 'funnel-right',
			from: { x: 1.28, z: -0.28 },
			to: { x: 0.34, z: 0.6 },
			count: 6
		}),
		// 周囲を埋める千鳥釘。
		...staggerGrid({
			columns: 4,
			rows: 6,
			spacingX: 0.36,
			spacingZ: 0.34,
			z0: -1.55,
			keep: (x, z) => Math.abs(x) < 1.46 && keepClear(x, z, ZONES)
		}),
		...HOLES.flatMap((hole) => gatePair({
			idPrefix: `${hole.id}-mouth`,
			x: hole.x,
			z: hole.z - 0.3,
			halfGap: 0.22
		}))
	].filter((nail) => Math.abs(nail.x) < 1.48 && keepClear(nail.x, nail.z, ZONES)),
	pockets: pocketRow(1.6, [0, 1, 0, 2, 0, 1, 0]),
	bumpers: [],
	guides: []
});
