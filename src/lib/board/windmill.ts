/**
 * 風車（#18）の形状と回転（純粋・Rapier/Three 非依存）。設計書 §4.2・§4.4 の 8。
 *
 * - 2 基。羽根 4 枚、回転中心から羽根の先端まで 65px、羽根の太さ 20px。
 * - 回転はキネマティック（物理エンジンでは位置を毎ステップ与える）。1.2 rad/s。
 *   速すぎると玉が不自然に飛ぶので 1.0〜1.5 rad/s に収める。
 * - 2 基は逆方向に回す（`direction`）。
 * - **検証に使う掃過円は「半径 65 + 羽根の太さ 20」= 85px**。Issue #18 の指定どおり、
 *   羽根の外形が描く円より外側を保守的に障害物として扱う（#11 の静的検証・到達性）。
 *   周囲の釘・穴・壁との表面間隔は玉の直径以上（`clearance`）を要求する。
 *
 * 座標は設計座標（1920×1080、左上原点・y 下向き）。角度は +x 軸から測り、
 * y 下向きなので角度を増やすと画面上は時計回りになる。
 */
import type { Vec2 } from './types';

/** 回転の向き。+1 = 角度が増える（画面上は時計回り）、-1 = 逆。 */
export type WindmillDirection = 1 | -1;

/** 羽根 1 枚（中心から先端へ伸びる太さ thickness の棒。両端は丸）。 */
export type WindmillBlade = { hinge: Vec2; tip: Vec2; thickness: number };

export const WINDMILL = {
	/** 羽根の枚数。 */
	bladeCount: 4,
	/** 回転中心から羽根の先端まで（px）。 */
	radius: 65,
	/** 羽根の太さ（px）。 */
	bladeThickness: 20,
	/** 回転数（rad/s）。設計書 §4.2 の 1.2。 */
	angularSpeed: 1.2,
	/** 許す回転数の範囲（rad/s）。これを外れると玉が不自然に飛ぶ。 */
	minAngularSpeed: 1.0,
	maxAngularSpeed: 1.5,
	/**
	 * 検証に使う掃過円の半径（px）。Issue #18 の「半径65＋羽根の太さ」。
	 * 羽根の外形（sqrt(65²+10²)=65.8px）より大きい、保守的な障害物。
	 */
	sweepRadius: 85,
	/**
	 * 掃過円と周囲（釘・穴・壁）の表面間隔の下限（px）。
	 * 玉の直径 80px。これ未満だと玉が風車と周囲の間で挟まる。
	 */
	clearance: 80,
	/** 検証の丸め（px）。 */
	epsilon: 0.01
} as const;

/** 検証で使う掃過円。 */
export function windmillSweptCircle(center: Vec2): { center: Vec2; radius: number } {
	return { center: { ...center }, radius: WINDMILL.sweepRadius };
}

/**
 * 4 枚の羽根の形。`angle` は 1 枚目の向き（rad、+x 軸から）。
 * 見た目も物理もこの 1 か所から作る（角度がずれない）。
 */
export function windmillBlades(center: Vec2, angle: number): WindmillBlade[] {
	const blades: WindmillBlade[] = [];
	for (let i = 0; i < WINDMILL.bladeCount; i++) {
		const a = angle + (i * Math.PI * 2) / WINDMILL.bladeCount;
		blades.push({
			hinge: { ...center },
			tip: {
				x: center.x + WINDMILL.radius * Math.cos(a),
				y: center.y + WINDMILL.radius * Math.sin(a)
			},
			thickness: WINDMILL.bladeThickness
		});
	}
	return blades;
}

/** 時刻 `elapsed` 秒の回転角（rad）。向きは ±1。 */
export function windmillAngleAt(
	elapsed: number,
	direction: WindmillDirection,
	speed = WINDMILL.angularSpeed
): number {
	const seconds = Number.isFinite(elapsed) ? Math.max(elapsed, 0) : 0;
	return direction * speed * seconds;
}

/** 回転数が許す範囲か。 */
export function windmillSpeedAllowed(speed: number): boolean {
	return (
		Number.isFinite(speed) &&
		Math.abs(speed) >= WINDMILL.minAngularSpeed - WINDMILL.epsilon &&
		Math.abs(speed) <= WINDMILL.maxAngularSpeed + WINDMILL.epsilon
	);
}
