/**
 * 盤面の唯一の定義。
 *
 * 物理（src/lib/screen/physics/headless.ts）も描画（renderModel.ts）も、この BOARD だけを読む。
 * ここには Rapier も Three.js も入れない。座標は設計座標（1920×1080、左上原点・y 下向き）。
 *
 * 寸法は docs/game-design.md 4.2 のとおり。4.4 の「実装中に決める」とされた
 * 中穴・増玉穴・風車・底穴の最終座標は、検証器とヘッドレス掃引（scripts/sweep.ts）の
 * 実測で決めた。座標を動かしたら `bun test` が検証し直す。
 */
import { distancePointSegment, pointInPolygon, polylineSegments } from './geometry';
import type { Board, BoardElement, PocketRole, Rect, Vec2 } from './types';

const DIMENSIONS = {
	width: 1920,
	height: 1080,
	headerHeight: 300,
	commentaryHeight: 96,
	ballRadius: 40,
	pegRadius: 13,
	wallThickness: 16,
	/** 設計座標での重力加速度（px/s²）。鉛直重力 2600 × sin(30°)。 */
	gravity: 1300,
	tableTiltDeg: 30,
	fixedDt: 1 / 120
} as const;

/** 玉の直径。間隔の基準に使う。 */
const BALL_DIAMETER = DIMENSIONS.ballRadius * 2;

/** 検証のしきい値（docs/game-design.md 4.4）。釘の生成時の除外にも同じ値を使う。 */
export const CLEARANCE = {
	/** 釘同士: 玉の直径 × 1.10 */
	pegToPeg: BALL_DIAMETER * 1.1,
	/** 釘と壁: 玉の直径 × 1.05 */
	pegToWall: BALL_DIAMETER * 1.05,
	/** 釘と穴: 表面間で玉の半径（穴半径 + 釘半径 + 玉半径） */
	pegToPocket: DIMENSIONS.ballRadius,
	/** 穴同士: 表面間で玉の半径（半径の和 + 玉半径） */
	pocketToPocket: DIMENSIONS.ballRadius,
	/** 穴と壁: 玉の半径（穴の入口に玉が入れる） */
	pocketToWall: DIMENSIONS.ballRadius,
	/**
	 * 可動役物の掃過域と釘: 表面間で玉の半径。
	 * 可動役物は玉を弾くので、釘同士のような「通り抜けの余白」は要求しない。
	 * 代わりに掃過円が釘に触れないこと、玉が挟まらないこと（玉の半径）を要求する。
	 */
	pegToMovingPart: DIMENSIONS.ballRadius,
	/** 可動役物の掃過域と穴: 表面間で玉の半径（可動域で穴の入口を塞がない） */
	pocketToMovingPart: DIMENSIONS.ballRadius,
	/** 放出点と釘: 玉の半径 + 釘の半径 + 玉の直径 */
	launchToPeg: DIMENSIONS.ballRadius + DIMENSIONS.pegRadius + BALL_DIAMETER
} as const;

// ---------------------------------------------------------------------------
// 外周（浅いアーチ＋左右の壁＋底）
// ---------------------------------------------------------------------------

const ARCH = {
	centerX: 944,
	/** アーチ中心線の頂点。 */
	apexY: 292,
	/** アーチが左右の壁に取り付く高さ（中心線）。 */
	springY: 466,
	halfSpan: 928,
	step: 32
};

/** アーチを円弧として解く（頂点と取り付け点から半径を決める）。 */
const ARCH_GEOMETRY = (() => {
	const sag = ARCH.springY - ARCH.apexY;
	const radius = (ARCH.halfSpan * ARCH.halfSpan + sag * sag) / (2 * sag);
	return { radius, center: { x: ARCH.centerX, y: ARCH.apexY + radius } };
})();

/** 外周壁の中心線。アーチを x で等間隔にサンプルし、左右と底を直線で結ぶ。 */
function buildBounds(): Vec2[] {
	const { center, radius } = ARCH_GEOMETRY;
	const left = ARCH.centerX - ARCH.halfSpan;
	const right = ARCH.centerX + ARCH.halfSpan;
	const points: Vec2[] = [];
	for (let x = left; x < right; x += ARCH.step) {
		const y = center.y - Math.sqrt(Math.max(radius * radius - (x - center.x) ** 2, 0));
		points.push({ x, y });
	}
	points.push({ x: right, y: ARCH.springY });
	points.push({ x: right, y: 992 });
	points.push({ x: left, y: 992 });
	return points;
}

