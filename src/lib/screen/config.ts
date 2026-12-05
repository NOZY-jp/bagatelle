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

/** 図面上の寸法（Issue #34 の中央分割と放物線天井）。 */
/** 中央の仕切り線。画面のちょうど中央（1920 / 2）。 */
export const DIVIDER_X_DESIGN = DESIGN_WIDTH / 2;

/** 左右の盤面の内側の端（内壁の中心線）。盤面は 8..1912 で、中央 960 で左右に分かれる。 */
export const PLAYFIELD_LEFT_DESIGN = 8;
export const PLAYFIELD_RIGHT_DESIGN = 1912;

/** 玉を入れる通路（内壁と外壁の間）の外側の壁の中心線。 */
export const OUTER_WALL_LEFT_DESIGN = -102;
export const OUTER_WALL_RIGHT_DESIGN = 2022;

/** 通路に玉を置く高さ。 */
export const TRACK_Y_DESIGN = 470;

/**
 * 盤面の内側の壁の上端。天井は通路の真上では低い（x=1957 で 335）ため、
 * 壁の上端が 379 のままだと玉が壁を越えられない（天井と壁の隙間が 65px で玉の直径 74.8 未満）。
 * 玉が天井に当たってから盤面へ入れる高さまで下げる（x=1957 の天井 335 + 玉半径 37.4 + 壁の半厚 8 = 380.4 より
 * 45.4px 以上下なら越えられるので 440）。
 */
export const PLAYFIELD_TOP_Y_DESIGN = 440;

/**
 * 天井の放物線。フィールドごとに 1 本ずつ、左右は鏡像（Issue #34）。
 * 頂点は各フィールドの中央（左 429, 右 1491）で y=8、両端は外壁側と仕切り側で y=379。
 * `y = 8 + a (x - apex)^2`, `a = (379 - 8) / 531^2`。
 * 2 本は仕切りの上端 (960, 379) で合わさり、中央は谷になる（天井は共有しない）。
 */
export const CEILING_APEX_Y_DESIGN = 8;
export const CEILING_END_Y_DESIGN = 379;
export const CEILING_APEXES_DESIGN: Record<BoardSide, number> = {
	left: (OUTER_WALL_LEFT_DESIGN + DIVIDER_X_DESIGN) / 2,
	right: (DIVIDER_X_DESIGN + OUTER_WALL_RIGHT_DESIGN) / 2
};
/** 頂点から端までの水平距離。 */
export const CEILING_HALF_SPAN_DESIGN = (DIVIDER_X_DESIGN - OUTER_WALL_LEFT_DESIGN) / 2;

/** 放物線の曲率（図面座標 1/px）。 */
export const CEILING_CURVATURE =
	(CEILING_END_Y_DESIGN - CEILING_APEX_Y_DESIGN) / CEILING_HALF_SPAN_DESIGN ** 2;

/**
 * 天井が表す玉の水平速度（図面座標 px/s）。
 * 放物線 `y = y0 + (g / (2u^2)) x^2` の曲率から `u = sqrt(g / (2a))`。
 * 天井は、現在の重力加速度 GRAVITY_Y の下でこの速さで水平に飛ぶ玉が描く軌道そのもの。
 */
export const CEILING_SPEED = Math.sqrt(Math.abs(GRAVITY_Y) / (2 * CEILING_CURVATURE));

/** 天井の放物線の y（図面座標）。side のフィールドの天井。 */
export function ceilingY(x: number, side: BoardSide): number {
	const apex = CEILING_APEXES_DESIGN[side];
	return CEILING_APEX_Y_DESIGN + CEILING_CURVATURE * (x - apex) ** 2;
}

/** 中央で天井を鉛直に落とす曲線の水平距離（図面座標）。2 本の天井が仕切りへ滑らかに合わさる。 */
export const CEILING_FILLET_DESIGN = 140;

/**
 * フィールド side の天井を点列にする（図面座標）。
 * 外壁側から仕切り側へ向かう。中央に近い CEILING_FILLET_DESIGN の区間だけ、放物線から
 * 鉛直へ滑らかに曲げる（仕切りの上端へ接線で入る）。それ以外は重力の放物線そのもの。
 */
function sampleCeiling(side: BoardSide, step = 16): Vec2[] {
	const outer = side === 'left' ? OUTER_WALL_LEFT_DESIGN : OUTER_WALL_RIGHT_DESIGN;
	const direction = side === 'left' ? 1 : -1;
	const joinX = DIVIDER_X_DESIGN - direction * CEILING_FILLET_DESIGN;
	const points: Vec2[] = [];

	// 放物線の区間
	for (let x = outer; direction > 0 ? x < joinX - 1e-9 : x > joinX + 1e-9; x += direction * step) {
		points.push({ x, y: ceilingY(x, side) });
	}
	const from = { x: joinX, y: ceilingY(joinX, side) };
	points.push(from);

	// フィレット（3 次ベジェ）: 始点は放物線の接線、終点は鉛直
	const slope = 2 * CEILING_CURVATURE * (joinX - CEILING_APEXES_DESIGN[side]);
	const length = Math.hypot(1, slope);
	const handle = 70;
	const c1 = {
		x: from.x + (direction * handle) / length,
		y: from.y + (direction * handle * slope) / length
	};
	const to = { x: DIVIDER_X_DESIGN, y: CEILING_END_Y_DESIGN };
	const c2 = { x: to.x, y: to.y - handle };

	const FILLET_STEPS = 12;
	for (let i = 1; i <= FILLET_STEPS; i++) {
		const t = i / FILLET_STEPS;
		const u = 1 - t;
		points.push({
			x: u * u * u * from.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * to.x,
			y: u * u * u * from.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * to.y
		});
	}
	return points;
}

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
 * 直線の壁（図面座標、中心線）。左右対称。
 * 盤面は 8..1912。その外側に玉を入れる通路（幅 110）があり、外壁が -102 と 2022。
 * 中央 x=960 の仕切りで盤面を左右に分ける。仕切りの上端は 2 本の天井が合わさる谷 (960, 379)。
 * 床は無い。下へ落ちた玉は盤面の外へ抜け、画面側の範囲外回収（bounce なし）で消える。
 */
