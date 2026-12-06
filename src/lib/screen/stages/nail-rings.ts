/**
 * 「釘の輪の盤」。
 *
 * 穴を 1 つずつ、釘を輪に打った「括弧（ ）」で囲む。輪は上と下だけが
 * 開いていて、上の口から入った玉は穴の上を通り、下の口から抜ける。
 * 輪の横からは入れないので、穴を狙うには**輪の口の真上**に玉を落とす。
 *
 * 下の口を開けておくのは、埋まった穴の上を通る玉が輪の中に閉じ込められ
 * ないため（埋まった穴には蓋がかかり、玉はその上を転がって下へ抜ける）。
 */
import type { GuideSpec, NailSpec, StageDefinition } from './types';
import {
	circleZone,
	defineStage,
	guideZone,
	holeZone,
	keepClear,
	pocketRow,
	screenBoard,
	staggerGrid
} from './parts';
import { archLayout } from '../stage/arch';
import { onPlayfield, wallKicker, wallKickerLane } from './playfield';

const BOARD = screenBoard();

const ARCH = archLayout(BOARD);
const POCKETS = BOARD.pocketSpan!;

/** 輪の半径（釘の中心まで）。 */
const RING_RADIUS = 0.3;
/**
 * 輪に釘を打つ角度（真上 = 0°、時計回り）。上の口は ±52° の内側、
 * 下の口は ±132° の外側を開ける。隣どうしの釘の中心距離は 0.205 で、
 * 盤全体の決まり（釘の間は玉が通れる 0.193 以上）を守る。玉は輪の横を
 * かすめて抜けることもあるが、多くは輪に沿って逸らされる。
 */
const RING_ANGLES = [52, 92, 132];

/**
 * 輪は 3 段に 2 つずつ、互い違いに置く。隣の輪とは釘の外側どうしで
 * 玉 1 個以上の通り道を空ける（中心距離 0.86 以上）。
 *
 * 玉はほぼ全部が左の壁の跳ね返し木片から投げ出され、盤の真ん中から左寄りを
 * 落ちてくる。上の段の輪は流れの外（跳ね返りでしか届かない）、下の段の輪は
 * 流れの中にある。跳ね返し木片の飛び始めの道（左の z ≈ -0.5）には輪を置かない。
 * 位置は展示の時間モデル（1 ラウンド約 5 分）で選んだ。
 */
const HOLES = [
	{ id: 'ring-top-left', x: -0.82, z: -1.08, radius: 0.125 },
	{ id: 'ring-top-right', x: 0.03, z: -0.79, radius: 0.125 },
	{ id: 'ring-middle-right', x: 0.72, z: -0.2, radius: 0.125 },
	{ id: 'ring-middle-left', x: -0.92, z: 0.3, radius: 0.125 },
	{ id: 'ring-bottom-right', x: 0.7, z: 0.71, radius: 0.125 },
	{ id: 'ring-bottom-left', x: -0.21, z: 0.81, radius: 0.125 }
];

function ring(hole: (typeof HOLES)[number]): NailSpec[] {
	const nails: NailSpec[] = [];
	for (const side of [-1, 1]) {
		for (const degrees of RING_ANGLES) {
			const a = (degrees * Math.PI) / 180;
			nails.push({
				x: hole.x + side * Math.sin(a) * RING_RADIUS,
				z: hole.z - Math.cos(a) * RING_RADIUS,
				id: `${hole.id}-${side < 0 ? 'l' : 'r'}${degrees}`
			});
		}
	}
	return nails;
}

/**
 * 左の壁の跳ね返し木片（playfield.ts）。アーチを回りきって左の壁沿いに
 * まっすぐ落ちる玉を、盤の真ん中から右へ投げ出して輪の口へ散らす。
 */
const KICKER = wallKicker(BOARD, ARCH);
const GUIDES: GuideSpec[] = [KICKER];

const ZONES = [
	...HOLES.map(holeZone),
	...GUIDES.map(guideZone),
	wallKickerLane(KICKER),
	// 輪のまわり（輪の釘 + 玉の通り道）と、輪の口の上下は釘を置かない。
	...HOLES.map((hole) => circleZone(hole.x, hole.z, RING_RADIUS + 0.22)),
	...HOLES.map((hole) => circleZone(hole.x, hole.z - RING_RADIUS - 0.18, 0.16)),
	...HOLES.map((hole) => circleZone(hole.x, hole.z + RING_RADIUS + 0.18, 0.16)),
	circleZone(0, 1.7, 0.45)
];

export const NAIL_RINGS: StageDefinition = defineStage({
	id: 'nail-rings',
	name: '釘の輪の盤',
	tagline: '穴は釘の輪の中。上の口の真上に落とせ。',
	rules: { initialBalls: 7, likesPerHole: 1 },
	board: BOARD,
	holes: HOLES,
	// 1 人が約 14 球撃て、展示（51 秒ごとに 1 人）で 1 ラウンド約 5〜6 分。
	pockets: pocketRow(BOARD.innerHalfX, [1, 0, 0, 1, 0, 1, 1], POCKETS),
	nails: [
		...HOLES.flatMap(ring),
		...staggerGrid({
			spacingX: 0.36,
			spacingZ: 0.32,
			columns: 5,
			rows: 10,
			z0: -2.0,
			keep: (x, z) =>
				Math.abs(x) < 1.44 && z < 1.2 && keepClear(x, z, ZONES) && onPlayfield(BOARD, ARCH, x, z)
		})
	],
	bumpers: [],
	guides: GUIDES
});
