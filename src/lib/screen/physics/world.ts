/**
 * Rapier の盤面。玉は z 方向を固定した 3D 球で、実質 2D として扱う。
 * このモジュールはブラウザでだけ読み込む（Rapier の WASM 初期化を含むため）。
 */
import RAPIER from '@dimforge/rapier3d-compat';
import {
	BALL_RADIUS,
	FIXED_DT,
	GRAVITY_Y,
	LAUNCH_SPEED,
	MAX_BALLS,
	MAX_FRAME_DT,
	MAX_SUBSTEPS,
	PEG_RADIUS,
	RESTITUTION_BALL,
	RESTITUTION_PEG,
	SPAWN_SPREAD,
	WALL_THICKNESS,
	type Guide,
	type Vec2
} from '../config';

export type BallState = { id: number; x: number; y: number };

export type BoardWorldOptions = {
	pegs: Vec2[];
	guides: Guide;
	width: number;
	height: number;
};

export type BoardWorld = {
	spawn(x: number, y: number): BallState | null;
	/** 画面右下のレーンから投球する。power は 0..1、angle は 0 = 真上、正で左向き（ラジアン）。 */
	launch(power: number, angle: number): BallState | null;
	step(dt: number): void;
	cull(width: number, height: number): void;
	balls(): BallState[];
	ballCount(): number;
	destroy(): void;
};

export async function createBoardWorld(options: BoardWorldOptions): Promise<BoardWorld> {
	const { pegs, guides } = options;

	await RAPIER.init();

	const world = new RAPIER.World({ x: 0, y: GRAVITY_Y, z: 0 });
	world.timestep = FIXED_DT;

	// Rapier の線速度の上限は 400 * lengthUnit。盤面をピクセル座標で扱うため、
	// 1 単位 = 100 と宣言して上限を 40000 px/s に上げる。
	// 既定（1）のままだと速度が 400 px/s で頭打ちになり、重力が効かず慣性も出ない。
	world.integrationParameters.lengthUnit = 100;

	/** 2 点間を細い直方体でつないで固定の壁にする。 */
	function addSegment(from: Vec2, to: Vec2, restitution = 0.5) {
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
			RAPIER.ColliderDesc.cuboid(length / 2, WALL_THICKNESS / 2, WALL_THICKNESS / 2)
				.setRestitution(restitution)
				.setFriction(0.05),
			body
		);
	}

	for (const peg of pegs) {
		const body = world.createRigidBody(
			RAPIER.RigidBodyDesc.fixed().setTranslation(peg.x, peg.y, 0)
		);
		world.createCollider(
			RAPIER.ColliderDesc.ball(PEG_RADIUS)
				.setRestitution(RESTITUTION_PEG)
				.setFriction(0.05),
			body
		);
	}

	// カーブ（玉を流す壁）は反発を強めに、外周レールは控えめに
	for (const line of guides.curves) {
		for (let i = 0; i < line.length - 1; i++) addSegment(line[i], line[i + 1], 0.8);
	}
	for (const line of guides.rails) {
		for (let i = 0; i < line.length - 1; i++) addSegment(line[i], line[i + 1], 0.45);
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
		);
		world.createCollider(
			RAPIER.ColliderDesc.ball(BALL_RADIUS)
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

	function launch(power: number, angle: number): BallState | null {
		const x = guides.track.start.x;
		const y = guides.track.start.y + BALL_RADIUS * 1.5;
		const speed = LAUNCH_SPEED * Math.min(Math.max(power, 0), 1);

		// angle = 0 で真上、正の値で左へ
		return addBall(x, y, -Math.sin(angle) * speed, Math.cos(angle) * speed);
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

	/** 盤面の外に出た玉を取り除く。 */
	function cull(width: number, height: number) {
		const margin = BALL_RADIUS * 4;
		const left = -width / 2 - margin;
		const right = width / 2 + margin;
		const bottom = -height / 2 - margin;
		const top = height / 2 + margin * 10;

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
