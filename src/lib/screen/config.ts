/**
 * 盤面の形状と物理の定数。
 *
 * 形状は Figma（Frame 1, 1920×1080）のベクターデータをそのまま写している。
 * 寸法はすべて図面座標（左上原点・y 下向き）で書き、実行時に
 * ワールド座標（原点は画面中央・y 上向き・1 単位 = 1 CSS ピクセル）へ変換する。
 */

export type Vec2 = { x: number; y: number };

/** Figma のフレームサイズ。 */
export const DESIGN_WIDTH = 1920;
export const DESIGN_HEIGHT = 1080;

/** 図面上の寸法。玉は Figma の釘の間隔から決める（Issue #30 の追加指示）。 */
export const BALL_RADIUS_DESIGN = 37.4;
export const PEG_RADIUS_DESIGN = 6;
export const WALL_THICKNESS_DESIGN = 16;

/** 台の傾き（度）。盤面は垂直ではなく、この角度だけ傾いた台として扱う。 */
export const TABLE_TILT_DEG = 30;

/**
 * 重力（図面座標での px/s²）。画面サイズに比例させる。
 * 傾いた台上の加速度は g·sin(傾き) なので、鉛直の 2600 に sin(傾き) を掛ける。
 */
export const GRAVITY_Y = -2600 * Math.sin((TABLE_TILT_DEG * Math.PI) / 180);

/** 物理の固定刻み。 */
export const FIXED_DT = 1 / 120;

/** 1 フレームで進める物理ステップの上限。0.2 秒ぶんまで追いつけるようにする。 */
export const MAX_SUBSTEPS = 24;

/** 1 フレームで受け付ける経過時間の上限（タブ復帰時の暴走を防ぐ）。 */
export const MAX_FRAME_DT = 0.2;

/** 同時に存在できる玉の上限。 */
export const MAX_BALLS = 300;

/**
 * 反発係数。Rapier は既定で 2 つの係数の平均を取るが、壁は Min で合成しているので
 * 玉と壁の実効値は min(0.2, 0) = 0 になる（跳ね返らず、沿って滑る）。
 */
export const RESTITUTION_BALL = 0.2;
export const RESTITUTION_WALL = 0;
export const RESTITUTION_PEG = 0.5;

/** 強さ 1 のときの初速（図面座標での px/s）。 */
export const LAUNCH_SPEED = 2600;

/** 発射角の上限（ラジアン）。0 = 真上、正で左向き。 */
export const MAX_LAUNCH_ANGLE = Math.PI / 2;

/**
 * 投球のぶれ幅。`randomness` 0..1 を掛けて使う。1 のとき角度は ±14°、強さは ±15%。
 * `/phone` のスライダーで 0 にすれば今までどおりの一定の投球になる。
 */
export const THROW_ANGLE_JITTER = (14 * Math.PI) / 180;
export const THROW_POWER_JITTER = 0.15;

export const MIN_LAUNCH_POWER = 0.05;

/**
 * 投球の強さと角度にぶれを加え、盤面の範囲に丸める。
 * randomness 0 なら引数をそのまま返す（乱数は呼ばない）。
 */
export function applyThrowSpread(
	power: number,
	angle: number,
	randomness: number,
	random: () => number = Math.random
): { power: number; angle: number } {
	const spread = Math.min(Math.max(Number.isFinite(randomness) ? randomness : 0, 0), 1);

	const jitterAngle = spread > 0 ? (random() * 2 - 1) * spread * THROW_ANGLE_JITTER : 0;
	const jitterPower = spread > 0 ? (random() * 2 - 1) * spread * THROW_POWER_JITTER : 0;

	return {
		angle: Math.min(Math.max(angle + jitterAngle, 0), MAX_LAUNCH_ANGLE),
		power: Math.min(Math.max(power + jitterPower, MIN_LAUNCH_POWER), 1)
	};
}

/** クリックで落とすときの横方向の初期速度の幅（px/s）。 */
export const SPAWN_SPREAD = 40;

/** 3 次ベジェ（図面座標）。 */
type Cubic = { from: Vec2; c1: Vec2; c2: Vec2; to: Vec2 };

