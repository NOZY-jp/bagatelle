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
import {
	bladeClosedTiltDeg,
	bladePassGap,
	bladePivot,
	tulipClosedBlades,
	tulipOpenBlades,
	tulipSpec,
	tulipSweptFans,
	TULIP_BLADE,
	TULIP_MIN_ROOF_TILT_DEG
} from './tulip';
import type { Board, BoardElement, CircleShape, Vec2 } from './types';
import { WINDMILL, windmillSpeedAllowed } from './windmill';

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
	| 'windmill'
	| 'tulip-blade'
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

/**
 * チューリップの羽根（#17）。可動役物の掃過域を、静的な障害物と同じ規則で登録する（§4.4 の 8）。
 *
 * 規則:
 * 1. 羽根の掃過域（2 枚の扇形）は、釘・他の穴・レーン・盤外から玉の半径ぶん離れている。
 *    羽根は玉を弾く役物なので、掃過域そのものが障害物になる。
 * 2. 掃過域は口（半径 70）のまわり（+8px）に収まる。閉じたチューリップを「半径 70 の円の
 *    障害物」として扱う到達性・静的検証のモデルと矛盾しない（#11 の前提を保つ）。
 * 3. 閉じた屋根は口の横幅いっぱいに架かり、傾きが 8° 以上ある（玉が屋根の上で止まらない）。
 * 4. 開いた羽根は軸より下に退き、玉の中心が入る捕捉円の上端を空ける。
 */
