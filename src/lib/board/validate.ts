/**
 * 盤面の静的検証（描画にも物理にも依存しない純関数）。
 *
 * 規則は docs/game-design.md 4.4 の 1〜8。失敗したら要素 ID と座標を返す。
 * 可動域（風車の掃過円・チューリップの閉じた口）は、静的な障害物と同じ検査に含める。
 */
import { CLEARANCE } from './data';
import { findLaunchCorridorViolations, LIFT_TURN_RADIUS_MIN, createLiftPath } from './launchPath';
import {
	distancePointPolygonBoundary,
	distancePointSegment,
	pointInPolygon,
	polylineSegments,
	round2,
	shapeAnchor,
	shapeClearance
} from './geometry';
import { checkReachability } from './reachability';
import type { Board, BoardElement, CircleShape, Vec2 } from './types';

export type ValidationCode =
	| 'out-of-bounds'
	| 'wall-overlap'
	| 'peg-overlap'
	| 'peg-spacing'
	| 'peg-wall-clearance'
	| 'peg-pocket-clearance'
	| 'pocket-overlap'
	| 'pocket-clearance'
	| 'pocket-wall-clearance'
	| 'moving-part-clearance'
	| 'element-overlap'
	| 'lane-overlap'
	| 'launch-clearance'
	| 'launch-corridor'
	| 'lift-path'
	| 'unreachable-pocket'
	| 'enclosed-region';

export type ValidationIssue = {
	code: ValidationCode;
	message: string;
	/** 原因の要素 ID（1 つ以上）。 */
	ids: string[];
	/** 代表座標（設計座標）。 */
	at: Vec2;
	/** 実際の間隔と必要な間隔（px）。間隔の規則のときだけ入る。 */
	detail?: { gap: number; required: number };
};

export type ValidationResult = {
	ok: boolean;
	issues: ValidationIssue[];
};

const POCKET_KINDS = new Set(['pocket', 'tulip']);

function isPocket(element: BoardElement): boolean {
	return POCKET_KINDS.has(element.kind);
}

function circleShape(element: BoardElement): CircleShape | null {
	return element.shape.type === 'circle' ? element.shape : null;
}

/** 要素の円の半径。掃過域を持つ役物は掃過円の半径。 */
function obstacleRadius(element: BoardElement): number {
	const shape = circleShape(element);
	if (!shape) return 0;
	if (element.motion.type === 'rotate') return element.motion.sweepRadius;
	return shape.radius;
}

function anchor(element: BoardElement): Vec2 {
	return { x: round2(shapeAnchor(element.shape).x), y: round2(shapeAnchor(element.shape).y) };
}

function describeAt(point: Vec2): string {
	return `(${round2(point.x)}, ${round2(point.y)})`;
}

function issue(
	code: ValidationCode,
	ids: string[],
	at: Vec2,
	message: string,
	detail?: { gap: number; required: number }
): ValidationIssue {
	return { code, ids, at, message, detail };
}

function gapIssue(
	code: ValidationCode,
	required: number,
	gap: number,
	a: BoardElement,
	b: BoardElement,
	label: string
): ValidationIssue {
	return issue(
		code,
		[a.id, b.id],
		anchor(a),
		`${a.id} と ${b.id} の${label}が ${round2(gap)}px（必要 ${round2(required)}px）`,
		{ gap: round2(gap), required: round2(required) }
	);
}

/** 点から壁の内側の面までの距離（外周と、壁要素の両方を見る）。 */
function wallClearance(board: Board, point: Vec2, radius: number): number {
	const { wallThickness } = board.dimensions;
	let best = distancePointPolygonBoundary(point, board.bounds) - wallThickness / 2 - radius;

	for (const element of board.elements) {
		if (element.kind !== 'wall') continue;
		if (element.shape.type === 'polygon') {
			const distance = distancePointPolygonBoundary(point, element.shape.points);
			best = Math.min(best, pointInPolygon(point, element.shape.points) ? -radius : distance - radius);
			continue;
		}
		const segments =
			element.shape.type === 'segment'
				? [[element.shape.from, element.shape.to] as [Vec2, Vec2]]
				: element.shape.type === 'polyline'
					? polylineSegments(element.shape.points)
					: [];
		const thickness = element.shape.type === 'segment' || element.shape.type === 'polyline'
			? element.shape.thickness / 2
			: 0;
		for (const [a, b] of segments) {
			best = Math.min(best, distancePointSegment(point, a, b) - thickness - radius);
		}
	}

	return best;
}

/**
 * 意図したバリア（受け皿の仕切りなど）が穴の口を塞いでいないか。
 * 玉の中心が口の中心に置けること（玉半径以上離れていること）を要求する。
 */
