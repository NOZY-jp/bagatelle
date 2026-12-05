/**
 * ステージを組み立てるパーツ。
 *
 * ステージファイルは「穴をここに、釘をこの格子で、輪ゴムをこの 2 本に」と
 * 宣言するだけで、置けるかどうかの余白はここが面倒を見る。座標は板面座標
 * （x は幅、z は板を下る向き、1 単位 = 100 mm）。
 */
import type { ArchLayout } from '../stage/arch';
import { archClearance, archLayout, archOuterEdge } from '../stage/arch';
import {
	BALL_RADIUS,
	NAIL_RADIUS,
	type BumperSpec,
	type GuideSpec,
	type HoleSpec,
	type NailSpec,
	type PocketSpec,
	type ShishiSpec,
	type StageDefinition,
	type Vec2
} from './types';

/** 玉の直径。釘・穴・壁の間隔の基準。 */
export const BALL_DIAMETER = BALL_RADIUS * 2;

/**
 * 釘を置かない領域。
 *
 * `r` は「その点からこの距離までは釘を置かない」半径で、部品の寸法と
 * 玉の通り道を足した値を入れる。ビルダーはここからはみ出した格子点を落とす。
 */
export type Zone =
	| { kind: 'circle'; x: number; z: number; r: number }
	| { kind: 'segment'; a: Vec2; b: Vec2; r: number };

export function circleZone(x: number, z: number, r: number): Zone {
	return { kind: 'circle', x, z, r };
}

export function segmentZone(a: Vec2, b: Vec2, r: number): Zone {
	return { kind: 'segment', a, b, r };
}

/** 点と線分の距離。 */
export function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
	const ex = b.x - a.x;
	const ez = b.z - a.z;
	const lengthSq = ex * ex + ez * ez;
	if (lengthSq < 1e-12) return Math.hypot(p.x - a.x, p.z - a.z);
	let t = ((p.x - a.x) * ex + (p.z - a.z) * ez) / lengthSq;
	t = t < 0 ? 0 : t > 1 ? 1 : t;
	return Math.hypot(p.x - (a.x + ex * t), p.z - (a.z + ez * t));
}

export function zoneDistance(zone: Zone, x: number, z: number): number {
	if (zone.kind === 'circle') return Math.hypot(x - zone.x, z - zone.z) - zone.r;
	return distanceToSegment({ x, z }, zone.a, zone.b) - zone.r;
}

export function keepClear(x: number, z: number, zones: Zone[]): boolean {
	for (const zone of zones) {
		if (zoneDistance(zone, x, z) < 1e-9) return false;
	}
	return true;
}

/** 穴のまわりに釘を置かないための領域。 */
export function holeZone(hole: HoleSpec): Zone {
	return circleZone(hole.x, hole.z, hole.radius + NAIL_RADIUS + BALL_RADIUS);
}

/** ガイド木片のまわりに釘を置かないための領域。 */
export function guideZone(guide: GuideSpec): Zone {
	const thickness = guide.thickness ?? 0.06;
	return segmentZone(guide.from, guide.to, thickness / 2 + NAIL_RADIUS + BALL_DIAMETER);
}

/** 輪ゴムのまわりに釘を置かないための領域（輪ゴムが釘を貫かない）。 */
export function bumperZone(bumper: BumperSpec): Zone[] {
	const zones: Zone[] = [];
	const n = bumper.points.length;
	for (let i = 0; i < n; i++) {
		zones.push(segmentZone(bumper.points[i], bumper.points[(i + 1) % n], NAIL_RADIUS + BALL_DIAMETER));
	}
	return zones;
}

export type GridOptions = {
	/** 横の間隔。 */
	spacingX: number;
	/** 縦（板を下る向き）の間隔。 */
	spacingZ: number;
	/** 横の片側の本数（中心を含む）。 */
	columns: number;
	/** 縦の段数。 */
	rows: number;
	/** 一番奥の段の z。 */
	z0: number;
	/** 中心の x。 */
	x0?: number;
	/** 奇数段を半ピッチずらすか（千鳥）。 */
	stagger?: boolean;
	/** 置いてよいかの判定。ここで余白を落とす。 */
	keep?: (x: number, z: number) => boolean;
	idPrefix?: string;
};

/**
 * 千鳥の釘の格子。中心から左右対称に生やし、`keep` が false の点は捨てる。
 */
