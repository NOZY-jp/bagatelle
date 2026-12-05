/**
 * 玉のトレイル（尾）の長さ（#18）。描画に依存しない純関数。
 *
 * 設計書 §7.2・Issue #18:
 * - 速い玉ほど尾が長い（遅い玉は短い）。
 * - 24 球 / 40 球でも描画の負荷が増えない。玉が多いときは 1 球あたりの点を減らす。
 * - 画面の間引き（40 球超）と両立する。
 *
 * 尾の点は物理（world.ts）が 34px 間隔で最大 14 点ためる。ここはそのうち何点を描くかだけを決める。
 */
export const TRAIL = {
	/** 物理が記録する間隔（px）。world.ts の TRAIL_STEP と揃える。 */
	spacing: 34,
	/** 物理がためる最大点。world.ts の TRAIL_MAX と揃える。 */
	maxPoints: 8,
	/** これ以上速いと最大の長さになる（px/s）。 */
	fastSpeed: 1100,
	/** これ以下は最短（px/s）。 */
	slowSpeed: 120,
	/** 最短・最長の点。尾は短く保つ（設計書 §7.2 の「短い尾」）。14 点（476px）は長すぎる。 */
	minPoints: 2,
	/** 玉が多いときに 1 球あたり何点までにするか（24 球 / 32 球）。 */
	busyBallCount: 24,
	busyPoints: 5,
	heavyBallCount: 32,
	heavyPoints: 3
} as const;

/**
 * 1 球あたりに描く尾の点。`speed` は px/s、`ballCount` は盤面の玉数。
 * 速いほど長く、玉が多いほど短い（合計の描画量を一定に保つ）。
 */
export function trailPointsFor(
	speed: number,
	ballCount: number,
	options: { lift?: boolean } = {}
): number {
	// リフトの玉はカップに乗っているので尾は短く固定する。
	if (options.lift) return 3;

	const fast = Math.max(TRAIL.fastSpeed, TRAIL.slowSpeed + 1);
	const t = Math.min(Math.max((Number.isFinite(speed) ? speed - TRAIL.slowSpeed : 0) / (fast - TRAIL.slowSpeed), 0), 1);
	const bySpeed = Math.round(TRAIL.minPoints + (TRAIL.maxPoints - TRAIL.minPoints) * t);

	// 玉が多いときは尾を短くする（40 球でも 1 フレームの描画量を増やさない）。
	const cap =
		ballCount > TRAIL.heavyBallCount
			? TRAIL.heavyPoints
			: ballCount > TRAIL.busyBallCount
				? TRAIL.busyPoints
				: TRAIL.maxPoints;

	return Math.min(bySpeed, cap);
}