const BOUNDS = buildBounds();

/** 発射レーンの内法。右の外周壁とレール仕切りに挟まれた縦穴。 */
const LANE: Rect = { x: 1740, y: 412, width: 124, height: 572 };

/** 発射レーンの仕切り（外周の一部ではない壁）の中心線。 */
const LANE_DIVIDER = { from: { x: 1732, y: 420 }, to: { x: 1732, y: 992 } };

/** 放出点。レールの上端より上、アーチの内側で、玉半径ぶんの余白を取った自由空間。 */
const LAUNCH_POINT: Vec2 = { x: 1640, y: 460 };

/** 玉の中心がここより下に行ったら、最も近い底穴に入ったことにする（受け皿）。 */
const TRAY_CAPTURE_Y = 912;

// ---------------------------------------------------------------------------
// 配置
// ---------------------------------------------------------------------------

export type PocketSpec = {
	id: string;
	x: number;
	y: number;
	radius: number;
	payout: number;
	role: PocketRole;
};

export type PegRowSpec = { y: number; firstX: number; count: number };

export type LayoutSpec = {
	/** 釘の並び。行ごとに半分ずらした千鳥にする。 */
	pegRows: PegRowSpec[];
	pegSpacing: number;
	windmills: { id: string; x: number; y: number }[];
	windmillRadius: number;
	tulip: { id: string; x: number; y: number; radius: number };
	/** チューリップ以外の穴。 */
	pockets: PocketSpec[];
};

/**
 * 実盤面の配置。座標は検証器と掃引の実測で決めた（scripts/sweep.ts）。
 * 帯（y）を共有する要素どうしは横に並べ、帯をまたぐ要素は縦の間隔で規則を満たす。
 *
 * 設計書 4.1 は釘を 4 列（y=400/540/680/820）としているが、この盤面では 2 列にした。
 * 放出点 (1640, 460) から左へ飛ぶ玉の通り道は上から下への斜めの帯になり、
 * 上側の列に釘を密に置くと玉がすぐ右へ跳ね返されて右端に溜まる（掃引で実測）。
 * 通過帯に置く釘を絞り、代わりに風車で散らす形にして、全穴へ届くようにしている。
 * 4 列に戻す場合はこの LAYOUT を変えて `bun test` と `bun run test:sweep` で確かめる（#12）。
 */
export const LAYOUT: LayoutSpec = {
	pegRows: [
		{ y: 560, firstX: 130, count: 11 },
		{ y: 680, firstX: 204, count: 10 }
	],
	pegSpacing: 148,
	windmills: [
		{ id: 'windmill-left', x: 380, y: 560 },
		{ id: 'windmill-right', x: 1350, y: 560 }
	],
	windmillRadius: 65,
	tulip: { id: 'tulip-center', x: 780, y: 700, radius: 70 },
	pockets: [
		// 増玉穴（+2）。左右の奥。
		{ id: 'pocket-bonus-left', x: 360, y: 765, radius: 60, payout: 2, role: 'bonus' },
		{ id: 'pocket-bonus-right', x: 960, y: 765, radius: 60, payout: 2, role: 'bonus' },
		// 中穴（+1）。当たり穴はこのうち 1 つ（#14）。
		{ id: 'pocket-mid-1', x: 520, y: 765, radius: 54, payout: 1, role: 'mid' },
		{ id: 'pocket-mid-2', x: 1120, y: 765, radius: 54, payout: 1, role: 'mid' },
		{ id: 'pocket-mid-3', x: 1280, y: 765, radius: 54, payout: 1, role: 'mid' },
		{ id: 'pocket-mid-4', x: 1460, y: 765, radius: 54, payout: 1, role: 'mid' },
		// 底穴（受け皿）。中央だけ +1 球。
		{ id: 'pocket-bottom-1', x: 140, y: 925, radius: 56, payout: 0, role: 'bottom' },
		{ id: 'pocket-bottom-2', x: 333, y: 925, radius: 56, payout: 0, role: 'bottom' },
		{ id: 'pocket-bottom-3', x: 566, y: 925, radius: 56, payout: 0, role: 'bottom' },
		{ id: 'pocket-bottom-4', x: 759, y: 925, radius: 56, payout: 0, role: 'bottom' },
		{ id: 'pocket-bottom-center', x: 912, y: 925, radius: 56, payout: 1, role: 'bottom' },
		{ id: 'pocket-bottom-5', x: 1065, y: 925, radius: 56, payout: 0, role: 'bottom' },
		{ id: 'pocket-bottom-6', x: 1298, y: 925, radius: 56, payout: 0, role: 'bottom' }
	]
};

