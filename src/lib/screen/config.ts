/**
 * スクリーン（`/screen`）の寸法と、設計座標 → ワールド座標の変換。
 *
 * 形状の正本は `src/lib/board/data.ts` の BOARD。ここには形状を書かない。
 * 設計座標は 1920×1080（左上原点・y 下向き）。物理（Rapier）は原点が画面中央・y 上向きの
 * ワールド座標で動かすので、その変換だけをここに集める。
 */
import { BOARD } from '../board/data';
import type { Board, Rect, Vec2 } from '../board/types';

export type { Vec2 };

/** 設計座標の画面サイズ（16:9）。 */
export const DESIGN_WIDTH = BOARD.dimensions.width;
export const DESIGN_HEIGHT = BOARD.dimensions.height;
export const DESIGN_ASPECT = DESIGN_WIDTH / DESIGN_HEIGHT;

export const BALL_RADIUS_DESIGN = BOARD.dimensions.ballRadius;
export const PEG_RADIUS_DESIGN = BOARD.dimensions.pegRadius;
export const WALL_THICKNESS_DESIGN = BOARD.dimensions.wallThickness;
export const TABLE_TILT_DEG = BOARD.dimensions.tableTiltDeg;

/** 重力（ワールド座標。y 上向きなので下向きは負）。 */
export const GRAVITY_Y = -BOARD.dimensions.gravity;

export const FIXED_DT = BOARD.dimensions.fixedDt;
export const MAX_SUBSTEPS = 24;
export const MAX_FRAME_DT = 0.2;
export const MAX_BALLS = 300;

/** 反発係数。玉と壁は Min 合成なので、実効値は壁の 0 になる。 */
export const RESTITUTION_BALL = 0.2;
export const RESTITUTION_WALL = 0;
export const RESTITUTION_PEG = 0.5;
/** 釘は磨かれた金属なので摩擦なし（玉が釘の頂点で静止するのを防ぐ）。 */
export const PEG_FRICTION = 0;

export const SPAWN_SPREAD = 40;

/** 投球のぶれ幅。`randomness` 0..1 を掛けて使う。 */
export const THROW_SPEED_JITTER = 0.05;
export const THROW_ANGLE_JITTER = (14 * Math.PI) / 180;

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
	const jitterPower = spread > 0 ? (random() * 2 - 1) * spread * THROW_SPEED_JITTER : 0;

	return {
		angle: angle + jitterAngle,
		power: Math.min(Math.max(power + jitterPower, 0.01), 1)
	};
}

/** 画面（ウィンドウ）の大きさ。 */
export type Viewport = { width: number; height: number };

/**
 * 16:9 固定ステージの実サイズ。`min(100vw, 100vh × 16/9)` と同じ計算。
 * CSS（`.stage`）と JS（この関数）で同じ式を使い、実サイズは ResizeObserver で受け取る。
 */
export function computeStageSize(viewport: Viewport): { width: number; height: number; scale: number } {
	const width = Math.max(viewport.width, 1);
	const height = Math.max(viewport.height, 1);

	const byWidth = { width, height: width / DESIGN_ASPECT };
	const byHeight = { width: height * DESIGN_ASPECT, height };
	const stage = byWidth.height <= height ? byWidth : byHeight;

	return { ...stage, scale: stage.width / DESIGN_WIDTH };
}

/** 設計座標 → ワールド座標（原点は画面中央、y 上向き、単位は設計 px）。 */
export function toWorld(point: Vec2): Vec2 {
	return { x: point.x - DESIGN_WIDTH / 2, y: DESIGN_HEIGHT / 2 - point.y };
}

/** ワールド座標 → 設計座標。 */
export function toDesign(point: Vec2): Vec2 {
	return { x: point.x + DESIGN_WIDTH / 2, y: DESIGN_HEIGHT / 2 - point.y };
}

/** 物理（Rapier）に渡す盤面。設計座標をワールド座標に直しただけ。 */
export type BoardLayout = {
	board: Board;
	/** 外周の内側の広さ（ワールド座標）。玉の削除に使う。 */
	width: number;
	height: number;
	ballRadius: number;
	pegRadius: number;
	wallThickness: number;
	gravityY: number;
	gravityX: number;
	/** 放出点（ワールド座標）。 */
	launchPoint: Vec2;
	launchVy: number;
	minSpeed: number;
	maxSpeed: number;
	lane: Rect;
	pegs: Vec2[];
	/** 壁の中心線（ワールド座標）。描画は BOARD から、物理はこの配列から作る。 */
	walls: Vec2[][];
};

/** BOARD から物理用のレイアウトを作る。 */
export function createBoardLayout(board: Board = BOARD): BoardLayout {
	const walls: Vec2[][] = [board.bounds.map(toWorld)];

	for (const element of board.elements) {
		if (element.kind !== 'wall' || !element.solid) continue;
		if (element.shape.type === 'segment') {
			walls.push([toWorld(element.shape.from), toWorld(element.shape.to)]);
		} else if (element.shape.type === 'polyline') {
			walls.push(element.shape.points.map(toWorld));
		}
	}

	return {
		board,
		width: board.dimensions.width,
		height: board.dimensions.height,
		ballRadius: board.dimensions.ballRadius,
		pegRadius: board.dimensions.pegRadius,
		wallThickness: board.dimensions.wallThickness,
		gravityY: GRAVITY_Y,
		gravityX: board.dimensions.gravityX,
		launchPoint: toWorld(board.launch.point),
		launchVy: -board.launch.vy,
		minSpeed: board.launch.minSpeed,
		maxSpeed: board.launch.maxSpeed,
		lane: {
			x: toWorld({ x: board.launch.lane.x, y: board.launch.lane.y }).x,
			y: toWorld({ x: board.launch.lane.x, y: board.launch.lane.y + board.launch.lane.height }).y,
			width: board.launch.lane.width,
			height: board.launch.lane.height
		},
		pegs: board.elements
			.filter((element) => element.kind === 'peg' && element.shape.type === 'circle')
			.map((element) => toWorld((element.shape as { center: Vec2 }).center)),
		walls
	};
}
