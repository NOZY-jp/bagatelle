/**
 * 発射のリフト＋シュートの経路（純粋な幾何）。
 *
 * docs/game-design.md §5.2 の順序をそのまま式にする。
 *
 * 1. 発射レーンの底（玉の中心 ~1802,920）から真上へ等速で上がる。
 * 2. レーン上端で 90° 左へ曲がる。曲がり半径は 150px 以上。
 * 3. 曲がり終わりが放出点（`board.launch.point`）。ここで動的 body に切り替え、
 *    速度 `(-powerSpeed, board.launch.vy)` を与える。
 *
 * 玉はリフトの上ではキネマティックで、他の玉・釘と衝突しない（§5.2）。したがって
 * この経路は物理の結果ではなく、盤面データから決まる入力である。画面（world.ts）も
 * ヘッドレスの掃引（headless.ts / sweep.ts）も、放出速度はこのモジュールから取る。
 */
import type { Board, Rect, Vec2 } from './types';

/** 進入線を、釘に触れ得る高さよりさらに上へ取る余白（px）。sweep.ts と同じ値にする。 */
const ENTRY_MARGIN = 10;

/** リフトの速さ（設計 px/s）。§5.2 の「約1000px/s、所要約0.6秒」。 */
export const LIFT_SPEED = 1000;

/** 曲がりの最小半径（§5.2 の「150px以上」）。 */
export const LIFT_TURN_RADIUS_MIN = 150;

/**
 * 複数の玉をリフトに乗せるときの経路上の間隔（§5.2 の「140px程度ずらす」）。
 * 2.5 秒のクールダウンがあるので実際に重なるのは稀だが、重なっても玉が重ならないようにする。
 */
export const LIFT_SPACING = 140;

/** レーン底の玉の中心は、レーンの内法の底からこのだけ上に置く。 */
const ATTACH_LIFT_FROM_FLOOR = 68;

export type LiftPath = {
	/** レーンの中心線の x（玉の中心が通る）。 */
	laneX: number;
	/** リフトの始点（レーン底の玉の中心）。 */
	attach: Vec2;
	/** 曲がり始め（直線と円弧の継ぎ目）。 */
	turnStart: Vec2;
	/** 曲がりの中心。 */
	turnCenter: Vec2;
	/** 曲がり半径。 */
	radius: number;
	/** 放出点（= board.launch.point）。 */
	release: Vec2;
	/** 放出時の向き（単位ベクトル、左向き）。 */
	releaseDirection: Vec2;
	/** 経路の総長（px）。 */
	length: number;
	/** リフトの所要秒（length / speed）。 */
	duration: number;
	/** 速さ（px/s）。 */
	speed: number;
	/** 距離 d（px、始点から）の位置と向き。範囲外は両端に丸める。 */
	at(distance: number): { point: Vec2; direction: Vec2 };
	/** 描画用のポリライン（曲がりを含む）。 */
	samples: Vec2[];
};

function clamp01(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.min(Math.max(value, 0), 1);
}

/** パワー（0..1）から放出の速さ（px/s）を出す。§5.3 の線形対応。 */
export function releaseSpeed(board: Board, power: number): number {
	const { minSpeed, maxSpeed } = board.launch;
	return minSpeed + (maxSpeed - minSpeed) * clamp01(power);
}

/** パワー（0..1）から放出の速度ベクトルを出す。 */
export function releaseVelocity(board: Board, power: number): Vec2 {
	return { x: -releaseSpeed(board, power), y: board.launch.vy };
}

/** レーンの内法から、リフトの始点（玉の中心）を出す。 */
export function liftAttachPoint(lane: Rect): Vec2 {
	return { x: lane.x + lane.width / 2, y: lane.y + lane.height - ATTACH_LIFT_FROM_FLOOR };
}

/**
 * 盤面データからリフトの経路を作る。
 * 放出点がレーンの中心より左にあること（曲がりが 90° で成立する条件）を前提にする。
 */
