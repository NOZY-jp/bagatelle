/**
 * 「三つ又の木樋盤」。
 *
 * 上半分は千鳥の釘で玉を散らし、下半分は縦の木の仕切り 2 枚で盤を
 * 左・中・右の 3 本の樋（とい）に分ける。どの樋に入るかは仕切りの上端で
 * 決まり、樋に入ったら横へは戻れない。穴は樋ごとに違う深さにあり、
 * 「どの樋に落とすか」を強さで選ぶ盤。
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
import { guardNails, onPlayfield } from './playfield';

const BOARD = screenBoard();

const ARCH = archLayout(BOARD);
const POCKETS = BOARD.pocketSpan!;

/** 樋の仕切りの x と、上端・下端の z。 */
const DIVIDERS = [-0.5, 0.42];
const CHANNEL_TOP = 0.02;
const CHANNEL_BOTTOM = 1.3;

const GUIDES: GuideSpec[] = [
	...DIVIDERS.map((x, index) => ({
		id: `divider-${index + 1}`,
		from: { x, z: CHANNEL_TOP },
		to: { x, z: CHANNEL_BOTTOM }
	})),
	// 左の壁の跳ね出し。強く撃ってアーチを回りきった玉は左の壁沿いに
	// まっすぐ落ちるので、ここで盤の中へ押し出して樋を選ばせる。
	{ id: 'left-kicker', from: { x: -1.58, z: -0.46 }, to: { x: -1.12, z: -0.28 } }
];

/** 仕切りの上端に打つ釘。尖った頭で玉を左右に振り分ける。 */
const CAPS: NailSpec[] = DIVIDERS.map((x, index) => ({
	x,
	z: CHANNEL_TOP - 0.05,
	id: `divider-cap-${index + 1}`
}));

const HOLES = [
	// 上の釘の場の中。樋に入る前に拾う（左右に 1 つずつ）。
	{ id: 'upper', x: -0.42, z: -0.98, radius: 0.125 },
	{ id: 'upper-right', x: 0.56, z: -0.62, radius: 0.125 },
	// 左の樋（広い）: 浅い位置。
	{ id: 'left-channel', x: -1.06, z: 0.42, radius: 0.125 },
	// 中の樋（狭い）: 一番深い位置。真上には釘を打たない（狭い樋で塞ぐと入らない）。
	{ id: 'centre-channel', x: -0.04, z: 0.78, radius: 0.125 },
	// 右の樋: 浅い位置。アーチの右で早めに落ちた弱い玉が入る。
	{ id: 'right-channel', x: 0.86, z: 0.42, radius: 0.125 }
];

const ZONES = [
	...HOLES.map(holeZone),
	...GUIDES.map(guideZone),
	...CAPS.map((cap) => circleZone(cap.x, cap.z, 0.26)),
	circleZone(0, 1.7, 0.45)
];

/**
 * 天釘。上の釘の場の 2 つの穴の斜め上に 1 本ずつ打つ（左右交互）。
 * 片側から来る玉は弾かれ、反対側から来る玉はそのまま入る。
 */
const GUARDS: NailSpec[] = guardNails(HOLES.filter((hole) => hole.id.startsWith('upper')));

/**
 * 穴の口の真上（玉が入ってくる向き）は釘を打たない。狭い樋の中で口の上を
 * 塞ぐと、玉がその釘で左右に逸れて穴に入らない。
 */
const MOUTHS = [
	...HOLES.filter((hole) => !hole.id.startsWith('upper')).map((hole) =>
		circleZone(hole.x, hole.z - 0.3, 0.14)
	),
	...GUARDS.map((guard) => circleZone(guard.x, guard.z, 0.24))
];

/** 上の釘の場（アーチの下から樋の手前まで）。間隔を詰めて玉をよく散らす。 */
const UPPER_NAILS = staggerGrid({
	spacingX: 0.3,
	spacingZ: 0.27,
	columns: 6,
	rows: 8,
	z0: -2.0,
	idPrefix: 'upper',
	keep: (x, z) =>
		z < -0.2 && keepClear(x, z, [...ZONES, ...MOUTHS]) && onPlayfield(BOARD, ARCH, x, z)
});

/** 樋の中の釘。樋に入ってからも玉が跳ね、穴の手前で揺さぶられる。 */
const CHANNEL_NAILS = staggerGrid({
	spacingX: 0.3,
	spacingZ: 0.28,
	columns: 6,
	rows: 4,
	z0: 0.2,
	idPrefix: 'channel',
	keep: (x, z) => keepClear(x, z, [...ZONES, ...MOUTHS]) && onPlayfield(BOARD, ARCH, x, z)
});

export const THREE_CHANNELS: StageDefinition = defineStage({
	id: 'three-channels',
	name: '三つ又の木樋盤',
	tagline: '仕切りの頭で運命が分かれる。上に二つ、三本の樋に一つずつ穴。',
	rules: { initialBalls: 6, likesPerHole: 1 },
	board: BOARD,
	holes: HOLES,
	// 払い出しの平均が 1 球あたり約 0.35 になる配分（手持ち 6 で 1 人が約 9〜10 球撃てる）。
	// 試遊で「難しくてすぐ玉がなくなる」との指摘を受け、右から 2 つ目の当たりを 2 にした
	// （右端を 2 にすると入りすぎて易しすぎた）。
	pockets: pocketRow(BOARD.innerHalfX, [0, 1, 0, 0, 0, 2, 1], POCKETS),
	nails: [
		...CAPS,
		...GUARDS,
		...UPPER_NAILS,
		...CHANNEL_NAILS
	],
	bumpers: [],
	guides: GUIDES
});
