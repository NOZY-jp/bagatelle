/**
 * 右の発射レーンと、上の曲げ木アーチ。
 *
 * `/lab/corinth` の `bendwood.ts` / `layout.ts` の曲げ木を、`/screen` の盤
 * 寸法に合わせて引き直したもの。発射は手前のレーン下端から奥（-z）へ。
 * 玉は右のレールに沿って上がり、アーチに乗って上をぐるっと回り、左へ
 * 振り出されて釘の場へ落ちる。コリント盤の「1 投が盤を一周する」手触りを
 * そのまま持ってくるのが目的。
 *
 * ここは Three.js だけに依存する（物理は同じ `stripPath()` の点列から
 * trimesh を作る）。盤面座標は板面座標（x は幅、y は上、z は手前）。
 */
import { spiralPath, type StripSample } from '../../lab/corinth/bendwood';
import { BALL_RADIUS, type StageDefinition } from '../stages/types';

export type ArchSpec = {
	/** アーチの円の中心。 */
	cx: number;
	cz: number;
	/** 始点の半径（木の内側の面）。 */
	radius: number;
	/** 終点の半径（螺旋なので `radius` より小さい）。 */
	endRadius: number;
	a0: number;
	a1: number;
	tighten: number;
	height: number;
	thickness: number;
	segments: number;
};

export type LaneSpec = {
	/** 玉の中心が通る x。 */
	centreX: number;
	/** レーンの仕切りの内側の面（玉が当たる側）。 */
	wallX: number;
	z0: number;
	z1: number;
	thickness: number;
	height: number;
	/** プランジャーの頭が止まる z。玉はここから撃ち出される。 */
	restZ: number;
	/** 引き絞れる距離。 */
	pull: number;
};

export type ArchLayout = {
	arch: ArchSpec;
	lane: LaneSpec;
};

const DEG = Math.PI / 180;

export function archLayout(stage: StageDefinition): ArchLayout {
	const { innerHalfX, backZ } = stage.board;
	const reach = innerHalfX;

	// **端から端までの半円**（a = 0 → π）。右の内壁に接して始まり、左の内壁に
	// 着いて終わる。
	//
	// 螺旋は角度とともに半径が縮む。素直に `r = 半幅` で置くと、左端が
	// 内壁より `tighten × π` だけ内側で終わり、アーチが途中で切れて見える
	// （実測: 0.157 の隙間。ユーザー指摘）。そこで半径を
	//
	//   r0 = 半幅 + tighten × π / 2
	//
	// と少し大きく取り、中心を `cx = 半幅 - r0` に置く。すると
	// **a = 0 でちょうど右の内壁**（接線はレーンと平行）、
	// **a = π でちょうど左の内壁**になり、両端が壁にピッタリ着く。
	// 半径が半幅より大きいぶん、アーチの頂点は奥の枠の裏に少し潜るが、
	// 枠板に隠れるので見えない（`/lab/corinth` と同じ手）。
	const a0 = 0;
	const a1 = Math.PI;
	const tighten = 0.05;
	const r0 = reach + (tighten * (a1 - a0)) / 2;
	const r1 = r0 - tighten * (a1 - a0);
	const cx = reach - r0;
	const apexRadius = r0 - tighten * (Math.PI / 2 - a0);
	const cz = backZ + 0.06 + apexRadius;

	// 玉の中心線はアーチの円に**接する**位置に置く。
	//
	// これが「レーンを上がった玉がアーチに乗る／弾かれる」を分ける 1 本の
	// 数字（`/lab/corinth` の `LANE_X = ARCH.cx + ARCH.radius - MARBLE_RADIUS`
	// と同じ式）。円の半径は a=0 のときの値なので、螺旋のぶんを引く。
	const centreX = cx + r0 - BALL_RADIUS;
	// 仕切り（レーンと釘の場を分ける木）。玉が当たる面を centreX から
	// 玉 2 個ぶん内側に置くと、玉が通る幅が確保できる。
	const wallX = centreX - BALL_RADIUS * 2 - 0.12;

	const arch: ArchSpec = {
		cx,
		cz,
		radius: r0,
		endRadius: r1,
		a0,
		a1,
		tighten,
		height: 0.3,
		thickness: 0.055,
		segments: 240
	};

	return {
		arch,
		lane: {
			centreX,
			wallX,
			z0: stage.board.frontZ + 0.02,
			// レーンの仕切りはアーチの手前で終える（アーチに乗り上げない）。
			z1: cz + 0.02,
			thickness: 0.09,
			height: 0.3,
			restZ: stage.board.frontZ - 0.42,
			pull: 0.2
		}
	};
}

/** 曲げ木の中心線（木の内側の面）の点列。見た目と当たりの共通の元。 */
export function archPath(layout: ArchLayout): StripSample[] {
	const { arch } = layout;
	return spiralPath(
		arch.cx,
		arch.cz,
		arch.radius,
		arch.tighten,
		arch.a0,
		arch.a1,
		arch.segments
	);
}

/**
 * アーチの外側（上枠とのあいだ）に残るデッドスペースの上限。
 *
 * アーチは半円なので、`z` がこの値より小さい（奥寄りの）点はアーチの
 * **外側**、つまり板とアーチに挟まれた使えない場所になる。釘はここに
 * 置かない。
 */
export function archOuterEdge(layout: ArchLayout, x: number): number | null {
	const { arch } = layout;
	const dx = x - arch.cx;
	if (Math.abs(dx) > arch.radius) return null;
	// 半円の外側（奥側）の縁。半径は角度で変わるが、外側の判定には
	// 始点の半径（いちばん大きい）を使えば十分（内側に取りすぎない）。
	return arch.cz - Math.sqrt(Math.max(0, arch.radius * arch.radius - dx * dx));
}

/** アーチの内側の面の、もっとも奥（-z）の点。nail の余白計算に使う。 */
export function archClearance(layout: ArchLayout, x: number, z: number): number {
	const path = archPath(layout);
	let best = Infinity;
	for (let i = 0; i + 1 < path.length; i++) {
		const a = path[i];
		const b = path[i + 1];
		const ex = b.x - a.x;
		const ez = b.z - a.z;
		const lengthSq = ex * ex + ez * ez || 1e-9;
		let t = ((x - a.x) * ex + (z - a.z) * ez) / lengthSq;
		t = t < 0 ? 0 : t > 1 ? 1 : t;
		const d = Math.hypot(x - (a.x + ex * t), z - (a.z + ez * t));
		if (d < best) best = d;
	}
	return best;
}
