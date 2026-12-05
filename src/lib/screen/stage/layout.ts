/**
 * 盤面の「穴」と「下部ポケット」の寸法。
 *
 * 物理（stage/physics）と描画（stage/scene）が同じ数字を読むための場所。
 * ここが 2 つに割れると、見えている木と玉が転がる木がずれる。
 *
 * 座標は板面座標（x は幅、y は板の上、z は板を下る向き）。台の傾きは
 * 物理では重力の向きとして持っているので、ここでは板は平らなまま扱う。
 *
 * 全埋めの流れ:
 *
 *   ［穴］玉は穴の中の受け皿（CUP_TOP_Y）で上半分を出して止まる
 *     ↓ 全埋めで受け皿が抜ける
 *   ［裏］玉は本物の重力で板の下へ落ち、`killY` を下回ったところで消える
 *
 * いいね！枠は `/screen` には無い（別ページ `/likes` が持つ、
 * `src/lib/likes`）。`/screen` は筐体だけを見せるので、抜けた玉は
 * 盤の下で消え、そのこと（何個抜けたか）だけをサーバーへ知らせる。
 */
import { BALL_RADIUS, BOARD_THICKNESS, type StageDefinition } from '../stages/types';

/**
 * ハマった玉の中心の高さ。板の上面に中心を置くので、球の上半分が板の上に
 * 出て、下半分が穴に沈む。
 */
export const STUCK_CENTER_Y = BOARD_THICKNESS + 0.004;
/** 穴の中の受け皿の上面。玉がここに座ると中心が STUCK_CENTER_Y になる。 */
export const CUP_TOP_Y = STUCK_CENTER_Y - BALL_RADIUS;
/** 受け皿の板厚（見えないので薄くてよい）。 */
export const CUP_HEIGHT = 0.02;
/** 受け皿の上端を板の上面よりどれだけ下げるか（床コライダーの開口縁と干渉させない）。 */
export const CUP_RIM_DROP = 0.012;
/** 受け皿の内壁を穴の口よりわずかに内側に寄せる余白（開口縁より外へ張り出さない）。 */
const CUP_RIM_INSET = 0.002;

/** この高さより下へ落ちた玉は盤の下へ抜けたものとして消す。 */
export const FALL_KILL_Y = -1.4;

export type PocketSpec = {
	/** 桶の入口（板の手前の縁）。 */
	frontZ: number;
	/** 桶の奥（玉を受け止める壁）。 */
	backZ: number;
	floorY: number;
	/** 玉を隠す屋根。この z より奥に入った玉は見えない。 */
	roofZ0: number;
	roofZ1: number;
	/** 屋根の下面。 */
	roofY: number;
	/** 屋根の板厚。 */
	roofThickness: number;
	/** ここを越えた玉を回収する（屋根の下なので消えるところは見えない）。 */
	collectZ: number;
};

export type StageLayout = {
	/** 穴の下の受け皿（全埋めで抜く）。 */
	cups: Array<{ x: number; z: number; radius: number }>;
	pocket: PocketSpec;
};

export function stageLayout(stage: StageDefinition): StageLayout {
	const frontZ = stage.board.pocketZ ?? stage.board.frontZ;
	const pocketFloorY = BOARD_THICKNESS - 0.13;
	const pocket: PocketSpec = {
		frontZ: frontZ - 0.05,
		backZ: frontZ + 0.5,
		floorY: pocketFloorY,
		roofZ0: frontZ + 0.26,
		roofZ1: frontZ + 0.52,
		roofY: BOARD_THICKNESS + 0.22,
		roofThickness: 0.06,
		// 屋根の下に入ってから回収する（消えるところは見えない）。
		collectZ: frontZ + 0.34
	};

	const cups = stage.holes.map((hole) => ({
		x: hole.x,
		z: hole.z,
		radius: Math.max(BALL_RADIUS + 0.01, hole.radius - CUP_RIM_INSET)
	}));

	return { cups, pocket };
}
