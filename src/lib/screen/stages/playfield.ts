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
import { BALL_DIAMETER, segmentZone, type Zone } from './parts';
import { NAIL_RADIUS, type BoardSpec, type GuideSpec, type HoleSpec, type NailSpec } from './types';

/** アーチの木の内側から、釘の中心までに空ける距離（玉 1 個 + 少し）。 */
export const ARCH_NAIL_CLEARANCE = BALL_DIAMETER + 0.09;

/** 壁の面と釘の軸のあいだに空ける幅（玉の直径 + 余裕）。 */
export const WALL_NAIL_GAP = BALL_DIAMETER + 0.04;

/** レーンの仕切りの盤面側の面（仕切りは `wallX - thickness .. wallX` に建つ）。 */
export function laneFaceX(layout: ArchLayout): number {
	return layout.lane.wallX - layout.lane.thickness;
}

/**
 * 左の壁の足元の跳ね返し木片。
 *
 * 発射の最弱速度が上がってから（`screenBoard()` の `launchSpeed.min`）、玉は
 * ほぼ全部がアーチを回り切って左の壁沿いに落ちてくる。そのままだと盤の左端
 * だけが玉の通り道になり、真ん中から右の穴にはほとんど届かない
 * （実測: 右側の穴は 1 球あたり 0〜1%）。
 *
 * アーチの足（左の壁と交わる所）の少し下に、約 30° の短い木片を壁から立てる。
 * 壁沿いに落ちてきた勢いのまま玉を右へ投げ出し、盤の真ん中から右寄り
 * （何もない盤で x ≈ 0〜0.5）へ散らす。角度を立てると手前に落ち、
 * 寝かせたりアーチの足に寄せたりすると勢いが吸われて遠くまで飛ばない
 * （実測: 位置・角度は ±0.02 なら結果がほぼ同じだが、それ以上ずらすと
 * 玉が壁際へ戻る）。
 */
export function wallKicker(board: Pick<BoardSpec, 'innerHalfX'>, layout: ArchLayout): GuideSpec {
	const x = -board.innerHalfX + 0.02;
	const z = layout.arch.cz + 0.14;
	return { id: 'wall-kicker', from: { x, z }, to: { x: x + 0.28, z: z + 0.16 } };
}

/**
 * 跳ね返し木片から投げ出された玉の飛び始めの道。ここに釘があると、玉は
 * 勢いを失って左の壁際へ戻る（実測: 釘の並びを少しずらしただけで、右側の穴に
 * 1 球も届かなくなった）。玉は木片の先から z ≈ -0.5 の高さを右へ飛び、
 * 弱い玉は z ≈ -0.7 まで浮く。x ≈ -0.55 から先は釘で散らしてよい。
 */
export function wallKickerLane(kicker: GuideSpec): Zone {
	const { x, z } = kicker.to;
	return segmentZone({ x: x - 0.1, z: z - 0.22 }, { x: x + 0.75, z: z - 0.2 }, 0.22);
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
