/**
 * ステージを組み立てるパーツ。
 *
 * ステージファイルは「穴をここに、釘をこの格子で、輪ゴムをこの 2 本に」と
 * 宣言するだけで、置けるかどうかの余白はここが面倒を見る。座標は板面座標
 * （x は幅、z は板を下る向き、1 単位 = 100 mm）。
 */
import {
	BALL_RADIUS,
	NAIL_RADIUS,
	type BumperSpec,
	type GuideSpec,
	type HoleSpec,
	type NailSpec,
	type PocketSpec,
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
export function pocketRow(innerHalfX: number, payouts: number[]): PocketSpec[] {
	const width = (innerHalfX * 2) / payouts.length;
	return payouts.map((payout, index) => ({
		id: `pocket-${index + 1}`,
		payout,
		width
	}));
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
			pocketZ: stage.board.pocketZ ?? stage.board.frontZ
		},
		nails: stage.nails.map((nail, index) => ({ ...nail, id: nail.id ?? `nail-${index}` })),
		bumpers: stage.bumpers.map((bumper) => ({ ...bumper, points: bumper.points.map((p) => ({ ...p })) })),
		guides: stage.guides ?? []
	};

	// ポケットの合計幅が板の幅と食い違っていたら、幅を比例させて合わせる。
	const total = normalized.pockets.reduce((sum, pocket) => sum + pocket.width, 0);
	const target = normalized.board.innerHalfX * 2;
	if (total > 0 && Math.abs(total - target) > 1e-6) {
		normalized.pockets = normalized.pockets.map((pocket) => ({
			...pocket,
			width: (pocket.width / total) * target
		}));
	}

	return normalized;
}
