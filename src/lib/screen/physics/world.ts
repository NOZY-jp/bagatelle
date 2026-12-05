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
	type BoardLayout,
	type Vec2
} from '../config';

/**
 * 接触の予測距離（lengthUnit = 100 に対する比。0.25 で 25px）。
 * 1 ステップで進む最大距離（2600px/s ÷ 120Hz ≒ 21.7px）より広く取る。
 */
const PREDICTION_DISTANCE = 0.25;

/** 曲面を球の連鎖で作るときの球の間隔（px）。 */
const CHAIN_STEP = 6;

export type BallState = { id: number; x: number; y: number };

export type BoardWorld = {
	/** 玉を置く。velocity を渡すとその初速で飛ばす（テスト用）。 */
	spawn(x: number, y: number, velocity?: Vec2): BallState | null;
	/**
	 * 画面右の外から真上に投球する。power は 0..1 で速度に線形対応する。
	 * 向きは config の LAUNCH_DIRECTION（真上）で決まり、angle は使わない（Issue #30 の追加指示）。
	 * randomness は 0..1 で、1 のとき強さ ±15%・角度 ±14° のぶれを加える。
	 */
	launch(power: number, angle: number, randomness?: number): BallState | null;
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
	world.timestep = FIXED_DT;

	// Rapier の線速度の上限は 400 * lengthUnit。盤面をピクセル座標で扱うため、
	// 1 単位 = 100 と宣言して上限を 40000 px/s に上げる。
	// 既定（1）のままだと速度が 400 px/s で頭打ちになり、重力が効かず慣性も出ない。
	world.integrationParameters.lengthUnit = 100;
	// 1 ステップで進む距離（最大 2600px/s ÷ 120Hz ≒ 21.7px）より広く接触を予測して、
	// 壁に深くめり込んでから押し戻される（反発して見える）のを防ぐ（Issue #32）。
	world.integrationParameters.normalizedPredictionDistance = PREDICTION_DISTANCE;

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

	/**
	 * 折れ線の頂点を丸める（Issue #32）。
	 * 直方体の端は直角なので、玉が壁の端や折れの角に当たると面の法線ではなく角の法線で
	 * 押し返され、弾かれたように見える。半径を壁の半厚にした球を頂点に重ねると、
	 * 壁の内側の面は変わらないまま角だけが丸くなり、玉は面に沿って滑る。
	 */
	function addCap(point: Vec2) {
		const body = world.createRigidBody(
			RAPIER.RigidBodyDesc.fixed().setTranslation(point.x, point.y, 0)
		);
		world.createCollider(
			RAPIER.ColliderDesc.ball(wallThickness / 2)
				.setRestitution(RESTITUTION_WALL)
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
				.setFriction(0.05),
			body
		);
	}

	// 外周・天井のアーチ・縦レールはすべて同じ壁として扱う
	for (const line of walls) {
		if (line.length > 2) {
			// 曲面（アーチ）は球の連鎖にして、かすめた玉が折れ目に引っかからないようにする
			addChain(line);
			continue;
		}
		for (let i = 0; i < line.length - 1; i++) addSegment(line[i], line[i + 1]);
		for (const point of line) addCap(point);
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

	function launch(power: number, angle: number, randomness = 0): BallState | null {
		const x = layout.track.start.x;
		const y = layout.track.start.y;

		// ぶれ幅は randomness に比例させる（0 なら今までどおり一定）
		const jittered = applyThrowSpread(power, angle, randomness);
		const speed = layout.launchSpeed * jittered.power;

		// 画面右の外から真上に打ち出す（Issue #30 の追加指示）。
		return addBall(x, y, LAUNCH_DIRECTION.x * speed, LAUNCH_DIRECTION.y * speed);
	}

	/**
	 * 折れ線に沿って球を並べ、滑らかな壁にする。
	 * 直方体の連続だと折れ目（面の向きの変化）が残り、かすめた玉が面から離されやすい。
	 * 球の間隔を十分細かくすると、玉は曲面に沿って滑る。
	 */
	function addChain(points: Vec2[]) {
		for (let i = 0; i < points.length - 1; i++) {
			const a = points[i];
			const b = points[i + 1];
			const length = Math.hypot(b.x - a.x, b.y - a.y);
			const steps = Math.max(1, Math.ceil(length / CHAIN_STEP));
			for (let k = 0; k <= steps; k++) {
				const s = k / steps;
				addCap({ x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s });
			}
		}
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
