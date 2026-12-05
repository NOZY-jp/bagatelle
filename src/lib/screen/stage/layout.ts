/**
 * 盤面の「裏側の帰り道」と「いいね！枠」の寸法。
 *
 * 物理（stage/physics）と描画（stage/scene）が同じ数字を読むための場所。
 * ここが 2 つに割れると、見えている木と玉が転がる木がずれる。
 *
 * 座標は板面座標（x は幅、y は板の上、z は板を下る向き）。台の傾きは
 * 物理では重力の向きとして持っているので、ここでは板は平らなまま扱う。
 *
 * 流れ:
 *
 *   ［穴］玉は穴の中の受け皿（CUP_TOP_Y）で上半分を出して止まる
 *     ↓ 全埋めで受け皿が抜ける
 *   ［裏の樋］板の下を -x へ下る樋（CHUTE）をコロコロ転がる
 *     ↓ 板の左端から顔を出す
 *   ［いいね！枠］枠の右壁の開口から落ちて、枠の中でカチンと溜まる
 *
 * 樋は -x 方向へ下るので、重力に -x 成分がなくても玉は左へ転がる
 * （重力の板面成分は +z 向きなので、玉は手前の側板に寄りながら流れる）。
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
/** 受け皿の半径の余白（口より少し広い）。 */
const CUP_MARGIN = 0.014;

export type ChuteSpec = {
	/** 樋の左端（いちばん低い）。 */
	x0: number;
	/** 樋の右端（いちばん高い）。 */
	x1: number;
	/** 樋の面の、x0 における高さ。 */
	topYAtX0: number;
	/** 1 単位あたりの上り（+x 方向）。 */
	slope: number;
	/** 樋の内法の z 範囲。 */
	z0: number;
	z1: number;
	/** 板（樋の底）の厚み。 */
	thickness: number;
	/** 樋を傾ける角度（z 軸まわり）。 */
	tilt: number;
	/** 底面板の中心と、その中心での面の高さ。 */
	centreX: number;
	centreTopY: number;
};

export type TraySpec = {
	/** 枠の中心（板面座標）。 */
	x: number;
	z: number;
	halfX: number;
	halfZ: number;
	/** 枠の床の上面。 */
	floorY: number;
	wallHeight: number;
	wallThickness: number;
	/** 右壁（盤面側）の開口。樋がここから入る。 */
	mouthZ0: number;
	mouthZ1: number;
	/** 開口より上は壁を残す（玉が飛び出さない）。 */
	mouthTopY: number;
};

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

export type ReturnRoute = {
	cups: Array<{ x: number; z: number; radius: number }>;
	chute: ChuteSpec;
	tray: TraySpec;
	pocket: PocketSpec;
};

/** 樋の幅に必要な z の広がり（穴の位置から決める）。 */
function chuteSpan(stage: StageDefinition): { z0: number; z1: number } {
	if (stage.holes.length === 0) {
		const centre = (stage.board.backZ + stage.board.frontZ) / 2;
		return { z0: centre - 0.6, z1: centre + 0.6 };
	}
	let min = Infinity;
	let max = -Infinity;
	for (const hole of stage.holes) {
		min = Math.min(min, hole.z);
		max = Math.max(max, hole.z);
	}
	return { z0: min - 0.5, z1: max + 0.62 };
}

export function returnRoute(stage: StageDefinition): ReturnRoute {
	const span = chuteSpan(stage);
	const centreZ = (span.z0 + span.z1) / 2;

	// 樋: 板の下を左へ下る。x0 は枠の右壁の内側まで差し込む。
	// 樋は**板の下**を通る。板の裏は y = 0 なので、玉 1 個が板の下を
	// 通れる高さ（板の下面から玉の直径ぶん下）まで下げる必要がある。
	// ここを板のすぐ下に置くと、玉が板と樋のあいだに挟まって動かなくなる
	// （実測: 玉の中心 0.085、板の下面 0.16 で完全に固まった）。
	const x0 = -2.34;
	const x1 = stage.board.innerHalfX + 0.5;
	// 右端（穴の真下）で板の下面から 2 半径ぶん下。そこから左へ下る。
	const topYAtX0 = -0.18 - 0.05 * (stage.board.innerHalfX + 0.5 - x0);
	const slope = 0.05;
	const tilt = Math.atan(slope);
	const centreX = (x0 + x1) / 2;
	const length = x1 - x0;
	const thickness = 0.06;

	const chute: ChuteSpec = {
		x0,
		x1,
		topYAtX0,
		slope,
		z0: span.z0,
		z1: span.z1,
		thickness,
		tilt,
		centreX,
		centreTopY: topYAtX0 + slope * (centreX - x0)
	};

	const halfZ = Math.max(0.95, (span.z1 - span.z0) / 2 + 0.28);
	const floorY = -0.52;
	// 開口は玉が実際に流れてくる側（重力で +z に寄るので樋の手前側）に寄せる。
	const mouthZ0 = chute.z1 - 0.66;
	const mouthZ1 = chute.z1 + 0.02;
	const wallHeight = 0.26;

	const tray: TraySpec = {
		// 樋の左端が枠の中まで差し込まれる位置。玉は樋の終わりで枠の床へ落ちる。
		x: x0 - 0.5,
		z: centreZ,
		halfX: 0.74,
		halfZ,
		floorY,
		wallHeight,
		wallThickness: 0.06,
		mouthZ0,
		mouthZ1,
		// 開口は樋の出口より少し上まで。玉は開口の中ほどを通る。
		// 桟の下端は、樋の出口を玉が通れる高さ（樋の面 + 玉 + 余白）。
	mouthTopY: chute.topYAtX0 + 0.24
	};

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
		radius: hole.radius + CUP_MARGIN
	}));

	return { cups, chute, tray, pocket };
}

/** 樋の面の高さ（板面座標）。 */
export function chuteTopAt(chute: ChuteSpec, x: number): number {
	return chute.topYAtX0 + chute.slope * (x - chute.x0);
}

/** 樋の長さ（描画用）。 */
export function chuteLength(chute: ChuteSpec): number {
	return chute.x1 - chute.x0;
}
