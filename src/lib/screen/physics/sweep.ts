/**
 * ヘッドレス物理の掃引。
 *
 * パワーを 0〜100% で均等にサンプリングして投球し、穴ごとの入球数と異常
 * （盤外・壁抜け・レーン戻り・静止・未捕捉）を数える。DOM を使わない。
 *
 * 乱数は発射のばらつき（速度 ±0.2%、放出位置 ±0.5px）にだけ使い、穴の判定には使わない。
 * シードを固定すれば同じ結果になる。
 *
 * 静止の判定には救済（自動ナッジ）を入れない。玉が止まったままなら、それは
 * 盤面か物理の欠陥として `stuck` に数える。
 */
import { HOT_POCKET_ORDER } from '../../board/data';
import { captureAt, pocketTargets } from '../../board/capture';
import { distancePointPolygonBoundary, pointInPolygon } from '../../board/geometry';
import {
	createHotPocketState,
	hotPocketAfterCapture,
	hotPocketId,
	tickHotPocket,
	type HotPocketState
} from '../../board/hotPocket';
import { payoutFor } from '../../board/payout';
import { insideTulipBladeArea, tulipSpec } from '../../board/tulip';
import type { Board, Vec2 } from '../../board/types';
import { createHeadlessBoard, type TulipMode } from './headless';

export type SweepOptions = {
	/** 投球数。 */
	throws?: number;
	/** 乱数のシード。 */
	seed?: number;
	/** 1 投の上限秒数。 */
	maxSeconds?: number;
	/**
	 * チューリップの扱い（#17）。既定は `cycle`（8 秒周期の開閉を投球と並行して回す）。
	 * 掃引はタイマーを投球をまたいで進める（画面と同じ）。
	 */
	tulip?: TulipMode;
	/** 玉がこの秒数以上ほぼ動かなければ「詰まり」とみなす。 */
	staticLimitSeconds?: number;
	/** 各投の記録を残すか（フル掃引では切る）。 */
	keepThrows?: boolean;
};

/**
 * 進入 x の単調性で、これ以下の逆行は発射のぶれとして無視する（px）。
 * ぶれ（速度 ±0.2%、放出位置 ±0.5px）は進入 x で最大 ±3.6px、隣り合うパワーの差は約 0.7px。
 * これより大きい逆行は、パワーと進入位置の対応が崩れている。
 */
const MONOTONIC_TOLERANCE = 6;

/** 進入線は釘に触れ得る高さより、これだけ上で測る（px）。 */
const ENTRY_MARGIN = 10;

/**
 * 受け皿の帯（この y より下）で玉が静止していないかを別に数える。
 * 受け皿の仕切りや谷で玉が止まると、穴に入れずにそのまま残る。
 */
const TRAY_ZONE_Y = 860;

/** 受け皿の帯でこれ以上静止したら「受け皿で止まった」とみなす（秒）。 */
const TRAY_STATIC_LIMIT = 2;
/** 羽根の上でこれ以上静止したら「羽根の上で止まった」とみなす（秒）。 */
const BLADE_STATIC_LIMIT = 2;

export type SweepThrow = {
	index: number;
	power: number;
	/**
	 * 釘の列に入る前の進入 x（最初の釘の列の手前の線を横切った x。補間値）。
	 * 全投で取れる（除外しない）。
	 */
	entryX: number | null;
	/** 最初に釘へ触れた x（診断用。列の隙間を抜けた投球では大きく左へ飛ぶ）。 */
	firstContactX: number | null;
	/** 最初に触れた相手。 */
	firstContact: 'peg' | 'other' | 'none';
	pocketId: string | null;
	seconds: number;
	maxStaticSeconds: number;
	/** 受け皿の帯（y>860）で連続して静止した最長時間（秒）。 */
	trayStaticSeconds: number;
	/** 羽根の上で連続して静止した最長時間（秒）。 */
	bladeStaticSeconds: number;
	outOfBounds: boolean;
	wallPass: boolean;
	laneReturn: boolean;
	timedOut: boolean;
};

