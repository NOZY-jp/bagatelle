/**
 * 検証器の結果をデバッグ表示用のデータにする（docs/game-design.md 4.5）。
 *
 * - 玉の半径ぶん膨らませた障害物
 * - 通れない隙間（表面間が玉の直径未満）
 * - 到達不能な自由空間（灰）
 * - 穴の口
 * - 釘の間隔
 * - 可動域（閉じたチューリップの屋根・風車の掃過円）
 *
 * 描画に依存しない純関数。画面はこの戻り値だけを見て重ねる。
 */
import {
	distancePointSegment,
	pointInPolygon,
	polylineSegments,
	round2
} from './geometry';
import { checkReachability } from './reachability';
import type { Board, BoardElement, Rect, Vec2 } from './types';

export type DebugObstacle = {
	id: string;
	kind: BoardElement['kind'];
	center: Vec2;
	radius: number;
	/** 玉の中心が入れない半径（radius + 玉半径）。 */
	inflatedRadius: number;
};

export type DebugGap = {
	a: string;
	b: string;
	at: Vec2;
	/** 表面間の距離（px）。 */
	gap: number;
};

export type DebugSpacing = {
	a: string;
	b: string;
	from: Vec2;
	to: Vec2;
	/** 表面間の距離（px）。 */
	gap: number;
};

export type DebugModel = {
	obstacles: DebugObstacle[];
	/** 玉が通れない隙間（表面間 < 玉の直径）。 */
	gaps: DebugGap[];
	/** 同じ列の隣り合う釘の間隔。 */
	spacing: DebugSpacing[];
	pockets: { id: string; center: Vec2; mouthRadius: number; payout: number }[];
	/** 可動域（閉じたチューリップの屋根、風車の掃過円）。 */
	moving: { id: string; center: Vec2; radius: number }[];
	grid: {
		cellSize: number;
		cols: number;
		rows: number;
		/** 1 = 玉の中心が置ける。 */
		free: Uint8Array;
		/** 1 = 自由空間だが放出口から届かない（灰で塗る）。 */
		unreachable: Uint8Array;
		freeCells: number;
		unreachableCells: number;
	};
	launch: { point: Vec2; lane: Rect };
	summary: {
		unreachablePockets: string[];
		enclosedCells: number;
		impassableGaps: number;
		ballRadius: number;
	};
};

function circleOf(element: BoardElement): { center: Vec2; radius: number } | null {
	if (element.shape.type !== 'circle') return null;
	if (element.motion.type === 'rotate') {
		return { center: { ...element.shape.center }, radius: element.motion.sweepRadius };
	}
	return { center: { ...element.shape.center }, radius: element.shape.radius };
}

/** 壁（外周と壁要素）の線分。 */
function wallSegments(board: Board): { id: string; a: Vec2; b: Vec2; half: number }[] {
	const { wallThickness } = board.dimensions;
	const segments: { id: string; a: Vec2; b: Vec2; half: number }[] = [];
	for (const [a, b] of polylineSegments(board.bounds, true)) {
		segments.push({ id: 'bounds', a, b, half: wallThickness / 2 });
	}
	for (const element of board.elements) {
		if (element.kind !== 'wall') continue;
		if (element.shape.type === 'segment') {
			segments.push({
				id: element.id,
				a: element.shape.from,
				b: element.shape.to,
				half: element.shape.thickness / 2
			});
		} else if (element.shape.type === 'polyline') {
			for (const [a, b] of polylineSegments(element.shape.points)) {
				segments.push({ id: element.id, a, b, half: element.shape.thickness / 2 });
			}
		} else if (element.shape.type === 'polygon') {
			for (const [a, b] of polylineSegments(element.shape.points, true)) {
				segments.push({ id: element.id, a, b, half: 0 });
			}
		}
	}
	return segments;
}

