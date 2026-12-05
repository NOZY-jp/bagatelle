/**
 * 右の発射レーンと、上の曲げ木アーチ。
 *
 * `/lab/corinth` の `bendwood.ts` / `layout.ts` の曲げ木を、`/screen` の盤
 * 寸法に合わせて引き直したもの。ただし `/screen` のレーンは**上から板で
 * 蓋をして隠す**（ユーザー指定の完成形）。
 *
 *   ［下］板の下から玉を弾き上げる
 *     ↓ 蓋をしたレーンの中を、右の内壁に沿って真っ直ぐ上る
 *     ↓ レーンの上端で蓋が切れ、曲げ木アーチの入口になる
 *   ［上］アーチに沿って盤の上を回り、左へ振り出されて釘の場へ落ちる
 *
 * 玉はレーンの中でしか見えない瞬間がない（蓋の下は見えない）ので、
 * 「下から弾かれて、上から出てくる」という見え方になる。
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
	/** レーンの下端（板の手前）。玉はここから弾かれる。 */
	z0: number;
	/** レーンの上端。ここで蓋が切れ、アーチの入口になる。 */
	z1: number;
	thickness: number;
	height: number;
	/** 玉を弾き上げる位置（玉の中心）。 */
	startZ: number;
	/** 蓋の上面（板の面から測った高さ）。玉はこの下を通る。 */
	coverY: number;
	/** 蓋の厚み。 */
	coverThickness: number;
	/** 蓋の手前の端（板の手前の縁の少し上）。 */
	coverZ0: number;
	/** 蓋が仕切りの上から盤面側へ張り出す量（仕切りの板厚ぶん）。 */
	coverOverhang: number;
};

export type ArchLayout = {
	arch: ArchSpec;
	lane: LaneSpec;
};

const DEG = Math.PI / 180;

export function archLayout(
	board: Pick<StageDefinition['board'], 'innerHalfX' | 'backZ' | 'frontZ'>
): ArchLayout {
	const { innerHalfX, backZ, frontZ } = board;
	const reach = innerHalfX;

	// **端から端までの半円**（a = 0 → π）。右の内壁に接して始まり、左の内壁に
	// 着いて終わる。
	//
	// 螺旋は角度とともに半径が縮む。素直に `r = 半幅` で置くと左端が
	// 内壁より `tighten × π` だけ内側で終わり、アーチが途中で切れて見える
	// （実測: 0.157 の隙間。ユーザー指摘）。半径を
	//
	//   r0 = 半幅 + tighten × a1 / 2
	//
	// と少し大きく取ると、**a = 0 でちょうど右の内壁**（接線はレーンと
	// 平行）、**a = π でちょうど左の内壁**になり、両端が壁にピッタリ着く。
	// 半径が半幅より大きいぶん、アーチの頂点は奥の枠の裏に少し潜るが、
	// 枠板に隠れるので見えない（`/lab/corinth` と同じ手）。
	const a0 = 0;
	const a1 = Math.PI;
	const tighten = 0.05;
	const r0 = reach + (tighten * (a1 - a0)) / 2;
	const r1 = r0 - tighten * (a1 - a0);
	const cx = reach - r0;
	const apexRadius = r0 - tighten * (Math.PI / 2 - a0);
	// アーチの頂点と奥の枠板のあいだに、玉 1 個ぶんの余白を空ける。
	//
	// ここを詰めると（以前は 0.06）、頂点を走る玉が奥の枠板に当たって
	// 弾かれ、アーチを回りきれない（実測: 頂点付近で 3.2 m/s が 2.1 m/s に
	// 落ちて盤面へ落ちた）。玉の直径 0.16 に木の厚み 0.055 を足した余白を取る。
	const APEX_CLEARANCE = 0.34;
	const cz = backZ + APEX_CLEARANCE + apexRadius;

	// 玉の中心線はアーチの円に**接する**位置に置く。
	//
	// これが「レーンを上がった玉がアーチに乗る／弾かれる」を分ける 1 本の
	// 数字（`/lab/corinth` の `LANE_X = ARCH.cx + ARCH.radius - MARBLE_RADIUS`
	// と同じ式）。円の半径は a=0 のときの値なので、螺旋のぶんを引く。
	const centreX = cx + r0 - BALL_RADIUS;
	// 仕切り（レーンと釘の場を分ける木）。玉が当たる面を centreX から
	// 内側へ `LANE_HALF_WIDTH` だけ離して置く。
	//
	// レーンの内法は仕切りから右の枠板の内面まで。ここを玉 2 個ぶん
	// （0.39）に取ると、横から見たときに「右に太い箱が付いている」ように
	// 見えた（ユーザー指摘）。玉の直径 0.16 に対して左右 0.05 ずつの
	// 余白だけ残した **0.26** まで詰めると、見た目が細身になり、玉は
	// 右の枠板に沿って真っ直ぐ上がる。
	const LANE_INSET = 0.18;
	const wallX = centreX - LANE_INSET;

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
			// 仕切りと蓋は板の手前の縁の先まで伸ばし、玉がレーンから
			// 横へ逃げないようにする（ポケットの桶はこの右端で止める）。
			z0: frontZ + 0.16,
			// 蓋と仕切りは**アーチの入口まで**。アーチは a≈0.64 で
			// x = wallX を横切るので、そこでレーンが開く。
			z1: cz + 0.02,
			thickness: 0.09,
			height: 0.3,
			// 玉を弾き上げる位置。板の手前の縁から少し内側。
			startZ: frontZ - 0.4,
			// 蓋は仕切りの上端に載せる（玉の天面 0.16 よりずっと上）。
			// 仕切りと蓋が同じ高さで揃うと、横から見て「板 1 枚で
			// 蓋をした細い箱」に読める。
			// 蓋の上面が枠板の上端（板から 0.34）と揃う高さ。
			coverY: 0.29,
			coverThickness: 0.05,
			// 蓋はレーンの下端から。手前の縁の桟と突き合わせて、
			// レーンを完全に閉じる（玉は下から入って上から出るだけ）。
			coverZ0: frontZ + 0.16,
			// 蓋は仕切りの板をちょうど覆うだけ張り出す（レーンを細く
			// したぶん、蓋も一緒に細くなる）。
			coverOverhang: 0.05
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
 * レーンの壁面（x = wallX）を、下端から `z` まで辿ったときの x。
 * 蓋と仕切りはまっすぐなので、`wallX` のまま。
 */
export function laneWallX(layout: ArchLayout): number {
	return layout.lane.wallX;
}

/**
 * 蓋の内側（盤面側）の縁。ここより右は蓋の下（見えないレーン）。
 * 盤面の釘はここより右に置かない。
 */
export function laneCoverEdge(layout: ArchLayout): number {
	return layout.lane.wallX - layout.lane.coverOverhang;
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