export type SweepReport = {
	throws: number;
	seed: number;
	/** 穴 ID → 入球数。 */
	captures: Record<string, number>;
	/** 穴 ID → 払い出しの合計（当たり穴の +2 を含む）。 */
	payouts: Record<string, number>;
	/** 払い出しの総計（球）。 */
	payoutTotal: number;
	/** 当たり穴で入った玉の数（穴 ID → 件数）。 */
	hotCaptures: Record<string, number>;
	missingPockets: string[];
	lost: number;
	/** 8 秒以上動かなかった投球の数（ナッジなし）。 */
	stuck: number;
	/** 受け皿の帯で 2 秒以上静止した投球の数。 */
	trayStuck: number;
	/** 受け皿の帯での最長静止時間（秒）。 */
	maxTrayStaticSeconds: number;
	/** 羽根の上（掃過域の近く）で 2 秒以上静止した投球の数（#17 の受け入れ条件）。 */
	bladeStuck: number;
	/** 羽根の上での最長静止時間（秒）。 */
	maxBladeStaticSeconds: number;
	/** チューリップの羽根が開いていた時間の割合。 */
	tulipOpenRatio: number;
	timedOut: number;
	outOfBounds: number;
	wallPasses: number;
	laneReturns: number;
	/** 天井（アーチ）に触れた投球の数（§5.3「弱い玉が天井で止まらない」の確認）。 */
	ceilingContacts: number;
	/** 玉の中心が最も上に来た高さ（設計 y、小さいほど上）。 */
	minY: number;
	/** パワーと進入 x の順位相関（全投の実測値。-1 に近いほど単調）。 */
	spearman: number;
	/** 相関に使った投球数（進入 x が取れた投球）。 */
	spearmanSamples: number;
	/** パワー順の隣接で、進入 x が tolerance を超えて右へ戻った回数。 */
	monotonicViolations: number;
	/** 進入線より前に釘・役物へ触れた投球（進入 x の測定が汚れている）。 */
	earlyContacts: number;
	/** 最初に釘へ触れた x の順位相関と違反件数（診断用。合否には使わない）。 */
	firstContactSpearman: number;
	firstContactViolations: number;
	/** パワー帯ごとの進入 x の中央値（弱 0-33% / 中 33-67% / 強 67-100%）。 */
	bandMedians: { weak: number | null; mid: number | null; strong: number | null };
	meanSeconds: number;
	maxStaticSeconds: number;
	ok: boolean;
	details: SweepThrow[];
};

const DEFAULT_THROWS = 500;
const DEFAULT_SEED = 20260101;
const DEFAULT_MAX_SECONDS = 10;
const DEFAULT_STATIC_LIMIT = 8;
/** これ以下の速さが続いたら「止まっている」とみなす（px/s）。 */
const STILL_SPEED = 8;

