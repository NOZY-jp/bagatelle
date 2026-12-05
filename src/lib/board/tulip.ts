/**
 * 中央チューリップの開閉（純粋・Rapier/Three 非依存）。設計書 §3.4。
 *
 * - **8 秒周期・2.5 秒開**。開く 1 秒前に、縮むリングと光で予告する。
 * - 羽根は 2 枚。閉じると口の上で屋根になり（中央が少し高い）、開くと左右へ退く。
 *   屋根は中央が高く左右へ 11.3° 傾くので、上に落ちた玉は必ず左右へ転がる（平坦な場所を作らない）。
 * - 閉じる瞬間に玉を挟まない: 閉じ始めに羽根の上（口の半径 + 玉の半径の内側）に玉がいれば
 *   0.3 秒だけ閉じるのを遅らせる。遅らせても残るときは、閉じる瞬間に横へ小さく押す。
 *   **玉は消さない**（捕捉もしない）。
 * - 開閉は画面のタイマーだけが決める。電話にもサーバーにも状態を送らない。
 *   サーバーは捕捉イベントの穴 ID から +3 を計算するだけ（payout.ts）。
 *
 * 座標は設計座標（1920×1080、左上原点・y 下向き）。角度は +x 軸から測り、y 下向きなので
 * 角度を増やすと画面上は時計回りになる。
 *
 * 羽根の形（#17 で実測して決めた。`bun test` の静的検証と `bun run test:sweep` が確認する）:
 * - 回転軸は口の中心の真上 (960, 680) = 屋根の頂点。2 枚で同じ軸を共有する。
 * - 閉: 右の羽根は軸から 15.9°（右下）に 72.8px で、先端が口の右の縁 (1030, 700)。
 *   左はその鏡映で (890, 700)。屋根は口の横幅いっぱいを覆い、頂点だけ 20px 高い。
 * - 開: 右の羽根は軸から 60°（右下）へ退き、先端は (996, 743)。左はその鏡映。
 *   開いた羽根は軸より下（口の下半分）に収まるので、玉の中心が入る上の半分は空く。
 * - 軸を口の縁（(1030,700) など）に置くと、退避の途中と退避先が釘 (1018,820)・(1092,680) の
 *   すぐ近くを通り、「玉が挟まれない」余白（表面間で玉の半径 40px）を保てない（#17 の実測）。
 *   中心の軸なら、羽根の掃過域が口のまわり（半径 + 8px 以内）に収まる。
 */
import { distancePointPolygonBoundary, pointInPolygon } from './geometry';
import type { Board, BoardElement, Vec2 } from './types';

/** 開閉の周期（秒）。 */
export const TULIP_CYCLE_SECONDS = 8;
/** 開いている時間（秒）。 */
export const TULIP_OPEN_SECONDS = 2.5;
/** 開く前の予告（秒）。 */
export const TULIP_WARNING_SECONDS = 1;
/** 羽根が開ききる／閉じきるまでの実時間（秒）。見た目と物理の角度を合わせる。 */
export const TULIP_OPEN_RAMP_SECONDS = 0.12;
/** 閉じ遅延（秒）。羽根の上に玉がいるときに閉じるのを待つ。 */
export const TULIP_CLOSE_DELAY_SECONDS = 0.3;
/** 遅らせても残った玉を横へ押す速さ（px/s）。消さない・捕捉しない。 */
export const TULIP_PUSH_SPEED = 220;
/** 予告の脈の周波数（Hz）。点滅は 3Hz 以下（設計書 §3.4・#17 の受け入れ条件）。 */
export const TULIP_WARNING_PULSE_HZ = 2;
/** 許す点滅の上限（Hz）。 */
export const TULIP_MAX_BLINK_HZ = 3;