export function createLiftPath(board: Board, speed = LIFT_SPEED): LiftPath {
	const lane = board.launch.lane;
	const laneX = lane.x + lane.width / 2;
	const attach = liftAttachPoint(lane);
	const release = { ...board.launch.point };

	// 90° の曲がり: 曲がり中心は放出点の真下、半径はレーン中心と放出点の距離。
	const radius = laneX - release.x;
	const turnCenter = { x: laneX - radius, y: release.y + radius };
	const turnStart = { x: laneX, y: release.y + radius };

	const lineLength = Math.max(attach.y - turnStart.y, 0);
	const arcLength = (radius * Math.PI) / 2;
	const length = lineLength + arcLength;

	const samples: Vec2[] = [{ ...attach }, { ...turnStart }];
	const steps = 24;
	for (let i = 1; i <= steps; i++) {
		const theta = -(Math.PI / 2) * (i / steps);
		samples.push({
			x: turnCenter.x + radius * Math.cos(theta),
			y: turnCenter.y + radius * Math.sin(theta)
		});
	}

	function at(distance: number): { point: Vec2; direction: Vec2 } {
		const d = Math.min(Math.max(Number.isFinite(distance) ? distance : 0, 0), length);
		if (d <= lineLength) {
			return { point: { x: laneX, y: attach.y - d }, direction: { x: 0, y: -1 } };
		}
		const s = d - lineLength;
		const theta = -s / Math.max(radius, 1e-6);
		return {
			point: {
				x: turnCenter.x + radius * Math.cos(theta),
				y: turnCenter.y + radius * Math.sin(theta)
			},
			// 円弧を θ の減少方向に進む。θ=0 で上向き、θ=-90° で左向き。
			direction: { x: Math.sin(theta), y: -Math.cos(theta) }
		};
	}

	return {
		laneX,
		attach,
		turnStart,
		turnCenter,
		radius,
		release,
		releaseDirection: { x: -1, y: 0 },
		length,
		duration: length / Math.max(speed, 1e-6),
		speed,
		at,
		samples
	};
}

/**
 * 放出点から自由飛行（衝突なし）したときの玉の中心の位置。
 * 放出検証（釘が飛翔帯に入っていないか）にだけ使う。
 */
export function freeFlightPoint(board: Board, power: number, seconds: number): Vec2 {
	const velocity = releaseVelocity(board, power);
	const g = board.dimensions.gravity;
	return {
		x: board.launch.point.x + velocity.x * seconds,
		y: board.launch.point.y + velocity.y * seconds + 0.5 * g * seconds * seconds
	};
}

export type LaunchCorridorViolation = {
	pegId: string;
	pegCenter: Vec2;
	power: number;
	distance: number;
	required: number;
};

/**
 * 放出点から第1列の釘の高さまで自由飛行する帯に、釘が入っていないかを調べる。
 *
 * 玉が最初の釘に触れる位置はパワーで決まる。ここに釘があると、進入 x を測る前に玉が弾かれ、
 * パワーと落下位置の対応が崩れる（§5.3 の単調性が壊れる）。全パワー帯の放物線を標本化し、
 * すべての釘との最短距離が `ballRadius + pegRadius + margin` 以上であることを要求する。
 */
export function findLaunchCorridorViolations(
	board: Board,
	options: { margin?: number; samples?: number } = {}
): LaunchCorridorViolation[] {
	const margin = options.margin ?? 2;
	const samples = options.samples ?? 200;
	const { ballRadius, pegRadius, fixedDt } = board.dimensions;
	const required = ballRadius + pegRadius + margin;

	// 放物線を追うのは「進入線」まで。進入線は掃引（sweep.ts）が進入 x を測る高さで、
	// 放出点より下で最初に来る釘の列から、玉と釘が触れ得る距離と余白を引いた高さ。
	// つまり、ここまでに釘が無ければ、進入 x は釘に触れる前の自由飛行で測れる。
	// 進入線より下で釘に当たるのは正常な遊びなので検査しない（そこまで含めると、
	// 釘の列そのものが違反になり、盤面を作れなくなる）。
	const contactDistance = ballRadius + pegRadius;
	const rowsBelow = [
		...new Set(
			board.elements
				.filter((element) => element.kind === 'peg' && element.shape.type === 'circle')
				.map((element) => (element.shape.type === 'circle' ? element.shape.center.y : 0))
				.filter((y) => y > board.launch.point.y)
		)
	].sort((a, b) => a - b);
	const stopY =
		rowsBelow.length > 0
			? rowsBelow[0] - contactDistance - ENTRY_MARGIN
			: board.dimensions.height;

	const pegs = board.elements.filter((element) => element.kind === 'peg' && element.shape.type === 'circle');
	const violations = new Map<string, LaunchCorridorViolation>();

	for (let i = 0; i <= samples; i++) {
		const power = i / samples;
		for (let t = 0; t < 6; t += fixedDt * 2) {
			const point = freeFlightPoint(board, power, t);
			if (point.y > stopY) break;
			for (const peg of pegs) {
				if (peg.shape.type !== 'circle') continue;
				const distance = Math.hypot(point.x - peg.shape.center.x, point.y - peg.shape.center.y);
				if (distance >= required) continue;
				const previous = violations.get(peg.id);
				if (!previous || distance < previous.distance) {
					violations.set(peg.id, {
						pegId: peg.id,
						pegCenter: peg.shape.center,
						power,
						distance,
						required
					});
				}
			}
		}
	}

	return [...violations.values()];
}