/**
 * 外周のアーチ（Figma の Vector 1, 30:825）。線幅 16。
 * `M8 387 C8 8 667.522 8 968.458 8 C1269.39 8 2022 7.99985 2022 379` を
 * 2 本の 3 次ベジェとして持つ。
 * 右端 (2022, 379) は外側の壁（x=2022）の上端と接し、右の壁の上端 (1912, 379) との間が玉の入口になる。
 * 右の曲がりは (968.458, 8) から始まる長い 1 本で、終端の接線が鉛直になる。
 */
const ARCH: Cubic[] = [
	{ from: { x: 8, y: 387 }, c1: { x: 8, y: 8 }, c2: { x: 667.522, y: 8 }, to: { x: 968.458, y: 8 } },
	{ from: { x: 968.458, y: 8 }, c1: { x: 1269.39, y: 8 }, c2: { x: 2022, y: 8 }, to: { x: 2022, y: 379 } }
];

/** Figma の円（釘）。Group 1 (6:271) の 148 本をそのまま写す（重複は 1 つにまとめた）。 */
const PEGS_DESIGN: Vec2[] = [
	{ x: 181, y: 275 }, { x: 285.5, y: 275 }, { x: 390, y: 275 }, { x: 495.5, y: 275 }, { x: 600, y: 275 }, { x: 704.5, y: 275 }, { x: 809, y: 275 }, { x: 913.5, y: 275 }, { x: 1018, y: 275 }, { x: 1123, y: 275 }, { x: 1229, y: 275 }, { x: 1333.5, y: 275 }, { x: 1438, y: 275 }, { x: 1543, y: 275 }, { x: 1644, y: 275 }, { x: 1745, y: 275 },
	{ x: 129, y: 363 }, { x: 233.5, y: 363 }, { x: 338, y: 363 }, { x: 443.5, y: 363 }, { x: 548, y: 363 }, { x: 652.5, y: 363 }, { x: 757, y: 363 }, { x: 861.5, y: 363 }, { x: 966.5, y: 363 }, { x: 1071, y: 363 }, { x: 1175.5, y: 363 }, { x: 1281.5, y: 363 }, { x: 1386.5, y: 363 }, { x: 1491, y: 363 }, { x: 1595.5, y: 363 }, { x: 1697, y: 363 }, { x: 1798, y: 363 },
	{ x: 181, y: 456.5 }, { x: 285.5, y: 456.5 }, { x: 390, y: 456.5 }, { x: 495.5, y: 456.5 }, { x: 600, y: 456.5 }, { x: 704.5, y: 456.5 }, { x: 809, y: 456.5 }, { x: 913.5, y: 456.5 }, { x: 1018, y: 456.5 }, { x: 1123, y: 456.5 }, { x: 1229, y: 456.5 }, { x: 1333.5, y: 456.5 }, { x: 1438, y: 456.5 }, { x: 1543, y: 456.5 }, { x: 1644, y: 456.5 }, { x: 1745, y: 456.5 },
	{ x: 129, y: 550 }, { x: 233.5, y: 550 }, { x: 338, y: 550 }, { x: 443.5, y: 550 }, { x: 548, y: 550 }, { x: 652.5, y: 550 }, { x: 757, y: 550 }, { x: 861.5, y: 550 }, { x: 966.5, y: 550 }, { x: 1071, y: 550 }, { x: 1175.5, y: 550 }, { x: 1281.5, y: 550 }, { x: 1386.5, y: 550 }, { x: 1491, y: 550 }, { x: 1595.5, y: 550 }, { x: 1697, y: 550 }, { x: 1798, y: 550 },
	{ x: 181.5, y: 643.5 }, { x: 286, y: 643.5 }, { x: 391, y: 643.5 }, { x: 496, y: 643.5 }, { x: 600.5, y: 643.5 }, { x: 705, y: 643.5 }, { x: 810, y: 643.5 }, { x: 914.5, y: 643.5 }, { x: 1019, y: 643.5 }, { x: 1123.5, y: 643.5 }, { x: 1230, y: 643.5 }, { x: 1334.5, y: 643.5 }, { x: 1439, y: 643.5 }, { x: 1543.5, y: 643.5 }, { x: 1645, y: 643.5 }, { x: 1746, y: 643.5 },
	{ x: 129, y: 737 }, { x: 233.5, y: 737 }, { x: 338, y: 737 }, { x: 443.5, y: 737 }, { x: 548, y: 737 }, { x: 652.5, y: 737 }, { x: 757, y: 737 }, { x: 861.5, y: 737 }, { x: 966.5, y: 737 }, { x: 1071, y: 737 }, { x: 1175.5, y: 737 }, { x: 1281.5, y: 737 }, { x: 1386.5, y: 737 }, { x: 1491, y: 737 }, { x: 1595.5, y: 737 }, { x: 1697, y: 737 }, { x: 1798, y: 737 },
	{ x: 181, y: 830.5 }, { x: 285.5, y: 830.5 }, { x: 390, y: 830.5 }, { x: 495.5, y: 830.5 }, { x: 600, y: 830.5 }, { x: 704.5, y: 830.5 }, { x: 809, y: 830.5 }, { x: 913.5, y: 830.5 }, { x: 1018, y: 830.5 }, { x: 1123, y: 830.5 }, { x: 1229, y: 830.5 }, { x: 1333.5, y: 830.5 }, { x: 1438, y: 830.5 }, { x: 1543, y: 830.5 }, { x: 1644, y: 830.5 }, { x: 1745, y: 830.5 },
	{ x: 129, y: 924 }, { x: 233.5, y: 924 }, { x: 338, y: 924 }, { x: 443.5, y: 924 }, { x: 548, y: 924 }, { x: 652.5, y: 924 }, { x: 757, y: 924 }, { x: 861.5, y: 924 }, { x: 966.5, y: 924 }, { x: 1071, y: 924 }, { x: 1175.5, y: 924 }, { x: 1281.5, y: 924 }, { x: 1386.5, y: 924 }, { x: 1491, y: 924 }, { x: 1595.5, y: 924 }, { x: 1697, y: 924 }, { x: 1798, y: 924 },
	{ x: 181.5, y: 1017.5 }, { x: 286, y: 1017.5 }, { x: 391, y: 1017.5 }, { x: 496, y: 1017.5 }, { x: 600.5, y: 1017.5 }, { x: 705, y: 1017.5 }, { x: 810, y: 1017.5 }, { x: 914.5, y: 1017.5 }, { x: 1019, y: 1017.5 }, { x: 1123.5, y: 1017.5 }, { x: 1230, y: 1017.5 }, { x: 1334.5, y: 1017.5 }, { x: 1439, y: 1017.5 }, { x: 1543.5, y: 1017.5 }, { x: 1645, y: 1017.5 }, { x: 1746, y: 1017.5 },
];