/** 羽根の寸法（設計 px）。 */
export const TULIP_BLADE = {
	/** 厚み。両端は丸（物理はカプセル、描画も丸い端で描く）。 */
	thickness: 14,
	/** 屋根の頂点の、口の中心の高さからの持ち上げ（px）。傾きは atan(20/70) = 15.9°。 */
	apexLift: 20,
	/** 開いたときの向き（+x 軸から、右羽根）。左は 180° から引いた向き。 */
	openDeg: 60,
	/** 掃過域を検証で許す、口の円からの張り出し（px）。羽根の厚みの半分。 */
	envelopeAllowance: 8
} as const;

/** 屋根に許す最小の傾き（度）。これより緩いと玉が屋根の上で止まる。 */
export const TULIP_MIN_ROOF_TILT_DEG = 8;

const DEG = Math.PI / 180;
/** 開き始めの周期内の位置（5.5 秒）。 */
const OPEN_START = TULIP_CYCLE_SECONDS - TULIP_OPEN_SECONDS;
/** 予告の開始（4.5 秒）。 */
const WARNING_START = OPEN_START - TULIP_WARNING_SECONDS;

export type TulipPhase = 'closed' | 'warning' | 'open';

export type TulipPose = {
	phase: TulipPhase;
	/** 周期の中の位置（0..8 秒）。 */
	cycleSeconds: number;
	/** 羽根の開き具合 0..1（1 = 全開）。開閉のランプを含む。 */
	openness: number;
	/** 開いている残り秒（開でなければ 0）。 */
	openRemaining: number;
	/** 予告の進行 0..1（予告でなければ 0）。縮むリングに使う。 */
	warningProgress: number;
};

function clamp01(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.min(Math.max(value, 0), 1);
}

/** 経過秒から開閉の位相を出す。タイマーはこれ 1 本だけ。 */
export function tulipPoseAt(elapsed: number): TulipPose {
	const seconds = Number.isFinite(elapsed) ? Math.max(elapsed, 0) : 0;
	const cycleSeconds = seconds % TULIP_CYCLE_SECONDS;

	const phase: TulipPhase =
		cycleSeconds < WARNING_START ? 'closed' : cycleSeconds < OPEN_START ? 'warning' : 'open';

	let openness = 0;
	if (cycleSeconds >= OPEN_START) {
		const sinceOpen = cycleSeconds - OPEN_START;
		const untilClose = TULIP_CYCLE_SECONDS - cycleSeconds;
		openness =
			sinceOpen < TULIP_OPEN_RAMP_SECONDS
				? sinceOpen / TULIP_OPEN_RAMP_SECONDS
				: untilClose < TULIP_OPEN_RAMP_SECONDS
					? untilClose / TULIP_OPEN_RAMP_SECONDS
					: 1;
	}

	return {
		phase,
		cycleSeconds,
		openness: clamp01(openness),
		openRemaining: phase === 'open' ? TULIP_CYCLE_SECONDS - cycleSeconds : 0,
		warningProgress: phase === 'warning' ? (cycleSeconds - WARNING_START) / TULIP_WARNING_SECONDS : 0
	};
}

/**
 * 予告の脈（0..1）。2Hz の余弦なので、点滅は 3Hz 以下。
 * 描画はこれを使い、自前の点滅を作らない（受け入れ条件「点滅は 3Hz 以下」）。
 */
export function tulipWarningPulse(elapsed: number): number {
	const seconds = Number.isFinite(elapsed) ? Math.max(elapsed, 0) : 0;
	return 0.5 - 0.5 * Math.cos(seconds * TULIP_WARNING_PULSE_HZ * Math.PI * 2);
}

// ---------------------------------------------------------------------------
// 羽根の形
// ---------------------------------------------------------------------------

/** 羽根 1 枚。ヒンジ（回転軸）から先端へ伸びる太さ thickness の棒（両端は丸）。 */
export type BladeBar = { hinge: Vec2; tip: Vec2; thickness: number };

/** 羽根の長さ。ヒンジ（屋根の頂点）から口の縁まで。 */
export function bladeLength(radius: number): number {
	return Math.hypot(radius, TULIP_BLADE.apexLift);
}