function checkBarriers(board: Board): ValidationIssue[] {
	const issues: ValidationIssue[] = [];
	const { ballRadius } = board.dimensions;

	for (const element of board.elements) {
		if (element.kind !== 'wall' || !element.solid || element.shape.type !== 'polygon') continue;
		for (const pocket of board.elements) {
			if (pocket.kind !== 'pocket' && pocket.kind !== 'tulip') continue;
			if (pocket.shape.type !== 'circle') continue;
			const inside = pointInPolygon(pocket.shape.center, element.shape.points);
			const gap = inside
				? -pocket.shape.radius
				: distancePointPolygonBoundary(pocket.shape.center, element.shape.points);
			if (gap < ballRadius) {
				issues.push(
					issue(
						'pocket-wall-clearance',
						[pocket.id, element.id],
						anchor(pocket),
						`${pocket.id} の口が ${element.id} に塞がれている（口の中心まで ${round2(gap)}px、必要 ${ballRadius}px）`,
						{ gap: round2(gap), required: ballRadius }
					)
				);
			}
		}
	}

	return issues;
}

/** 点から矩形までの距離（矩形の中なら 0）。 */
function distancePointRect(point: Vec2, rect: { x: number; y: number; width: number; height: number }): number {
	const dx = Math.max(rect.x - point.x, 0, point.x - (rect.x + rect.width));
	const dy = Math.max(rect.y - point.y, 0, point.y - (rect.y + rect.height));
	return Math.hypot(dx, dy);
}

/** 盤外・壁との貫入・壁沿いの通り抜けを調べる。 */
function checkPlacement(board: Board, elements: BoardElement[]): ValidationIssue[] {
	const issues: ValidationIssue[] = [];
	const { wallThickness, pegRadius } = board.dimensions;

	for (const element of elements) {
		const shape = circleShape(element);
		if (!shape) {
			// 円でない要素（受け皿の折れ線）は、頂点が盤の内側にあることだけ見る。
			if (element.shape.type === 'polyline') {
				for (const point of element.shape.points) {
					if (!pointInPolygon(point, board.bounds)) {
						issues.push(
							issue(
								'out-of-bounds',
								[element.id],
								{ x: round2(point.x), y: round2(point.y) },
								`${element.id} が盤の外 ${describeAt(point)} にある`
							)
						);
						break;
					}
				}
			}
			continue;
		}

		if (!pointInPolygon(shape.center, board.bounds)) {
			issues.push(
				issue(
					'out-of-bounds',
					[element.id],
					anchor(element),
					`${element.id} が盤の外 ${describeAt(shape.center)} にある`
				)
			);
			continue;
		}

		const clearance = distancePointPolygonBoundary(shape.center, board.bounds) - wallThickness / 2 - shape.radius;
		if (clearance < 0) {
			issues.push(
				issue(
					'wall-overlap',
					[element.id],
					anchor(element),
					`${element.id} が外周の壁に ${round2(-clearance)}px 貫入している`
				)
			);
			continue;
		}

		const toWall = wallClearance(board, shape.center, shape.radius);

		if (element.kind === 'peg' && toWall < CLEARANCE.pegToWall) {
			issues.push(
				issue(
					'peg-wall-clearance',
					[element.id],
					anchor(element),
					`${element.id} と壁の間隔が ${round2(toWall)}px（必要 ${round2(CLEARANCE.pegToWall)}px）`,
					{ gap: round2(toWall), required: round2(CLEARANCE.pegToWall) }
				)
			);
		}

		// 底穴は受け皿の穴なので、底の壁に接するのを許す。
		const isTrayHole = element.kind === 'pocket' && element.pocketRole === 'bottom';
		if (!isTrayHole && (element.kind === 'pocket' || element.kind === 'tulip')) {
			if (toWall < CLEARANCE.pocketToWall) {
				issues.push(
					issue(
						'pocket-wall-clearance',
						[element.id],
						anchor(element),
						`${element.id} と壁の間隔が ${round2(toWall)}px（必要 ${round2(CLEARANCE.pocketToWall)}px）`
					)
				);
			}
		}

		// 発射レーンと重ならない。
		const toLane = distancePointRect(shape.center, board.launch.lane) - shape.radius;
		if (toLane < 0) {
			issues.push(
				issue(
					'lane-overlap',
					[element.id],
					anchor(element),
					`${element.id} が発射レーンに ${round2(-toLane)}px 重なっている`
				)
			);
		}
	}

	return issues;
}

