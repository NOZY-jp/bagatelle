/**
 * 穴の捕捉判定（純粋・Rapier/Three 非依存）。
 *
 * 設計書 §9.3。乱数も速度も使わず、その時点の玉の中心だけで決める。
 *
 * - 中穴・増玉穴・チューリップは、玉の中心が口の円（半径は穴の定義）の内側に入った時点で捕捉する。
 *   見た目のリングより内側で判定するので、縁をかすった玉を理不尽に取らない。
 * - 底穴は受け皿の領域（`TRAY_CAPTURE_Y` より下）に入った時点で、最も近い底穴へ割り当てる。
 *   口の円に入るのを待たないので、仕切りの上や縁で止まっても取りこぼさない（ロスト 0）。
 * - 同じフレーム（同じ物理ステップ）に複数の玉が入っても、すべて返す。
 *   二重捕捉は呼び出し側の `captured` 集合で防ぐ（捕捉した玉は物理から外す）。
 *
 * 画面（physics/world.ts）とヘッドレス掃引（physics/sweep.ts）が同じ関数を使う。
 */
import type { Board, PocketRole, Vec2 } from './types';

/** 捕捉に使う穴の最小情報。盤面要素から作る（`pocketTargets`）。 */
export type PocketTarget = {
	id: string;
	x: number;
	y: number;
	radius: number;
	role: PocketRole;
	payout: number;
};

/**
 * 受け皿の帯の上端（設計 y）。これより下の玉は、口の円に入っていなくても
 * 最も近い底穴へ割り当てる（§3.2「どの玉も必ずどれかに入る」）。
 * 底穴の口の上端は y=930-56=874 なので、口の円に入る判定より先にこの帯で拾う。
 */
export const TRAY_CAPTURE_Y = 915;

/**
 * 盤面から捕捉対象の穴を取り出す。
 *
 * チューリップは**開いているときだけ**捕捉する（#17）。既定は閉（対象外）。
 * #14 では「常に開」として扱っていたが、開閉を画面のタイマーが持つようになったので、
 * 呼び出し側が `tulipOpen` を明示する（画面は羽根が全開のステップだけ true にする）。
 */
export function pocketTargets(board: Board, options: { tulipOpen?: boolean } = {}): PocketTarget[] {
	const tulipOpen = options.tulipOpen ?? false;
	const targets: PocketTarget[] = [];

	for (const element of board.elements) {
		if (element.kind !== 'pocket' && element.kind !== 'tulip') continue;
		if (element.shape.type !== 'circle') continue;
		if (element.kind === 'tulip' && !tulipOpen) continue;
		const role = element.pocketRole ?? (element.kind === 'tulip' ? 'tulip' : 'mid');
		targets.push({
			id: element.id,
			x: element.shape.center.x,
			y: element.shape.center.y,
			radius: element.shape.radius,
			role,
			payout: element.payout ?? 0
		});
	}

	return targets;
}

/** 受け皿の領域で、最も近い底穴。同距離なら ID の小さい方（決定的）。 */
export function nearestBottomPocket(point: Vec2, pockets: PocketTarget[]): PocketTarget | null {
	let best: PocketTarget | null = null;
	let bestDistance = Infinity;

	for (const pocket of pockets) {
		if (pocket.role !== 'bottom') continue;
		const distance = Math.hypot(point.x - pocket.x, point.y - pocket.y);
		const closer = distance < bestDistance - 1e-9;
		const tie = Math.abs(distance - bestDistance) <= 1e-9 && best !== null && pocket.id < best.id;
		if (closer || tie) {
			best = pocket;
			bestDistance = distance;
		}
	}

	return best;
}

/**
 * 玉の中心が入った穴。入っていなければ null。
 *
 * `inside` は「玉が盤の内側にいるか」。掃引は盤外へ出た玉を捕捉扱いにしないため false を渡す。
 * 画面の物理は壁で閉じているので既定の true でよい。
 */
export function captureAt(
	point: Vec2,
	pockets: PocketTarget[],
	options: { inside?: boolean } = {}
): PocketTarget | null {
	if (options.inside ?? true) {
		if (point.y > TRAY_CAPTURE_Y) {
			const bottom = nearestBottomPocket(point, pockets);
			if (bottom) return bottom;
		}
	}

	// 口の円の内側。複数の口が重なる配置は無いが、あっても深い方（中心に近い方）を決定的に選ぶ。
	let best: PocketTarget | null = null;
	let bestScore = Infinity;
	for (const pocket of pockets) {
		const distance = Math.hypot(point.x - pocket.x, point.y - pocket.y);
		if (distance > pocket.radius) continue;
		const score = distance / pocket.radius;
		const deeper = score < bestScore - 1e-9;
		const tie = Math.abs(score - bestScore) <= 1e-9 && best !== null && pocket.id < best.id;
		if (deeper || tie) {
			best = pocket;
			bestScore = score;
		}
	}

	return best;
}

export type BallProbe = { ballId: number; point: Vec2 };
export type PocketCapture = { ballId: number; pocket: PocketTarget };

/**
 * 同じステップの複数の玉をまとめて判定する。
 *
 * `captured` に入っている玉は飛ばす（二重捕捉しない）。捕捉した玉は集合に足すので、
 * 同じ集合で二度呼んでも 2 回目は空になる。
 */
export function capturePoints(
	probes: BallProbe[],
	pockets: PocketTarget[],
	captured: Set<number> = new Set(),
	options: { inside?: boolean } = {}
): PocketCapture[] {
	const events: PocketCapture[] = [];

	for (const probe of probes) {
		if (captured.has(probe.ballId)) continue;
		const pocket = captureAt(probe.point, pockets, options);
		if (!pocket) continue;
		captured.add(probe.ballId);
		events.push({ ballId: probe.ballId, pocket });
	}

	return events;
}