const WALLS_DESIGN: [Vec2, Vec2][] = [
	[{ x: OUTER_WALL_LEFT_DESIGN, y: CEILING_END_Y_DESIGN }, { x: OUTER_WALL_LEFT_DESIGN, y: 1080 }],
	[{ x: PLAYFIELD_LEFT_DESIGN, y: PLAYFIELD_TOP_Y_DESIGN }, { x: PLAYFIELD_LEFT_DESIGN, y: 1080 }],
	[{ x: PLAYFIELD_RIGHT_DESIGN, y: PLAYFIELD_TOP_Y_DESIGN }, { x: PLAYFIELD_RIGHT_DESIGN, y: 1080 }],
	[{ x: OUTER_WALL_RIGHT_DESIGN, y: CEILING_END_Y_DESIGN }, { x: OUTER_WALL_RIGHT_DESIGN, y: 1080 }],
	[{ x: DIVIDER_X_DESIGN, y: CEILING_END_Y_DESIGN }, { x: DIVIDER_X_DESIGN, y: 1080 }]
];

/**
 * 玉を置く点（図面座標）。左右の通路の中央寄りで、内壁の内側の面に玉の端が接する位置。
 * 右は 1912 + 8 + 37.4 = 1957.4、左は中央 960 について対称（-37.4）。
 */
const TRACKS_DESIGN: Record<BoardSide, Vec2> = {
	right: { x: PLAYFIELD_RIGHT_DESIGN + WALL_THICKNESS_DESIGN / 2 + BALL_RADIUS_DESIGN, y: TRACK_Y_DESIGN },
	left: {
		x: 2 * DIVIDER_X_DESIGN - (PLAYFIELD_RIGHT_DESIGN + WALL_THICKNESS_DESIGN / 2 + BALL_RADIUS_DESIGN),
		y: TRACK_Y_DESIGN
	}
};

/** 打ち出す向き（ワールド座標、y 上向き）。真上（Issue #30 の追加指示）。 */
export const LAUNCH_DIRECTION = { x: 0, y: 1 };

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
		// 両端は丸い端（半幅の円）で閉じるので、平らな端の張り出しは作らない。
		left.push({ x: line[i].x + dx, y: line[i].y + dy });
		right.push({ x: line[i].x - dx, y: line[i].y - dy });
	}
	return { left, right };
}

/**
 * 玉の入口の通り道にある釘か（図面座標）。
 * 天井の放物線は入口で玉を内側へ強く押し返すため、外壁から 200px 以内の上 2 列の釘があると
 * 玉がその釘で跳ね返されて通路へ戻ってしまう。入口のクリアランスとして外す。
 */
function isEntryLane(peg: Vec2): boolean {
	const fromEdge = Math.min(
		Math.abs(peg.x - PLAYFIELD_LEFT_DESIGN),
		Math.abs(peg.x - PLAYFIELD_RIGHT_DESIGN)
	);
	return fromEdge < 200 && peg.y < 400;
}

/** 釘が天井の内側（盤面側）にあるか（図面座標）。天井より上に出る釘は盤面の外なので置かない。 */
function isInsideCeiling(peg: Vec2): boolean {
	const side: BoardSide = peg.x < DIVIDER_X_DESIGN ? 'left' : 'right';
	return peg.y - PEG_RADIUS_DESIGN > ceilingY(peg.x, side) + WALL_THICKNESS_DESIGN / 2;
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
	/** 左右それぞれの玉を置く点。 */
	tracks: Record<BoardSide, Vec2>;
};

/** 盤面の左右。 */
export type BoardSide = 'left' | 'right';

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
		pegs: PEGS_DESIGN.filter(
			(peg) =>
				Math.abs(peg.x - DIVIDER_X_DESIGN) > WALL_THICKNESS_DESIGN / 2 + PEG_RADIUS_DESIGN &&
				!isEntryLane(peg) &&
				isInsideCeiling(peg)
		).map(toWorld),
		walls: [
			...WALLS_DESIGN.map(([from, to]) => [toWorld(from), toWorld(to)]),
			sampleCeiling('left').map(toWorld),
			sampleCeiling('right').map(toWorld)
		],
		tracks: {
			left: toWorld(TRACKS_DESIGN.left),
			right: toWorld(TRACKS_DESIGN.right)
		}
	};
}
