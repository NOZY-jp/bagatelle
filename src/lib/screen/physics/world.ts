/**
 * Rapier の盤面。玉は z 方向を固定した 3D 球で、実質 2D として扱う。
 * このモジュールはブラウザでだけ読み込む（Rapier の WASM 初期化を含むため）。
 */
import RAPIER from '@dimforge/rapier3d-compat';
import {
	LAUNCH_DIRECTION,
	applyThrowSpread,
	FIXED_DT,
	MAX_BALLS,
	MAX_FRAME_DT,
	MAX_SUBSTEPS,
	RESTITUTION_BALL,
	RESTITUTION_PEG,
	RESTITUTION_WALL,
	SPAWN_SPREAD,
	wallEdges,
	type BoardLayout,
	type BoardSide,
	type Vec2
} from '../config';

// 高速の玉も接触地点の近くで解決するため、固定刻みをさらに分割する。
const COLLISION_SUBSTEPS = 4;

export type BallState = { id: number; x: number; y: number };

export type BoardWorld = {
	/** 玉を置く。velocity を渡すとその初速で飛ばす（テスト用）。 */
	spawn(x: number, y: number, velocity?: Vec2): BallState | null;
	/**
	 * 左右の通路から真上に投球する。power は 0..1 で速度に線形対応する。
	 * 向きは config の LAUNCH_DIRECTION（真上）で決まり、angle は使わない。
	 * side で左右の通路を選ぶ（Issue #34 の左右分割）。既定は右。
	 * randomness は 0..1 で、1 のとき強さ ±15%・角度 ±14° のぶれを加える。
	 */
	launch(power: number, angle: number, randomness?: number, side?: BoardSide): BallState | null;
	step(dt: number): void;
	cull(width: number, height: number): void;
	balls(): BallState[];
	ballCount(): number;
	destroy(): void;
};

export async function createBoardWorld(layout: BoardLayout): Promise<BoardWorld> {
	const { pegs, walls, ballRadius, pegRadius, wallThickness } = layout;

	await RAPIER.init();

	const world = new RAPIER.World({ x: 0, y: layout.gravityY, z: 0 });
	world.timestep = FIXED_DT / COLLISION_SUBSTEPS;

	// Rapier の線速度の上限は 400 * lengthUnit。盤面をピクセル座標で扱うため、
	// 1 単位 = 100 と宣言して上限を 40000 px/s に上げる。
	// 既定（1）のままだと速度が 400 px/s で頭打ちになり、重力が効かず慣性も出ない。
	world.integrationParameters.lengthUnit = 100;

	for (const peg of pegs) {
		const body = world.createRigidBody(
			RAPIER.RigidBodyDesc.fixed().setTranslation(peg.x, peg.y, 0)
		);
		world.createCollider(
			RAPIER.ColliderDesc.ball(pegRadius)
				.setRestitution(RESTITUTION_PEG)
				.setFriction(0.05),
			body
		);
	}

	for (const line of walls) {
		const { left, right } = wallEdges(line, wallThickness);
		const outline = [...left, ...right.reverse(), left[0]];
		const vertices = new Float32Array(outline.flatMap(({ x, y }) => [x, y, 0]));
		world.createCollider(
			RAPIER.ColliderDesc.polyline(vertices)
				.setRestitution(RESTITUTION_WALL)
				.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
				.setFriction(0.05)
		);

		// 端を丸める（描画の丸い端と当たり面を一致させる）
		for (const point of [line[0], line[line.length - 1]]) {
			world.createCollider(
				RAPIER.ColliderDesc.ball(wallThickness / 2)
					.setTranslation(point.x, point.y, 0)
					.setRestitution(RESTITUTION_WALL)
					.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
					.setFriction(0.05)
			);
		}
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
				.setCcdEnabled(true)
				.setLinearDamping(0.05)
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

	function spawn(x: number, y: number, velocity?: Vec2): BallState | null {
		if (velocity) return addBall(x, y, velocity.x, velocity.y);
		return addBall(x, y, (Math.random() - 0.5) * SPAWN_SPREAD, 0);
	}

	function launch(power: number, angle: number, randomness = 0, side: BoardSide = 'right'): BallState | null {
		const track = layout.tracks[side] ?? layout.tracks.right;
		const x = track.x;
		const y = track.y;

		// ぶれ幅は randomness に比例させる（0 なら今までどおり一定）
		const jittered = applyThrowSpread(power, angle, randomness);
		const speed = layout.launchSpeed * jittered.power;

		// 左右の通路から真上に打ち出す（Issue #34 の左右分割）。
		return addBall(x, y, LAUNCH_DIRECTION.x * speed, LAUNCH_DIRECTION.y * speed);
	}

	function step(dt: number) {
		// 経過時間は 0.2 秒で切る（タブ復帰時の暴走を防ぐ）
		accumulator += Math.min(Math.max(dt, 0), MAX_FRAME_DT);

		// 重いフレームでも実時間に追いつくまで回す。上限に達したら残りは捨てる
		let steps = 0;
		while (accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
			for (let i = 0; i < COLLISION_SUBSTEPS; i++) world.step();
			accumulator -= FIXED_DT;
			steps++;
		}

		if (steps === MAX_SUBSTEPS) accumulator = 0;
	}

	/** 盤面の外に出た玉を取り除く。 */
	function cull(width: number, height: number) {
		const margin = ballRadius * 4;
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
