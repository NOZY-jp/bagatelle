/**
 * 「はじめての工作盤」。
 *
 * 一番素直な盤：釘はまばら、穴は 3 つ、下部ポケットは当たり 2 つ。
 * ステージを増やすときの雛形でもある。部品の置き方だけを書き、余白の計算は
 * parts.ts に任せる。
 */
import type { StageDefinition } from './types';
import { defineStage, holeZone, keepClear, pocketRow, staggerGrid, zoneDistance } from './parts';

const HOLES = [
	{ id: 'hole-left', x: -0.82, z: 0.28, radius: 0.13 },
	{ id: 'hole-centre', x: 0, z: 0.28, radius: 0.13 },
	{ id: 'hole-right', x: 0.82, z: 0.28, radius: 0.13 }
];

const ZONES = HOLES.map(holeZone).concat([
	// 下部ポケットの手前は、玉が落ちる通り道として空ける。
	{ kind: 'circle' as const, x: 0, z: 1.62, r: 0.5 },
	// 発射台のまわり。
	{ kind: 'circle' as const, x: 0.9, z: -2.2, r: 0.55 }
]);

export const FIRST_BOARD: StageDefinition = defineStage({
	id: 'first-board',
	name: 'はじめての工作盤',
	tagline: '釘はまばら。穴は 3 つ。まずは当ててみる。',
	rules: {
		initialBalls: 6,
		likesPerHole: 1
	},
	board: {
		innerHalfX: 1.6,
		backZ: -2.5,
		frontZ: 2.0,
		wallThickness: 0.16,
		wallHeight: 0.34,
		slopeDeg: 16,
		launch: { x: 0.9, z: -2.28 },
		launchSpeed: { min: 2.4, max: 5.0 }
	},
	holes: HOLES,
	pockets: pocketRow(1.6, [0, 2, 0, 1, 0, 0]),
	nails: staggerGrid({
		spacingX: 0.38,
		spacingZ: 0.34,
		columns: 5,
		rows: 12,
		z0: -2.1,
		keep: (x, z) =>
			Math.abs(x) < 1.4 &&
			z < 1.05 &&
			keepClear(x, z, ZONES) &&
			// 穴の間の通り道は残す（穴の口のまわりは holeZone が見ている）。
			ZONES.every((zone) => zoneDistance(zone, x, z) > 0.02)
	}),
	bumpers: [],
	guides: []
});
