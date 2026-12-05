/**
 * 「大跳躍バンパーアリーナ」。
 *
 * 上段は密な千鳥の帯、中段から下は釘を抜いたアリーナ。アリーナの三角バンパー
 * で跳ね上げ、上段の手前にある屋根付きの「上跳ねバック穴」へ下から入れる。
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

const ROOF_HOLES = [
	{ id: 'back-left', x: -0.62, z: -0.32, radius: 0.13 },
	{ id: 'back-right', x: 0.62, z: -0.32, radius: 0.13 }
];

const HOLES = [
	...ROOF_HOLES,
	{ id: 'arena-left', x: -0.5, z: 1.04, radius: 0.12 },
	{ id: 'arena-right', x: 0.78, z: 1.16, radius: 0.12 },
	{ id: 'band-centre', x: 0, z: 1.92, radius: 0.12 }
];

function triangle(id: string, cx: number, cz: number, radius: number, angleDeg: number, tint: string): BumperSpec {
	const at = (deg: number) => {
		const a = ((deg + angleDeg) * Math.PI) / 180;
		return { x: cx + Math.cos(a) * radius, z: cz + Math.sin(a) * radius };
	};
	return bumper3({ id, label: id, tint, a: at(0), b: at(120), c: at(240) });
}

const BUMPERS: BumperSpec[] = [
	triangle('triangle-left', -0.86, 0.42, 0.32, 30, '#c07a2a'),
	triangle('triangle-right', 0.86, 0.42, 0.32, 30, '#b9772c'),
	triangle('triangle-centre', 0, 1.42, 0.3, 30, '#c4832f')
];

const ANCHORS: NailSpec[] = BUMPERS.flatMap((bumper) =>
	bumper.points.map((point, index) => ({ x: point.x, z: point.z, id: `${bumper.id}-anchor-${index}` }))
);

/** 穴の山側に架ける千鳥 2 列のひさし。上からの直落ちを横へ逸らす。 */
function awning(hole: { id: string; x: number; z: number }): NailSpec[] {
	const nails: NailSpec[] = [];
	for (let i = -2; i <= 2; i++) {
		nails.push({ x: hole.x + i * 0.2, z: hole.z - 0.26, id: `${hole.id}-roof-a${i}` });
		nails.push({ x: hole.x + 0.1 + i * 0.2, z: hole.z - 0.4, id: `${hole.id}-roof-b${i}` });
	}
	return nails;
}

function skewRows(nails: NailSpec[]): NailSpec[] {
	return nails.map((nail) => {
		const row = Number(nail.id?.split('-')[1] ?? 0);
		return { ...nail, x: nail.x + (row % 3) * 0.05 };
	});
}

const ZONES: Zone[] = [
	...HOLES.map(holeZone),
	...ROOF_HOLES.map((hole) => circleZone(hole.x, hole.z - 0.42, 0.5)),
	...BUMPERS.flatMap(bumperZone)
];

export const TRIPLE_TRIANGLE: StageDefinition = defineStage({
	id: 'triple-triangle',
	name: '大跳躍バンパーアリーナ',
	tagline: '釘のないアリーナで三角ゴムが跳ね上げ、上段の裏穴へ。',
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
	pockets: pocketRow(1.6, [0, 1, 0, 2, 0, 1, 0]),
	nails: dedupeNails([
		...ANCHORS,
		...ROOF_HOLES.flatMap(awning),
		...[
			...skewRows(staggerGrid({
				columns: 4,
				rows: 6,
				spacingX: 0.34,
				spacingZ: 0.32,
				z0: -2.2,
				keep: (x, z) => Math.abs(x) < 1.4 && z < -1.0 && keepClear(x, z, ZONES)
			})),
			{ x: -1.34, z: 0.2, id: 'arena-1' },
			{ x: 1.34, z: 0.2, id: 'arena-2' }
		].filter((nail) => Math.abs(nail.x) < 1.44 && keepClear(nail.x, nail.z, ZONES))
	]),
	bumpers: BUMPERS,
	guides: []
});