/** チューリップも含めた穴の一覧。 */
function allPockets(layout: LayoutSpec): PocketSpec[] {
	return [
		...layout.pockets,
		{
			id: layout.tulip.id,
			x: layout.tulip.x,
			y: layout.tulip.y,
			radius: layout.tulip.radius,
			payout: 3,
			role: 'tulip'
		}
	];
}

/** 釘を置ける場所か。壁・穴・役物・放出点のまわりには置かない。 */
function pegAllowed(center: Vec2, layout: LayoutSpec): boolean {
	const { pegRadius, wallThickness } = DIMENSIONS;
	const surfaceGap = (d: number, otherRadius: number) => d - pegRadius - otherRadius;

	// 壁。中心線から壁の内側の面までは厚さの半分だけ内側になる。
	for (const [a, b] of polylineSegments(BOUNDS, true)) {
		if (distancePointSegment(center, a, b) - wallThickness / 2 - pegRadius < CLEARANCE.pegToWall) {
			return false;
		}
	}
	if (
		distancePointSegment(center, LANE_DIVIDER.from, LANE_DIVIDER.to) -
			wallThickness / 2 -
			pegRadius <
		CLEARANCE.pegToWall
	) {
		return false;
	}

	// 放出点のまわり（玉が重ならない余白）。
	if (Math.hypot(center.x - LAUNCH_POINT.x, center.y - LAUNCH_POINT.y) < CLEARANCE.launchToPeg) {
		return false;
	}

	// 穴。チューリップは閉じた屋根（可動役物）として扱う。
	for (const pocket of allPockets(layout)) {
		const required = pocket.role === 'tulip' ? CLEARANCE.pegToMovingPart : CLEARANCE.pegToPocket;
		if (surfaceGap(Math.hypot(center.x - pocket.x, center.y - pocket.y), pocket.radius) < required) {
			return false;
		}
	}
	for (const mill of layout.windmills) {
		if (
			surfaceGap(Math.hypot(center.x - mill.x, center.y - mill.y), layout.windmillRadius) <
			CLEARANCE.pegToMovingPart
		) {
			return false;
		}
	}

	// 盤の外。
	if (!pointInPolygon(center, BOUNDS)) return false;
	return true;
}

function buildPegs(layout: LayoutSpec): BoardElement[] {
	const pegs: BoardElement[] = [];
	const accepted: Vec2[] = [];
	layout.pegRows.forEach((row, rowIndex) => {
		for (let i = 0; i < row.count; i++) {
			const center = { x: row.firstX + i * layout.pegSpacing, y: row.y };
			if (!pegAllowed(center, layout)) continue;
			// 行の開始位置がずれても釘同士の間隔が崩れないように、置いた釘とも突き合わせる。
			const tooClose = accepted.some(
				(other) =>
					Math.hypot(center.x - other.x, center.y - other.y) - 2 * DIMENSIONS.pegRadius <
					CLEARANCE.pegToPeg
			);
			if (tooClose) continue;
			accepted.push(center);
			pegs.push({
				id: `peg-${rowIndex}-${i}`,
				kind: 'peg',
				shape: { type: 'circle', center, radius: DIMENSIONS.pegRadius },
				motion: { type: 'static' },
				solid: true
			});
		}
	});
	return pegs;
}

