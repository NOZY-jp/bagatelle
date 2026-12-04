/**
 * 盤面の寸法と物理の定数。
 * ワールド座標は 1 単位 = 1 CSS ピクセル、原点は画面中央、y は上向き。
 */

export type Vec2 = { x: number; y: number };

export const BALL_RADIUS = 30;
export const PEG_RADIUS = 12;

/** 重力（px/s²）。 */
export const GRAVITY_Y = -2600;

/** 物理の固定刻み。 */
export const FIXED_DT = 1 / 120;

/** 1 フレームで進める物理ステップの上限。0.2 秒ぶんまで追いつけるようにする。 */
export const MAX_SUBSTEPS = 24;

/** 1 フレームで受け付ける経過時間の上限（タブ復帰時の暴走を防ぐ）。 */
export const MAX_FRAME_DT = 0.2;

/** 同時に存在できる玉の上限。 */
export const MAX_BALLS = 300;

export const RESTITUTION_BALL = 0.45;
export const RESTITUTION_PEG = 0.6;

/** 出現時の横方向の初期速度の幅（px/s）。真下に落ち続けるのを避ける。 */
export const SPAWN_SPREAD = 40;

/** 釘の間隔は玉の大きさに対する比率で決める（玉が素通りしない密度にする）。 */
const PEG_GAP_X_RATIO = 4.2;
const PEG_GAP_Y_RATIO = 3.8;

/** 右端の釘を置かない発射レーンの幅。 */
export const LANE_WIDTH = 240;

/** 発射位置（画面右下からの内側の距離）。レーンの中に置く。 */
export const LAUNCH_INSET_X = LANE_WIDTH / 2;
export const LAUNCH_INSET_Y = 90;

/** 強さ 1 のときの初速（px/s）。 */
export const LAUNCH_SPEED = 2400;

/** 天井の円弧。側面側と中央の高さを画面の高さに対する比率で決める。 */
const CEILING_SIDE_RATIO = 0.1;
const CEILING_PEAK_RATIO = 0.42;
/** 弧が届く横幅の比率。 */
const CEILING_SPAN_RATIO = 0.96;

/** 天井の厚み。 */
export const WALL_THICKNESS = 12;

/** 発射レーンの左側の壁の x 座標。 */
export function laneWallX(width: number): number {
	return width / 2 - LANE_WIDTH;
}

/**
 * 釘の配置。玉の直径に対して十分に密な千鳥格子にする。
 * 右端の発射レーンには釘を置かない。
 */
export function createPegLayout(width: number, height: number): Vec2[] {
	const gapX = BALL_RADIUS * PEG_GAP_X_RATIO;
	const gapY = BALL_RADIUS * PEG_GAP_Y_RATIO;

	// 外周の余白を詰めて、端を狙って撃っても釘に当たるようにする
	const marginX = Math.max(BALL_RADIUS * 2.2, width * 0.03);
	const usableWidth = Math.max(laneWallX(width) - marginX, gapX);

	const top = height * 0.26;
	const bottom = -height * 0.32;

	const cols = Math.max(2, Math.floor(usableWidth / gapX) + 1);
	const rows = Math.max(3, Math.floor((top - bottom) / gapY) + 1);

	const stepX = usableWidth / (cols - 1);
	const stepY = (top - bottom) / (rows - 1);

	const pegs: Vec2[] = [];
	for (let row = 0; row < rows; row++) {
		const staggered = row % 2 === 1;
		const count = staggered ? cols - 1 : cols;
		const startX = staggered ? -usableWidth / 2 + stepX / 2 : -usableWidth / 2;

		for (let col = 0; col < count; col++) {
			const x = startX + col * stepX;
			if (x > laneWallX(width) - PEG_RADIUS * 2) continue;
			pegs.push({ x, y: top - row * stepY });
		}
	}

	return pegs;
}

/** 天井の円弧の点列（左から右）。当たり判定と描画の両方で使う。 */
export function createCeiling(width: number, height: number): Vec2[] {
	const half = (width * CEILING_SPAN_RATIO) / 2;
	const sideY = height * CEILING_SIDE_RATIO;
	const peakY = height * CEILING_PEAK_RATIO;
	const steps = 40;

	const points: Vec2[] = [];
	for (let i = 0; i <= steps; i++) {
		const x = -half + (2 * half * i) / steps;
		// 端で sideY、中央で peakY になるコサインの弧
		const t = (x / half) * (Math.PI / 2);
		points.push({ x, y: sideY + (peakY - sideY) * Math.cos(t) });
	}

	return points;
}

/** 円弧上の x における y（点列の線形補間）。 */
export function ceilingYAt(points: Vec2[], x: number): number {
	if (points.length === 0) return 0;
	if (x <= points[0].x) return points[0].y;

	for (let i = 0; i < points.length - 1; i++) {
		const from = points[i];
		const to = points[i + 1];
		if (x >= from.x && x <= to.x) {
			const span = to.x - from.x || 1;
			return from.y + (to.y - from.y) * ((x - from.x) / span);
		}
	}

	return points[points.length - 1].y;
}
