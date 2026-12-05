/**
 * 「じょうご＋跳ね返し盤」。
 *
 * 上段の山形釘で左右に分かれ、じょうごの外側にある 2 本の輪ゴムバーが玉を
 * 中央へ押し戻す。最下段の中央にも 1 本置き、左右の穴へ跳ね上げる。
 * 穴はひし形ベースの 5 つ。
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
	{ id: 'top', x: 0, z: -0.4, radius: 0.125 },
	{ id: 'mid-left', x: -0.72, z: 0.34, radius: 0.12 },
	{ id: 'mid-right', x: 0.72, z: 0.34, radius: 0.12 },
	{ id: 'low-left', x: -0.82, z: 1.14, radius: 0.12 },
	{ id: 'low-right', x: 0.52, z: 1.16, radius: 0.12 }
];

const BUMPERS: BumperSpec[] = [
	bumper2({ id: 'bounce-left', label: '左の押し戻し', tint: '#c07a2a', a: { x: -1.38, z: 0.42 }, b: { x: -1.06, z: 0.86 } }),
	bumper2({ id: 'bounce-right', label: '右の押し戻し', tint: '#b9772c', a: { x: 1.38, z: 0.42 }, b: { x: 1.06, z: 0.86 } }),
	bumper2({ id: 'bounce-bottom', label: '下の跳ね上げ', tint: '#c4832f', a: { x: -0.34, z: 1.52 }, b: { x: 0.06, z: 1.82 } })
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
	circleZone(0, 1.9, 0.34)
];

export const FUNNEL_BOUNCE: StageDefinition = defineStage({
	id: 'funnel-bounce',
	name: 'じょうご＋跳ね返し盤',
	tagline: '山形とじょうごにゴムの押し戻し。ひし形の五つの穴へ。',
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
		// 上段の山形。
		...[0, 1, 2, 3, 4, 5].flatMap((i) => [
			{ x: 0.12 + i * 0.2, z: -1.92 + i * 0.17, id: `peak-right-${i}` },
			{ x: -0.12 - i * 0.2, z: -1.92 + i * 0.17, id: `peak-left-${i}` }
		]),
		...skewRows(staggerGrid({
			columns: 4,
			rows: 9,
			spacingX: 0.36,
			spacingZ: 0.32,
			z0: -1.5,
			keep: (x, z) => Math.abs(x) < 1.3 && keepClear(x, z, ZONES)
		}).filter((nail) => nail.id !== 'nail-2-2r')),
		...HOLES.flatMap((hole) => [
			{ x: hole.x - 0.22, z: hole.z - 0.3, id: `${hole.id}-mouth-l` },
			{ x: hole.x + 0.22, z: hole.z - 0.3, id: `${hole.id}-mouth-r` }
		])
		].filter((nail) => Math.abs(nail.x) < 1.338 && keepClear(nail.x, nail.z, ZONES))
	]),
	bumpers: BUMPERS,
	guides: []
});
