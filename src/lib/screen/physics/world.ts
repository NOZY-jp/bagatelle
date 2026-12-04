/**
 * Rapier の盤面。玉は z 方向を固定した 3D 球で、実質 2D として扱う。
 * このモジュールはブラウザでだけ読み込む（Rapier の WASM 初期化を含むため）。
 */
import RAPIER from '@dimforge/rapier3d-compat';
import {
	BALL_RADIUS,
	FIXED_DT,
	GRAVITY_Y,
	MAX_BALLS,
	MAX_FRAME_DT,
	MAX_SUBSTEPS,
	PEG_RADIUS,
	RESTITUTION_BALL,
	RESTITUTION_PEG,
	SPAWN_SPREAD,
	type Vec2
} from '../config';

export type BallState = { id: number; x: number; y: number };

export type BoardWorld = {
	spawn(x: number, y: number): BallState | null;
	step(dt: number): void;
	cull(width: number, height: number): void;
	balls(): BallState[];
	ballCount(): number;
	destroy(): void;
};

export async function createBoardWorld(pegs: Vec2[]): Promise<BoardWorld> {
	await RAPIER.init();

	const world = new RAPIER.World({ x: 0, y: GRAVITY_Y, z: 0 });
	world.timestep = FIXED_DT;

	// Rapier の線速度の上限は 400 * lengthUnit。盤面をピクセル座標で扱うため、
	// 1 単位 = 100 と宣言して上限を 40000 px/s に上げる。
	// 既定（1）のままだと速度が 400 px/s で頭打ちになり、重力が効かず慣性も出ない。
	world.integrationParameters.lengthUnit = 100;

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

	const bodies = new Map<number, RAPIER.RigidBody>();
	let nextId = 1;
	let accumulator = 0;

	function spawn(x: number, y: number): BallState | null {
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

		body.setLinvel({ x: (Math.random() - 0.5) * SPAWN_SPREAD, y: 0, z: 0 }, true);

		bodies.set(id, body);
		return { id, x, y };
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
		step,
		cull,
		balls,
		ballCount: () => bodies.size,
		destroy: () => world.free()
	};
}
