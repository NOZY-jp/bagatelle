import { defineStage, gatePair, nailRow, pocketRow } from './parts';

const holes = [
	{ id: 'upper-left', x: -0.49, z: -0.4, radius: 0.12 },
	{ id: 'upper-right', x: 0.49, z: -0.4, radius: 0.12 },
	{ id: 'lower-left', x: -0.68, z: 1.38, radius: 0.12 },
	{ id: 'lower-centre', x: 0, z: 1.38, radius: 0.12 },
	{ id: 'lower-right', x: 0.68, z: 1.38, radius: 0.12 }
];

// 釘を傾斜に沿って約 0.167 間隔で打ち、各列の端は開けておく。
function slopingRow(idPrefix: string, fromX: number, z: number, direction: -1 | 1, count: number) {
	return nailRow({ idPrefix, fromX, z, count, spacing: direction * 0.072 })
		.map((nail, i) => ({ ...nail, z: z + i * 0.151 }));
}

export const GATE_CORRIDOR = defineStage({
	id: 'gate-corridor',
	name: '命釘の回廊',
	tagline: '交互に傾く釘列をたどり、下段の狭い門を抜ける。',
	rules: { initialBalls: 8, likesPerHole: 1 },
	board: {
		innerHalfX: 1.6,
		backZ: -2.5,
		frontZ: 2.1,
		wallThickness: 0.16,
		wallHeight: 0.34,
		launch: { x: 1.03, z: -2.28 },
		launchSpeed: { min: 2.4, max: 5 },
		slopeDeg: 17
	},
	holes,
	nails: [
		...slopingRow('first', 1.13, -1.95, -1, 8),
		...slopingRow('second', -0.99, -1.33, 1, 5),
		...slopingRow('third', 0.78, -0.1, -1, 7),
		...slopingRow('fourth', -1.21, 0, 1, 6),
		...holes.slice(2).flatMap((hole) => gatePair({
			idPrefix: hole.id, x: hole.x, z: hole.z - 0.24, halfGap: 0.145
		}))
	],
	pockets: pocketRow(1.6, [1, 0, 0, 2, 0, 0, 1]),
	bumpers: [],
	guides: []
});
