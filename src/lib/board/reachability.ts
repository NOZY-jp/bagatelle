/**
 * 到達性の検証。
 *
 * 盤面を小さなグリッドに分け、障害物を玉の半径ぶん膨らませた「玉の中心が通れる自由空間」を作り、
 * 発射レーンの放出口から flood fill する。到達できない穴と、閉じたポケット（孤立した自由空間）を返す。
 *
 * 描画に依存しない純関数。デバッグ表示にも同じ結果を使う（docs/game-design.md 4.5）。
 */
import {
	distancePointPolygonBoundary,
	distancePointSegment,
	pointInPolygon,
	polylineSegments
} from './geometry';
import type { Board, BoardElement, Vec2 } from './types';

export type ReachabilityOptions = {
	/** グリッドの一辺（設計座標 px）。8〜10 を想定。 */
	cellSize?: number;
	/** チューリップを開けた状態で検査するか。既定は閉（意図したバリア）。 */
	tulipOpen?: boolean;
};

export type UnreachablePocket = {
	id: string;
	at: Vec2;
	/** 到達を妨げていそうな近くの要素（ログ用）。 */
	nearbyBlockers: string[];
};

export type ReachabilityResult = {
	cellSize: number;
	cols: number;
	rows: number;
	/** 1 = 玉の中心が通れる。 */
	free: Uint8Array;
	/** 1 = 放出口から到達できる。 */
	reachable: Uint8Array;
	freeCells: number;
	reachableCells: number;
	enclosedCells: number;
	enclosedSample: Vec2 | null;
	unreachablePockets: UnreachablePocket[];
	ok: boolean;
};

const DEFAULT_CELL = 10;

function isSolidObstacle(element: BoardElement, tulipOpen: boolean): boolean {
	if (element.kind === 'pocket') return false;
	if (element.kind === 'tulip') return !tulipOpen;
	if (element.kind === 'tray') return false;
	return element.solid;
}

/** 要素が玉の中心の通行を妨げる半径（掃過域を含む）。 */
function obstacleRadius(element: BoardElement): number {
	if (element.shape.type !== 'circle') return 0;
	if (element.motion.type === 'rotate') return element.motion.sweepRadius;
	return element.shape.radius;
}

function insideLane(board: Board, point: Vec2): boolean {
	const { lane } = board.launch;
	return (
		point.x > lane.x &&
		point.x < lane.x + lane.width &&
		point.y > lane.y &&
		point.y < lane.y + lane.height
	);
}

/** その座標に玉の中心が置けるか。 */
export function isFreePoint(
	board: Board,
	point: Vec2,
	options: ReachabilityOptions = {}
): boolean {
	const { ballRadius, wallThickness } = board.dimensions;
	const tulipOpen = options.tulipOpen ?? false;

	if (!pointInPolygon(point, board.bounds)) return false;
	if (insideLane(board, point)) return false;
	if (
		distancePointPolygonBoundary(point, board.bounds) - wallThickness / 2 - ballRadius < 0.5
	) {
		return false;
	}

	for (const element of board.elements) {
		if (!isSolidObstacle(element, tulipOpen)) continue;

		if (element.shape.type === 'circle') {
			const radius = obstacleRadius(element) + ballRadius;
			if (Math.hypot(point.x - element.shape.center.x, point.y - element.shape.center.y) < radius) {
				return false;
			}
			continue;
		}

		if (element.shape.type === 'polygon') {
			// 受け皿の仕切りなど、面で塞ぐバリア。膨らませた形の外側だけが自由空間になる。
			if (pointInPolygon(point, element.shape.points)) return false;
			if (distancePointPolygonBoundary(point, element.shape.points) < ballRadius) return false;
			continue;
		}

		if (element.shape.type === 'segment' || element.shape.type === 'polyline') {
			const segments =
				element.shape.type === 'segment'
					? [[element.shape.from, element.shape.to] as [Vec2, Vec2]]
					: polylineSegments(element.shape.points);
			const thickness = element.shape.thickness / 2;
			for (const [a, b] of segments) {
				if (distancePointSegment(point, a, b) - thickness - ballRadius < 0.5) return false;
			}
		}
	}

	return true;
}

/**
 * 到達性を調べる。グリッドは盤面全体（設計座標 1920×1080）を覆う。
 */