/** 再現性のある乱数（mulberry32）。 */
export function createRandom(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** 順位相関（Spearman）。同順位は平均順位で扱う。 */
export function spearman(a: number[], b: number[]): number {
	const n = Math.min(a.length, b.length);
	if (n < 3) return 0;

	const rank = (values: number[]): number[] => {
		const order = values.map((value, index) => ({ value, index })).sort((l, r) => l.value - r.value);
		const ranks = new Array<number>(values.length).fill(0);
		let i = 0;
		while (i < order.length) {
			let j = i;
			while (j + 1 < order.length && order[j + 1].value === order[i].value) j++;
			const average = (i + j) / 2 + 1;
			for (let k = i; k <= j; k++) ranks[order[k].index] = average;
			i = j + 1;
		}
		return ranks;
	};

	const ra = rank(a.slice(0, n));
	const rb = rank(b.slice(0, n));
	const mean = (n + 1) / 2;
	let num = 0;
	let da = 0;
	let db = 0;
	for (let i = 0; i < n; i++) {
		const x = ra[i] - mean;
		const y = rb[i] - mean;
		num += x * y;
		da += x * x;
		db += y * y;
	}
	if (da === 0 || db === 0) return 0;
	return num / Math.sqrt(da * db);
}

/** 中央値。 */
export function median(values: number[]): number | null {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

/** 玉の中心が壁の内側に入り込んでいないか（壁抜けの検出）。 */
function checkContainment(board: Board, point: Vec2): { outOfBounds: boolean; wallPass: boolean } {
	const { ballRadius, wallThickness } = board.dimensions;
	const inside = pointInPolygon(point, board.bounds);
	if (!inside) return { outOfBounds: true, wallPass: true };
	const clearance = distancePointPolygonBoundary(point, board.bounds) - wallThickness / 2;
	// 壁に触れるのは正常。玉の半径の半分より深くめり込んだら壁抜けとみなす。
	return { outOfBounds: false, wallPass: clearance < ballRadius * 0.5 };
}

function insideLane(board: Board, point: Vec2): boolean {
	const { lane } = board.launch;
	return (
		point.x > lane.x &&
		point.x < lane.x + lane.width &&
		point.y > lane.y &&
		point.y < lane.y + lane.height
	);
}

/**
 * 線分 from→to が円（center, radius）に入る最初の位置を返す。
 * すでに内側なら t=0。円に入らなければ null。
 */
function segmentCircleEntry(
	from: Vec2,
	to: Vec2,
	center: Vec2,
	radius: number
): { t: number; at: Vec2 } | null {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	const fx = from.x - center.x;
	const fy = from.y - center.y;
	const a = dx * dx + dy * dy;
	const c = fx * fx + fy * fy - radius * radius;

	if (c <= 0) return { t: 0, at: { ...from } };
	if (a < 1e-9) return null;

	const b = 2 * (fx * dx + fy * dy);
	const discriminant = b * b - 4 * a * c;
	if (discriminant < 0) return null;

	const root = Math.sqrt(discriminant);
	const t = (-b - root) / (2 * a);
	if (t < 0 || t > 1) return null;
	return { t, at: { x: from.x + dx * t, y: from.y + dy * t } };
}

/**
 * 掃引する。`throws` 投ぶんパワーを均等に割り当てる。
 */
export async function runSweep(board: Board, options: SweepOptions = {}): Promise<SweepReport> {
	const throws = Math.max(options.throws ?? DEFAULT_THROWS, 1);
	const seed = options.seed ?? DEFAULT_SEED;
	const maxSeconds = options.maxSeconds ?? DEFAULT_MAX_SECONDS;
	const staticLimit = options.staticLimitSeconds ?? DEFAULT_STATIC_LIMIT;
	const tulipMode: TulipMode = options.tulip ?? 'cycle';
	const keepThrows = options.keepThrows ?? true;

	const { pegRadius, ballRadius, fixedDt } = board.dimensions;
	const contactDistance = pegRadius + ballRadius;

	const pegCenters = board.elements
		.filter((element) => element.kind === 'peg' && element.shape.type === 'circle')
		.map((element) => (element.shape.type === 'circle' ? { ...element.shape.center } : { x: 0, y: 0 }));

	// 進入線 = 放出点より下で最初に来る釘の列の、玉の中心が触れる高さ。
	// この線より上には釘も役物も無い（設計の配置がそれを保証し、掃引が earlyContacts で検査する）。
	const rowsBelow = [...new Set(pegCenters.filter((peg) => peg.y > board.launch.point.y).map((peg) => peg.y))].sort(
		(a, b) => a - b
	);
	// 最初の列の「触れ得る高さ」よりさらに上で測る。ここなら必ず自由飛行で、
	// 釘に触れた後の跳ね返りで進入 x が汚れない。
	const freeLine =
		rowsBelow.length > 0 ? rowsBelow[0] - contactDistance - ENTRY_MARGIN : board.dimensions.height;
	// #13 の放出点はレーン上端より上にあるため、放出点が自由飛行の線より下になることがある。
	// その場合は第1列のすぐ上で測る（第1列は放出点の左にしか無く、どのパワーも x>1100 で
	// この高さを横切るので自由飛行のまま。汚れは earlyContacts が拾う）。
	const entryY =
		board.launch.point.y < freeLine
			? freeLine
			: rowsBelow.length > 0
				? rowsBelow[0] - ENTRY_MARGIN
				: board.dimensions.height;

	// 可動役物（風車の掃過円）。進入線より前に触れたら測定が汚れるので数える。
	const sweepers = board.elements
		.filter((element) => element.motion.type === 'rotate' && element.shape.type === 'circle')
		.map((element) => ({
			center: element.shape.type === 'circle' ? element.shape.center : { x: 0, y: 0 },
			radius: element.motion.type === 'rotate' ? element.motion.sweepRadius : 0
		}));

	const random = createRandom(seed);
	const physics = await createHeadlessBoard(board, { tulip: tulipMode });
	const pockets = board.elements.filter(
		(element) => element.kind === 'pocket' || element.kind === 'tulip'
	);
	// 捕捉は画面と同じ純関数で判定する（受け皿の帯では最も近い底穴へ割り当てる）。
	// チューリップは開いているステップだけ捕捉の対象に入れる（#17）。
	const closedTargets = pocketTargets(board, { tulipOpen: false });
	const openTargets = pocketTargets(board, { tulipOpen: true });
	const tulip = tulipSpec(board);
	let tulipOpenSteps = 0;
	let totalSteps = 0;

	const captures: Record<string, number> = {};
	const payouts: Record<string, number> = {};
	const hotCaptures: Record<string, number> = {};
	for (const pocket of pockets) {
		captures[pocket.id] = 0;
		payouts[pocket.id] = 0;
		hotCaptures[pocket.id] = 0;
	}
	let payoutTotal = 0;
	// 当たり穴は掃引の間ずっと回す（投球ごとに戻さない。#15 の本番も同じ）。
	let hot: HotPocketState = createHotPocketState(HOT_POCKET_ORDER);

	const details: SweepThrow[] = [];
	const powers: number[] = [];
	const entryXs: number[] = [];
	const firstContactPowers: number[] = [];
	const firstContactXs: number[] = [];
	let lost = 0;
	let stuck = 0;
	let trayStuck = 0;
	let maxTrayStaticSeconds = 0;
	let bladeStuck = 0;
	let maxBladeStaticSeconds = 0;
	let timedOut = 0;
	let outOfBounds = 0;
	let wallPasses = 0;
	let laneReturns = 0;
	let ceilingContacts = 0;
	let minY = board.dimensions.height;
	let earlyContacts = 0;
	let totalSeconds = 0;
	let maxStaticSeconds = 0;

	const maxSteps = Math.round(maxSeconds / fixedDt);

	for (let index = 0; index < throws; index++) {
		const power = (index + 0.5) / throws;
		physics.resetWindmills();
		// ぶれは発射だけに与える（速度 ±0.2%、放出位置 ±0.5px）。穴の判定には使わない。
		const handle = physics.throwBall(power, {
			speedScale: 1 + (random() * 2 - 1) * 0.002,
			dy: (random() * 2 - 1) * 0.5
		});

		let capturedPocket: string | null = null;
		let entryX: number | null = null;
		let firstContactX: number | null = null;
		let firstContact: SweepThrow['firstContact'] = 'none';
		let throwEarly = false;
		let steps = 0;
		let staticRun = 0;
		let throwMaxStatic = 0;
		let trayStaticRun = 0;
		let throwTrayStatic = 0;
		let bladeStaticRun = 0;
		let throwBladeStatic = 0;
		let throwWallPass = false;
		let throwOutOfBounds = false;
		let throwLaneReturn = false;
		let throwCeiling = false;
		let previous: Vec2 = physics.position(handle);

		while (steps < maxSteps) {
			physics.step();
			steps++;
			const point = physics.position(handle);

			if (firstContactX === null) {
				// 釘への最初の接触（線分と円の交差で厳密に求める）。
				let best: { t: number; at: Vec2 } | null = null;
				for (const peg of pegCenters) {
					const hit = segmentCircleEntry(previous, point, peg, contactDistance);
					if (hit && (!best || hit.t < best.t)) best = hit;
				}
				// 進入線より前に触れたら、進入 x の測定が汚れている（自由飛行でない）。
				if (best) {
					firstContactX = best.at.x;
					firstContact = 'peg';
					if (entryX === null) throwEarly = true;
				} else {
					for (const sweeper of sweepers) {
						const hit = segmentCircleEntry(previous, point, sweeper.center, sweeper.radius + ballRadius);
						if (hit) {
							firstContact = 'other';
							if (entryX === null) throwEarly = true;
							break;
						}
					}
				}
			}

			if (entryX === null && previous.y < entryY && point.y >= entryY) {
				const span = point.y - previous.y;
				const t = span > 1e-9 ? (entryY - previous.y) / span : 1;
				entryX = previous.x + (point.x - previous.x) * t;
			}

			const done = checkContainment(board, point);
			if (done.outOfBounds) throwOutOfBounds = true;
			if (done.wallPass) throwWallPass = true;
			if (point.y < minY) minY = point.y;
			if (!throwCeiling && point.y < board.dimensions.headerHeight) {
				// アーチ（外周）の内側の面に玉が触れたか。天井で止まる・滑るのを数える。
				const clearance =
					distancePointPolygonBoundary(point, board.bounds) - board.dimensions.wallThickness / 2;
				if (clearance <= ballRadius + 2) throwCeiling = true;
			}

			if (steps * fixedDt > 0.3 && insideLane(board, point)) throwLaneReturn = true;

			// 当たり穴の時計は投球に関係なく進む（6 秒で次へ）。
			hot = tickHotPocket(hot, fixedDt, HOT_POCKET_ORDER);

			// 盤外へ出た玉は捕捉扱いにしない（異常として数える）。
			const tulipOpen = physics.tulip().open;
			if (tulipOpen) tulipOpenSteps++;
			const pocket = done.outOfBounds
				? null
				: captureAt(point, tulipOpen ? openTargets : closedTargets);
			if (pocket) {
				capturedPocket = pocket.id;
				const hotId = hotPocketId(hot, HOT_POCKET_ORDER);
				const payout = payoutFor(pocket, hotId);
				captures[pocket.id] = (captures[pocket.id] ?? 0) + 1;
				payouts[pocket.id] = (payouts[pocket.id] ?? 0) + payout;
				payoutTotal += payout;
				if (pocket.id === hotId) hotCaptures[pocket.id] = (hotCaptures[pocket.id] ?? 0) + 1;
				hot = hotPocketAfterCapture(hot, [pocket.id], HOT_POCKET_ORDER);
				break;
			}
			previous = point;

			const still = physics.speed(handle) < STILL_SPEED;
			if (still) {
				staticRun += fixedDt;
				throwMaxStatic = Math.max(throwMaxStatic, staticRun);
			} else {
				staticRun = 0;
			}
			if (still && point.y >= TRAY_ZONE_Y) {
				trayStaticRun += fixedDt;
				throwTrayStatic = Math.max(throwTrayStatic, trayStaticRun);
			} else {
				trayStaticRun = 0;
			}
			// 羽根の上で止まっていないか（#17）。掃過域と閉・開の羽根の面の近くだけを数える。
			if (still && tulip && insideTulipBladeArea(tulip.center, tulip.radius, ballRadius, point)) {
				bladeStaticRun += fixedDt;
				throwBladeStatic = Math.max(throwBladeStatic, bladeStaticRun);
			} else {
				bladeStaticRun = 0;
			}
		}

		const seconds = steps * fixedDt;
		totalSteps += steps;
		physics.remove(handle);

		if (capturedPocket === null) {
			lost++;
			timedOut++;
		}
		if (throwMaxStatic >= staticLimit) stuck++;
		if (throwTrayStatic >= TRAY_STATIC_LIMIT) trayStuck++;
		maxTrayStaticSeconds = Math.max(maxTrayStaticSeconds, throwTrayStatic);
		if (throwBladeStatic >= BLADE_STATIC_LIMIT) bladeStuck++;
		maxBladeStaticSeconds = Math.max(maxBladeStaticSeconds, throwBladeStatic);
		if (throwOutOfBounds) outOfBounds++;
		if (throwWallPass) wallPasses++;
		if (throwLaneReturn) laneReturns++;
		if (throwCeiling) ceilingContacts++;
		if (throwEarly) earlyContacts++;

		totalSeconds += seconds;
		maxStaticSeconds = Math.max(maxStaticSeconds, throwMaxStatic);

		if (entryX !== null) {
			powers.push(power);
			entryXs.push(entryX);
		}
		if (firstContactX !== null) {
			firstContactPowers.push(power);
			firstContactXs.push(firstContactX);
		}

		if (keepThrows) {
			details.push({
				index,
				power,
				entryX,
				firstContactX,
				firstContact,
				pocketId: capturedPocket,
				seconds,
				maxStaticSeconds: throwMaxStatic,
				trayStaticSeconds: throwTrayStatic,
				bladeStaticSeconds: throwBladeStatic,
				outOfBounds: throwOutOfBounds,
				wallPass: throwWallPass,
				laneReturn: throwLaneReturn,
				timedOut: capturedPocket === null
			});
		}
	}

	physics.destroy();

	const missingPockets = pockets.filter((pocket) => (captures[pocket.id] ?? 0) === 0).map((pocket) => pocket.id);
	const rankCorrelation = entryXs.length >= 3 ? spearman(powers, entryXs) : 0;

	let monotonicViolations = 0;
	for (let i = 1; i < entryXs.length; i++) {
		if (entryXs[i] > entryXs[i - 1] + MONOTONIC_TOLERANCE) monotonicViolations++;
	}

	let firstContactViolations = 0;
	for (let i = 1; i < firstContactXs.length; i++) {
		if (firstContactXs[i] > firstContactXs[i - 1] + MONOTONIC_TOLERANCE) firstContactViolations++;
	}

	const band = (from: number, to: number): number | null =>
		median(powers.flatMap((power, i) => (power >= from && power < to ? [entryXs[i]] : [])));

	const report: SweepReport = {
		throws,
		seed,
		captures,
		payouts,
		payoutTotal,
		hotCaptures,
		missingPockets,
		lost,
		stuck,
		trayStuck,
		maxTrayStaticSeconds,
		bladeStuck,
		maxBladeStaticSeconds,
		tulipOpenRatio: totalSteps > 0 ? tulipOpenSteps / totalSteps : 0,
		timedOut,
		outOfBounds,
		wallPasses,
		laneReturns,
		ceilingContacts,
		minY,
		spearman: rankCorrelation,
		spearmanSamples: entryXs.length,
		monotonicViolations,
		earlyContacts,
		firstContactSpearman:
			firstContactXs.length >= 3 ? spearman(firstContactPowers, firstContactXs) : 0,
		firstContactViolations,
		bandMedians: { weak: band(0, 1 / 3), mid: band(1 / 3, 2 / 3), strong: band(2 / 3, 1.01) },
		meanSeconds: throws > 0 ? totalSeconds / throws : 0,
		maxStaticSeconds,
		ok:
			missingPockets.length === 0 &&
			lost === 0 &&
			stuck === 0 &&
			trayStuck === 0 &&
			bladeStuck === 0 &&
			outOfBounds === 0 &&
			wallPasses === 0 &&
			laneReturns === 0 &&
			ceilingContacts === 0 &&
			earlyContacts === 0 &&
			entryXs.length === throws &&
			monotonicViolations === 0 &&
			rankCorrelation <= -0.95,
		details
	};

	return report;
}

/** 報告を人が読む形にする。 */
export function formatSweepReport(report: SweepReport): string {
	const lines: string[] = [];
	const formatMedian = (value: number | null): string => (value === null ? '-' : value.toFixed(0));
	lines.push(
		`${report.throws}投 seed=${report.seed} ok=${report.ok} 平均${report.meanSeconds.toFixed(2)}s 最大静止${report.maxStaticSeconds.toFixed(1)}s`
	);
	lines.push(
		`入球: ${Object.entries(report.captures)
			.map(([id, count]) => `${id}=${count}`)
			.join(' ')}`
	);
	lines.push(
		`払い出し: 合計${report.payoutTotal}球 ` +
			Object.entries(report.payouts)
				.map(([id, total]) => `${id}=${total}`)
				.join(' ') +
			`（当たり穴の入球: ${Object.entries(report.hotCaptures)
				.filter(([, count]) => count > 0)
				.map(([id, count]) => `${id}=${count}`)
				.join(' ') || 'なし'}）`
	);
	lines.push(
		`異常: 未捕捉${report.lost} 詰まり${report.stuck} 盤外${report.outOfBounds} 壁抜け${report.wallPasses} レーン戻り${report.laneReturns} 天井接触${report.ceilingContacts}（最高点 y=${report.minY.toFixed(0)}）`
	);
	lines.push(
		`受け皿: 2秒以上静止${report.trayStuck}件 最長静止${report.maxTrayStaticSeconds.toFixed(2)}s（帯 y>860）`
	);
	lines.push(
		`チューリップ: 開いていた割合${(report.tulipOpenRatio * 100).toFixed(0)}% 羽根の上で2秒以上静止${report.bladeStuck}件 最長${report.maxBladeStaticSeconds.toFixed(2)}s`
	);
	lines.push(
		`進入x: 順位相関${report.spearman.toFixed(4)}（${report.spearmanSamples}投） 単調性違反${report.monotonicViolations}件 ` +
			`進入線より前の接触${report.earlyContacts}件`
	);
	lines.push(
		`パワー帯の進入x中央値: 弱${formatMedian(report.bandMedians.weak)} 中${formatMedian(report.bandMedians.mid)} 強${formatMedian(report.bandMedians.strong)}`
	);
	lines.push(
		`最初の釘接触x（診断）: 順位相関${report.firstContactSpearman.toFixed(4)} 違反${report.firstContactViolations}件`
	);
	if (report.missingPockets.length) lines.push(`未到達の穴: ${report.missingPockets.join(', ')}`);
	return lines.join('\n');
}
