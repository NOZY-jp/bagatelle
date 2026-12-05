/**
 * 盤面の唯一の定義。
 *
 * 物理（src/lib/screen/physics/headless.ts）も描画（src/lib/screen/render/scene.ts）も、
 * この BOARD だけを読む。ここには Rapier も Three.js も入れない。
 * 座標は設計座標（1920×1080、左上原点・y 下向き）。
 *
 * 寸法は docs/game-design.md 4.1・4.2 のとおり（#12 で浅いアーチと新しい穴配置にした）。
 * 4.2 の「実装中に決める」とされた中穴・増玉穴・底穴の x、可動役物の有無は、
 * 検証器とヘッドレス掃引（scripts/sweep.ts）の実測で決めた。
 * 座標を動かしたら `bun test`（静的検証・到達性）と `bun run test:sweep`（500 投）で確かめる。
 */
import { distancePointSegment, pointInPolygon, polylineSegments } from './geometry';
import { bladePassGap, tulipClosedBlades } from './tulip';
import type { Board, BoardElement, PocketRole, Rect, Vec2 } from './types';
import { WINDMILL, windmillSweptCircle, type WindmillDirection } from './windmill';

const DIMENSIONS = {
	width: 1920,
	height: 1080,
	/** ヘッダー（タイトル・ルール・QR・人数・玉数）の帯。0..300。 */
	headerHeight: 300,
	/** 実況フィードの帯。プレイ領域の下端 988 から画面下端まで（設計書 4.1 の 988..1080）。 */
	commentaryHeight: 92,
	ballRadius: 40,
	pegRadius: 13,
	wallThickness: 16,
	/** 設計座標での重力加速度（px/s²）。鉛直重力 2600 × sin(30°)。 */
	gravity: 1300,
	/**
	 * 盤面の左右の傾き（0.22°、重力の横成分。-5 で左向き）。玉は摩擦なしで転がる。
	 * これが無いと、受け皿の仕切りや釘の頂点の真上に来た玉がそのまま静止する
	 * （実測: 仕切りの頂点の真上に落とした玉が 3.65 秒静止した）。
	 * この傾きで、頂点の真上に落としても 0.8 秒で転がり落ちて底穴に入る（実測）。
	 */
	gravityX: -5,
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
	 * 可動役物（チューリップの羽根）の掃過域と釘: 表面間で玉の半径。
	 * チューリップの羽根は口のまわりだけを動くので、`bladePassGap` の規則で釘を外す。
	 * **風車はこれを使わない**。掃過円 85px と周囲の間隔は玉の直径 80px を要求する
	 * （`windmill.ts` の `WINDMILL.clearance`。#18）。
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

/**
 * 浅いアーチ（#12）。左右の壁に y=300 で取り付き、中央で y=130 まで上がる。
 * 高さ（サグ）は約 170px。以前の半径 592 の丸天井は使わない。
 * ヘッダー（0..300）はこのアーチの上の空間に置く。
 */
const ARCH = {
	centerX: 944,
	/** アーチ中心線の頂点（画面で最も上）。 */
	apexY: 130,
	/** アーチが左右の壁に取り付く高さ（中心線）。 */
	springY: 300,
	/** アーチの半分の幅（左右の壁の中心線まで）。 */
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
	points.push({ x: right, y: PLAY_FLOOR_Y });
	points.push({ x: left, y: PLAY_FLOOR_Y });
	return points;
}

/** プレイ領域の下端（外周壁の中心線）。ヘッダー 0..300、プレイ 300..988、実況 988..1080。 */
const PLAY_FLOOR_Y = 996;

const BOUNDS = buildBounds();

/** 発射レーンの内法（玉の中心が入れる自由空間）。x=1756..1864、y=420..984。 */
const LANE: Rect = { x: 1756, y: 420, width: 108, height: PLAY_FLOOR_Y - 8 - 420 };

/** 発射レーンの仕切り（外周の一部ではない壁）の中心線。 */
const LANE_DIVIDER = { from: { x: 1748, y: 420 }, to: { x: 1748, y: PLAY_FLOOR_Y } };

/** 発射レーン上端のフード。盤面側から玉がレーンへ落ちないように蓋をする。 */
const LANE_HOOD = { from: { x: 1740, y: 412 }, to: { x: 1872, y: 412 } };

/**
 * 放出点。レーン上端の内法（y=420）より上、アーチの下、フードの左に置いた自由空間。
 *
 * #13 で (1630,440) から上げた。§5.2 の「放出点はレーンの内壁の上端より上」を満たすため、
 * リフトのシュートがレーンの仕切りを越えて左へ出る。上げたぶん強い玉が第1列の右端の釘
 * （x=1092）に当たってパワーと進入 x の単調性が壊れたので、その釘は置かない（LAYOUT の
 * 第1列を 6 本にした）。
 *
 * y=418 / x=1648 は、500投の掃引を 10 シード（1,7,99,2718,31415,20260101,2,3,42,777）×
 * 30 通りの放出点で回して選んだ。曲がり半径は 162px（§5.2 の 150px 以上）。隣の値
 * （例 x=1648,y=416 や x=1652,y=416）では全穴到達のシードが 0〜4 に落ちるほど、この盤面の
 * 端の穴は玉の流れに敏感なので、1 点だけでなく 10 シードで確かめて決めている。
 * 検証は launchPath.ts の飛翔帯の検査と `bun run test:sweep`（500投）。
 */
const LAUNCH_POINT: Vec2 = { x: 1648, y: 418 };

/** 外周の木枠の内側の面。 */
const INNER_LEFT = 24;
const INNER_RIGHT = 1740;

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

export type WindmillSpec = { id: string; x: number; y: number; direction: WindmillDirection };

export type LayoutSpec = {
	/** 釘の並び。行ごとに半分ずらした千鳥にする。 */
	pegRows: PegRowSpec[];
	pegSpacing: number;
	windmills: WindmillSpec[];
	windmillRadius: number;
	/** 羽根の太さ（px）。検証の掃過円は radius + bladeThickness になる（#18）。 */
	windmillBladeThickness: number;
	tulip: { id: string; x: number; y: number; radius: number };
	/** チューリップ以外の穴。 */
	pockets: PocketSpec[];
};

/**
 * 実盤面の配置（#12）。
 *
 * - 釘は設計書 4.1 の 4 列（y=400/540/680/820、横 148、stagger 74、半径 13）。
 *   最上列（y=400）は放出点から左へ飛ぶ玉の飛翔帯（x>950）を避けて左側だけに置く（6本）。
 *   ここに釘を置くと、進入 x を測る前に玉が当たってパワーと落下位置の対応が崩れる
 *   （#13 で x=1092 の釘が実際に当たり、単調性が壊れた）。
 * - 穴は中穴 4・増玉 2・底穴 7（y=930）・チューリップ（960,700）。
 *   中穴と増玉穴は釘の第3列と第4列の間（y=770）に、第4列の釘の x に合わせて置く。
 *   こうすると各穴が消す釘は真下の 1 本だけで、下段の釘が痩せない（設計書 4.2 の「実装中に決める」）。
 * - 底穴は y=930 に 240 間隔で 7 個。中央だけ +1 球。
 * - 風車 2 基（#18）はチューリップの左右の上、(575,580) と (1460,585)。
 *   掃過円（半径 65 + 羽根の太さ 20 = 85）と周囲の釘・穴・壁の間隔を玉の直径 80px 以上
 *   空けるため、このまわりの釘は `pegAllowed` が置かない（28 → 17 本）。
 *   2 基は逆方向に回す（左が時計回り、右が反時計回り）。
 */
export const LAYOUT: LayoutSpec = {
	pegRows: [
		// 第1列は 6 本（x=204..944）。x>950 は放出点から左へ飛ぶ玉の飛翔帯なので置かない（§5.2）。
		{ y: 400, firstX: 204, count: 6 },
		{ y: 540, firstX: 130, count: 11 },
		{ y: 680, firstX: 204, count: 10 },
		{ y: 820, firstX: 130, count: 11 }
	],
	pegSpacing: 148,
	windmills: [
		// チューリップの左右の上。2 基を 340px 離して置き、間と下に玉が抜けられるようにする。
		{ id: 'windmill-left', x: 575, y: 580, direction: 1 },
		{ id: 'windmill-right', x: 1460, y: 585, direction: -1 }
	],
	windmillRadius: WINDMILL.radius,
	windmillBladeThickness: WINDMILL.bladeThickness,
	tulip: { id: 'tulip-center', x: 960, y: 700, radius: 70 },
	pockets: [
		// 中穴（+1）。当たり穴はこのうち 1 つ（#14）。左右 2 つずつ。
		{ id: 'pocket-mid-1', x: 426, y: 770, radius: 54, payout: 1, role: 'mid' },
		{ id: 'pocket-mid-2', x: 722, y: 770, radius: 54, payout: 1, role: 'mid' },
		{ id: 'pocket-mid-3', x: 1166, y: 770, radius: 54, payout: 1, role: 'mid' },
		{ id: 'pocket-mid-4', x: 1314, y: 770, radius: 54, payout: 1, role: 'mid' },
		// 増玉穴（+2）。左右の奥（端）。x は #13 で 130 / 1610 から 6px 外へ出した。
		// 壁を伝う玉の中心は x=64 に来る。口の半径 60 の穴を x=130 に置くと、口の左端は
		// x=70 で、壁沿いの玉の中心は 6px 外側になり捕捉されない（500投で 0〜1 件だった）。
		// x=124 なら口の左端が x=64 に一致し、壁沿いの玉も入る（§4.2.1 の「壁から40px以上」は満たす）。
		{ id: 'pocket-bonus-left', x: 124, y: 770, radius: 60, payout: 2, role: 'bonus' },
		{ id: 'pocket-bonus-right', x: 1616, y: 770, radius: 60, payout: 2, role: 'bonus' },
		// 底穴（受け皿）。7 個を 200 間隔で置き、中央だけ +1 球。
		// x は掃引の実測で決めた。玉は盤面の左寄り（x=64..1437）に落ちるので、240..1440 では
		// 右端の穴に入らず、360..1560 では 1160 の穴が 0 件だった。400..1600 が全穴に入った。
		{ id: 'pocket-bottom-1', x: 400, y: 930, radius: 56, payout: 0, role: 'bottom' },
		{ id: 'pocket-bottom-2', x: 600, y: 930, radius: 56, payout: 0, role: 'bottom' },
		{ id: 'pocket-bottom-3', x: 800, y: 930, radius: 56, payout: 0, role: 'bottom' },
		{ id: 'pocket-bottom-center', x: 1000, y: 930, radius: 56, payout: 1, role: 'bottom' },
		{ id: 'pocket-bottom-4', x: 1200, y: 930, radius: 56, payout: 0, role: 'bottom' },
		{ id: 'pocket-bottom-5', x: 1400, y: 930, radius: 56, payout: 0, role: 'bottom' },
		{ id: 'pocket-bottom-6', x: 1600, y: 930, radius: 56, payout: 0, role: 'bottom' }
	]
};

/**
 * 当たり穴の巡回順（§3.3）。6 秒ずつ、この順に回る。
 *
 * 中穴は 1 列（y=770）に並ぶため、設計書 §3.3 の「左上→右上→右下→左下」は
 * そのままでは成立しない。座標を 2×2 に動かすと #12 で確定した盤面が崩れるので、
 * **巡回順を実座標に合わせて「左から右へ、右端の次は左端へ戻る」**にした（PM 判断 2026-12-05、座標は不変）。
 * 426 → 722 → 1166 → 1314。
 * 当たり穴は中穴の 1 つだけ（`bun test` がこの並びを検査する）。
 */
export const HOT_POCKET_ORDER: readonly string[] = [
	'pocket-mid-1',
	'pocket-mid-2',
	'pocket-mid-3',
	'pocket-mid-4'
];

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
	for (const wall of [LANE_DIVIDER, LANE_HOOD]) {
		if (
			distancePointSegment(center, wall.from, wall.to) - wallThickness / 2 - pegRadius <
			CLEARANCE.pegToWall
		) {
			return false;
		}
	}

	// 放出点のまわり（玉が重ならない余白）。
	if (Math.hypot(center.x - LAUNCH_POINT.x, center.y - LAUNCH_POINT.y) < CLEARANCE.launchToPeg) {
		return false;
	}

	// チューリップの羽根（#17）。閉じた屋根の近くに釘を置くと、羽根の端と釘の間に
	// 玉が載って止まる（掃引の実測）。玉がそのまま落ちられる間隔を空ける。
	const blades = tulipClosedBlades({ x: layout.tulip.x, y: layout.tulip.y }, layout.tulip.radius);
	const passGap = bladePassGap(DIMENSIONS.ballRadius, pegRadius);
	for (const bar of [blades.left, blades.right]) {
		if (distancePointSegment(center, bar.hinge, bar.tip) < passGap) return false;
	}

	// 穴。チューリップは閉じた屋根（可動役物）として扱う。
	for (const pocket of allPockets(layout)) {
		const required = pocket.role === 'tulip' ? CLEARANCE.pegToMovingPart : CLEARANCE.pegToPocket;
		if (surfaceGap(Math.hypot(center.x - pocket.x, center.y - pocket.y), pocket.radius) < required) {
			return false;
		}
	}
	for (const mill of layout.windmills) {
		// 風車の掃過円。羽根は玉を弾くが、玉が挟まらないように玉の直径を空ける（#18）。
		const swept = windmillSweptCircle(mill);
		if (
			surfaceGap(Math.hypot(center.x - swept.center.x, center.y - swept.center.y), swept.radius) <
			WINDMILL.clearance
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

/**
 * 受け皿の V 字の仕切り（物理形状）。
 *
 * 底穴と底穴の間に、頂点 y=940・裾 y=1002・45° の三角の仕切りを置く。頂点は底穴の口の中心（y=930）より
 * 下にあり、口の円（半径56）にも触れない。玉は斜面を転がってどちらかの穴へ落ちる。
 * 両端は壁から最初（最後）の穴の口へ向かう斜路にする（穴の位置が固定なので角度は約19°）。
 * 平坦な床は穴の口の真下（捕捉済みの領域）だけにし、玉が静止できる平らな面を作らない。
 *
 * 仕切りは「意図したバリア」として solid: true で物理形状を持つ。検証器は
 * 穴の口を塞いでいないこと・口へ玉の中心が届くことを引き続き検査する（塞げば不合格）。
 */
const TRAY = {
	/** 仕切りの頂点（底穴の口の中心 y=930 より下）。 */
	apexY: 940,
	/** 仕切りの裾（外周の底の壁の内側の面 988 より下に埋める）。 */
	baseY: 1002,
	/** 両端の斜路が壁に取り付く高さ。 */
	endY: 880
} as const;

/** 仕切りの裾の半幅。頂点との比で 45° になる。 */
const TRAY_BASE_HALF = TRAY.baseY - TRAY.apexY;

function buildTray(layout: LayoutSpec): BoardElement[] {
	const bottom = layout.pockets
		.filter((pocket) => pocket.role === 'bottom')
		.sort((a, b) => a.x - b.x);

	if (bottom.length === 0) return [];

	const elements: BoardElement[] = [];
	const mouthRadius = bottom[0].radius;

	// 穴と穴の間の仕切り。
	for (let i = 0; i < bottom.length - 1; i++) {
		const mid = (bottom[i].x + bottom[i + 1].x) / 2;
		elements.push({
			id: `tray-divider-${i + 1}`,
			kind: 'wall',
			shape: {
				type: 'polygon',
				points: [
					{ x: mid, y: TRAY.apexY },
					{ x: mid + TRAY_BASE_HALF, y: TRAY.baseY },
					{ x: mid - TRAY_BASE_HALF, y: TRAY.baseY }
				]
			},
			motion: { type: 'static' },
			solid: true,
			label: '受け皿の仕切り'
		});
	}

	// 左右の端。壁から最初（最後）の穴の口へ下る斜路。
	const first = bottom[0];
	const last = bottom[bottom.length - 1];
	const leftRim = first.x - mouthRadius;
	const rightRim = last.x + mouthRadius;

	elements.push({
		id: 'tray-ramp-left',
		kind: 'wall',
		shape: {
			type: 'polygon',
			points: [
				{ x: INNER_LEFT, y: TRAY.endY },
				{ x: leftRim, y: PLAY_FLOOR_Y - 8 },
				{ x: leftRim, y: TRAY.baseY },
				{ x: INNER_LEFT, y: TRAY.baseY }
			]
		},
		motion: { type: 'static' },
		solid: true,
		label: '受け皿の左の斜路'
	});
	elements.push({
		id: 'tray-ramp-right',
		kind: 'wall',
		shape: {
			type: 'polygon',
			points: [
				{ x: rightRim, y: PLAY_FLOOR_Y - 8 },
				{ x: INNER_RIGHT, y: TRAY.endY },
				{ x: INNER_RIGHT, y: TRAY.baseY },
				{ x: rightRim, y: TRAY.baseY }
			]
		},
		motion: { type: 'static' },
		solid: true,
		label: '受け皿の右の斜路'
	});

	return elements;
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
		},
		{
			id: 'lane-hood',
			kind: 'wall',
			shape: {
				type: 'segment',
				from: LANE_HOOD.from,
				to: LANE_HOOD.to,
				thickness: DIMENSIONS.wallThickness
			},
			motion: { type: 'static' },
			solid: true,
			label: '発射レーンのフード'
		}
	];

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
			label: pocketLabel(pocket.role, pocket.payout)
		});
	}

	for (const mill of layout.windmills) {
		elements.push({
			id: mill.id,
			kind: 'windmill',
			// 掃過円を shape にも持たせる。検証・到達性は掃過円で見る（#18）。
			shape: { type: 'circle', center: { x: mill.x, y: mill.y }, radius: WINDMILL.sweepRadius },
			motion: {
				type: 'rotate',
				pivot: { x: mill.x, y: mill.y },
				sweepRadius: WINDMILL.sweepRadius,
				direction: mill.direction,
				angularSpeed: WINDMILL.angularSpeed
			},
			solid: true,
			label: '風車'
		});
	}

	elements.push(...buildPegs(layout));
	elements.push(...buildTray(layout));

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

/** 外周壁の内側の面（描画とヘッダーの配置に使う）。 */
export const PLAY_AREA = {
	left: INNER_LEFT,
	right: INNER_RIGHT,
	top: ARCH.apexY,
	/** プレイ領域の下端（外周壁の内側の面）。 */
	bottom: PLAY_FLOOR_Y - 8,
	archApexY: ARCH.apexY,
	archSpringY: ARCH.springY
} as const;