export function staggerGrid(options: GridOptions): NailSpec[] {
	const {
		spacingX,
		spacingZ,
		columns,
		rows,
		z0,
		x0 = 0,
		stagger = true,
		keep,
		idPrefix = 'nail'
	} = options;

	const nails: NailSpec[] = [];
	for (let row = 0; row < rows; row++) {
		const z = z0 + row * spacingZ;
		const shift = stagger && row % 2 === 1 ? spacingX * 0.5 : 0;
		for (let column = 0; column < columns; column++) {
			const offset = column * spacingX + shift;
			const points: number[] = offset < 1e-9 ? [x0] : [x0 + offset, x0 - offset];
			for (const x of points) {
				if (keep && !keep(x, z)) continue;
				nails.push({ x, z, id: `${idPrefix}-${row}-${column}${x < x0 ? 'l' : 'r'}` });
			}
		}
	}
	return nails;
}

/** 横一列の釘。 */
export function nailRow(options: {
	z: number;
	fromX: number;
	count: number;
	spacing: number;
	idPrefix: string;
}): NailSpec[] {
	const nails: NailSpec[] = [];
	for (let i = 0; i < options.count; i++) {
		nails.push({
			x: options.fromX + i * options.spacing,
			z: options.z,
			id: `${options.idPrefix}-${i}`
		});
	}
	return nails;
}

/**
 * 近すぎる釘を落とす。玉が通れない間隔（中心距離が玉の直径＋釘の直径未満）の
 * 釘は盤面として成立しないため、先に置いた釘を優先して後から来たものを捨てる。
 */
export function dedupeNails(nails: NailSpec[], minGap = 0.24): NailSpec[] {
	const kept: NailSpec[] = [];
	for (const nail of nails) {
		if (kept.every((other) => Math.hypot(other.x - nail.x, other.z - nail.z) >= minGap)) {
			kept.push(nail);
		}
	}
	return kept;
}

/** 2 点を結ぶ斜めの釘の列（両端を含む）。じょうごの壁や八の字の受け釘に使う。 */
export function diagonalRow(options: {
	idPrefix: string;
	from: Vec2;
	to: Vec2;
	count: number;
}): NailSpec[] {
	const { idPrefix, from, to, count } = options;
	const nails: NailSpec[] = [];
	for (let i = 0; i < count; i++) {
		const t = count === 1 ? 0 : i / (count - 1);
		nails.push({
			x: from.x + (to.x - from.x) * t,
			z: from.z + (to.z - from.z) * t,
			id: `${idPrefix}-${i}`
		});
	}
	return nails;
}

/** 鹿威しの羽根の色（パステルのプラスチック）。 */
export const SHISHI_TINTS = ['#f08fab', '#8cc9ec', '#9fdcb4', '#f3d383', '#bda8e8'] as const;

/**
 * 鹿威しを置く。逆 T 字の羽根と、回転を止める 2 本のストッパー釘を
 * セットで返す。
 *
 * 羽根は xz 平面（上から見た形）の逆 T 字。根元（`x`, `z`）の釘を
 * y 軸まわりの回転軸にして、−45°〜+45° で回る。ストッパー釘は横棒の
 * 端が ±45° で**実際に当たる**位置に置く（端の面と釘の表面が接する距離。
 * ここを離すと羽根は釘に当たらず、ジョイントのリミットまで回ってしまう）。
 *
 * 戻り値はそのまま `shishi: [part]` と `nails: [...nails]` に入れる。
 */
export function shishiOdoshi(options: {
	id: string;
	x: number;
	z: number;
	tint?: string;
	width?: number;
	stem?: number;
	height?: number;
	limitDeg?: number;
}): { shishi: ShishiSpec; nails: NailSpec[] } {
	const width = options.width ?? 0.6;
	const stem = options.stem ?? 0.32;
	const limitDeg = options.limitDeg ?? 45;
	const thickness = 0.05;
	// 高さは釘（0.2）と同じくらい。
	const height = options.height ?? 0.2;
	const half = width / 2;
	const limit = (limitDeg * Math.PI) / 180;
	// ストッパー釘は、羽根が ±45° に達したときの**横棒の先の角**が
	// ちょうど触れる位置に置く。端の面の中心で狙うと、角が先に当たって
	// 40° ほどで止まる（実測）。角の位置をそのまま使えば 45° で止まる。
	const cornerRadius = Math.hypot(half, thickness / 2);
	const outward = (cornerRadius + NAIL_RADIUS - 0.001) / cornerRadius;
	// 回転方向の**先の角**が ±limit で釘に当たる。角は横棒の端の角なので、
	// 端の中心で狙うと 5° ほど手前で止まる（実測）。
	const rot = (x: number, z: number, deg: number) => {
		const t = (deg * Math.PI) / 180;
		return { x: x * Math.cos(t) + z * Math.sin(t), z: -x * Math.sin(t) + z * Math.cos(t) };
	};
	const left = rot(-half, thickness / 2, limitDeg);
	const right = rot(half, thickness / 2, -limitDeg);
	return {
		shishi: {
			id: options.id,
			x: options.x,
			z: options.z,
			width,
			stem,
			thickness,
			height,
			limitDeg,
			tint: options.tint ?? SHISHI_TINTS[0]
		},
		nails: [
			// +45° で横棒の左下の角が当たる位置と、−45° で右下の角が当たる位置。
			{ x: options.x + left.x * outward, z: options.z + left.z * outward, id: `${options.id}-stop-left` },
			{ x: options.x + right.x * outward, z: options.z + right.z * outward, id: `${options.id}-stop-right` }
		]
	};
}

