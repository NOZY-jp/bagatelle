/**
 * リフトの時間管理（純粋・Rapier 非依存）。
 *
 * 玉はリフトの経路 `LiftPath` 上を等速で進み、総長に達したら放出する。
 * 複数の玉が同時にリフトへ入ったときは、経路上で `LIFT_SPACING` だけ後ろにずらす。
 *
 * 画面（world.ts）はこの関数の結果でキネマティック body を動かし、放出で動的 body に切り替える。
 */
import { LIFT_SPACING, type LiftPath } from '../../board/launchPath';

export type LiftProgress = {
	/** 経路上の距離（px）。0 = レーン底。 */
	distance: number;
	/** 待ち時間（秒）。0 になるまで distance は進めない。 */
	delay: number;
};

/**
 * 新しくリフトに乗る玉が、前の玉との間隔を空けるためにレーン底で待つ秒数。
 * 前に玉がいなければ 0。前の玉が間隔より手前にいれば、その差を埋める時間だけ待つ。
 */
export function liftDelayFor(
	frontDistance: number | null,
	spacing = LIFT_SPACING,
	speed = 1000
): number {
	if (frontDistance === null) return 0;
	const gap = Math.max(spacing - frontDistance, 0);
	return gap / Math.max(speed, 1e-6);
}

/**
 * 経過時間ぶん進める。放出したかを返す（distance が総長以上になったら true）。
 */
export function advanceLift(progress: LiftProgress, dt: number, path: LiftPath): boolean {
	if (progress.delay > 0) {
		progress.delay = Math.max(0, progress.delay - dt);
		return false;
	}
	progress.distance = Math.min(progress.distance + path.speed * dt, path.length);
	return progress.distance >= path.length;
}
