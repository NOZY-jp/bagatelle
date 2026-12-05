/**
 * 「三角バンパー連打盤」。
 *
 * 盤面中央に 3 ピンの三角バンパーを 3 基、三角形に配置する。玉は三角の間で
 * 連続リバウンドし、その外側に並ぶ 5 つの穴を狙う。
 */
import {
	bumper3,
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
	{ id: 'top-left', x: -0.92, z: -0.42, radius: 0.12 },
	{ id: 'top-right', x: 0.92, z: -0.42, radius: 0.12 },
	{ id: 'side-left', x: -1.32, z: 0.92, radius: 0.12 },
	{ id: 'side-right', x: 1.32, z: 0.92, radius: 0.12 },
	{ id: 'bottom', x: 0, z: 1.52, radius: 0.12 }
];

/**
 * 三角の向きを横に倒す（頂点を左右へ）。底辺を流れに直角に置くと、玉が
 * 底辺に当たったまま止まるため、どの辺も流れに直角にならない向きにする。
 */
function triangle(id: string, cx: number, cz: number, radius: number, angleDeg: number, tint: string): BumperSpec {
	const at = (deg: number) => {
		const a = ((deg + angleDeg) * Math.PI) / 180;
		return { x: cx + Math.cos(a) * radius, z: cz + Math.sin(a) * radius };
	};
	return bumper3({ id, label: id, tint, a: at(0), b: at(120), c: at(240) });
}

const BUMPERS: BumperSpec[] = [
	triangle('triangle-top', 0, -1.12, 0.34, 30, '#c07a2a'),
	triangle('triangle-left', -0.86, 0.42, 0.3, 30, '#b9772c'),
	triangle('triangle-right', 0.86, 0.42, 0.3, 30, '#c4832f')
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
	circleZone(0, 1.9, 0.4)
];

export const TRIPLE_TRIANGLE: StageDefinition = defineStage({
	id: 'triple-triangle',
	name: '三角バンパー連打盤',
	tagline: '三つの三角ゴムで連続リバウンド。周りの穴を狙う。',
	rules: { initialBalls: 8, likesPerHole: 1 },
	board: {
		innerHalfX: 1.6,
		backZ: -2.5,
		frontZ: 2.1,
		wallThickness: 0.16,
		wallHeight: 0.34,
		launch: { x: 0.57, z: -2.28 },
		launchSpeed: { min: 2.4, max: 5 },
		slopeDeg: 17
	},
	holes: HOLES,
	pockets: pocketRow(1.6, [0, 1, 0, 2, 0, 1, 0]),
	nails: dedupeNails([
		...ANCHORS,
		...[
		...skewRows(staggerGrid({
			columns: 4,
			rows: 8,
			spacingX: 0.36,
			spacingZ: 0.32,
			z0: -1.98,
			keep: (x, z) => Math.abs(x) < 1.3 && keepClear(x, z, ZONES)
		}).filter((nail) => nail.id !== 'nail-0-1r')),
		...HOLES.flatMap((hole) => [
			{ x: hole.x - 0.22, z: hole.z - 0.3, id: `${hole.id}-mouth-l` },
			{ x: hole.x + 0.22, z: hole.z - 0.3, id: `${hole.id}-mouth-r` }
		])
		].filter((nail) => Math.abs(nail.x) < 1.338 && keepClear(nail.x, nail.z, ZONES))
	]),
	bumpers: BUMPERS,
	guides: []
});
