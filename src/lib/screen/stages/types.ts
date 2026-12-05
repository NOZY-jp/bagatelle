/**
 * ステージ定義の型。
 *
 * 盤面は「部品（パーツ）の集まり」として宣言する。座標は工作盤の板面座標で、
 * x は板の幅方向（左が負）、z は板を下る方向（手前が正）。y は板の上方向で、
 * 物理では使わない（玉は板の上を転がる）。
 *
 * 1 単位 = 100 mm。玉の半径 0.08 は、コリント盤の完成素材（/lab/corinth）と
 * 同じ寸法で、ガラス玉・真鍮釘・輪ゴムをそのまま流用できる。
 *
 * このファイルは Three.js にも Rapier にも依存しない。新しいステージは
 * この型のオブジェクトを 1 つ書いて `STAGES` に登録するだけで増やせる。
 */
import type { GameRules } from '../rules';

export const BALL_RADIUS = 0.08;
/** 玉の直径。釘・穴・壁・リングの間隔と厚みの基準。 */
export const BALL_DIAMETER = BALL_RADIUS * 2;
/** 板（底板）の厚さ。玉が穴に半分沈む深さの基準になる。 */
export const BOARD_THICKNESS = 0.16;
/** 立ち真鍮釘の軸の半径（見た目と当たりの両方）。 */
export const NAIL_RADIUS = 0.0165;
/** 台の傾き（度）。重力はこの傾きの成分として z 方向に働く。 */
export const DEFAULT_SLOPE_DEG = 16;

export type Vec2 = { x: number; z: number };

/** 盤面途中の穴。埋めるべき目標で、玉が増える穴ではない。 */
export type HoleSpec = {
	id: string;
	/** 穴の中心。 */
	x: number;
	z: number;
	/** 口の半径。玉の半径より大きく、玉 1 個が沈んで上半分を出す。 */
	radius: number;
};

/** 下部ポケット。数字のあるポケットに入るとその数だけ手持ちが増え、
 * 数字なし（payout 0）はハズレ。並び順は左から右。
 *
 * `/screen` のポケットは**右のレーンに載らない位置**までしか届かない。
 * レーンの仕切り（`stage/arch.ts` の `lane.wallX`）から右は発射レーンなので、
 * 6 つの枠は盤の中央から左へ寄せて並べる（`parts.pocketRow`）。
 */
export type PocketSpec = {
	id: string;
	/** 獲得できる玉数。0 はハズレ。 */
	payout: number;
	/** 仕切りの内法の幅。 */
	width: number;
};

/** 立ち真鍮釘。1 本ずつ置く。列・格子は parts.ts のビルダーで作る。 */
export type NailSpec = Vec2 & { id?: string };

/** 輪ゴムバンパー。2 本または 3 本の釘に掛けた輪ゴム。 */
export type BumperSpec = {
	id: string;
	label: string;
	/** ゴムの色（ステージごとに少し違えてよい）。 */
	tint: string;
	/** ゴムが掛かる釘の位置。2 点なら平たいバー、3 点なら三角。 */
	points: Vec2[];
};

/**
 * 鹿威し（ししおどし）。板の上に置いた、上から見て逆 T 字の羽根。
 *
 * 羽根は xz 平面上の逆 T 字（一直線の横棒と、その中央から上向き -z へ
 * 直角に伸びる縦棒）。高さは釘と同じくらいで、根元（交点）に刺した釘を
 * y 軸まわりの回転軸にして自由に回る。動力は無く、玉の重みと衝突だけで
 * 左右のストッパー釘のあいだを行き来する。
 *
 * 0° は縦棒が上向き（-z）の状態。羽根は -45°〜+45° で、左右下の
 * ストッパー釘に横棒の端が当たって止まる。玉は縦棒と横棒で作る 90° の
 * V 字ポケットで受け、重みで羽根が回ると横棒を伝って外へ転がり出る。
 * 羽根は倒れた側のストッパーに留まるので、次の玉は反対側の V 字に入り、
 * 左右交互に振り分けられる。
 */
export type ShishiSpec = {
	id: string;
	/** 回転軸（横棒と縦棒の交点）の板面座標。 */
	x: number;
	z: number;
	/** 横棒の全長。 */
	width: number;
	/** 縦棒の長さ（0° のとき上向き -z へ伸びる）。 */
	stem: number;
	/** 羽根の板に平行な厚み。 */
	thickness: number;
	/** 羽根の高さ（板からの高さ。釘と同じくらい）。 */
	height: number;
	/** 回転の上限（度）。45 で左右 45°。 */
	limitDeg: number;
	/** 羽根の色（パステルのプラスチック）。 */
	tint: string;
};