/** 閉じた屋根の傾き（度）。中央が高く、左右の縁へ下る。 */
export function bladeClosedTiltDeg(radius: number): number {
	return (Math.atan2(TULIP_BLADE.apexLift, radius) * 180) / Math.PI;
}

/**
 * 羽根の回転軸。2 枚は口の中心の真上（屋根の頂点）で同じ軸を共有する。
 *
 * 縁（口の半径の位置）を軸にすると、退避先が釘 (1018,820)・(1092,680) の
 * 掃過域に掛かって「玉が挟まらない」余白（表面間 40px）を保てない（#17 の実測）。
 * 中心の軸なら、羽根の掃過域が口の中に収まり、釘・穴・壁から十分離れる。
 */
export function bladePivot(center: Vec2): Vec2 {
	return { x: center.x, y: center.y - TULIP_BLADE.apexLift };
}

function barFrom(hinge: Vec2, angleDeg: number, length: number): BladeBar {
	const angle = angleDeg * DEG;
	return {
		hinge: { ...hinge },
		tip: { x: hinge.x + length * Math.cos(angle), y: hinge.y + length * Math.sin(angle) },
		thickness: TULIP_BLADE.thickness
	};
}

/** チューリップの口（中心と半径）。盤面から引く。 */
export function tulipSpec(board: Board): { center: Vec2; radius: number; payout: number } | null {
	const element: BoardElement | undefined = board.elements.find((item) => item.kind === 'tulip');
	if (!element || element.shape.type !== 'circle') return null;
	return {
		center: { ...element.shape.center },
		radius: element.shape.radius,
		payout: element.payout ?? 0
	};
}

/**
 * 羽根 2 枚の角度。`openness` 0 = 閉（屋根）、1 = 開（左右へ退く）。
 * 見た目も物理もこの 1 か所だけを使う（角度がずれない）。
 */
export function tulipBlades(
	center: Vec2,
	radius: number,
	openness: number
): { left: BladeBar; right: BladeBar } {
	const t = clamp01(openness);
	const closed = bladeClosedTiltDeg(radius);
	const angle = closed + (TULIP_BLADE.openDeg - closed) * t;
	const length = bladeLength(radius);
	const pivot = bladePivot(center);
	return {
		right: barFrom(pivot, angle, length),
		left: barFrom(pivot, 180 - angle, length)
	};
}

/** 閉じた屋根（2 枚）。 */
export function tulipClosedBlades(center: Vec2, radius: number): { left: BladeBar; right: BladeBar } {
	return tulipBlades(center, radius, 0);
}

/** 開いた退避位置（2 枚）。 */
export function tulipOpenBlades(center: Vec2, radius: number): { left: BladeBar; right: BladeBar } {
	return tulipBlades(center, radius, 1);
}

/** 羽根の中心線（描画と物理の共通形）。 */
export function bladeSegment(bar: BladeBar): { from: Vec2; to: Vec2; thickness: number } {
	return { from: { ...bar.hinge }, to: { ...bar.tip }, thickness: bar.thickness };
}

/**
 * 羽根の面と釘の中心の最小距離。玉が羽根の端と釘の間に載って止まらないための値。
 *
 * 玉（半径 40）がそのまま落ちるには、羽根の面と釘の面の間に玉の直径 80px が要る。
 * 面の間隔 = 中心距離 − 釘の半径 − 羽根の厚み/2 なので、中心距離は
 * 80 + 13 + 7 = 100px。設計書 §4.4 の「可動役物と釘は表面間で玉の半径」より厳しいが、
 * 40px だと玉が羽根の端と釘の間の V に載って 2 秒以上止まる（#17 の掃引で実測）。
 */
export function bladePassGap(ballRadius: number, pegRadius: number): number {
	return ballRadius * 2 + pegRadius + TULIP_BLADE.thickness / 2;
}

/** 羽根の角度（度。+x 軸から、y 下向き）。 */
export function bladeAngleDeg(bar: BladeBar): number {
	return (Math.atan2(bar.tip.y - bar.hinge.y, bar.tip.x - bar.hinge.x) * 180) / Math.PI;
}

