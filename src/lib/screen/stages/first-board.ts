/**
 * 「はじめての工作盤」。
 *
 * 一番素直な盤：釘はまばら、穴は 3 つ、下部ポケットは当たり 2 つ。
 * ステージを増やすときの雛形でもある。部品の置き方だけを書き、余白の計算は
 * parts.ts に任せる。
 */
import type { StageDefinition } from './types';
import {
	defineStage,
	holeZone,
	keepClear,
	lanePockets,
	pocketRow,
	staggerGrid,
	zoneDistance
} from './parts';
import { archClearance, archLayout, archOuterEdge } from '../stage/arch';

const HOLES = [
	{ id: 'hole-left', x: -0.82, z: 0.28, radius: 0.13 },
	{ id: 'hole-centre', x: 0, z: 0.28, radius: 0.13 },
	{ id: 'hole-right', x: 0.82, z: 0.28, radius: 0.13 }
];

const ZONES = HOLES.map(holeZone).concat([
	// 下部ポケットの手前は、玉が落ちる通り道として空ける。
	{ kind: 'circle' as const, x: 0, z: 1.62, r: 0.5 }
]);

/** 盤の寸法。釘を切るのに先に要る（アーチ・レーンの余白計算）。 */
const BOARD = {
	innerHalfX: 1.6,
	backZ: -2.5,
	frontZ: 2.0,
	wallThickness: 0.16,
	wallHeight: 0.34,
	slopeDeg: 16,
	launch: { x: 1.52, z: -2.28 },
	// 弱打でも隠しレーンを抜けて盤面へ転がる速度から、左まで回る強打まで。
	// 玉をレーン下端から打つため、アーチに着くまでの位置エネルギーも要る。
	// 7.5 m/s presses into the arch for ~2 s; 6.6 retains a fast sweep
	// while reducing the required centripetal force by about 30%.
	launchSpeed: { min: 4.3, max: 6.6 }
} as const;

/** レーンとポケットの取り合いは寸法から決める（ステージごとに手で書かない）。 */
const ARCH = archLayout(BOARD);
const POCKETS = lanePockets(BOARD, ARCH);

export const FIRST_BOARD: StageDefinition = defineStage({
	id: 'first-board',
	name: 'はじめての工作盤',
	tagline: '釘はまばら。穴は 3 つ。まずは当ててみる。',
	rules: {
		initialBalls: 6,
		likesPerHole: 1
	},
	board: { ...BOARD, pocketSpan: POCKETS },
	holes: HOLES,
	pockets: pocketRow(BOARD.innerHalfX, [0, 2, 0, 1, 0, 0], POCKETS),
	nails: (() => {
		// 右のレーンと曲げ木アーチには釘を置かない。アーチは玉を運ぶ道で、
		// 途中に釘が 1 本でも立つと乗り上げて跳ねる（`/lab/corinth` と同じ
		// 余白の取り方）。
		const layout = ARCH;
		const clearance = 0.08 * 2 + 0.09;
		// レーンの中と、アーチの**外側**（上枠とのデッドスペース）には
		// 釘を置かない。アーチは半円なので、その外側は玉が通らない場所で、
		// 釘があると「アーチの外に取り残された釘」に見える。
		const inLane = (x: number, z: number) =>
			x > layout.lane.wallX - 0.06 && z > layout.lane.z1 - 0.3;
		const outsideArch = (x: number, z: number) => {
			const edge = archOuterEdge(layout, x);
			if (edge === null) return true; // アーチの外（横方向）
			return z < edge + 0.09;
		};
		return staggerGrid({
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
				ZONES.every((zone) => zoneDistance(zone, x, z) > 0.02) &&
				!inLane(x, z) &&
				// 弱打が下りる出口で、釘が玉を隠しレーンへ打ち戻さない。
				!(x > 0.6 && z < 0.5) &&
				!outsideArch(x, z) &&
				archClearance(layout, x, z) > clearance
		});
	})(),
	bumpers: [],
	guides: []
});