/** 穴の口を挟む 2 本の釘（ゲート）。 */
export function gatePair(options: {
	idPrefix: string;
	x: number;
	z: number;
	halfGap: number;
}): NailSpec[] {
	return [
		{ x: options.x - options.halfGap, z: options.z, id: `${options.idPrefix}-left` },
		{ x: options.x + options.halfGap, z: options.z, id: `${options.idPrefix}-right` }
	];
}

/** 2 本の釘に掛けた輪ゴムバンパー（平たいバー）。 */
export function bumper2(options: {
	id: string;
	label: string;
	tint: string;
	a: Vec2;
	b: Vec2;
}): BumperSpec {
	return { id: options.id, label: options.label, tint: options.tint, points: [options.a, options.b] };
}

/** 3 本の釘に掛けた輪ゴムバンパー（三角）。 */
export function bumper3(options: {
	id: string;
	label: string;
	tint: string;
	a: Vec2;
	b: Vec2;
	c: Vec2;
}): BumperSpec {
	return {
		id: options.id,
		label: options.label,
		tint: options.tint,
		points: [options.a, options.b, options.c]
	};
}

/**
 * 下部ポケットの列。板の内法の幅を等分し、`payouts` を左から順に割り当てる。
 * 数字のないポケットは 0（ハズレ）。
 */
export function pocketRow(
	innerHalfX: number,
	payouts: number[],
	span?: { from: number; to: number }
): PocketSpec[] {
	const from = span?.from ?? -innerHalfX;
	const to = span?.to ?? innerHalfX;
	const width = (to - from) / payouts.length;
	return payouts.map((payout, index) => ({
		id: `pocket-${index + 1}`,
		payout,
		width
	}));
}

/**
 * `/screen` の盤の寸法。全ステージ共通（右に発射レーンと曲げ木アーチ）。
 *
 * ステージごとにここを写すと、発射位置・レーン・アーチの計算が少しずつ
 * ずれて「アーチの外に釘」「レーンに穴」が生まれる。寸法はこの 1 か所だけに
 * 置き、ステージは `screenBoard()` を通して受け取る。値は `first-board` の
 * 完成形（`frontZ: 2.0`, `launch.x: 1.52`）に合わせてある。
 */
export const SCREEN_BOARD = {
	innerHalfX: 1.6,
	backZ: -2.5,
	frontZ: 2.0,
	wallThickness: 0.16,
	wallHeight: 0.34,
	slopeDeg: 16,
	launch: { x: 1.52, z: -2.28 },
	// アーチを上りきって左まで回るには、レーンを抜けた時点で 3.6 m/s 以上
	// 要る。`/lab/corinth` の実測値（3.6〜5.55）に合わせる。
	launchSpeed: { min: 2.6, max: 6.6 }
} as const;

/**
 * ステージの盤を共通寸法から作る。ポケットの範囲（レーンとの取り合い）も
 * ここで決めるので、ステージ側は `pocketSpan` を書かない。
 */
export function screenBoard(
	overrides: Partial<Omit<StageDefinition['board'], 'pocketSpan'>> = {}
): StageDefinition['board'] {
	const board = { ...SCREEN_BOARD, ...overrides };
	return { ...board, pocketSpan: lanePockets(board, archLayout(board)) };
}