/** 釘・穴・役物の相互の間隔と重なり。 */
function checkPairs(board: Board): ValidationIssue[] {
	const issues: ValidationIssue[] = [];
	const elements = board.elements.filter(
		(element) => element.kind === 'peg' || isPocket(element) || element.kind === 'windmill'
	);

	for (let i = 0; i < elements.length; i++) {
		for (let j = i + 1; j < elements.length; j++) {
			const a = elements[i];
			const b = elements[j];
			const ca = circleShape(a);
			const cb = circleShape(b);
			if (!ca || !cb) continue;

			// 掃過域を持つ役物は、掃過円で見る。
			const ra = obstacleRadius(a);
			const rb = obstacleRadius(b);
			const gap = Math.hypot(ca.center.x - cb.center.x, ca.center.y - cb.center.y) - ra - rb;

			const aPeg = a.kind === 'peg';
			const bPeg = b.kind === 'peg';
			const aPocket = isPocket(a);
			const bPocket = isPocket(b);
			const aMoving = a.kind === 'windmill' || a.kind === 'tulip';
			const bMoving = b.kind === 'windmill' || b.kind === 'tulip';

			if (aPeg && bPeg) {
				if (gap < 0) {
					issues.push(gapIssue('peg-overlap', CLEARANCE.pegToPeg, gap, a, b, '釘同士の間隔'));
				} else if (gap < CLEARANCE.pegToPeg) {
					issues.push(gapIssue('peg-spacing', CLEARANCE.pegToPeg, gap, a, b, '釘同士の間隔'));
				}
				continue;
			}

			if ((aPeg && bPocket) || (bPeg && aPocket)) {
				const peg = aPeg ? a : b;
				const pocket = aPeg ? b : a;
				// 閉じたチューリップは可動役物でもあるので、掃過域の規則も適用する。
				const required = pocket.kind === 'tulip' ? CLEARANCE.pegToMovingPart : CLEARANCE.pegToPocket;
				const pegGap = gap;
				if (pegGap < required) {
					issues.push(
						gapIssue('peg-pocket-clearance', required, pegGap, peg, pocket, '間隔（穴の入口を塞ぐ）')
					);
				}
				continue;
			}

			if ((aPeg && bMoving) || (bPeg && aMoving)) {
				const peg = aPeg ? a : b;
				const moving = aPeg ? b : a;
				if (gap < CLEARANCE.pegToMovingPart) {
					issues.push(
						gapIssue('moving-part-clearance', CLEARANCE.pegToMovingPart, gap, peg, moving, '間隔（可動域が釘に近い）')
					);
				}
				continue;
			}

			if (aPocket && bPocket) {
				const required =
					a.kind === 'tulip' || b.kind === 'tulip'
						? Math.max(CLEARANCE.pocketToPocket, CLEARANCE.pocketToMovingPart)
						: CLEARANCE.pocketToPocket;
				if (gap < 0) {
					issues.push(gapIssue('pocket-overlap', required, gap, a, b, '穴同士の間隔'));
				} else if (gap < required) {
					issues.push(gapIssue('pocket-clearance', required, gap, a, b, '穴同士の間隔'));
				}
				continue;
			}

			if ((aPocket && bMoving) || (bPocket && aMoving)) {
				const pocket = aPocket ? a : b;
				const moving = aPocket ? b : a;
				if (gap < CLEARANCE.pocketToMovingPart) {
					issues.push(
						gapIssue(
							'moving-part-clearance',
							CLEARANCE.pocketToMovingPart,
							gap,
							pocket,
							moving,
							'間隔（可動域が穴を塞ぐ）'
						)
					);
				}
				continue;
			}

			// 役物同士。
			if (gap < 0) {
				issues.push(gapIssue('element-overlap', 0, gap, a, b, '間隔'));
			}
		}
	}

	return issues;
}

/** 放出点のまわりに玉が置けるか。 */
function checkLaunchPoint(board: Board): ValidationIssue[] {
	const issues: ValidationIssue[] = [];
	const { ballRadius } = board.dimensions;
	const point = board.launch.point;

	const toWall = wallClearance(board, point, ballRadius);
	if (toWall < 0) {
		issues.push(
			issue('launch-clearance', ['launch'], { ...point }, `放出点が壁に ${round2(-toWall)}px 埋まっている`)
		);
	}

	for (const element of board.elements) {
		if (element.kind === 'tray') continue;
		// 釘は中心距離で launchToPeg（= 玉半径 + 釘半径 + 玉の直径）を空ける。
		// それ以外は表面間で玉の半径を空ける。
		const required = element.kind === 'peg' ? ballRadius * 2 : ballRadius;
		const gap =
			shapeClearance({ type: 'circle', center: point, radius: ballRadius }, element.shape);
		if (gap < required) {
			issues.push(
				gapIssue('launch-clearance', required, gap, {
					id: 'launch',
					kind: 'wall',
					shape: { type: 'circle', center: point, radius: ballRadius },
					motion: { type: 'static' },
					solid: false
				}, element, '放出点との間隔')
			);
		}
	}

	return issues;
}