/**
 * 直線の壁（図面座標、中心線）。
 * Figma の Line 1（x=0）、Line 3（x=1912）、Line 2（x=2022）。
 * 左の壁だけはアーチの左端 (8, 387) に合わせて x=8 に置く。Figma の Line 1 は x=0 だが、
 * そのままだと帯の内側の縁がアーチと 8px ずれて段差が見えるため。
 * 右の壁は 2 本あり、外側（x=2022）はアーチの右端 (2022,379) とつながって、
 * 玉が上昇する細い通路（x=1912..2022）を閉じる。内側の壁の上端 (379) より上が盤面の入口。
 * 床は無い。下へ落ちた玉は盤面の外へ抜け、画面側の範囲外回収（bounce なし）で消える。
 */
const WALLS_DESIGN: [Vec2, Vec2][] = [
	[{ x: 8, y: 387 }, { x: 8, y: 1080 }],
	[{ x: 1912, y: 379 }, { x: 1912, y: 1080 }],
	[{ x: 2022, y: 379 }, { x: 2022, y: 1080 }]
];

/**
 * 玉を置く点（図面座標）。内側の壁（x=1912）の内側の面に玉の左端が接する位置（1912 + 8 + 37.4 = 1957.4）。
 * 真上に打ち上げた玉が壁に沿って上り、アーチの下面に当たって右上の入口から盤面へ入る（Issue #30 の追加指示）。
 */
const TRACK_DESIGN: Vec2 = { x: 1957.4, y: 470 };