/** ヒンジの位置（描画の軸に使う。2 枚で同じ点）。 */
export function bladeHinges(center: Vec2): { left: Vec2; right: Vec2 } {
	const pivot = bladePivot(center);
	return { left: { ...pivot }, right: { ...pivot } };
}

// ---------------------------------------------------------------------------
// 掃過域（検証用）
// ---------------------------------------------------------------------------

/**
 * 羽根の掃過域（羽根ごとの凸多角形。ヒンジを頂点とする扇形）。
 *
 * 検証では、この形を静的な障害物と同じように扱う（設計書 §4.4 の 8）。
 * 半径は羽根の長さ + 厚み/2（羽根の外形が描く円）。円弧は 2° ごとに折れ線で近似する
 * （内側のずれは 79px × (1 - cos1°) = 0.01px。表面間隔 40px の判定には十分）。
 */
export function tulipSweptFans(center: Vec2, radius: number, stepDeg = 2): Vec2[][] {
	const reach = bladeLength(radius) + TULIP_BLADE.thickness / 2;
	const pivot = bladePivot(center);
	const closed = bladeClosedTiltDeg(radius);

	const arc: Vec2[] = [];
	for (let angle = closed; angle <= TULIP_BLADE.openDeg + 1e-9; angle += stepDeg) {
		arc.push({ x: pivot.x + reach * Math.cos(angle * DEG), y: pivot.y + reach * Math.sin(angle * DEG) });
	}
	arc.push({
		x: pivot.x + reach * Math.cos(TULIP_BLADE.openDeg * DEG),
		y: pivot.y + reach * Math.sin(TULIP_BLADE.openDeg * DEG)
	});

	const rightFan: Vec2[] = [{ ...pivot }, ...arc];
	const leftFan: Vec2[] = rightFan.map((point) => ({ x: 2 * center.x - point.x, y: point.y }));
	return [leftFan, rightFan];
}

// ---------------------------------------------------------------------------
// 挟まり防止・捕捉の可否
// ---------------------------------------------------------------------------

/**
 * 閉じる瞬間に羽根へ挟まれ得る位置か（玉の中心）。
 *
 * 口の半径 + 玉の半径の内側を「閉じる前に空けるべき場所」とする。閉じた屋根の上に載った玉
 * （中心は口の中心から 60px ほど上）も、閉じる途中の羽根の下にいる玉も、すべてこの円に入る。
 */
export function insideTulipClosingArea(
	center: Vec2,
	radius: number,
	ballRadius: number,
	point: Vec2
): boolean {
	return Math.hypot(point.x - center.x, point.y - center.y) <= radius + ballRadius;
}

/** 線分と点の距離。 */
function distanceToBar(bar: BladeBar, point: Vec2): number {
	const dx = bar.tip.x - bar.hinge.x;
	const dy = bar.tip.y - bar.hinge.y;
	const length2 = dx * dx + dy * dy;
	if (length2 === 0) return Math.hypot(point.x - bar.hinge.x, point.y - bar.hinge.y);
	const t = Math.max(
		0,
		Math.min(1, ((point.x - bar.hinge.x) * dx + (point.y - bar.hinge.y) * dy) / length2)
	);
	return Math.hypot(point.x - (bar.hinge.x + dx * t), point.y - (bar.hinge.y + dy * t));
}

/**
 * 羽根の上（掃過域と、閉・開の位置の羽根の面）に玉の中心があるか。
 * 掃引の「羽根の上で 2 秒以上止まらない」の判定に使う。
 */
export function insideTulipBladeArea(
	center: Vec2,
	radius: number,
	ballRadius: number,
	point: Vec2
): boolean {
	const reach = ballRadius + TULIP_BLADE.thickness / 2;
	for (const bar of Object.values(tulipClosedBlades(center, radius))) {
		if (distanceToBar(bar, point) <= reach) return true;
	}
	for (const bar of Object.values(tulipOpenBlades(center, radius))) {
		if (distanceToBar(bar, point) <= reach) return true;
	}
	for (const fan of tulipSweptFans(center, radius)) {
		if (pointInPolygon(point, fan)) return true;
		if (distancePointPolygonBoundary(point, fan) <= ballRadius) return true;
	}
	return false;
}

