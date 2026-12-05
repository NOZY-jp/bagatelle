/**
 * 盤面データから作る Rapier の世界（DOM 非依存）。
 *
 * `BOARD`（src/lib/board/data.ts）だけを読み、ブラウザの API を一切使わない。
 * 画面のスクリーンも、ヘッドレスの掃引テストも、この同じ関数で盤面を作る。
 * WASM の初期化はプロセスで 1 回だけ行う（Rapier の init は冪等だが、待ち合わせを 1 つにまとめる）。
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { releaseSpeed, releaseVelocity } from '../../board/launchPath';
import {
	createTulipState,
	insideTulipClosingArea,
	tickTulip,
	tulipCaptureEnabled,
	tulipPoseAt,
	tulipPushVelocity,
	tulipSpec,
	type TulipPose,
	type TulipState
} from '../../board/tulip';
import type { Board, BoardElement, Vec2 } from '../../board/types';
import { WINDMILL } from '../../board/windmill';
import { createTulipBlades, type TulipBladeBodies } from './tulipBlades';

let rapierReady: Promise<void> | null = null;

/** Rapier の WASM を初期化する。何度呼んでも実体は 1 回。 */
export function initRapier(): Promise<void> {
	rapierReady ??= RAPIER.init().then(() => undefined);
	return rapierReady;
}

/** チューリップの動かし方。 */
export type TulipMode = 'cycle' | 'open' | 'closed';

export type BallHandle = {
	id: number;
	body: RAPIER.RigidBody;
};

export type HeadlessBoardOptions = {
	/**
	 * チューリップの扱い（#17）。既定は `cycle`（8 秒周期の開閉をヘッドレスでも回す）。
	 * `open` / `closed` は形の検証用に固定する。
	 */
	tulip?: TulipMode;
	/** 釘の反発係数（既定は盤面の既定値）。 */
	pegRestitution?: number;
	/** 風車の角速度（rad/s）。 */
	windmillAngularSpeed?: number;
};

export type HeadlessBoard = {
	world: RAPIER.World;
	/** 発射レーンの放出点から玉を出す。power は 0..1。 */
	throwBall(
		power: number,
		options?: { speedScale?: number; dx?: number; dy?: number }
	): BallHandle;
	step(): void;
	/** 玉の中心。 */
	position(handle: BallHandle): Vec2;
	/** 玉の速さ（px/s）。 */
	speed(handle: BallHandle): number;
	remove(handle: BallHandle): void;
	/** その座標で玉の中心が穴の口の内側に入っている穴。 */
	pocketAt(point: Vec2): BoardElement | null;
	/** 指定の位置・速度で玉を置く（形状の検証用。発射のばらつきは入れない）。 */
	dropBall(point: Vec2, velocity?: Vec2): BallHandle;
	/** 風車の角度を 0 に戻す（投球ごとに再現できるようにする）。 */
	resetWindmills(): void;
	/** 風車のいまの角度（rad・向きを含む）と回転数。テストと描画の確認用。 */
	windmills(): { id: string; angle: number; direction: 1 | -1; speed: number }[];
	/** チューリップのいまの状態（テストと掃引の確認用）。 */
	tulip(): {
		mode: TulipMode;
		phase: TulipPose['phase'];
		openness: number;
		open: boolean;
		/** 閉じ遅延の残り秒。 */
		hold: number;
	};
	/** チューリップのタイマーを 0 に戻す。 */
	resetTulip(): void;
	/** 羽根の当たり判定（形の確認用）。 */
	blades(): ReturnType<TulipBladeBodies['bars']> | null;
	destroy(): void;
};

const PEG_RESTITUTION = 0.5;
const WALL_RESTITUTION = 0;
const BALL_RESTITUTION = 0.2;
const FRICTION = 0.05;
/** 釘は磨かれた金属なので摩擦なし。玉が釘の頂点で静止するのを防ぐ。 */
const PEG_FRICTION = 0;