/**
 * 右の発射レーンと曲げ木アーチに掛かる釘を落とす判定を作る。
 *
 * `#39` 以降、玉は右下のレーンを駆け上がり、上のアーチを回って左へ
 * 振り出される。盤の右上（レーンの中とアーチの通り道）に釘が 1 本でも
 * 立つと、玉はレーンの中で減速してアーチに上がれない（実測: 100% で
 * z = -0.79 までしか上がらず、そのままレーンの底で回収された）。
 * ステージ側の `keep`（穴・ゴムの余白）と併せて使う。
 *
 * `clearance` はアーチの木から玉の半径＋余白ぶん離す距離。
 */
export function archKeep(
	board: Pick<StageDefinition['board'], 'innerHalfX' | 'backZ' | 'frontZ'>,
	clearance = 0.25
): (x: number, z: number) => boolean {
	const layout = archLayout(board);
	const inLane = (x: number, z: number) =>
		x > layout.lane.wallX - 0.06 && z > layout.lane.z1 - 0.3;
	// レーンの仕切り壁は盤の手前まで続く。壁のすぐ左に釘を置くと、釘と壁の
	// 隙間が玉の直径より少しだけ広い「挟まり」の幅になり、玉がそこで止まる
	// （実測: 釘 1.085／壁 1.295 の 0.18 の隙間に停止）。壁沿いは空ける。
	const nearLane = (x: number) => x > layout.lane.wallX - 0.3;
	const outsideArch = (x: number, z: number) => {
		const edge = archOuterEdge(layout, x);
		if (edge === null) return true;
		return z < edge + 0.09;
	};
	return (x, z) =>
		!nearLane(x) && !inLane(x, z) && !outsideArch(x, z) && archClearance(layout, x, z) > clearance;
}

/**
 * ステージを確定する。省略した値を埋め、ポケットの幅を板の幅に合わせる。
 * ここで足りない値を補うので、ステージファイルは遊びの設計だけを書けばよい。
 */
export function defineStage(stage: StageDefinition): StageDefinition {
	const normalized: StageDefinition = {
		...stage,
		board: {
			...stage.board,
			slopeDeg: stage.board.slopeDeg ?? 16,
			pocketZ: stage.board.pocketZ ?? stage.board.frontZ,
			pocketSpan: stage.board.pocketSpan ?? lanePockets(stage.board, archLayout(stage.board))
		},
		nails: stage.nails.map((nail, index) => ({ ...nail, id: nail.id ?? `nail-${index}` })),
		bumpers: stage.bumpers.map((bumper) => ({ ...bumper, points: bumper.points.map((p) => ({ ...p })) })),
		guides: stage.guides ?? [],
		shishi: stage.shishi ?? []
	};

	// 右のレーンと曲げ木アーチに掛かる釘は落とす。玉の通り道なので、
	// ステージごとに `keep` を書き忘れてもここで揃う。
	const clearOfArch = archKeep(normalized.board);
	normalized.nails = normalized.nails.filter((nail) => clearOfArch(nail.x, nail.z));

	// ポケットの合計幅が「ポケットの列が占める幅」と食い違っていたら、
	// 幅を比例させて合わせる。右にレーンがある盤では板の幅より狭い。
	const total = normalized.pockets.reduce((sum, pocket) => sum + pocket.width, 0);
	const span =
		normalized.board.pocketSpan ?? lanePockets(normalized.board, archLayout(normalized.board));
	const target = span.to - span.from;
	if (total > 0 && Math.abs(total - target) > 1e-6) {
		normalized.pockets = normalized.pockets.map((pocket) => ({
			...pocket,
			width: (pocket.width / total) * target
		}));
	}

	return normalized;
}

/**
 * 右のレーンと下部ポケットの取り合いを、盤の寸法から 1 か所で決める。
 *
 * `/screen` の盤はどれも右に発射レーンを持つ（`stage/arch.ts`）。レーンの
 * 仕切りは玉 1 個ぶんの幅を空けて板の内側に立つので、ポケットの列は
 * その左で終わらせる。ここをステージごとに手で書くと、レーンを広げた
 * ときにポケットがレーンへ食い込む（実測: 玉がポケットではなくレーンへ
 * 落ちた）。寸法から決めれば、その食い違いが起きない。
 *
 * 戻り値はそのまま `board.pocketSpan` と `pocketRow()` に渡す。
 */
export function lanePockets(
	board: Pick<StageDefinition['board'], 'innerHalfX'>,
	arch: Pick<ArchLayout, 'lane'>
): { from: number; to: number } {
	return { from: -board.innerHalfX, to: arch.lane.wallX - 0.03 };
}
