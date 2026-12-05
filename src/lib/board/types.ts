/**
 * 盤面の設計データの型。
 *
 * 座標はすべて設計座標（1920×1080、左上原点・y 下向き）。
 * このファイルは Rapier にも Three.js にも依存しない。
 */

export type Vec2 = { x: number; y: number };

/** 軸に沿った矩形。x, y は左上。 */
export type Rect = { x: number; y: number; width: number; height: number };

export type CircleShape = { type: 'circle'; center: Vec2; radius: number };
export type SegmentShape = { type: 'segment'; from: Vec2; to: Vec2; thickness: number };
export type PolylineShape = { type: 'polyline'; points: Vec2[]; thickness: number };
export type PolygonShape = { type: 'polygon'; points: Vec2[] };

export type Shape = CircleShape | SegmentShape | PolylineShape | PolygonShape;

/**
 * 役物の可動域。検証では、可動域を掃過形状として静的な障害物と同じように扱う。
 *
 * - `static`: 動かない。
 * - `rotate`: 回転役物。`sweepRadius` の円が掃過域になる（風車）。
 * - `openClose`: 開閉役物。閉じている間は口の円が障害物になる（チューリップ）。
 */
export type Motion =
	| { type: 'static' }
	/**
	 * 回転役物（風車）。`sweepRadius` の円が掃過域になる。
	 * `direction` は回転の向き（+1 / -1）で、2 基は逆方向に回す（#18）。
	 * `angularSpeed` は rad/s。設計書 §4.2 の 1.2（1.0〜1.5 に収める）。
	 */
	| {
			type: 'rotate';
			pivot: Vec2;
			sweepRadius: number;
			direction: 1 | -1;
			angularSpeed: number;
		}
	| { type: 'openClose' };

export type ElementKind = 'wall' | 'peg' | 'pocket' | 'tulip' | 'windmill' | 'tray';

export type PocketRole = 'bottom' | 'mid' | 'bonus' | 'tulip';

export type BoardElement = {
	/** 検証のエラーと描画・物理の対応付けに使う一意な ID。 */
	id: string;
	kind: ElementKind;
	shape: Shape;
	motion: Motion;
	/** 物理形状を作るか。tray のような見た目だけの要素は false。 */
	solid: boolean;
	/** 穴の払い出し（玉数）。pocket / tulip で使う。 */
	payout?: number;
	/** 穴の分類。 */
	pocketRole?: PocketRole;
	label?: string;
};

export type BoardDimensions = {
	width: number;
	height: number;
	/** ヘッダー（タイトル・QR）の高さ。ここには盤面の要素を置かない。 */
	headerHeight: number;
	/** 実況フィードの高さ（画面下端）。 */
	commentaryHeight: number;
	ballRadius: number;
	pegRadius: number;
	wallThickness: number;
	/** 設計座標での重力加速度（px/s²）。 */
	gravity: number;
	/**
	 * 盤面の左右の傾きによる横方向の重力（px/s²、正で右）。
	 * 0.13° 程度。玉が刃（受け皿の仕切り・釘）の頂点で静止しないための実機の傾き。
	 */
	gravityX: number;
	/** 台の傾き（度）。重力はこの傾きの成分として与える。 */
	tableTiltDeg: number;
	/** 物理の固定刻み（秒）。 */
	fixedDt: number;
};

export type LaunchSpec = {
	/** 放出点（玉の中心）。 */
	point: Vec2;
	/** パワー0%のときの水平速度（px/s、左向きを正）。 */
	minSpeed: number;
	/** パワー100%のときの水平速度。 */
	maxSpeed: number;
	/** 放出時の鉛直速度（px/s、負で上向き）。 */
	vy: number;
	/** 発射レーンの内法。玉の中心がここに入ったら「レーンに戻った」とみなす。 */
	lane: Rect;
};

export type Board = {
	id: string;
	dimensions: BoardDimensions;
	/**
	 * 外周壁の中心線（閉じた多角形）。壁はこの線の上に厚さ wallThickness で置く。
	 * したがって玉が通れる内側の面は、この線から wallThickness/2 内側になる。
	 */
	bounds: Vec2[];
	launch: LaunchSpec;
	elements: BoardElement[];
};