function wallSegments(board: Board): { from: Vec2; to: Vec2; thickness: number }[] {
	const segments: { from: Vec2; to: Vec2; thickness: number }[] = [];

	for (let i = 0; i < board.bounds.length; i++) {
		const from = board.bounds[i];
		const to = board.bounds[(i + 1) % board.bounds.length];
		segments.push({ from, to, thickness: board.dimensions.wallThickness });
	}

	for (const element of board.elements) {
		if (element.kind !== 'wall' || !element.solid) continue;
		if (element.shape.type === 'segment') {
			segments.push({ from: element.shape.from, to: element.shape.to, thickness: element.shape.thickness });
		}
	}

	return segments;
}

/**
 * 盤面データから Rapier の世界を作る。玉は都度追加する。
 */
export async function createHeadlessBoard(
	board: Board,
	options: HeadlessBoardOptions = {}
): Promise<HeadlessBoard> {
	await initRapier();

	const { ballRadius, wallThickness } = board.dimensions;
	const tulipMode: TulipMode = options.tulip ?? 'cycle';
	const tulip = tulipSpec(board);
	const pegRestitution = options.pegRestitution ?? PEG_RESTITUTION;

	const world = new RAPIER.World({ x: board.dimensions.gravityX, y: board.dimensions.gravity, z: 0 });
	world.timestep = board.dimensions.fixedDt;
	// Rapier の線速度の上限は 400 * lengthUnit。設計座標をそのまま使うので単位を上げる。
	world.integrationParameters.lengthUnit = 100;

	for (const { from, to, thickness } of wallSegments(board)) {
		const dx = to.x - from.x;
		const dy = to.y - from.y;
		const length = Math.hypot(dx, dy);
		if (length === 0) continue;
		const angle = Math.atan2(dy, dx);
		const body = world.createRigidBody(
			RAPIER.RigidBodyDesc.fixed()
				.setTranslation((from.x + to.x) / 2, (from.y + to.y) / 2, 0)
				.setRotation({ x: 0, y: 0, z: Math.sin(angle / 2), w: Math.cos(angle / 2) })
		);
		world.createCollider(
			RAPIER.ColliderDesc.cuboid(length / 2 + thickness / 2, thickness / 2, thickness / 2)
				.setRestitution(WALL_RESTITUTION)
				// 玉側の反発係数に引き上げられないように Min で合成する
				.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
				.setFriction(FRICTION),
			body
		);
	}

	// 受け皿の仕切りのような面で塞ぐバリア。凸包の固定 body にする。
	for (const element of board.elements) {
		if (element.kind !== 'wall' || !element.solid || element.shape.type !== 'polygon') continue;
		const hull = RAPIER.ColliderDesc.convexHull(
			new Float32Array(element.shape.points.flatMap((point) => [point.x, point.y, 0]))
		);
		if (!hull) continue;
		const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
		world.createCollider(
			hull
				.setRestitution(WALL_RESTITUTION)
				.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
				.setFriction(FRICTION),
			body
		);
	}

	const windmills: {
		id: string;
		body: RAPIER.RigidBody;
		pivot: Vec2;
		/** 回転の向き（+1 / -1）。2 基は逆方向（#18）。 */
		direction: 1 | -1;
		/** 角速度（rad/s）。 */
		speed: number;
		/** いまの角度（rad）。 */
		angle: number;
	}[] = [];

	for (const element of board.elements) {
		if (!element.solid) continue;
		const shape = element.shape;

		if (element.kind === 'peg' && shape.type === 'circle') {
			const body = world.createRigidBody(
				RAPIER.RigidBodyDesc.fixed().setTranslation(shape.center.x, shape.center.y, 0)
			);
			world.createCollider(
				RAPIER.ColliderDesc.ball(shape.radius).setRestitution(pegRestitution).setFriction(PEG_FRICTION),
				body
			);
			continue;
		}

		if (element.kind === 'windmill' && shape.type === 'circle' && element.motion.type === 'rotate') {
			const { pivot, sweepRadius } = element.motion;
			const body = world.createRigidBody(
				RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pivot.x, pivot.y, 0)
			);
			// 羽根 4 枚（#18）。2 本の直方体を直交させて 4 枚にする。太さは WINDMILL.bladeThickness。
			const half = WINDMILL.bladeThickness / 2;
			world.createCollider(
				RAPIER.ColliderDesc.cuboid(WINDMILL.radius, half, half)
					.setRestitution(pegRestitution)
					.setFriction(FRICTION),
				body
			);
			world.createCollider(
				RAPIER.ColliderDesc.cuboid(half, WINDMILL.radius, half)
					.setRestitution(pegRestitution)
					.setFriction(FRICTION),
				body
			);
			windmills.push({
				id: element.id,
				body,
				pivot,
				direction: element.motion.direction,
				speed: options.windmillAngularSpeed ?? element.motion.angularSpeed,
				angle: 0
			});
			continue;
		}
	}

	// チューリップの羽根（キネマティック）。閉時は屋根になり、開時は左右へ退く（#17）。
	const blades = tulip && tulipMode !== 'closed' ? createTulipBlades(world, board) : null;
	let tulipState: TulipState = createTulipState();
	const tulipModeOpenness = tulipMode === 'open' ? 1 : 0;
	if (tulipMode === 'closed') {
		// 閉を固定するときは、口を丸ごと塞ぐ（#11・#14 と同じ保守的なバリア）。
		if (tulip) {
			const body = world.createRigidBody(
				RAPIER.RigidBodyDesc.fixed().setTranslation(tulip.center.x, tulip.center.y, 0)
			);
			world.createCollider(
				RAPIER.ColliderDesc.ball(tulip.radius)
					.setRestitution(WALL_RESTITUTION)
					.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
					.setFriction(FRICTION),
				body
			);
		}
	} else {
		blades?.setOpenness(tulipMode === 'open' ? 1 : 0);
	}

	const pockets = board.elements.filter((element) => element.kind === 'pocket');

	/** いま玉を捕捉してよいか（開閉はタイマーだけが決める）。 */
	function tulipOpen(): boolean {
		if (!tulip) return false;
		if (tulipMode === 'open') return true;
		if (tulipMode === 'closed') return false;
		return tulipCaptureEnabled(tulipState);
	}

	/** 閉じる前に空けるべき場所（口の半径 + 玉の半径）に玉がいるか。 */
	function closingBlocked(): boolean {
		if (!tulip || tulipMode !== 'cycle') return false;
		for (const ball of balls) {
			const { x, y } = ball.body.translation();
			if (insideTulipClosingArea(tulip.center, tulip.radius, ballRadius, { x, y })) return true;
		}
		return false;
	}

	/** 遅らせても残った玉を横へ小さく押す（消さない・捕捉しない）。 */
	function pushBallsOffBlades(): void {
		if (!tulip) return;
		for (const ball of balls) {
			const { x, y } = ball.body.translation();
			if (!insideTulipClosingArea(tulip.center, tulip.radius, ballRadius, { x, y })) continue;
			const velocity = tulipPushVelocity(tulip.center, { x, y }, ball.body.linvel());
			ball.body.setLinvel({ x: velocity.x, y: velocity.y, z: 0 }, true);
		}
	}
	let nextBallId = 1;
	const balls = new Set<BallHandle>();

	function createBall(x: number, y: number, velocity: Vec2): BallHandle {
		const body = world.createRigidBody(
			RAPIER.RigidBodyDesc.dynamic()
				.setTranslation(x, y, 0)
				.enabledTranslations(true, true, false)
				.lockRotations()
				.setLinearDamping(0.05)
				.setCcdEnabled(true)
				// 眠らせない。釘の頂点で速度が 0 になると sleep して重力に反応しなくなり、
				// そのまま「詰まり」になる（seed 7 の 2 件がこれだった）。
				.setCanSleep(false)
		);
		world.createCollider(
			RAPIER.ColliderDesc.ball(ballRadius).setRestitution(BALL_RESTITUTION).setFriction(FRICTION),
			body
		);
		body.setLinvel({ x: velocity.x, y: velocity.y, z: 0 }, true);

		const handle: BallHandle = { id: nextBallId++, body };
		balls.add(handle);
		return handle;
	}

	function dropBall(point: Vec2, velocity: Vec2 = { x: 0, y: 0 }): BallHandle {
		return createBall(point.x, point.y, velocity);
	}

	/**
	 * 放出点から投げる。速度は画面と同じ `releaseVelocity`（launchPath.ts）から取り、
	 * リフトの終端で動的 body に切り替わる瞬間と厳密に同じ条件にする。
	 */
	function throwBall(
		power: number,
		throwOptions: { speedScale?: number; dx?: number; dy?: number } = {}
	): BallHandle {
		const velocity = releaseVelocity(board, power);
		const speed = releaseSpeed(board, power) * (throwOptions.speedScale ?? 1);
		const x = board.launch.point.x + (throwOptions.dx ?? 0);
		const y = board.launch.point.y + (throwOptions.dy ?? 0);

		return createBall(x, y, { x: -speed, y: velocity.y });
	}

	/** 風車の角速度（rad/s）。既定は盤面データ（#18: 1.2）。 */
	let windmillAngle = 0;

	function step() {
		if (tulipMode === 'cycle' && blades) {
			const tick = tickTulip(tulipState, board.dimensions.fixedDt, { blocked: closingBlocked() });
			tulipState = tick.state;
			blades.setOpenness(tulipState.openness);
			if (tick.push) pushBallsOffBlades();
		} else if (blades) {
			blades.setOpenness(tulipModeOpenness);
		}

		if (windmills.length > 0) {
			windmillAngle += board.dimensions.fixedDt;
			for (const mill of windmills) {
				mill.angle = mill.direction * mill.speed * windmillAngle;
				const half = mill.angle / 2;
				mill.body.setNextKinematicRotation({
					x: 0,
					y: 0,
					z: Math.sin(half),
					w: Math.cos(half)
				});
			}
		}
		world.step();
	}

	function position(handle: BallHandle): Vec2 {
		const { x, y } = handle.body.translation();
		return { x, y };
	}

	function speed(handle: BallHandle): number {
		const velocity = handle.body.linvel();
		return Math.hypot(velocity.x, velocity.y);
	}

	function remove(handle: BallHandle) {
		world.removeRigidBody(handle.body);
		balls.delete(handle);
	}

	function pocketAt(point: Vec2): BoardElement | null {
		const open = tulipOpen();
		for (const pocket of pockets) {
			if (pocket.shape.type !== 'circle') continue;
			const { center, radius } = pocket.shape;
			if (Math.hypot(point.x - center.x, point.y - center.y) <= radius) return pocket;
		}

		if (tulip && open) {
			const { center, radius } = tulip;
			if (Math.hypot(point.x - center.x, point.y - center.y) <= radius) {
				return board.elements.find((element) => element.kind === 'tulip') ?? null;
			}
		}

		return null;
	}

	function resetWindmills() {
		windmillAngle = 0;
		for (const mill of windmills) {
			mill.angle = 0;
			mill.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
			mill.body.setNextKinematicRotation({ x: 0, y: 0, z: 0, w: 1 });
		}
	}

	return {
		world,
		throwBall,
		step,
		position,
		speed,
		remove,
		pocketAt,
		dropBall,
		resetWindmills,
		windmills: () =>
			windmills.map((mill, index) => ({
				id: mill.id || `windmill-${index}`,
				angle: mill.angle,
				direction: mill.direction,
				speed: mill.speed
			})),
		tulip: () => ({
			mode: tulipMode,
			phase: tulipPoseAt(tulipState.elapsed).phase,
			openness: tulipMode === 'cycle' ? tulipState.openness : tulipModeOpenness,
			open: tulipOpen(),
			hold: tulipMode === 'cycle' ? tulipState.hold : 0
		}),
		resetTulip: () => {
			tulipState = createTulipState();
			blades?.setOpenness(0);
		},
		blades: () => blades?.bars() ?? null,
		destroy: () => {
			world.free();
		}
	};
}
