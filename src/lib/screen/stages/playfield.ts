/**
 * 釘を打ってよい場所の判定（壁・右のレーン・曲げ木アーチとの取り合い）。
 *
 * `/screen` の盤はどれも右に発射レーンと上の曲げ木アーチを持つ
 * （`stage/arch.ts`）。アーチは玉を運ぶ道なので、途中に釘が 1 本でも立つと
 * 乗り上げて跳ねる。アーチの外側（上枠とのデッドスペース）は玉が通らない。
 *
 * 壁と釘のあいだは、**玉が通れる幅を空けるか、玉が入れない幅に詰める**かの
 * どちらかにする。中途半端な隙間（玉の直径より狭く、釘の頭より広い）だと、
 * 壁沿いに落ちてきた玉が釘と壁のあいだに座って動かなくなる（実測: レーンの
 * 仕切りの盤面側 x = 1.25 と、x = 1.14 の釘のあいだで玉が止まった）。
 * ここでは「通れる幅を空ける」側に倒す。
 *
 * ステージごとに同じ条件を書かないよう、ここに 1 か所でまとめる。
 */
import { archClearance, archOuterEdge, type ArchLayout } from '../stage/arch';
import { BALL_DIAMETER } from './parts';
import { NAIL_RADIUS, type BoardSpec, type HoleSpec, type NailSpec } from './types';

/** アーチの木の内側から、釘の中心までに空ける距離（玉 1 個 + 少し）。 */
export const ARCH_NAIL_CLEARANCE = BALL_DIAMETER + 0.09;

/** 壁の面と釘の軸のあいだに空ける幅（玉の直径 + 余裕）。 */
export const WALL_NAIL_GAP = BALL_DIAMETER + 0.04;

/** レーンの仕切りの盤面側の面（仕切りは `wallX - thickness .. wallX` に建つ）。 */
export function laneFaceX(layout: ArchLayout): number {
	return layout.lane.wallX - layout.lane.thickness;
}

/** 天釘を穴の中心から横へずらす量と、穴の上（奥）へ離す量。 */
export const GUARD_SIDE = 0.15;
export const GUARD_RISE = 0.22;

/**
 * 穴の斜め上に打つ天釘。
 *
 * 真上に打つと、穴へまっすぐ向かう玉ほど釘に当たって逸れ、「入りそうなのに
 * 入らない」が頻発する（試遊での指摘）。斜め上にずらすと、片側から来る玉は
 * 釘に弾かれて穴を外れ、反対側から来る玉はそのまま入る。
 * `side` は -1 で左、1 で右。
 */
export function guardNail(hole: HoleSpec, side: -1 | 1): NailSpec {
	return {
		x: hole.x + side * GUARD_SIDE,
		z: hole.z - GUARD_RISE,
		id: `${hole.id}-guard`
	};
}

/**
 * 命釘（ゲート）。穴の斜め上の左右に 1 本ずつ打つ。2 本のあいだ（内法 約 0.27）は
 * 玉（直径 0.16）が通れるので、真上から来た玉はそのまま入り、横から転がって
 * きた玉は弾かれる。真上に打つ天釘と違い「入りそうなのに入らない」が起きない。
 */
export function gateNails(hole: HoleSpec): NailSpec[] {
	return [-1, 1].map((side) => ({
		x: hole.x + side * GUARD_SIDE,
		z: hole.z - GUARD_RISE,
		id: `${hole.id}-gate-${side < 0 ? 'l' : 'r'}`
	}));
}

/** 穴の並び順で左右交互に天釘を打つ。 */
export function guardNails(holes: HoleSpec[]): NailSpec[] {
	return holes.map((hole, index) => guardNail(hole, index % 2 === 0 ? -1 : 1));
}

/**
 * 左の壁・レーンの仕切りから玉 1 個ぶん離れていて、レーンの中・アーチの
 * 外側・アーチに近すぎる場所でなければ true。
 */
export function onPlayfield(
	board: Pick<BoardSpec, 'innerHalfX'>,
	layout: ArchLayout,
	x: number,
	z: number,
	clearance = ARCH_NAIL_CLEARANCE
): boolean {
	const reach = NAIL_RADIUS + WALL_NAIL_GAP;
	if (x < -board.innerHalfX + reach) return false;
	if (x > laneFaceX(layout) - reach) return false;
	const edge = archOuterEdge(layout, x);
	if (edge === null || z < edge + 0.09) return false;
	return archClearance(layout, x, z) > clearance;
}