/** デバッグ表示のデータを作る。 */
export function buildDebugModel(board: Board, cellSize = 10): DebugModel {
	const { ballRadius, pegRadius } = board.dimensions;

	const obstacles: DebugObstacle[] = [];
	const pockets: DebugModel['pockets'] = [];
	const moving: DebugModel['moving'] = [];

	for (const element of board.elements) {
		const circle = circleOf(element);
		if (!circle) continue;

		if (element.kind === 'peg') {
			obstacles.push({
				id: element.id,
				kind: element.kind,
				center: circle.center,
				radius: circle.radius,
				inflatedRadius: circle.radius + ballRadius
			});
			continue;
		}

		if (element.kind === 'pocket' || element.kind === 'tulip') {
			pockets.push({
				id: element.id,
				center: circle.center,
				mouthRadius: circle.radius,
				payout: element.payout ?? 0
			});
		}

		if (element.kind === 'tulip') {
			// 閉じている間は口全体が屋根（可動域）。
			moving.push({ id: element.id, center: circle.center, radius: circle.radius });
		}
		if (element.motion.type === 'rotate') {
			moving.push({ id: element.id, center: circle.center, radius: element.motion.sweepRadius });
		}
	}

	// 通れない隙間: 釘同士・釘と壁。表面間が玉の直径（80px）未満なら玉は通れない。
	const gaps: DebugGap[] = [];
	const pegs = obstacles.filter((obstacle) => obstacle.kind === 'peg');
	for (let i = 0; i < pegs.length; i++) {
		for (let j = i + 1; j < pegs.length; j++) {
			const a = pegs[i];
			const b = pegs[j];
			const gap = Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y) - a.radius - b.radius;
			if (gap < ballRadius * 2) {
				gaps.push({
					a: a.id,
					b: b.id,
					at: { x: round2((a.center.x + b.center.x) / 2), y: round2((a.center.y + b.center.y) / 2) },
					gap: round2(gap)
				});
			}
		}
	}
	for (const peg of pegs) {
		for (const wall of wallSegments(board)) {
			const distance = distancePointSegment(peg.center, wall.a, wall.b);
			const gap = distance - wall.half - peg.radius;
			if (gap < ballRadius * 2) {
				gaps.push({
					a: peg.id,
					b: wall.id,
					at: { x: round2(peg.center.x), y: round2(peg.center.y) },
					gap: round2(gap)
				});
			}
		}
	}

	// 釘の間隔（同じ行の隣どうし）。
	const spacing: DebugSpacing[] = [];
	const rows = new Map<number, DebugObstacle[]>();
	for (const peg of pegs) {
		const key = Math.round(peg.center.y);
		const row = rows.get(key) ?? [];
		row.push(peg);
		rows.set(key, row);
	}
	for (const row of rows.values()) {
		row.sort((a, b) => a.center.x - b.center.x);
		for (let i = 1; i < row.length; i++) {
			const a = row[i - 1];
			const b = row[i];
			spacing.push({
				a: a.id,
				b: b.id,
				from: a.center,
				to: b.center,
				gap: round2(
					Math.hypot(b.center.x - a.center.x, b.center.y - a.center.y) - a.radius - b.radius
				)
			});
		}
	}

	// 到達性。チューリップは開いた状態で調べる（閉じた状態は意図したバリア）。
	const reach = checkReachability(board, { cellSize, tulipOpen: true });
	const unreachable = new Uint8Array(reach.free.length);
	let unreachableCells = 0;
	for (let index = 0; index < reach.free.length; index++) {
		if (reach.free[index] === 1 && reach.reachable[index] === 0) {
			unreachable[index] = 1;
			unreachableCells++;
		}
	}

	return {
		obstacles,
		gaps,
		spacing,
		pockets,
		moving,
		grid: {
			cellSize: reach.cellSize,
			cols: reach.cols,
			rows: reach.rows,
			free: reach.free,
			unreachable,
			freeCells: reach.freeCells,
			unreachableCells
		},
		launch: { point: { ...board.launch.point }, lane: { ...board.launch.lane } },
		summary: {
			unreachablePockets: reach.unreachablePockets.map((pocket) => pocket.id),
			enclosedCells: reach.enclosedCells,
			impassableGaps: gaps.length,
			ballRadius
		}
	};
}

/** その座標が自由空間か（デバッグ表示の確認用）。 */
export function debugFreeAt(model: DebugModel, point: Vec2): boolean {
	const col = Math.floor(point.x / model.grid.cellSize);
	const row = Math.floor(point.y / model.grid.cellSize);
	const index = row * model.grid.cols + col;
	return model.grid.free[index] === 1;
}

/** その座標が盤の内側か（テストと目視の補助）。 */
export function insideBoard(board: Board, point: Vec2): boolean {
	return pointInPolygon(point, board.bounds);
}