/** 受け皿の見た目（V 字）。玉は判定線で捕まるので物理形状は作らない。 */
function buildTray(layout: LayoutSpec): BoardElement {
	const bottom = layout.pockets.filter((pocket) => pocket.role === 'bottom');
	const points: Vec2[] = [{ x: 24, y: 952 }];
	for (const pocket of bottom) {
		points.push({ x: pocket.x - 96, y: 952 });
		points.push({ x: pocket.x, y: 978 });
	}
	points.push({ x: 1724, y: 952 });
	return {
		id: 'tray',
		kind: 'tray',
		shape: { type: 'polyline', points, thickness: 4 },
		motion: { type: 'static' },
		solid: false,
		label: '受け皿'
	};
}

function pocketLabel(role: PocketRole, payout: number): string {
	if (role === 'bottom') return payout > 0 ? '底穴（中央 +1）' : '底穴';
	if (role === 'mid') return '中穴 +1';
	if (role === 'bonus') return '増玉穴 +2';
	return 'チューリップ +3';
}

function buildElements(layout: LayoutSpec): BoardElement[] {
	const elements: BoardElement[] = [
		{
			id: 'lane-divider',
			kind: 'wall',
			shape: {
				type: 'segment',
				from: LANE_DIVIDER.from,
				to: LANE_DIVIDER.to,
				thickness: DIMENSIONS.wallThickness
			},
			motion: { type: 'static' },
			solid: true,
			label: '発射レーンの仕切り'
		}
	];

	const bottoms = layout.pockets.filter((pocket) => pocket.role === 'bottom');

	for (const pocket of allPockets(layout)) {
		if (pocket.role === 'tulip') {
			elements.push({
				id: pocket.id,
				kind: 'tulip',
				shape: { type: 'circle', center: { x: pocket.x, y: pocket.y }, radius: pocket.radius },
				// 閉じている間は口全体が屋根になる。開いている間だけ玉が入る。
				motion: { type: 'openClose' },
				solid: false,
				payout: pocket.payout,
				pocketRole: 'tulip',
				label: pocketLabel(pocket.role, pocket.payout)
			});
			continue;
		}
		elements.push({
			id: pocket.id,
			kind: 'pocket',
			shape: { type: 'circle', center: { x: pocket.x, y: pocket.y }, radius: pocket.radius },
			motion: { type: 'static' },
			solid: false,
			payout: pocket.payout,
			pocketRole: pocket.role,
			label: pocketLabel(pocket.role, pocket.payout),
			// 受け皿の底穴は、意図して隣り合う（穴の間を玉が通らなくてよい）。
			intendedAdjacent:
				pocket.role === 'bottom' ? bottoms.filter((other) => other.id !== pocket.id).map((other) => other.id) : undefined
		});
	}

	for (const mill of layout.windmills) {
		elements.push({
			id: mill.id,
			kind: 'windmill',
			shape: { type: 'circle', center: { x: mill.x, y: mill.y }, radius: layout.windmillRadius },
			// 羽根が回るので、半径全体が掃過域になる。
			motion: { type: 'rotate', pivot: { x: mill.x, y: mill.y }, sweepRadius: layout.windmillRadius },
			solid: true,
			label: '風車'
		});
	}

	elements.push(...buildPegs(layout));
	elements.push(buildTray(layout));

	return elements;
}

/** 配置から盤面を作る。物理も描画も、この戻り値だけを読む。 */
export function buildBoard(layout: LayoutSpec): Board {
	return {
		id: 'bagatelle-main',
		dimensions: DIMENSIONS,
		bounds: BOUNDS,
		launch: {
			point: LAUNCH_POINT,
			minSpeed: 600,
			maxSpeed: 1500,
			vy: -180,
			lane: LANE
		},
		trayCaptureY: TRAY_CAPTURE_Y,
		elements: buildElements(layout)
	};
}

/** 実盤面。 */
export const BOARD: Board = buildBoard(LAYOUT);

/** 盤面の要素を ID で引く。 */
export function findElement(board: Board, id: string): BoardElement | undefined {
	return board.elements.find((element) => element.id === id);
}

/** 穴（底穴・中穴・増玉穴・チューリップ）だけを取り出す。 */
export function pocketElements(board: Board): BoardElement[] {
	return board.elements.filter((element) => element.kind === 'pocket' || element.kind === 'tulip');
}

/** 底穴（受け皿）だけを取り出す。 */
export function bottomPockets(board: Board): BoardElement[] {
	return board.elements.filter(
		(element) => element.kind === 'pocket' && element.pocketRole === 'bottom'
	);
}
