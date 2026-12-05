/**
 * `/likes` の枠の物理。
 *
 * 別ページ（別 PC）で開いておく「いいね！枠」だけの画面で、`/screen` の
 * 全埋めで抜けた玉が**上から落ちてきて物理で溜まる**。床は本物、四方は
 * 本物の壁で、玉はそこで当たりながら転がる（瞬間移動も整列もない）。
 *
 * 座標は板面座標ではなく、枠だけの素直な 3D の世界座標（y が上）。
 * 1 単位 = 100 mm は `/screen` と揃える（玉の半径 0.08）。
 *
 * ブラウザでだけ読み込む（Rapier の WASM 初期化を含む）。
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { BALL_RADIUS } from '../screen/stages/types';

/** 枠の内法と壁。 */
export const TRAY = {
	/** 内法の半分の幅（x）。 */
	innerHalfX: 0.9,
	/** 内法の半分の奥行き（z）。 */
	innerHalfZ: 0.62,
	/** 壁の高さ。浅すぎると玉が飛び出し、深すぎると中の見えない箱になる。 */
	wallHeight: 0.42,
	/** 壁の厚さ。 */
	wallThickness: 0.06
} as const;

/** 床の上面（世界座標の y）。 */
export const FLOOR_Y = 0;

/**
 * 枠に残す玉の上限。
 *
 * 全埋めのたびに玉が増えるので、上限を決めないと無限に溜まる。古い玉から
 * 消すと「さっきの玉がどこ行った？」になり、全部消すと「溜まって見える」
 * 状態が失われる。最新 20 個なら溜まって見え、負荷も一定。
 */
export const MAX_MARBLES = 20;

/** 上から落とす高さ（床から）。 */
const DROP_Y = 2.2;
/** 固定刻み。 */
const FIXED_STEP = 1 / 60;
const MAX_STEPS_PER_FRAME = 5;

export type LikesBall = {
	id: number;
	x: number;
	y: number;
	z: number;
	skin: number;
};

export type LikesWorld = {
	/** 玉を 1 個、上から落とす。上限を超えたら古い玉から消える。 */
	drop(): LikesBall | null;
	step(dt: number): void;
	balls(): LikesBall[];
	ballCount(): number;
	destroy(): void;
};

export async function createLikesWorld(): Promise<LikesWorld> {
	await RAPIER.init();

	const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
	world.timestep = FIXED_STEP;
	world.numSolverIterations = 8;

	const { innerHalfX, innerHalfZ, wallHeight, wallThickness } = TRAY;
	const halfX = innerHalfX + wallThickness;
	const halfZ = innerHalfZ + wallThickness;

	// 床。上面が FLOOR_Y。
	world.createCollider(
		RAPIER.ColliderDesc.cuboid(halfX, 0.05, halfZ)
			.setTranslation(0, FLOOR_Y - 0.05, 0)
			.setFriction(0.4)
			.setRestitution(0.22)
	);

	const wallY = FLOOR_Y + wallHeight / 2;
	const wall = (hx: number, hz: number, x: number, z: number) => {
		world.createCollider(
			RAPIER.ColliderDesc.cuboid(hx, wallHeight / 2, hz)
				.setTranslation(x, wallY, z)
				.setFriction(0.3)
				.setRestitution(0.32)
		);
	};
	// 四方の壁（内法いっぱい、外へはみ出さない）。
	wall(wallThickness / 2, halfZ, -innerHalfX - wallThickness / 2, 0);
	wall(wallThickness / 2, halfZ, innerHalfX + wallThickness / 2, 0);
	wall(halfX, wallThickness / 2, 0, -innerHalfZ - wallThickness / 2);
	wall(halfX, wallThickness / 2, 0, innerHalfZ + wallThickness / 2);

	const balls: Array<{ id: number; body: RAPIER.RigidBody; skin: number }> = [];
	let nextId = 1;

	function remove(entry: { body: RAPIER.RigidBody }): void {
		if (entry.body.isValid()) world.removeRigidBody(entry.body);
	}

	function drop(): LikesBall | null {
		// 上限を超えたら、いちばん古い玉から消す（画面からも消える）。
		while (balls.length >= MAX_MARBLES) {
			const oldest = balls.shift();
			if (!oldest) break;
			remove(oldest);
		}

		const id = nextId++;
		const skin = (id - 1) % 8;
		// 落とす位置は枠の中の少し内側。毎回わずかに散らして、同じ場所に
		// 積み上がって塔にならないようにする（乱数は見た目だけ）。
		const x = (Math.random() - 0.5) * innerHalfX * 1.2;
		const z = (Math.random() - 0.5) * innerHalfZ * 1.2;
		const body = world.createRigidBody(
			RAPIER.RigidBodyDesc.dynamic()
				.setTranslation(x, DROP_Y + Math.random() * 0.25, z)
				.setLinearDamping(0.05)
				.setAngularDamping(0.1)
				.setCcdEnabled(true)
				.setCanSleep(true)
		);
		world.createCollider(
			RAPIER.ColliderDesc.ball(BALL_RADIUS)
				.setDensity(2.4)
				.setFriction(0.2)
				.setRestitution(0.55),
			body
		);
		body.setLinvel({ x: 0, y: -0.4, z: 0 }, true);

		balls.push({ id, body, skin });
		const p = body.translation();
		return { id, x: p.x, y: p.y, z: p.z, skin };
	}

	let accumulator = 0;

	function step(dt: number): void {
		accumulator += Math.min(Math.max(dt, 0), 0.1);
		let steps = 0;
		while (accumulator >= FIXED_STEP && steps < MAX_STEPS_PER_FRAME) {
			world.step();
			accumulator -= FIXED_STEP;
			steps++;
		}
		if (steps === MAX_STEPS_PER_FRAME) accumulator = 0;
	}

	return {
		drop,
		step,
		balls: () => {
			const list: LikesBall[] = [];
			for (const entry of balls) {
				if (!entry.body.isValid()) continue;
				const p = entry.body.translation();
				list.push({ id: entry.id, x: p.x, y: p.y, z: p.z, skin: entry.skin });
			}
			return list;
		},
		ballCount: () => balls.length,
		destroy: () => world.free()
	};
}