/** 押す向き（-1 = 左、+1 = 右）。口の中心より外側へ押す。 */
export function tulipPushDirection(center: Vec2, point: Vec2): -1 | 1 {
	return point.x < center.x ? -1 : 1;
}

/**
 * 閉じる瞬間に、羽根の上に残った玉へ与える速度。
 * 横（口の中心から外側）へ `TULIP_PUSH_SPEED`、縦はそのまま。玉は消さない。
 */
export function tulipPushVelocity(
	center: Vec2,
	point: Vec2,
	velocity: { x: number; y: number }
): { x: number; y: number } {
	return { x: tulipPushDirection(center, point) * TULIP_PUSH_SPEED, y: velocity.y };
}

// ---------------------------------------------------------------------------
// 状態（閉じ遅延つき）
// ---------------------------------------------------------------------------

export type TulipState = {
	/** 周期のタイマー（秒）。 */
	elapsed: number;
	/** 閉じ遅延の残り秒。 */
	hold: number;
	/** この「閉じ」で遅延を使ったか（全開に戻ると false に戻る）。 */
	delayed: boolean;
	/** いまの羽根の開き具合 0..1。 */
	openness: number;
};

export type TulipTick = {
	state: TulipState;
	/** このステップで閉じ遅延を始めた。 */
	delayed: boolean;
	/** このステップで遅延が尽き、羽根の上の玉を横へ押す必要がある。 */
	push: boolean;
};

/** 周期 0 の閉じた状態から始める。 */
export function createTulipState(): TulipState {
	return { elapsed: 0, hold: 0, delayed: false, openness: 0 };
}

/**
 * 1 ステップ進める。`blocked` は「閉じる前に空けるべき場所に玉がいるか」。
 *
 * - 閉じ始め（開 → 閉）に玉がいれば 0.3 秒待つ。待つ間は全開のまま（捕捉できる）。
 * - 待ってもしるく残っていれば `push` を立てる。呼び出し側が玉を横へ押す（消さない）。
 * - 遅延は「1 回の閉じ」につき 1 回だけ。玉が居座り続けても開閉は止まらない
 *   （遅らせても残れば押して閉じる）。
 */
export function tickTulip(
	state: TulipState,
	dt: number,
	options: { blocked?: boolean } = {}
): TulipTick {
	const step = Number.isFinite(dt) ? Math.max(dt, 0) : 0;
	const elapsed = state.elapsed + step;
	const pose = tulipPoseAt(elapsed);
	const blocked = options.blocked ?? false;

	let hold = Math.max(state.hold - step, 0);
	let usedDelay = state.delayed;
	let delayed = false;
	let push = false;

	// 「閉じ始め」= いまの開き具合より目標が小さい（開 → 閉の途中を含む）。
	const closing = state.openness > pose.openness;
	// 全開に戻ったら、次の閉じでまた遅らせてよい。
	if (pose.openness >= 1 && state.openness >= 1) usedDelay = false;

	if (closing && blocked && hold <= 0) {
		if (!usedDelay) {
			hold = TULIP_CLOSE_DELAY_SECONDS;
			usedDelay = true;
			delayed = true;
		} else {
			push = true;
		}
	}

	const openness = hold > 0 ? 1 : pose.openness;

	return {
		state: { elapsed, hold, delayed: usedDelay, openness },
		delayed,
		push
	};
}

/** 玉を捕捉してよいか（羽根が全開のときだけ口が開いている）。 */
export function tulipCaptureEnabled(state: TulipState): boolean {
	return state.openness >= 1;
}

/** 状態から位相を出す（描画用）。 */
export function tulipPoseOfState(state: TulipState): TulipPose {
	return tulipPoseAt(state.elapsed);
}
