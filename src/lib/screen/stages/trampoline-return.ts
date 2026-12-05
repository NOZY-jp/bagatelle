/**
 * 「トランポリン返し盤」。
 *
 * 中段に穴を 3 つ、下段に 2 つ。穴を外れてポケットへ落ちかけた玉は、下段の
 * 斜めの輪ゴムバーで跳ね返され、もう一度上の穴を狙える。中央はポケットへ
 * 抜ける隙間として開けておく。
 */
import {
	bumper2,
	bumperZone,
	circleZone,
	dedupeNails,
	defineStage,
	holeZone,
	keepClear,
	pocketRow,
	staggerGrid,
	type Zone
} from './parts';
import type { BumperSpec, NailSpec, StageDefinition } from './types';

const HOLES = [
	{ id: 'mid-left', x: -0.86, z: 0.34, radius: 0.125 },
	{ id: 'mid-centre', x: 0, z: 0.34, radius: 0.125 },
	{ id: 'mid-right', x: 0.86, z: 0.34, radius: 0.125 },
	{ id: 'low-left', x: -0.44, z: 1.16, radius: 0.12 },
	{ id: 'low-right', x: 0.44, z: 1.16, radius: 0.12 }
];

const BUMPERS: BumperSpec[] = [
	bumper2({ id: 'trampoline-left', label: '左のトランポリン', tint: '#c07a2a', a: { x: -1.32, z: 1.46 }, b: { x: -1.1, z: 1.9 } }),
	bumper2({ id: 'trampoline-right', label: '右のトランポリン', tint: '#b9772c', a: { x: 1.1, z: 1.9 }, b: { x: 1.32, z: 1.46 } })
];

const ANCHORS: NailSpec[] = BUMPERS.flatMap((bumper) =>
	bumper.points.map((point, index) => ({ x: point.x, z: point.z, id: `${bumper.id}-anchor-${index}` }))
);

/** 千鳥の列を少しずつずらし、玉が釘の真上で止まらないようにする。 */
function skewRows(nails: NailSpec[]): NailSpec[] {
	return nails.map((nail) => {
		const row = Number(nail.id?.split('-')[1] ?? 0);
		return { ...nail, x: nail.x + (row % 3) * 0.045 };
	});
}

const ZONES: Zone[] = [
	...HOLES.map(holeZone),
	...BUMPERS.flatMap(bumperZone),
	// 中央のポケット抜け道。
	circleZone(0, 1.86, 0.4)
];

export const TRAMPOLINE_RETURN: StageDefinition = defineStage({
	id: 'trampoline-return',
	name: 'トランポリン返し盤',
	tagline: '下段のゴムが玉を跳ね返す。中段の穴へ再挑戦。',
	rules: { initialBalls: 8, likesPerHole: 1 },
	board: {
		innerHalfX: 1.6,
		backZ: -2.5,
		frontZ: 2.1,
		wallThickness: 0.16,
		wallHeight: 0.34,
		launch: { x: 0.57, z: -2.28 },
		launchSpeed: { min: 2.4, max: 5 },
		slopeDeg: 18
	},
	holes: HOLES,
	pockets: pocketRow(1.6, [0, 1, 0, 2, 0, 1, 0]),
	nails: dedupeNails([
		...ANCHORS,
		...[
		...skewRows(staggerGrid({
			columns: 4,
			rows: 9,
			spacingX: 0.36,
			spacingZ: 0.32,
			z0: -1.94,
			keep: (x, z) => Math.abs(x) < 1.3 && keepClear(x, z, ZONES)
		}).filter((nail) => nail.id !== 'nail-3-1r' && nail.id !== 'nail-2-2l')),
		...HOLES.flatMap((hole) => [
			{ x: hole.x - 0.22, z: hole.z - 0.3, id: `${hole.id}-mouth-l` },
			{ x: hole.x + 0.22, z: hole.z - 0.3, id: `${hole.id}-mouth-r` }
		])
		].filter((nail) => Math.abs(nail.x) < 1.338 && keepClear(nail.x, nail.z, ZONES))
	]),
	bumpers: BUMPERS,
	guides: []
});