function checkTulipBlades(board: Board): ValidationIssue[] {
	const spec = tulipSpec(board);
	if (!spec) return [];

	const issues: ValidationIssue[] = [];
	const { center, radius } = spec;
	const { ballRadius } = board.dimensions;
	const pivot = bladePivot(center);

	/** 多角形（扇形）と点の表面間隔。点が内側なら負。 */
	const fanGap = (fan: Vec2[], point: Vec2, pointRadius: number): number => {
		if (pointInPolygon(point, fan)) return -pointRadius;
		return distancePointPolygonBoundary(point, fan) - pointRadius;
	};

	const fans = tulipSweptFans(center, radius);
	for (const [index, fan] of fans.entries()) {
		// 2. 口のまわりに収まる。
		for (const point of fan) {
			const distance = Math.hypot(point.x - center.x, point.y - center.y);
			if (distance > radius + TULIP_BLADE.envelopeAllowance + 1e-6) {
				issues.push(
					issue(
						'tulip-blade',
						[`tulip-blade-${index}`],
						{ x: round2(point.x), y: round2(point.y) },
						`羽根の掃過域が口の半径 ${radius}px + ${TULIP_BLADE.envelopeAllowance}px を越えている（中心から ${round2(distance)}px）`
					)
				);
				break;
			}
		}

		for (const element of board.elements) {
			if (element.shape.type !== 'circle') continue;
			if (element.kind !== 'peg' && element.kind !== 'pocket') continue;

			const required =
				element.kind === 'peg' ? CLEARANCE.pegToMovingPart : CLEARANCE.pocketToMovingPart;
			const gap = fanGap(fan, element.shape.center, element.shape.radius);
			if (gap < required) {
				issues.push(
					issue(
						'moving-part-clearance',
						[`tulip-blade-${index}`, element.id],
						{ x: round2(element.shape.center.x), y: round2(element.shape.center.y) },
						`チューリップの羽根の掃過域と ${element.id} の間隔が ${round2(gap)}px（必要 ${round2(required)}px）`,
						{ gap: round2(gap), required: round2(required) }
					)
				);
			}
		}

		// レーンと盤外。
		for (const point of fan) {
			const lane = board.launch.lane;
			if (
				point.x > lane.x &&
				point.x < lane.x + lane.width &&
				point.y > lane.y &&
				point.y < lane.y + lane.height
			) {
				issues.push(
					issue(
						'tulip-blade',
						[`tulip-blade-${index}`],
						{ x: round2(point.x), y: round2(point.y) },
						`チューリップの羽根の掃過域が発射レーンに掛かっている ${describeAt(point)}`
					)
				);
			}
			if (!pointInPolygon(point, board.bounds)) {
				issues.push(
					issue(
						'out-of-bounds',
						[`tulip-blade-${index}`],
						{ x: round2(point.x), y: round2(point.y) },
						`チューリップの羽根の掃過域が盤の外 ${describeAt(point)} にある`
					)
				);
			}
		}
	}

	// 3. 閉じた屋根の形。
	const closed = tulipClosedBlades(center, radius);
	const tilt = bladeClosedTiltDeg(radius);
	if (tilt < TULIP_MIN_ROOF_TILT_DEG) {
		issues.push(
			issue(
				'tulip-blade',
				['tulip-center'],
				{ x: round2(center.x), y: round2(center.y) },
				`閉じた屋根の傾きが ${round2(tilt)}°（必要 ${TULIP_MIN_ROOF_TILT_DEG}° 以上。玉が屋根の上で止まる）`
			)
		);
	}
	if (pivot.y >= center.y) {
		issues.push(
			issue(
				'tulip-blade',
				['tulip-center'],
				{ x: round2(pivot.x), y: round2(pivot.y) },
				`屋根の頂点 y=${round2(pivot.y)} が口の中心 y=${round2(center.y)} より下にある`
			)
		);
	}
	for (const [side, bar] of Object.entries(closed)) {
		const rim = { x: center.x + (side === 'right' ? radius : -radius), y: center.y };
		const miss = Math.hypot(bar.tip.x - rim.x, bar.tip.y - rim.y);
		if (miss > 1) {
			issues.push(
				issue(
					'tulip-blade',
					['tulip-center'],
					{ x: round2(bar.tip.x), y: round2(bar.tip.y) },
					`屋根の${side === 'right' ? '右' : '左'}の先端が口の縁から ${round2(miss)}px ずれている（玉が縁をすり抜ける）`
				)
			);
		}
	}
	// 口の縁の高さの線と屋根の差は玉の半径未満（すり抜けられない）。
	for (let x = center.x - radius; x <= center.x + radius; x += 2) {
		const point = { x, y: center.y };
		const nearest = Math.min(
			...Object.values(closed).map((bar) => {
				const segments: [Vec2, Vec2] = [bar.hinge, bar.tip];
				return distancePointSegment(point, segments[0], segments[1]);
			})
		);
		if (nearest > board.dimensions.ballRadius) {
			issues.push(
				issue(
					'tulip-blade',
					['tulip-center'],
					{ x: round2(x), y: round2(center.y) },
					`閉じた屋根と口の縁の高さの差が ${round2(nearest)}px（玉の半径 ${board.dimensions.ballRadius}px を超える）`
				)
			);
			break;
		}
	}

	// 3b. 釘は羽根の面から「玉がそのまま落ちられる」距離だけ離す（玉が羽根の端に載らない）。
	const passGap = bladePassGap(ballRadius, board.dimensions.pegRadius);
	const tulipElement = board.elements.find((item) => item.kind === 'tulip');
	for (const element of board.elements) {
		if (element.kind !== 'peg' || element.shape.type !== 'circle' || !tulipElement) continue;
		for (const bar of Object.values(closed)) {
			const distance = distancePointSegment(element.shape.center, bar.hinge, bar.tip);
			if (distance < passGap) {
				issues.push(
					gapIssue(
						'moving-part-clearance',
						passGap,
						distance,
						element,
						tulipElement,
						'間隔（玉が羽根の端と釘の間に載る）'
					)
				);
				break;
			}
		}
	}

	// 4. 開いた羽根は口の上半分を空ける。
	const open = tulipOpenBlades(center, radius);
	const entryClearance = pivot.y - TULIP_BLADE.thickness / 2 - (center.y - radius);
	if (entryClearance < board.dimensions.ballRadius * 0.5) {
		issues.push(
			issue(
				'tulip-blade',
				['tulip-center'],
				{ x: round2(pivot.x), y: round2(pivot.y) },
				`開いた羽根が口の入口を塞いでいる（捕捉円の上端との余白 ${round2(entryClearance)}px）`
			)
		);
	}
	for (const bar of Object.values(open)) {
		if (bar.tip.y <= bar.hinge.y) {
			issues.push(
				issue(
					'tulip-blade',
					['tulip-center'],
					{ x: round2(bar.tip.x), y: round2(bar.tip.y) },
					`開いた羽根が軸より上にある（口をふさぐ）`
				)
			);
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

/**
 * 風車（#18）の検証。設計書 §4.4 の 8 と Issue #18 の条件。
 *
 * - 掃過円（半径 65 + 羽根の太さ 20 = 85px）を障害物として扱い、周囲の釘・穴・壁との
 *   表面間隔が **玉の直径 80px 以上** あること。玉が風車と周囲の間に挟まらない。
 * - 発射レーンに掛からない。盤の外に出ない。
 * - 2 基は逆方向に回す。回転数は 1.0〜1.5 rad/s。
 */
function checkWindmills(board: Board): ValidationIssue[] {
	const issues: ValidationIssue[] = [];
	const mills = board.elements.filter((element) => element.kind === 'windmill');
	if (mills.length === 0) return issues;

	const seen = new Set<string>();
	for (const mill of mills) {
		const shape = circleShape(mill);
		if (!shape || mill.motion.type !== 'rotate') {
			issues.push(issue('windmill', [mill.id], anchor(mill), `${mill.id} が円の回転役物ではない`));
			continue;
		}
		const { pivot, sweepRadius, direction, angularSpeed } = mill.motion;
		const center = shape.center;
		const at = { x: round2(center.x), y: round2(center.y) };

		if (
			Math.abs(sweepRadius - WINDMILL.sweepRadius) > WINDMILL.epsilon ||
			Math.abs(shape.radius - WINDMILL.sweepRadius) > WINDMILL.epsilon
		) {
			issues.push(
				issue(
					'windmill',
					[mill.id],
					at,
					`${mill.id} の掃過円の半径が ${round2(sweepRadius)}px（設計は半径 ${WINDMILL.radius} + 羽根の太さ ${WINDMILL.bladeThickness} = ${WINDMILL.sweepRadius}px）`
				)
			);
		}
		if (Math.hypot(pivot.x - center.x, pivot.y - center.y) > WINDMILL.epsilon) {
			issues.push(issue('windmill', [mill.id], at, `${mill.id} の回転中心が円の中心と違う`));
		}
		if (!windmillSpeedAllowed(angularSpeed)) {
			issues.push(
				issue(
					'windmill',
					[mill.id],
					at,
					`${mill.id} の回転数が ${round2(angularSpeed)}rad/s（${WINDMILL.minAngularSpeed}〜${WINDMILL.maxAngularSpeed} に収める）`
				)
			);
		}
		if (direction !== 1 && direction !== -1) {
			issues.push(issue('windmill', [mill.id], at, `${mill.id} の回転の向きが ±1 でない`));
		}

		// 周囲の壁。
		const toWall = wallClearance(board, center, sweepRadius);
		if (toWall < WINDMILL.clearance) {
			issues.push(
				issue(
					'windmill',
					[mill.id],
					at,
					`${mill.id} の掃過円と壁の間隔が ${round2(toWall)}px（必要 ${WINDMILL.clearance}px）`
				)
			);
		}

		// 発射レーン。
		const toLane = distancePointRect(center, board.launch.lane) - sweepRadius;
		if (toLane < 0) {
			issues.push(
				issue(
					'windmill',
					[mill.id],
					at,
					`${mill.id} の掃過円が発射レーンに ${round2(-toLane)}px 重なっている`
				)
			);
		}

		// 釘・穴・他の風車。
		for (const other of board.elements) {
			if (other.id === mill.id) continue;
			if (other.kind !== 'peg' && !isPocket(other) && other.kind !== 'windmill') continue;
			const otherShape = circleShape(other);
			if (!otherShape) continue;
			const gap =
				Math.hypot(center.x - otherShape.center.x, center.y - otherShape.center.y) -
				sweepRadius -
				obstacleRadius(other);
			if (gap >= WINDMILL.clearance - WINDMILL.epsilon) continue;
			const key = [mill.id, other.id].sort().join('|');
			if (seen.has(key)) continue;
			seen.add(key);
			issues.push(
				issue(
					'windmill',
					[mill.id, other.id],
					at,
					`${mill.id} の掃過円と ${other.id} の間隔が ${round2(gap)}px（必要 ${WINDMILL.clearance}px。玉が挟まる）`,
					{ gap: round2(gap), required: WINDMILL.clearance }
				)
			);
		}
	}

	// 2 基は逆方向。隣り合う風車の向きが同じなら、見た目の動きが揃ってしまう。
	const directions = mills.map((mill) =>
		mill.motion.type === 'rotate' ? mill.motion.direction : 0
	);
	for (let i = 1; i < directions.length; i++) {
		if (directions[i] === directions[i - 1]) {
			issues.push(
				issue(
					'windmill',
					[mills[i - 1].id, mills[i].id],
					anchor(mills[i]),
					`${mills[i - 1].id} と ${mills[i].id} が同じ向きに回る（2 基は逆方向にする）`
				)
			);
		}
	}

	return issues;
}

/** 静的検証だけ（到達性を含まない）。 */
export function validateStatic(board: Board): ValidationIssue[] {
	return [
		...checkPlacement(board, board.elements),
		...checkPairs(board),
		...checkWindmills(board),
		...checkLaunchPoint(board),
		...checkLaunchPath(board),
		...checkBarriers(board),
		...checkTulipBlades(board)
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
