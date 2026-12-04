/**
 * ヘッドレス物理の掃引。
 *
 * パワーを 0〜100% で均等にサンプリングして投球し、穴ごとの入球数と異常
 * （盤外・壁抜け・レーン戻り・静止・未捕捉）を数える。DOM を使わない。
 *
 * 乱数は発射のばらつき（速度 ±1%、放出位置 ±2px）にだけ使い、穴の判定には使わない。
 * シードを固定すれば同じ結果になる。
 */
import { distancePointPolygonBoundary, pointInPolygon } from '../../board/geometry';
import type { Board, Vec2 } from '../../board/types';
import { createHeadlessBoard } from './headless';

export type SweepOptions = {
	/** 投球数。 */
	throws?: number;
	/** 乱数のシード。 */
	seed?: number;
	/** 1 投の上限秒数。 */
	maxSeconds?: number;
	/** チューリップを開けた状態で投げるか。 */
	tulipOpen?: boolean;
	/** 玉がこの秒数以上ほぼ動かなければ「詰まり」とみなす。 */
	staticLimitSeconds?: number;
	/** 各投の記録を残すか（フル掃引では切る）。 */
	keepThrows?: boolean;
};

export type SweepThrow = {
	index: number;
	power: number;
	/** 釘の列に入る前の x 座標。 */
	entryX: number | null;
	pocketId: string | null;
	seconds: number;
	maxStaticSeconds: number;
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
	missingPockets: string[];
	lost: number;
	stuck: number;
	timedOut: number;
	outOfBounds: number;
	wallPasses: number;
	laneReturns: number;
	/** パワーと進入 x の順位相関（-1 に近いほど単調）。 */
	/** パワーと進入 x の順位相関。釘の列の手前で役物に触れなかった投球だけで測る。 */
	spearman: number;
	/** 順位相関に使った投球数。 */
	spearmanSamples: number;
	/** 自動ナッジを入れた回数（詰まりの兆候）。 */
	nudges: number;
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
/** 止まってからこの秒数で自動ナッジ（設計上の救済）。 */
const NUDGE_AFTER = 1;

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
 * 掃引する。`throws` 投ぶんパワーを均等に割り当てる。
 */
export async function runSweep(board: Board, options: SweepOptions = {}): Promise<SweepReport> {
	const throws = Math.max(options.throws ?? DEFAULT_THROWS, 1);
	const seed = options.seed ?? DEFAULT_SEED;
	const maxSeconds = options.maxSeconds ?? DEFAULT_MAX_SECONDS;
	const staticLimit = options.staticLimitSeconds ?? DEFAULT_STATIC_LIMIT;
	const tulipOpen = options.tulipOpen ?? true;
	const keepThrows = options.keepThrows ?? true;

	const pegs = board.elements.filter((element) => element.kind === 'peg' && element.shape.type === 'circle');
	const firstPegY = pegs.length
		? Math.min(...pegs.map((element) => (element.shape.type === 'circle' ? element.shape.center.y : Infinity)))
		: board.trayCaptureY;
	const entryY = firstPegY - board.dimensions.pegRadius - board.dimensions.ballRadius;

	// 釘の列に入る前に玉を弾く役物（風車の掃過円）。進入 x の単調性は、
	// ここに触れずに釘の列へ入った投球だけで測る（発射そのものの性質を見るため）。
	const sweepers = board.elements
		.filter((element) => element.motion.type === 'rotate' && element.shape.type === 'circle')
		.map((element) => ({
			center: element.shape.type === 'circle' ? element.shape.center : { x: 0, y: 0 },
			radius:
				element.motion.type === 'rotate'
					? element.motion.sweepRadius
					: element.shape.type === 'circle'
						? element.shape.radius
						: 0
		}));

	const random = createRandom(seed);
	const physics = await createHeadlessBoard(board, { tulipOpen });
	const pockets = board.elements.filter(
		(element) => element.kind === 'pocket' || (element.kind === 'tulip' && tulipOpen)
	);

	const captures: Record<string, number> = {};
	for (const pocket of pockets) captures[pocket.id] = 0;

	const details: SweepThrow[] = [];
	let lost = 0;
	let stuck = 0;
	let timedOut = 0;
	let outOfBounds = 0;
	let wallPasses = 0;
	let laneReturns = 0;
	const cleanPowers: number[] = [];
	const cleanEntryXs: number[] = [];
	let totalSeconds = 0;
	let maxStaticSeconds = 0;
	let nudgeCount = 0;

	const maxSteps = Math.round(maxSeconds / board.dimensions.fixedDt);

	for (let index = 0; index < throws; index++) {
		const power = (index + 0.5) / throws;
		physics.resetWindmills();
		// ぶれは発射だけに与える（速度 ±0.3%、放出位置 ±1px）。穴の判定には使わない。
		const handle = physics.throwBall(power, {
			speedScale: 1 + (random() * 2 - 1) * 0.003,
			dy: (random() * 2 - 1) * 1
		});

		let capturedPocket: string | null = null;
		let entryX: number | null = null;
		let steps = 0;
		let staticRun = 0;
		let entryDeflected = false;
		let throwMaxStatic = 0;
		let throwWallPass = false;
		let throwOutOfBounds = false;
		let throwLaneReturn = false;

		let previous: Vec2 | null = null;

		while (steps < maxSteps) {
			physics.step();
			steps++;
			const point = physics.position(handle);

			if (entryX === null) {
				for (const sweeper of sweepers) {
					const d = Math.hypot(point.x - sweeper.center.x, point.y - sweeper.center.y);
					if (d <= sweeper.radius + board.dimensions.ballRadius + 2) entryDeflected = true;
				}
				if (point.y >= entryY) {
					// 1 ステップの刻み（最大 12.5px）を補間して進入 x を求める。
					entryX =
						previous && point.y !== previous.y
							? previous.x + ((point.x - previous.x) * (entryY - previous.y)) / (point.y - previous.y)
							: point.x;
				}
			}

			const done = checkContainment(board, point);
			if (done.outOfBounds) throwOutOfBounds = true;
			if (done.wallPass) throwWallPass = true;

			if (steps / 120 > 0.3 && insideLane(board, point)) throwLaneReturn = true;

			const pocket = physics.pocketAt(point);
			if (pocket) {
				capturedPocket = pocket.id;
				break;
			}
			if (point.y > board.trayCaptureY) {
				const near = physics.nearestBottomPocket(point);
				if (near) {
					capturedPocket = near.id;
					break;
				}
			}

			previous = point;

			if (physics.speed(handle) < STILL_SPEED) {
				staticRun += board.dimensions.fixedDt;
				throwMaxStatic = Math.max(throwMaxStatic, staticRun);
				if (staticRun > NUDGE_AFTER) {
					// 自動ナッジ（設計 4.4-9 の救済）。乱数は使わない。
					physics.nudge(handle, { x: (random() * 2 - 1) * 900, y: 1400 });
					nudgeCount++;
					staticRun = 0;
				}
			} else {
				staticRun = 0;
			}
		}

		const seconds = steps * board.dimensions.fixedDt;
		physics.remove(handle);

		const isTimedOut = capturedPocket === null;
		if (isTimedOut) lost++;
		timedOut += isTimedOut ? 1 : 0;
		if (throwMaxStatic >= staticLimit) stuck++;
		if (throwOutOfBounds) outOfBounds++;
		if (throwWallPass) wallPasses++;
		if (throwLaneReturn) laneReturns++;

		if (capturedPocket) captures[capturedPocket] = (captures[capturedPocket] ?? 0) + 1;
		totalSeconds += seconds;
		maxStaticSeconds = Math.max(maxStaticSeconds, throwMaxStatic);
		if (entryX !== null && !entryDeflected) {
			cleanPowers.push(power);
			cleanEntryXs.push(entryX);
		}

		if (keepThrows) {
			details.push({
				index,
				power,
				entryX,
				pocketId: capturedPocket,
				seconds,
				maxStaticSeconds: throwMaxStatic,
				outOfBounds: throwOutOfBounds,
				wallPass: throwWallPass,
				laneReturn: throwLaneReturn,
				timedOut: isTimedOut
			});
		}
	}

	physics.destroy();

	const missingPockets = pockets.filter((pocket) => (captures[pocket.id] ?? 0) === 0).map((pocket) => pocket.id);
	// 進入 x はパワーが強いほど小さい（左）ので、-1 に近いほど単調。
	const rankCorrelation = cleanEntryXs.length >= 3 ? spearman(cleanPowers, cleanEntryXs) : 0;
	const report: SweepReport = {
		throws,
		seed,
		captures,
		missingPockets,
		lost,
		stuck,
		timedOut,
		outOfBounds,
		wallPasses,
		laneReturns,
		spearman: rankCorrelation,
		spearmanSamples: cleanEntryXs.length,
		nudges: nudgeCount,
		meanSeconds: throws > 0 ? totalSeconds / throws : 0,
		maxStaticSeconds,
		ok:
			missingPockets.length === 0 &&
			lost === 0 &&
			stuck === 0 &&
			outOfBounds === 0 &&
			wallPasses === 0 &&
			laneReturns === 0 &&
			rankCorrelation <= -0.95,
		details
	};

	return report;
}

/** 報告を人が読む形にする。 */
export function formatSweepReport(report: SweepReport): string {
	const lines: string[] = [];
	lines.push(
		`${report.throws}投 seed=${report.seed} ok=${report.ok} 平均${report.meanSeconds.toFixed(2)}s 最大静止${report.maxStaticSeconds.toFixed(1)}s`
	);
	lines.push(
		`入球: ${Object.entries(report.captures)
			.map(([id, count]) => `${id}=${count}`)
			.join(' ')}`
	);
	lines.push(
		`異常: 未捕捉${report.lost} 詰まり${report.stuck} 盤外${report.outOfBounds} 壁抜け${report.wallPasses} レーン戻り${report.laneReturns}`
	);
	lines.push(
		`パワーと進入xの順位相関: ${report.spearman.toFixed(3)}（${report.spearmanSamples}投で測定） 自動ナッジ${report.nudges}回`
	);
	if (report.missingPockets.length) lines.push(`未到達の穴: ${report.missingPockets.join(', ')}`);
	return lines.join('\n');
}
