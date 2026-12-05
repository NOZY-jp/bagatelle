/**
 * 演出の点滅（脈）の周波数（#18）。光過敏への配慮で **3Hz 以下** に固定する。
 * 描画はこの値だけを使い、その場で周期を作らない（テストで上限を固定する）。
 */
import { TULIP_WARNING_PULSE_HZ } from '../../board/tulip';

export const PULSE = {
	/** 許す点滅の上限（Hz）。設計書 §7.3。 */
	maxHz: 3,
	/** 当たり穴のリングとビーム。1.05 秒で 1 回（≈0.95Hz）。 */
	hotPocketHz: 1 / 1.05,
	/** チューリップの予告（#17 から据え置き。2Hz）。 */
	tulipWarningHz: TULIP_WARNING_PULSE_HZ,
	/** 開いている間の口の光。脈ではなく一定（点滅しない）。 */
	tulipOpenHz: 0
} as const;

/** 脈の値 0..1。`hz` が 0 なら常に 1（点滅しない）。 */
export function pulse01(seconds: number, hz: number): number {
	if (!(hz > 0)) return 1;
	const t = Number.isFinite(seconds) ? seconds : 0;
	return 0.5 - 0.5 * Math.cos(t * hz * Math.PI * 2);
}

/** 画面で使う点滅の周波数（テストで全部 3Hz 以下を確かめる）。 */
export function pulseFrequencies(): number[] {
	return [PULSE.hotPocketHz, PULSE.tulipWarningHz, PULSE.tulipOpenHz].filter((hz) => hz > 0);
}
