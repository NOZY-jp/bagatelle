/**
 * Rapier の盤面。玉は z 方向を固定した 3D 球で、実質 2D として扱う。
 * このモジュールはブラウザでだけ読み込む（Rapier の WASM 初期化を含むため）。
 *
 * 盤面の形状は BOARD（src/lib/board/data.ts）から作る。座標はワールド座標
 * （原点は画面中央・y 上向き・単位は設計 px）。描画側は同じ変換を config.ts で行う。
 */
import RAPIER from '@dimforge/rapier3d-compat';
import {
	applyThrowSpread,
	FIXED_DT,
	MAX_BALLS,
	MAX_FRAME_DT,
	MAX_SUBSTEPS,
	PEG_FRICTION,
	RESTITUTION_BALL,
	RESTITUTION_PEG,
	RESTITUTION_WALL,
	SPAWN_SPREAD,
	toDesign,
	toWorld,
	type BoardLayout,
	type Vec2
} from '../config';

export type BallState = { id: number; x: number; y: number };

export type BoardWorld = {
	/** ワールド座標に玉を落とす（開発時のクリック操作用）。 */
	spawn(x: number, y: number): BallState | null;
	/**
	 * 放出点から投球する。power は 0..1。
	 * 角度は #13（リフト＋シュート）で作り直すまで使わない。速度とぶれだけを反映する。
	 */
	launch(power: number, angle: number, randomness?: number): BallState | null;
	step(dt: number): void;
	cull(): void;
	balls(): BallState[];
	ballCount(): number;
	destroy(): void;
};

/** 放出点のばらつき（設計 px）。掃引と同じ扱いにする。 */
const LAUNCH_DY_JITTER = 0.5;
const LAUNCH_SPEED_SCALE_JITTER = 0.002;

