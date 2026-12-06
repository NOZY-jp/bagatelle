/**
 * 「木片の段々盤」。
 *
 * 斜めに立てた木片（ガイド）を左右交互に段々に置く。玉は木片に乗ると
 * 坂を転がって端からこぼれ、その先の穴をかすめて次の段へ落ちる。
 * どの段の端からこぼれるかは、アーチを回って落ちてくる位置（＝強さ）で決まる。
 *
 * 釘で跳ねる盤ではなく、**木片で運ぶ盤**。穴は木片の端のこぼれ口の先にある。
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
import { gateNails, laneFaceX, onPlayfield, wallKicker, wallKickerLane } from './playfield';

const BOARD = screenBoard();

const ARCH = archLayout(BOARD);
const POCKETS = BOARD.pocketSpan!;

/**
 * 段々の木片。高い端は壁（またはレーンの仕切り）に付け、低い端を盤の中へ
 * 向ける。壁との間に玉の通れる隙間を作らないので、壁沿いに落ちてきた玉も
 * 必ず木片に乗る。
 */
/*
 * 木片は短めにする（傾きはどれも約 20°）。長い木片は盤の片側の玉を全部
 * 受け止めて反対側へ運んでしまい、その下の穴に玉が届かなくなる
 * （実測: 2 段目が右半分を覆っていたとき、右下の穴はほとんど埋まらなかった）。
 * 木片の先から下は、まっすぐ落ちる玉の通り道として残す。
 */
const KICKER = wallKicker(BOARD, ARCH);
const LANE_FACE = laneFaceX(ARCH);

const GUIDES: GuideSpec[] = [
	// 1 段目: 左の壁際から右へ下る。曲げ木アーチは左の壁沿いに z = -0.56 まで
	// 降りてくるので、壁に付けるとアーチを降りてきた強い玉が木片の端に当たって
	// 跳ね返るか、アーチとの角に座る。端を壁から離し、アーチとのあいだに
	// 玉が通れる幅（約 0.2）を残す。
	{ id: 'plank-1', from: { x: -1.25, z: -1.01 }, to: { x: -0.66, z: -0.8 } },
	// 2 段目: レーンの仕切り面（laneFaceX）から左へ下る（蓋へ食い込まない深さで止める）。
	{ id: 'plank-2', from: { x: LANE_FACE + 0.01, z: -0.165 }, to: { x: 0.66, z: 0.06 } },
	// 3 段目: 左右の短い木片で、下の 2 つの穴へ振り分ける。
	{ id: 'plank-3l', from: { x: -BOARD.innerHalfX + 0.02, z: 0.493 }, to: { x: -0.98, z: 0.71 } },
	{ id: 'plank-3r', from: { x: LANE_FACE + 0.01, z: 0.635 }, to: { x: 0.9, z: 0.77 } },
	// 左の壁沿いに落ちてくる玉を、盤の真ん中から右へ投げ出す。
	KICKER
];

const HOLES = [
	// こぼれ口の先の穴は、こぼれ口から少し離す（あいだの釘で玉が散る）。
	// 近すぎると、木片を転がった玉がほぼ確実に入ってしまう。
	// 1 段目のこぼれ口の先。
	{ id: 'spill-1', x: -0.2, z: -0.42, radius: 0.125 },
	// 2 段目のこぼれ口の先。
	{ id: 'spill-2', x: 0.18, z: 0.42, radius: 0.125 },
	// 3 段目の左右のこぼれ口の先。右は 2 段目の先からまっすぐ落ちる玉も拾う。
	{ id: 'spill-3l', x: -0.6, z: 1.06, radius: 0.125 },
	{ id: 'spill-3r', x: 0.5, z: 1.1, radius: 0.125 },
	// 2 段目の木片の陰（真下）。上から来る玉は木片に受け止められるので、
	// ここへは跳ね返りでしか届かない。最後まで残りやすい「あと 1 個」の穴。
	{ id: 'plank-shadow', x: 0.97, z: 0.4, radius: 0.125 },
	// 木片に乗らない玉の穴（盤の真ん中）。
	{ id: 'middle', x: -0.32, z: 0.46, radius: 0.125 }
];

/**
 * 命釘。木片の陰の穴以外は、斜め上の左右に 1 本ずつ打つ。真上から来た玉は入り、
 * 横から転がってきた玉は弾かれる。展示で 1 ラウンドが数人ぶんの手持ちで
 * 埋まる難しさにするための調整。
 */
const GUARDS: NailSpec[] = HOLES.filter((hole) => hole.id !== 'plank-shadow').flatMap(gateNails);

const ZONES = [
	...HOLES.map(holeZone),
	...GUIDES.map(guideZone),
	wallKickerLane(KICKER),
	...GUARDS.map((guard) => circleZone(guard.x, guard.z, 0.24)),
	// ポケットの手前は、玉が落ちる通り道として空ける。
	circleZone(0, 1.7, 0.45)
];

export const TERRACE_PLANKS: StageDefinition = defineStage({
	id: 'terrace-planks',
	name: '木片の段々盤',
	tagline: '斜めの木片を転がって、こぼれた先の穴へ。',
	rules: { initialBalls: 6, likesPerHole: 1 },
	board: BOARD,
	holes: HOLES,
	// 当たり 4 つ。1 人が約 12 球撃て、展示（51 秒ごとに 1 人）で 1 ラウンド約 5 分。
	// 跳ね返し木片で穴に入りやすくなったぶん、真ん中の 2 を 1 に戻した
	// （2 のままだと約 3.6 分）。
	pockets: pocketRow(BOARD.innerHalfX, [1, 0, 1, 0, 1, 0, 1], POCKETS),
	nails: [
		...GUARDS,
		...staggerGrid({
			spacingX: 0.4,
			spacingZ: 0.34,
			columns: 5,
			rows: 10,
			z0: -2.0,
			keep: (x, z) => z < 1.0 && keepClear(x, z, ZONES) && onPlayfield(BOARD, ARCH, x, z)
		})
	],
	bumpers: [],
	guides: GUIDES
});