/** 打ち出す向き（ワールド座標、y 上向き）。真上（Issue #30 の追加指示）。 */
export const LAUNCH_DIRECTION = { x: 0, y: 1 };

/** 3 次ベジェを等間隔の点列にする。 */
function sampleCubics(cubics: Cubic[], stepsPerCurve = 12): Vec2[] {
	const points: Vec2[] = [{ ...cubics[0].from }];
	for (const { from, c1, c2, to } of cubics) {
		// Figma の中央の水平区間には継ぎ目を作らない。
		if (from.y === c1.y && from.y === c2.y && from.y === to.y &&
			from.x <= c1.x && c1.x <= c2.x && c2.x <= to.x) {
			points.push({ ...to });
			continue;
		}
		for (let i = 1; i <= stepsPerCurve; i++) {
			const t = i / stepsPerCurve;
			const u = 1 - t;
			points.push({
				x: u * u * u * from.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * to.x,
				y: u * u * u * from.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * to.y
			});
		}
	}
	return points;
}

/** 中心線を線幅のある帯にし、描画と衝突に同じ左右の輪郭を使う。 */
export function wallEdges(line: Vec2[], thickness: number): { left: Vec2[]; right: Vec2[] } {
	const half = thickness / 2;
	const normals: Vec2[] = [];
	for (let i = 1; i < line.length; i++) {
		const dx = line[i].x - line[i - 1].x;
		const dy = line[i].y - line[i - 1].y;
		const length = Math.hypot(dx, dy);
		normals.push({ x: -dy / length, y: dx / length });
	}

	const left: Vec2[] = [];
	const right: Vec2[] = [];
	for (let i = 0; i < line.length; i++) {
		const prev = normals[Math.max(0, i - 1)];
		const next = normals[Math.min(i, normals.length - 1)];
		// 隣接する辺を半幅だけ平行移動した直線の交点。
		const miter = half / (1 + prev.x * next.x + prev.y * next.y);
		const dx = (prev.x + next.x) * miter;
		const dy = (prev.y + next.y) * miter;
		// 既存の角形の線端は、中心線の両端から半幅だけ伸びる。
		const cap = i === 0 ? -half : i === line.length - 1 ? half : 0;
		const x = line[i].x + next.y * cap;
		const y = line[i].y - next.x * cap;
		left.push({ x: x + dx, y: y + dy });
		right.push({ x: x - dx, y: y - dy });
	}
	return { left, right };
}

/** 画面サイズに合わせた盤面一式（ワールド座標）。 */
export type BoardLayout = {
	/** 図面座標 → ワールド座標の倍率。 */
	scale: number;
	ballRadius: number;
	pegRadius: number;
	wallThickness: number;
	gravityY: number;
	launchSpeed: number;
	pegs: Vec2[];
	/** 壁の中心線。描画も当たり判定もこの線を基準にする。 */
	walls: Vec2[][];
	track: { start: Vec2 };
};

/**
 * 画面サイズに合わせて盤面を作る。図面全体が入るように縮尺を決める（はみ出さない）。
 */
export function createBoardLayout(width: number, height: number): BoardLayout {
	const scale = Math.min(
		Math.max(width, 1) / DESIGN_WIDTH,
		Math.max(height, 1) / DESIGN_HEIGHT
	);

	const toWorld = (point: Vec2): Vec2 => ({
		x: (point.x - DESIGN_WIDTH / 2) * scale,
		y: (DESIGN_HEIGHT / 2 - point.y) * scale
	});

	return {
		scale,
		ballRadius: BALL_RADIUS_DESIGN * scale,
		pegRadius: PEG_RADIUS_DESIGN * scale,
		wallThickness: WALL_THICKNESS_DESIGN * scale,
		gravityY: GRAVITY_Y * scale,
		launchSpeed: LAUNCH_SPEED * scale,
		pegs: PEGS_DESIGN.map(toWorld),
		walls: [
			...WALLS_DESIGN.map(([from, to]) => [toWorld(from), toWorld(to)]),
			sampleCubics(ARCH, 48).map(toWorld)
		],
		track: { start: toWorld(TRACK_DESIGN) }
	};
}