export function checkReachability(
	board: Board,
	options: ReachabilityOptions = {}
): ReachabilityResult {
	const cellSize = options.cellSize ?? DEFAULT_CELL;
	const tulipOpen = options.tulipOpen ?? false;
	const cols = Math.ceil(board.dimensions.width / cellSize);
	const rows = Math.ceil(board.dimensions.height / cellSize);
	const free = new Uint8Array(cols * rows);
	const reachable = new Uint8Array(cols * rows);

	const cellCenter = (col: number, row: number): Vec2 => ({
		x: (col + 0.5) * cellSize,
		y: (row + 0.5) * cellSize
	});

	let freeCells = 0;
	for (let row = 0; row < rows; row++) {
		for (let col = 0; col < cols; col++) {
			if (isFreePoint(board, cellCenter(col, row), { cellSize, tulipOpen })) {
				free[row * cols + col] = 1;
				freeCells++;
			}
		}
	}

	const startCol = Math.floor(board.launch.point.x / cellSize);
	const startRow = Math.floor(board.launch.point.y / cellSize);
	const start = startRow * cols + startCol;
	const canStart = start >= 0 && start < free.length && free[start] === 1;

	let reachableCells = 0;
	if (canStart) {
		const queue = new Int32Array(free.length);
		let head = 0;
		let tail = 0;
		queue[tail++] = start;
		reachable[start] = 1;
		reachableCells++;
		while (head < tail) {
			const current = queue[head++];
			const col = current % cols;
			const row = (current - col) / cols;
			const neighbors = [
				col > 0 ? current - 1 : -1,
				col < cols - 1 ? current + 1 : -1,
				row > 0 ? current - cols : -1,
				row < rows - 1 ? current + cols : -1
			];
			for (const next of neighbors) {
				if (next < 0 || free[next] !== 1 || reachable[next] === 1) continue;
				reachable[next] = 1;
				reachableCells++;
				queue[tail++] = next;
			}
		}
	}

	let enclosedCells = 0;
	let enclosedSample: Vec2 | null = null;
	for (let index = 0; index < free.length; index++) {
		if (free[index] === 1 && reachable[index] === 0) {
			enclosedCells++;
			if (!enclosedSample) {
				const col = index % cols;
				const row = (index - col) / cols;
				enclosedSample = cellCenter(col, row);
			}
		}
	}

	const blockersNear = (point: Vec2, radius: number): string[] => {
		const names: string[] = [];
		for (const element of board.elements) {
			if (element.kind === 'tray') continue;
			if (element.shape.type === 'circle') {
				const d = Math.hypot(point.x - element.shape.center.x, point.y - element.shape.center.y);
				if (d < element.shape.radius + radius) names.push(element.id);
			}
		}
		return names;
	};

	const unreachablePockets: UnreachablePocket[] = [];
	for (const element of board.elements) {
		if (element.kind !== 'pocket' && element.kind !== 'tulip') continue;
		if (element.shape.type !== 'circle') continue;
		if (element.kind === 'tulip' && !tulipOpen) continue;

		const col = Math.floor(element.shape.center.x / cellSize);
		const row = Math.floor(element.shape.center.y / cellSize);
		const index = row * cols + col;
		const reached = free[index] === 1 && reachable[index] === 1;
		if (!reached) {
			unreachablePockets.push({
				id: element.id,
				at: { ...element.shape.center },
				nearbyBlockers: blockersNear(element.shape.center, board.dimensions.ballRadius + 160)
			});
		}
	}

	return {
		cellSize,
		cols,
		rows,
		free,
		reachable,
		freeCells,
		reachableCells,
		enclosedCells,
		enclosedSample,
		unreachablePockets,
		ok: canStart && enclosedCells === 0 && unreachablePockets.length === 0
	};
}

/** 指定した座標が到達可能か（テストと指標表示用）。 */
export function isPointReachable(
	result: ReachabilityResult,
	point: Vec2,
	cellSize = DEFAULT_CELL
): boolean {
	const col = Math.floor(point.x / cellSize);
	const row = Math.floor(point.y / cellSize);
	const index = row * result.cols + col;
	if (index < 0 || index >= result.free.length) return false;
	return result.free[index] === 1 && result.reachable[index] === 1;
}