/** 真鍮釘を軸に、ビー玉の衝突で回る風車。x / z は軸の位置。 */
export type SpinnerSpec = Vec2 & {
	id: string;
	/** 羽根の掃過半径。 */
	radius: number;
	tint: string;
	/** 羽根の輪郭を左右反転する。 */
	mirrored?: boolean;
	/** 板に垂直な軸まわりの初期角度（ラジアン）。 */
	angle?: number;
} & (
	| { shape?: 'blades'; bladeCount?: 3 | 4 | 6 }
	| { shape: 'crescent'; bladeCount?: never }
);

/** 吊りリングの素材プリセット。見た目と物理（質量・反発・音）の両方に効く。 */
export type HangingRingMaterial = 'wood' | 'brass' | 'resin';

/**
 * 釘から糸で吊るされ、ビー玉が当たると振り子のように揺れるリング障害物。
 *
 * `x` / `z` は糸を結び付ける釘の位置。リングは盤面の傾斜重力（+z 方向）で
 * 垂れ下がり、ビー玉の衝突で振り子のように揺れて減衰する。
 */
export type HangingRingSpec = Vec2 & {
	id: string;
	/** リングの外半径。外径（2 * radius）が玉の直径（0.16）より大きいこと。 */
	radius: number;
	/** リングの高さ方向の厚み（省略時は玉の直径 0.16）。 */
	thickness?: number;
	/** リングの輪の径方向太さ（省略時は外半径に応じた自然な太さ）。 */
	bandWidth?: number;
	/** 釘からリング外縁の結び目までの糸の長さ（省略時は 0.28）。 */
	stringLength?: number;
	/** リングの質量（省略時は体積と素材密度から自動算出）。 */
	mass?: number;
	/** 振り子の減衰係数（1/s、省略時は 0.55）。 */
	damping?: number;
	/** ビー玉との反発係数（省略時は素材に応じた既定値）。 */
	restitution?: number;
	/** リングの素材感（省略時は 'wood'）。 */
	material?: HangingRingMaterial;
	/** リングの色（省略時は素材に応じた既定色）。 */
	tint?: string;
	/** 初期の振り子角（ラジアン、0 が真下 +z、正が右 +x。省略時は 0）。 */
	initialAngle?: number;
};

/** ガイド木片・仕切り。板に立てた木の帯で、玉を導く。 */
export type GuideSpec = {
	id: string;
	from: Vec2;
	to: Vec2;
	/** 帯の厚さ（板に平行な方向）。 */
	thickness?: number;
	/** 板からの高さ。 */
	height?: number;
};

/** 盤面の寸法と発射台。 */
export type BoardSpec = {
	/** 板の内法の半分の幅（x は -innerHalfX..+innerHalfX）。 */
	innerHalfX: number;
	/** 板の奥（z が小さい側）。 */
	backZ: number;
	/** 板の手前（z が大きい側）。 */
	frontZ: number;
	wallThickness: number;
	wallHeight: number;
	/** 台の傾き（度）。省略時は DEFAULT_SLOPE_DEG。 */
	slopeDeg?: number;
	/** 発射台の玉の中心。 */
	launch: Vec2;
	/** 強さ 0..1 に対応する初速（m/s）。 */
	launchSpeed: { min: number; max: number };
	/**
	 * 下部ポケットの列が占める x の範囲（内法）。右に発射レーンがある盤は
	 * レーンの仕切りの左で止める（省略時は -innerHalfX..+innerHalfX）。
	 * 幅の合計はこの範囲に一致させる（`parts.pocketRow` に渡す）。
	 */
	pocketSpan?: { from: number; to: number };
	/**
	 * 下部ポケットの入口（z）。玉の中心がここを越えたら、x でポケットを決める。
	 * 省略時は frontZ - wallThickness。
	 */
	pocketZ?: number;
};

/** 1 面ぶんのステージ。 */
export type StageDefinition = {
	id: string;
	/** 画面に出す名前。 */
	name: string;
	/** 切り替え UI に出す一言。 */
	tagline: string;
	rules: GameRules;
	board: BoardSpec;
	holes: HoleSpec[];
	/** 左から右の並び。合計の幅は板の内法の幅に一致させる。 */
	pockets: PocketSpec[];
	nails: NailSpec[];
	bumpers: BumperSpec[];
	spinners?: SpinnerSpec[];
	hangingRings?: HangingRingSpec[];
	guides: GuideSpec[];
	/** 鹿威し。省略時は無し（既存ステージはそのまま動く）。 */
	shishi?: ShishiSpec[];
};
