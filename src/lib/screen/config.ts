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

/** 図面上の寸法。 */
export const BALL_RADIUS_DESIGN = 30;
export const PEG_RADIUS_DESIGN = 9;
export const WALL_THICKNESS_DESIGN = 16;

/** 重力（図面座標での px/s²）。画面サイズに比例させる。 */
export const GRAVITY_Y = -2600;

/** 物理の固定刻み。 */
export const FIXED_DT = 1 / 120;

/** 1 フレームで進める物理ステップの上限。0.2 秒ぶんまで追いつけるようにする。 */
export const MAX_SUBSTEPS = 24;

/** 1 フレームで受け付ける経過時間の上限（タブ復帰時の暴走を防ぐ）。 */
export const MAX_FRAME_DT = 0.2;

/** 同時に存在できる玉の上限。 */
export const MAX_BALLS = 300;

/**
 * 反発係数。Rapier の合成規則は平均なので、玉と壁の実効値は
 * (RESTITUTION_BALL + RESTITUTION_WALL) / 2 = 0.3 になる。
 */
export const RESTITUTION_BALL = 0.4;
export const RESTITUTION_WALL = 0.2;
export const RESTITUTION_PEG = 0.5;

/** 強さ 1 のときの初速（図面座標での px/s）。 */
export const LAUNCH_SPEED = 2600;

/** クリックで落とすときの横方向の初期速度の幅（px/s）。 */
export const SPAWN_SPREAD = 40;

/** 3 次ベジェ（図面座標）。 */
type Cubic = { from: Vec2; c1: Vec2; c2: Vec2; to: Vec2 };

/**
 * 天井のアーチ（Figma の Ellipse 2）。
 * 中央 x=1218 の頂点から右壁 x=1912 / y=604.5 へ下る。
 */
const RIGHT_CEILING: Cubic[] = [
	{ from: { x: 1218, y: 8 }, c1: { x: 1309.29, y: 8 }, c2: { x: 1399.66, y: 23.4843 }, to: { x: 1483.96, y: 53.5495 } },
	{ from: { x: 1483.96, y: 53.5495 }, c1: { x: 1568.25, y: 83.6147 }, c2: { x: 1644.77, y: 127.658 }, to: { x: 1709.17, y: 183.116 } },
	{ from: { x: 1709.17, y: 183.116 }, c1: { x: 1773.57, y: 238.572 }, c2: { x: 1824.58, y: 304.342 }, to: { x: 1859.35, y: 376.635 } },
	{ from: { x: 1859.35, y: 376.635 }, c1: { x: 1894.13, y: 448.923 }, c2: { x: 1912, y: 526.347 }, to: { x: 1912, y: 604.5 } }
];

/** 天井のアーチ（Figma の Ellipse 70）。中央 x=695 から左壁へ下る。 */
const LEFT_CEILING: Cubic[] = [
	{ from: { x: 695.001, y: 8 }, c1: { x: 603.711, y: 8 }, c2: { x: 513.336, y: 23.4843 }, to: { x: 429.045, y: 53.5495 } },
	{ from: { x: 429.045, y: 53.5495 }, c1: { x: 344.754, y: 83.6147 }, c2: { x: 268.235, y: 127.658 }, to: { x: 203.832, y: 183.116 } },
	{ from: { x: 203.832, y: 183.116 }, c1: { x: 139.431, y: 238.572 }, c2: { x: 88.4206, y: 304.342 }, to: { x: 53.646, y: 376.635 } },
	{ from: { x: 53.646, y: 376.635 }, c1: { x: 18.874, y: 448.923 }, c2: { x: 1, y: 526.347 }, to: { x: 1, y: 604.5 } }
];

/**
 * 右の内側ガイド（Figma の Ellipse 4）。
 * 天井から縦レールの上端 (1778, 605) へつながり、玉が発射レーンへ戻るのを防ぐ。
 */
const INNER_GUIDE: Cubic[] = [
	{ from: { x: 1712.77, y: 395.455 }, c1: { x: 1755.55, y: 459.261 }, c2: { x: 1778, y: 531.527 }, to: { x: 1778, y: 605 } }
];

/** Figma の円（釘）。重複していた円は 1 つにまとめてある。 */
const PEGS_DESIGN: Vec2[] = [
	{ x: 348, y: 319 }, { x: 499, y: 319 }, { x: 650, y: 319 }, { x: 802, y: 319 },
	{ x: 953, y: 319 }, { x: 1104, y: 319 }, { x: 1255, y: 319 }, { x: 1406, y: 319 },
	{ x: 1557, y: 319 }, { x: 273, y: 446 }, { x: 424, y: 446 }, { x: 575, y: 446 },
	{ x: 727, y: 446 }, { x: 878, y: 446 }, { x: 1029, y: 446 }, { x: 1180, y: 446 },
	{ x: 1331, y: 446 }, { x: 1482, y: 446 }, { x: 197, y: 581 }, { x: 348, y: 581 },
	{ x: 499, y: 581 }, { x: 650, y: 581 }, { x: 802, y: 581 }, { x: 953, y: 581 },
	{ x: 1104, y: 581 }, { x: 1255, y: 581 }, { x: 1406, y: 581 }, { x: 1557, y: 581 },
	{ x: 273, y: 716 }, { x: 424, y: 716 }, { x: 575, y: 716 }, { x: 727, y: 716 },
	{ x: 878, y: 716 }, { x: 1029, y: 716 }, { x: 1180, y: 716 }, { x: 1331, y: 716 },
	{ x: 1482, y: 716 }, { x: 1633, y: 716 }, { x: 198, y: 851 }, { x: 349, y: 851 },
	{ x: 500, y: 851 }, { x: 651, y: 851 }, { x: 803, y: 851 }, { x: 954, y: 851 },
	{ x: 1105, y: 851 }, { x: 1256, y: 851 }, { x: 1407, y: 851 }, { x: 1558, y: 851 }
];

/** 直線の壁（図面座標、中心線）。外周 3 辺と、発射レーンを仕切る縦レール。 */
const WALLS_DESIGN: [Vec2, Vec2][] = [
	[{ x: 8, y: -8 }, { x: 8, y: 1088 }], // 左壁（Rectangle 3）
	[{ x: -8, y: 8 }, { x: 1928, y: 8 }], // 天井（Rectangle 2）
	[{ x: 1912, y: -8 }, { x: 1912, y: 1088 }], // 右壁（Rectangle 1）
	[{ x: 1778, y: 581 }, { x: 1778, y: 1088 }] // 縦レール（Rectangle 4）
];

/** 発射レーン。右壁 (1904) と縦レール (1786) の中央、盤面の下端。 */
const TRACK_DESIGN: Vec2 = { x: 1845, y: 1030 };

/** 3 次ベジェを等間隔の点列にする。 */
function sampleCubics(cubics: Cubic[], stepsPerCurve = 12): Vec2[] {
	const points: Vec2[] = [{ ...cubics[0].from }];
	for (const { from, c1, c2, to } of cubics) {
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
			sampleCubics(RIGHT_CEILING).map(toWorld),
			sampleCubics(LEFT_CEILING).map(toWorld),
			sampleCubics(INNER_GUIDE).map(toWorld)
		],
		track: { start: toWorld(TRACK_DESIGN) }
	};
}