/**
 * 発射の経路の検証（§5.2・§5.3）。
 *
 * - 放出点はレーンの内法の上端より上（リフトのシュートが仕切りを越えて出るため）。
 * - リフトの曲がり半径は 150px 以上。
 * - 放出点から最初の釘の列までの飛翔帯に釘を置かない。ここに釘があると、進入 x を測る前に
 *   玉が弾かれてパワーと落下位置の対応が崩れる（#13 で実際に壊れた）。
 */
function checkLaunchPath(board: Board): ValidationIssue[] {
	const issues: ValidationIssue[] = [];
	const lane = board.launch.lane;
	const release = board.launch.point;
	const laneTop = lane.y;

	if (release.y >= laneTop) {
		issues.push(
			issue(
				'lift-path',
				['launch'],
				{ ...release },
				`放出点 y=${round2(release.y)} がレーンの内法の上端 y=${round2(laneTop)} より下にある`
			)
		);
	}

	const path = createLiftPath(board);
	if (path.radius < LIFT_TURN_RADIUS_MIN) {
		issues.push(
			issue(
				'lift-path',
				['launch'],
				{ ...release },
				`リフトの曲がり半径 ${round2(path.radius)}px が ${LIFT_TURN_RADIUS_MIN}px 未満`
			)
		);
	}

	for (const violation of findLaunchCorridorViolations(board)) {
		issues.push(
			gapIssue(
				'launch-corridor',
				violation.required,
				violation.distance,
				{
					id: 'launch',
					kind: 'wall',
					shape: { type: 'circle', center: release, radius: board.dimensions.ballRadius },
					motion: { type: 'static' },
					solid: false
				},
				board.elements.find((element) => element.id === violation.pegId) ?? {
					id: violation.pegId,
					kind: 'peg',
					shape: { type: 'circle', center: violation.pegCenter, radius: board.dimensions.pegRadius },
					motion: { type: 'static' },
					solid: true
				},
				'放出点の飛翔帯と釘の間隔'
			)
		);
	}

	return issues;
}

/** 静的検証だけ（到達性を含まない）。 */
export function validateStatic(board: Board): ValidationIssue[] {
	return [
		...checkPlacement(board, board.elements),
		...checkPairs(board),
		...checkLaunchPoint(board),
		...checkLaunchPath(board),
		...checkBarriers(board)
	];
}

export type ValidateOptions = {
	/** 到達性も調べる。既定は true。 */
	reachability?: boolean;
	cellSize?: number;
};

/** 静的検証と到達性をまとめて調べる。 */
export function validateBoard(board: Board, options: ValidateOptions = {}): ValidationResult {
	const issues = validateStatic(board);

	if (options.reachability !== false) {
		const cellSize = options.cellSize ?? 10;

		// 閉じたチューリップは意図したバリア。開いた状態で全穴に届くことを確かめる。
		const open = checkReachability(board, { cellSize, tulipOpen: true });
		for (const pocket of open.unreachablePockets) {
			issues.push(
				issue(
					'unreachable-pocket',
					[pocket.id, ...pocket.nearbyBlockers],
					pocket.at,
					`${pocket.id} ${describeAt(pocket.at)} に到達できない（近くの要素: ${pocket.nearbyBlockers.join(', ') || 'なし'}）`
				)
			);
		}

		if (open.enclosedCells > 0) {
			issues.push(
				issue(
					'enclosed-region',
					['board'],
					open.enclosedSample ?? { x: 0, y: 0 },
					`到達できない自由空間が ${open.enclosedCells} セルある（例: ${describeAt(open.enclosedSample ?? { x: 0, y: 0 })}）`
				)
			);
		}

		// 風車の掃過域を含めても届くこと（開閉の有無で自由空間が変わらないことを確かめる）。
		const closed = checkReachability(board, { cellSize, tulipOpen: false });
		for (const pocket of closed.unreachablePockets) {
			issues.push(
				issue(
					'unreachable-pocket',
					[pocket.id, ...pocket.nearbyBlockers],
					pocket.at,
					`チューリップを閉じた状態で ${pocket.id} ${describeAt(pocket.at)} に到達できない`
				)
			);
		}
		if (closed.enclosedCells > 0) {
			issues.push(
				issue(
					'enclosed-region',
					['board'],
					closed.enclosedSample ?? { x: 0, y: 0 },
					`チューリップを閉じた状態で到達できない自由空間が ${closed.enclosedCells} セルある`
				)
			);
		}
	}

	return { ok: issues.length === 0, issues };
}

/** ログ用の 1 行表示。 */
export function formatIssue(validationIssue: ValidationIssue): string {
	return `[${validationIssue.code}] ${validationIssue.message} ids=${validationIssue.ids.join(',')}`;
}
