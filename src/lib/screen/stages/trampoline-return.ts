/**
 * 「裏穴トランポリン盤」。
 *
 * 上段の左右にだけ密な釘の茂みを置き、中〜下段は釘をほとんど抜いた大空間に
 * する。下段の斜めの輪ゴムで玉を大きく打ち上げ、上段中央の「屋根の裏穴」へ
 * 下から潜り込ませる。屋根があるので、上から落ちただけでは入らない。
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

const ROOF_HOLE = { id: 'roof', x: -1.0, z: 1.02, radius: 0.13 };

const HOLES = [
	ROOF_HOLE,
	{ id: 'grove-left', x: -0.86, z: -0.72, radius: 0.12 },
	{ id: 'grove-right', x: 1.06, z: -0.72, radius: 0.12 },
	{ id: 'mid-left', x: -0.56, z: -0.08, radius: 0.12 },
	{ id: 'mid-right', x: 1.14, z: 0.08, radius: 0.12 }
];

const BUMPERS: BumperSpec[] = [
	bumper2({ id: 'trampoline-left', label: '左のトランポリン', tint: '#c07a2a', a: { x: -1.26, z: 1.74 }, b: { x: -0.3, z: 1.24 } }),
	bumper2({ id: 'trampoline-right', label: '右のトランポリン', tint: '#b9772c', a: { x: 0.3, z: 1.24 }, b: { x: 1.26, z: 1.74 } })
];

const ANCHORS: NailSpec[] = BUMPERS.flatMap((bumper) =>
	bumper.points.map((point, index) => ({ x: point.x, z: point.z, id: `${bumper.id}-anchor-${index}` }))
);

/** 穴の上（山側）に架けるひさし。上からの直落ちを逸らす。 */
/**
 * 穴の山側に架ける千鳥 2 列のひさし。1 列目を抜けた玉は 2 列目で必ず横へ
 * 逸らされるので、上から落ちただけでは穴の真上に来られない。下から（-z へ）
 * 向かってくる玉は、ひさしに届く前に穴へ入る。
 */
function awning(hole: { id: string; x: number; z: number }): NailSpec[] {
	const nails: NailSpec[] = [];
	for (let i = -2; i <= 2; i++) {
		nails.push({ x: hole.x + i * 0.2, z: hole.z - 0.26, id: `${hole.id}-roof-a${i}` });
	}
	for (let i = -2; i <= 2; i++) {
		nails.push({ x: hole.x + 0.1 + i * 0.2, z: hole.z - 0.4, id: `${hole.id}-roof-b${i}` });
	}
	for (let i = -2; i <= 2; i++) {
		nails.push({ x: hole.x + i * 0.2, z: hole.z - 0.54, id: `${hole.id}-roof-c${i}` });
	}
	return nails;
}

/** 千鳥の列を少しずつずらし、玉が釘の真上で止まらないようにする。 */
function skewRows(nails: NailSpec[]): NailSpec[] {
	return nails.map((nail) => {
		const row = Number(nail.id?.split('-')[1] ?? 0);
		return { ...nail, x: nail.x + (row % 3) * 0.05 };
	});
}

const ZONES: Zone[] = [
	...HOLES.map(holeZone),
	...HOLES.map((hole) => circleZone(hole.x, hole.z - 0.32, 0.34)),
	...BUMPERS.flatMap(bumperZone),
	circleZone(0, 1.9, 0.42)
];

export const TRAMPOLINE_RETURN: StageDefinition = defineStage({
	id: 'trampoline-return',
	name: '裏穴トランポリン盤',
	tagline: 'ゴムで打ち上げて、屋根の裏穴へ。上からは入れない。',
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
		...awning(ROOF_HOLE),
		...[
			// 上段の密な茂み（左右に分かれて広がる）。
			...skewRows(staggerGrid({
				columns: 4,
				rows: 5,
				spacingX: 0.34,
				spacingZ: 0.32,
				z0: -1.98,
				keep: (x, z) => Math.abs(x) < 1.4 && z < -0.1 && keepClear(x, z, ZONES)
			})),
			// 中段に数本だけ。
			{ x: -1.32, z: 0.2, id: 'sparse-1' },
			{ x: 1.34, z: 0.34, id: 'sparse-2' }
		].filter((nail) => nail.id !== 'nail-1-0l' && Math.abs(nail.x) < 1.44 && keepClear(nail.x, nail.z, ZONES))
	]),
	bumpers: BUMPERS,
	guides: []
});
