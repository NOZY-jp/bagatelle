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

/**
 * 釘の配置。画面サイズに対する割合で決めるので、ウィンドウが変わっても並びは保たれる。
 */
export function createPegLayout(width: number, height: number): Vec2[] {
	const rows = 8;
	const cols = 9;

	const marginX = width * 0.08;
	const usableWidth = Math.max(width - marginX * 2, 1);
	const gapX = usableWidth / (cols - 1);

	const top = height * 0.22;
	const bottom = -height * 0.3;
	const gapY = (top - bottom) / (rows - 1);

	const pegs: Vec2[] = [];
	for (let row = 0; row < rows; row++) {
		const staggered = row % 2 === 1;
		const count = staggered ? cols - 1 : cols;
		const startX = staggered ? -usableWidth / 2 + gapX / 2 : -usableWidth / 2;

		for (let col = 0; col < count; col++) {
			pegs.push({ x: startX + col * gapX, y: top - row * gapY });
		}
	}

	return pegs;
}
