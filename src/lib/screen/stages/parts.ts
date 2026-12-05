/**
 * ステージを組み立てるパーツ。
 *
 * ステージファイルは「穴をここに、釘をこの格子で、輪ゴムをこの 2 本に」と
 * 宣言するだけで、置けるかどうかの余白はここが面倒を見る。座標は板面座標
 * （x は幅、z は板を下る向き、1 単位 = 100 mm）。
 */
import type { ArchLayout } from '../stage/arch';
import {
	DEFAULT_RING_DAMPING,
	DEFAULT_RING_RADIUS,
	DEFAULT_RING_STRING_LENGTH,
	DEFAULT_RING_THICKNESS,
	hangingRingLayout
} from '../stage/hanging-ring';
import {
	BALL_DIAMETER,
	BALL_RADIUS,
	NAIL_RADIUS,
	type BumperSpec,
	type GuideSpec,
	type HangingRingMaterial,
	type HangingRingSpec,
	type HoleSpec,
	type NailSpec,
	type PocketSpec,
	type ShishiSpec,
	type StageDefinition,
	type Vec2
} from './types';

export { BALL_DIAMETER };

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

/**
 * 吊りリングの支点釘と振り子可動域に釘を置かないための領域。
 *
 * 支点釘の周囲に加え、左右 `maxSwingRad` まで振れたときの両端・途中の弧・
 * 糸が緩んで内側へ寄る範囲までを連続して覆う。長い糸でも先端の線分間や
 * 静止中心に隙間が生じないよう、振り子長に応じた偶数分割と弧の膨らみ補正を入れる。
 */
export function hangingRingZone(ring: HangingRingSpec, maxSwingRad = Math.PI * 0.42): Zone[] {
	const layout = hangingRingLayout(ring);
	const anchor = { x: ring.x, z: ring.z };
	const clampedSwing = Math.min(Math.PI, Math.max(0, maxSwingRad));
	const ringClear = layout.outerRadius + NAIL_RADIUS + BALL_RADIUS;
	const zones: Zone[] = [circleZone(anchor.x, anchor.z, NAIL_RADIUS + BALL_DIAMETER)];

	if (clampedSwing < 1e-6) {
		zones.push(segmentZone(anchor, layout.restCenter, ringClear));
		return zones;
	}

	// 振り子長に対して隣接線分間の最大隙間が ringClear より十分小さくなる角度刻みを決める。
	const maxChordHalf = Math.min(0.95, (ringClear * 0.45) / Math.max(1e-4, layout.pendulumLength));
	const maxStep = Math.min(0.14, 2 * Math.asin(maxChordHalf));
	let steps = Math.max(8, Math.ceil((clampedSwing * 2) / Math.max(1e-3, maxStep)));
	// 偶数分割にして真下（angle = 0、静止リング中心）を必ずサンプルに含める。
	if (steps % 2 === 1) steps += 1;

	const stepAngle = (clampedSwing * 2) / steps;
	// 弦と円弧の最大差（矢高）を足して、扇形外周の膨らみまで確実に覆う。
	const sagitta = layout.pendulumLength * (1 - Math.cos(stepAngle / 2));
	const arcClear = ringClear + sagitta;

	let prevEnd: Vec2 | null = null;
	for (let i = 0; i <= steps; i++) {
		const angle = -clampedSwing + i * stepAngle;
		const end = {
			x: anchor.x + Math.sin(angle) * layout.pendulumLength,
			z: anchor.z + Math.cos(angle) * layout.pendulumLength
		};
		zones.push(segmentZone(anchor, end, ringClear));
		if (prevEnd) {
			zones.push(segmentZone(prevEnd, end, arcClear));
		}
		prevEnd = end;
	}
	return zones;
}

export type HangingRingOptions = {
	id: string;
	x: number;
	z: number;
	/** リングの外半径（省略時は 0.21、外径 0.42 > 玉の直径 0.16）。 */
	radius?: number;
	/** リングの厚み（省略時は玉の直径 0.16）。 */
	thickness?: number;
	/** リングの輪の径方向太さ。 */
	bandWidth?: number;
	/** 釘からリング外縁の結び目までの糸の長さ（省略時は 0.28）。 */
	stringLength?: number;
	/** リングの質量（省略時は素材密度から自動算出）。 */
	mass?: number;
	/** 振り子の減衰係数（省略時は 0.55）。 */
	damping?: number;
	/** ビー玉との反発係数。 */
	restitution?: number;
	/** 素材プリセット（省略時は 'wood'）。 */
	material?: HangingRingMaterial;
	/** リングの色。 */
	tint?: string;
	/** 初期の振り子角（ラジアン）。 */
	initialAngle?: number;
};

/** 釘・糸・リングで構成された振り子障害物を作るビルダー。 */
export function hangingRing(options: HangingRingOptions): HangingRingSpec {
	return {
		id: options.id,
		x: options.x,
		z: options.z,
		radius: options.radius ?? DEFAULT_RING_RADIUS,
		thickness: options.thickness ?? DEFAULT_RING_THICKNESS,
		...(options.bandWidth !== undefined ? { bandWidth: options.bandWidth } : {}),
		stringLength: options.stringLength ?? DEFAULT_RING_STRING_LENGTH,
		...(options.mass !== undefined ? { mass: options.mass } : {}),
		damping: options.damping ?? DEFAULT_RING_DAMPING,
		...(options.restitution !== undefined ? { restitution: options.restitution } : {}),
		material: options.material ?? 'wood',
		...(options.tint !== undefined ? { tint: options.tint } : {}),
		...(options.initialAngle !== undefined ? { initialAngle: options.initialAngle } : {})
	};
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
			pocketSpan: stage.board.pocketSpan ?? {
				from: -stage.board.innerHalfX,
				to: stage.board.innerHalfX
			}
		},
		nails: stage.nails.map((nail, index) => ({ ...nail, id: nail.id ?? `nail-${index}` })),
		bumpers: stage.bumpers.map((bumper) => ({ ...bumper, points: bumper.points.map((p) => ({ ...p })) })),
		...(stage.hangingRings
			? {
					hangingRings: stage.hangingRings.map((ring) => {
						const layout = hangingRingLayout(ring);
						return {
							...ring,
							radius: layout.outerRadius,
							thickness: layout.thickness,
							bandWidth: layout.bandWidth,
							stringLength: layout.stringLength,
							damping: layout.damping,
							restitution: layout.restitution,
							material: layout.material,
							tint: layout.tint,
							initialAngle: layout.initialAngle
						};
					})
				}
			: {}),
		guides: stage.guides ?? [],
		shishi: stage.shishi ?? []
	};

	// ポケットの合計幅が「ポケットの列が占める幅」と食い違っていたら、
	// 幅を比例させて合わせる。右にレーンがある盤では板の幅より狭い。
	const total = normalized.pockets.reduce((sum, pocket) => sum + pocket.width, 0);
	const span = normalized.board.pocketSpan ?? {
		from: -normalized.board.innerHalfX,
		to: normalized.board.innerHalfX
	};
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
