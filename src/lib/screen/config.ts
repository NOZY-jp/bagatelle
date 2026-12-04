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

/** 壁の厚み（px）。 */
export const WALL_THICKNESS = 12;

/** 強さ 1 のときの初速（px/s）。 */
export const LAUNCH_SPEED = 2600;

/** 盤面のガイド。 */
export type Guide = {
	/** 黒い細線のカーブ（玉を跳ね返す壁）。 */
	curves: Vec2[][];
	/** 橙のレール（外周と発射位置の右側）。 */
	rails: Vec2[][];
	/** 玉の発射位置。 */
	track: { start: Vec2 };
};

const toWorld = (rx: number, ry: number, width: number, height: number): Vec2 => ({
	x: (rx - 0.5) * width,
	y: (0.5 - ry) * height
});

/** 2 次ベジェを点列にする。 */
function bezier(from: Vec2, control: Vec2, to: Vec2, steps = 32): Vec2[] {
	const points: Vec2[] = [];
	for (let i = 0; i <= steps; i++) {
		const t = i / steps;
		const u = 1 - t;
		points.push({
			x: u * u * from.x + 2 * u * t * control.x + t * t * to.x,
			y: u * u * from.y + 2 * u * t * control.y + t * t * to.y
		});
	}
	return points;
}

/**
 * 盤面のガイド形状。
 * 黒いカーブは (25%,14%) から (85%,53%) へ下り、終端で縦向きに急になる。
 * 玉は右下から打ち上げられ、カーブに当たって左へ流れ、釘の間へ落ちる。
 */
export function createGuides(width: number, height: number): Guide {
	const p = (rx: number, ry: number) => toWorld(rx, ry, width, height);

	const curve = bezier(p(0.25, 0.14), p(0.72, 0.18), p(0.85, 0.53));

	// 外周のレール: 上辺と、カーブの終端から下へ伸びる右辺
	const topRail = [p(-0.02, 0.1), p(0.85, 0.1)];
	const rightRail = [p(0.85, 0.1), p(0.85, 0.53), p(0.85, 1.02)];

	return {
		curves: [curve],
		rails: [topRail, rightRail],
		track: { start: p(0.8, 1.0) }
	};
}

/** 折れ線の x における y（線形補間）。 */
export function polylineYAt(points: Vec2[], x: number): number {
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

/**
 * 釘の配置。玉の直径に対して密な千鳥格子。
 * 黒いカーブより上と、右端の発射位置には置かない。
 */
export function createPegLayout(width: number, height: number): Vec2[] {
	const gapX = BALL_RADIUS * 3.4;
	const gapY = BALL_RADIUS * 3.0;

	const guides = createGuides(width, height);
	const curve = guides.curves[0];

	const marginX = Math.max(BALL_RADIUS * 2.2, width * 0.03);
	const leftLimit = -width / 2 + marginX;
	const rightLimit = toWorld(0.7, 0, width, height).x;

	const top = height * 0.38;
	const bottom = -height * 0.32;

	const cols = Math.max(2, Math.floor((rightLimit - leftLimit) / gapX) + 1);
	const rows = Math.max(3, Math.floor((top - bottom) / gapY) + 1);

	const stepX = cols > 1 ? (rightLimit - leftLimit) / (cols - 1) : 0;
	const stepY = (top - bottom) / (rows - 1);

	const pegs: Vec2[] = [];

	for (let row = 0; row < rows; row++) {
		const staggered = row % 2 === 1;
		const count = staggered ? cols - 1 : cols;
		const startX = staggered ? leftLimit + stepX / 2 : leftLimit;

		for (let col = 0; col < count; col++) {
			const x = startX + col * stepX;
			const y = top - row * stepY;

			// カーブの下側だけに置く
			if (x >= curve[0].x && x <= curve[curve.length - 1].x) {
				if (y > polylineYAt(curve, x) - BALL_RADIUS * 1.4) continue;
			}

			pegs.push({ x, y });
		}
	}

	return pegs;
}