export async function createBoardWorld(layout: BoardLayout): Promise<BoardWorld> {
	const { pegs, walls, ballRadius, pegRadius, wallThickness } = layout;

	await RAPIER.init();

	const world = new RAPIER.World({ x: layout.gravityX, y: layout.gravityY, z: 0 });
	world.timestep = FIXED_DT;

	// Rapier の線速度の上限は 400 * lengthUnit。設計 px をそのまま使うため、
	// 1 単位 = 100 と宣言して上限を 40000 px/s に上げる。
	// 既定（1）のままだと速度が 400 px/s で頭打ちになり、重力が効かず慣性も出ない。
	world.integrationParameters.lengthUnit = 100;

	/** 2 点間を細い直方体でつないで固定の壁にする。 */
	function addSegment(from: Vec2, to: Vec2) {
		const dx = to.x - from.x;
		const dy = to.y - from.y;
		const length = Math.hypot(dx, dy);
		if (length === 0) return;

		const angle = Math.atan2(dy, dx);
		const body = world.createRigidBody(
			RAPIER.RigidBodyDesc.fixed()
				.setTranslation((from.x + to.x) / 2, (from.y + to.y) / 2, 0)
				.setRotation({ x: 0, y: 0, z: Math.sin(angle / 2), w: Math.cos(angle / 2) })
		);
		world.createCollider(
			RAPIER.ColliderDesc.cuboid(length / 2, wallThickness / 2, wallThickness / 2)
				.setRestitution(RESTITUTION_WALL)
				// Min 合成にして、玉側の反発係数に引き上げられないようにする
				.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
				.setFriction(0.05),
			body
		);
	}

	for (const peg of pegs) {
		const body = world.createRigidBody(
			RAPIER.RigidBodyDesc.fixed().setTranslation(peg.x, peg.y, 0)
		);
		world.createCollider(
			RAPIER.ColliderDesc.ball(pegRadius)
				.setRestitution(RESTITUTION_PEG)
				.setFriction(PEG_FRICTION),
			body
		);
	}

	// 外周・アーチ・レーンの仕切りとフードは、すべて同じ壁として扱う
	for (const line of walls) {
		for (let i = 0; i < line.length - 1; i++) addSegment(line[i], line[i + 1]);
	}

	// 受け皿の仕切りのような面で塞ぐバリア。凸包の固定 body にする。
	for (const element of layout.board.elements) {
		if (element.kind !== 'wall' || !element.solid || element.shape.type !== 'polygon') continue;
		const hull = RAPIER.ColliderDesc.convexHull(
			new Float32Array(element.shape.points.flatMap((point) => [toWorld(point).x, toWorld(point).y, 0]))
		);
		if (!hull) continue;
		const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
		world.createCollider(
			hull
				.setRestitution(RESTITUTION_WALL)
				.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
				.setFriction(0.05),
			body
		);
	}

	const bodies = new Map<number, RAPIER.RigidBody>();
	let nextId = 1;
	let accumulator = 0;

	function addBall(x: number, y: number, vx: number, vy: number): BallState | null {
		if (bodies.size >= MAX_BALLS) return null;

		const id = nextId++;
		const body = world.createRigidBody(
			RAPIER.RigidBodyDesc.dynamic()
				.setTranslation(x, y, 0)
				// z の移動と回転を止めて 2D として振る舞わせる
				.enabledTranslations(true, true, false)
				.lockRotations()
				.setLinearDamping(0.05)
				// 眠らせない。釘の上で止まったまま重力に反応しなくなるのを防ぐ。
				.setCanSleep(false)
		);
		world.createCollider(
			RAPIER.ColliderDesc.ball(ballRadius)
				.setRestitution(RESTITUTION_BALL)
				.setFriction(0.05),
			body
		);

		body.setLinvel({ x: vx, y: vy, z: 0 }, true);

		bodies.set(id, body);
		return { id, x, y };
	}

	function spawn(x: number, y: number): BallState | null {
		return addBall(x, y, (Math.random() - 0.5) * SPAWN_SPREAD, 0);
	}

	function launch(power: number, angle: number, randomness = 0): BallState | null {
		const clamped = Math.min(Math.max(Number.isFinite(power) ? power : 0, 0), 1);
		// ぶれ幅は randomness に比例させる（0 なら一定）
		const spread = applyThrowSpread(clamped, angle, randomness);
		const speed = (layout.minSpeed + (layout.maxSpeed - layout.minSpeed) * spread.power) *
			(1 + (Math.random() * 2 - 1) * LAUNCH_SPEED_SCALE_JITTER);
		const point = {
			x: layout.launchPoint.x,
			y: layout.launchPoint.y + (Math.random() * 2 - 1) * LAUNCH_DY_JITTER
		};

		// 左向き。角度は #13 で作り直すまで使わない（設計書 5.2 の (-powerSpeed, -180)）。
		return addBall(point.x, point.y, -speed, layout.launchVy);
	}

	function step(dt: number) {
		// 経過時間は 0.2 秒で切る（タブ復帰時の暴走を防ぐ）
		accumulator += Math.min(Math.max(dt, 0), MAX_FRAME_DT);

		// 重いフレームでも実時間に追いつくまで回す。上限に達したら残りは捨てる
		let steps = 0;
		while (accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
			world.step();
			accumulator -= FIXED_DT;
			steps++;
		}

		if (steps === MAX_SUBSTEPS) accumulator = 0;
	}

	/** 盤面の外に出た玉を取り除く。ワールド座標の範囲は設計座標から決まる。 */
	function cull() {
		const margin = ballRadius * 4;
		const design = toDesign({ x: 0, y: 0 });
		const left = -design.x - margin;
		const right = design.x + margin;
		const bottom = -design.y - margin;
		const top = design.y + margin;

		for (const [id, body] of bodies) {
			const { x, y } = body.translation();
			if (x < left || x > right || y < bottom || y > top) {
				world.removeRigidBody(body);
				bodies.delete(id);
			}
		}
	}

	function balls(): BallState[] {
		const list: BallState[] = [];
		for (const [id, body] of bodies) {
			const { x, y } = body.translation();
			list.push({ id, x, y });
		}
		return list;
	}

	return {
		spawn,
		launch,
		step,
		cull,
		balls,
		ballCount: () => bodies.size,
		destroy: () => world.free()
	};
}

/** 設計座標のヘルパーを画面からも使えるように再輸出する。 */
export { toDesign, toWorld };
