/**
 * ステージの物理（Rapier）。板面座標のまま、台の傾きを重力の向きとして持つ。
 *
 * ブラウザ専用（Rapier の WASM 初期化を含む）。ステージ定義だけを読み、
 * DOM にも Three.js にも触れない。
 *
 * 盤面途中の穴は「玉を受け止める判定」で作る。玉の中心が穴の口の内側に入った
 * 時点で捕捉し（乱数は使わない）、**上半分だけ頭を出した**高さで固定する。
 * 固定した玉は dynamic ではなくなるが、球の collider は残るので他の玉の
 * 障害物になる（docs/game-rules.md §2）。
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { holeAt, pocketIndexOf, pocketPayout, type RoundState } from '../rules';
import {
	BALL_RADIUS,
	BOARD_THICKNESS,
	NAIL_RADIUS,
	type StageDefinition,
	type Vec2
} from '../stages/types';

const FIXED_STEP = 1 / 60;
const MAX_STEPS_PER_FRAME = 5;
const GRAVITY = 9.81;

/**
 * ハマった玉の中心の高さ。板の上面に中心を置くので、球の上半分が板の上に
 * 出て、下半分が穴に沈む（「上半分だけ頭を出した状態」）。
 */
export const STUCK_CENTER_Y = BOARD_THICKNESS + 0.004;

export type ImpactSurface = 'glass' | 'nail' | 'wood' | 'rubber';

export type StageImpact = {
	surface: ImpactSurface;
	speed: number;
	/** 玉の番号（音の間引きキー）。 */
	ball: number;
	x: number;
	z: number;
};

export type StageBall = {
	id: number;
	x: number;
	y: number;
	z: number;
	/** 穴にハマって動かない。 */
	stuck: boolean;
	/** どの穴にハマったか（stuck のときだけ）。 */
	hole: number | null;
	skin: number;
};

export type StagePhysicsOptions = {
	stage: StageDefinition;
	onImpact?: (impact: StageImpact) => void;
	/** 穴にハマった瞬間。 */
	onCapture?: (ball: number, hole: number) => void;
	/** 下部ポケットに入った瞬間。 */
	onPocket?: (ball: number, pocket: number, payout: number) => void;
};

type Tag =
	| { kind: 'wood' }
	| { kind: 'nail'; index: number }
	| { kind: 'rubber'; index: number }
	| { kind: 'ball'; index: number };

type Entry = {
	id: number;
	body: RAPIER.RigidBody;
	collider: RAPIER.Collider;
	skin: number;
	stuck: boolean;
	hole: number | null;
	/** 捕捉済みの印（同じ玉を二度数えない）。 */
	captured: boolean;
	/** ポケット・盤外に出た（もう描かない）。 */
	gone: boolean;
};

export class StagePhysics {
	readonly stage: StageDefinition;
	private readonly world: RAPIER.World;
	private readonly events: RAPIER.EventQueue;
	private readonly tags = new Map<number, Tag>();
	private readonly entries: Entry[] = [];
	private readonly filled: boolean[];
	private readonly onImpact?: (impact: StageImpact) => void;
	private readonly onCapture?: (ball: number, hole: number) => void;
	private readonly onPocket?: (ball: number, pocket: number, payout: number) => void;
	private readonly pocketZ: number;
	private accumulator = 0;
	private nextId = 1;
	private disposed = false;

	private constructor(world: RAPIER.World, events: RAPIER.EventQueue, options: StagePhysicsOptions) {
		this.world = world;
		this.events = events;
		this.stage = options.stage;
		this.onImpact = options.onImpact;
		this.onCapture = options.onCapture;
		this.onPocket = options.onPocket;
		this.filled = options.stage.holes.map(() => false);
		this.pocketZ = options.stage.board.pocketZ ?? options.stage.board.frontZ;
	}

	static async create(options: StagePhysicsOptions): Promise<StagePhysics> {
		await RAPIER.init();
		const stage = options.stage;
		const slope = ((stage.board.slopeDeg ?? 16) * Math.PI) / 180;
		const world = new RAPIER.World({
			x: 0,
			y: -GRAVITY * Math.cos(slope),
			z: GRAVITY * Math.sin(slope)
		});
		world.timestep = FIXED_STEP;
		world.numSolverIterations = 8;

		const events = new RAPIER.EventQueue(true);
		const self = new StagePhysics(world, events, options);
		self.build();
		return self;
	}

	// -----------------------------------------------------------------------
	// 静的な盤面
	// -----------------------------------------------------------------------

	private tag(collider: RAPIER.Collider, tag: Tag): void {
		this.tags.set(collider.handle, tag);
	}

	private build(): void {
		const world = this.world;
		const stage = this.stage;
		const { innerHalfX, backZ, frontZ, wallThickness, wallHeight } = stage.board;

		const halfZ = (frontZ - backZ) / 2;
		const centreZ = (frontZ + backZ) / 2;

		// 底板。上面が板の面（y = BOARD_THICKNESS）。穴はこの上に重ねる判定なので、
		// 板そのものは平らなままにする（玉は板を転がり、穴の上だけ沈む）。
		const floor = world.createCollider(
			RAPIER.ColliderDesc.cuboid(innerHalfX + 1.0, BOARD_THICKNESS / 2, halfZ + 1.6)
				.setTranslation(0, BOARD_THICKNESS / 2, centreZ)
				// 工作盤の木はワックスのような低摩擦。玉が板の端まで転がる。
				.setFriction(0.04)
				.setRestitution(0.14)
				.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
		);
		this.tag(floor, { kind: 'wood' });

		const halfWall = wallHeight / 2;
		const wallY = BOARD_THICKNESS + halfWall;
		const addRail = (hx: number, hz: number, x: number, z: number) => {
			const collider = world.createCollider(
				RAPIER.ColliderDesc.cuboid(hx, halfWall, hz)
					.setTranslation(x, wallY, z)
					.setFriction(0.12)
					.setRestitution(0.4)
			);
			this.tag(collider, { kind: 'wood' });
		};
		// 奥と左右の枠板。手前は下部ポケットに向かって開いている。
		addRail(wallThickness / 2, halfZ + wallThickness, -innerHalfX - wallThickness / 2, centreZ);
		addRail(wallThickness / 2, halfZ + wallThickness, innerHalfX + wallThickness / 2, centreZ);
		addRail(innerHalfX + wallThickness, wallThickness / 2, 0, backZ - wallThickness / 2);

		// 下部ポケットの仕切り。手前の縁からさらに手前へ短い板を出す。
		const pocketDepth = 0.26;
		const finHalfZ = (pocketDepth + 0.1) / 2;
		const finZ = frontZ + (pocketDepth + 0.1) / 2 - 0.05;
		const finY = BOARD_THICKNESS + 0.09;
		const totalWidth = stage.pockets.reduce((sum, pocket) => sum + pocket.width, 0);
		let left = -totalWidth / 2;
		for (let i = 0; i < stage.pockets.length - 1; i++) {
			left += stage.pockets[i].width;
			const divider = world.createCollider(
				RAPIER.ColliderDesc.cuboid(0.035, 0.09, finHalfZ)
					.setTranslation(left, finY, finZ)
					.setFriction(0.34)
					.setRestitution(0.1)
			);
			this.tag(divider, { kind: 'wood' });
			// 仕切りの上流側の端は丸い。平らな面だと、正面から来た玉が
			// 縁で止まったまま動かなくなる（玉詰まり）。
			const nose = world.createCollider(
				RAPIER.ColliderDesc.cylinder(0.09, 0.035)
					.setTranslation(left, finY, finZ - finHalfZ)
					.setFriction(0.34)
					.setRestitution(0.1)
			);
			this.tag(nose, { kind: 'wood' });
		}

		// ガイド木片・仕切り。板に立てた帯。
		for (const guide of stage.guides) {
			const thickness = guide.thickness ?? 0.06;
			const height = guide.height ?? 0.3;
			const dx = guide.to.x - guide.from.x;
			const dz = guide.to.z - guide.from.z;
			const length = Math.hypot(dx, dz);
			if (length < 1e-6) continue;
			const collider = world.createCollider(
				RAPIER.ColliderDesc.cuboid(length / 2, height / 2, thickness / 2)
					.setTranslation(
						(guide.from.x + guide.to.x) / 2,
						BOARD_THICKNESS + height / 2,
						(guide.from.z + guide.to.z) / 2
					)
					.setRotation(quatFromYAngle(-Math.atan2(dz, dx)))
					.setFriction(0.14)
					.setRestitution(0.4)
			);
			this.tag(collider, { kind: 'wood' });
		}

		// 立ち真鍮釘。玉が当たるのは頭の高さなので、軸の円柱で受ける。
		const nailTop = BOARD_THICKNESS + 0.2;
		const nailHeight = nailTop - BOARD_THICKNESS;
		for (let i = 0; i < stage.nails.length; i++) {
			const nail = stage.nails[i];
			const collider = world.createCollider(
				RAPIER.ColliderDesc.cylinder(nailHeight / 2, NAIL_RADIUS)
					.setTranslation(nail.x, BOARD_THICKNESS + nailHeight / 2, nail.z)
					.setFriction(0.2)
					.setRestitution(0.5)
					.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
			);
			this.tag(collider, { kind: 'nail', index: i });
		}

		// 輪ゴムバンパー。張られた直線を、太さのある帯として置く。
		for (let i = 0; i < stage.bumpers.length; i++) {
			const bumper = stage.bumpers[i];
			const n = bumper.points.length;
			for (let j = 0; j < n; j++) {
				const a = bumper.points[j];
				const b = bumper.points[(j + 1) % n];
				const dx = b.x - a.x;
				const dz = b.z - a.z;
				const length = Math.hypot(dx, dz);
				if (length < 1e-6) continue;
				const collider = world.createCollider(
					RAPIER.ColliderDesc.cuboid(length / 2, 0.016, 0.01)
						.setTranslation((a.x + b.x) / 2, BOARD_THICKNESS + 0.018, (a.z + b.z) / 2)
						.setRotation(quatFromYAngle(-Math.atan2(dz, dx)))
						// 輪ゴムは玉を弾き返す（受け止めない）。
						.setFriction(0.1)
						.setRestitution(0.9)
						.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
				);
				this.tag(collider, { kind: 'rubber', index: i });
			}
		}
	}

	// -----------------------------------------------------------------------
	// 玉
	// -----------------------------------------------------------------------

	/** 発射台から撃つ。power は 0..1、aim は左右の振り（-1..1 で ±30°）。 */
	launch(power: number, aim = 0): StageBall {
		const { launch, launchSpeed } = this.stage.board;
		const clamped = Math.min(1, Math.max(0, power));
		const speed = launchSpeed.min + (launchSpeed.max - launchSpeed.min) * clamped;
		const spread = Math.min(1, Math.max(-1, aim)) * (Math.PI / 5);
		// 板の奥から手前（+z）へ。重力も手前へ引くので、玉は釘の場を下りきる。
		return this.addBall(launch.x, launch.z, Math.sin(spread) * speed, Math.cos(spread) * speed);
	}

	addBall(x: number, z: number, vx = 0, vz = 0): StageBall {
		const id = this.nextId++;
		const skin = (id - 1) % 8;
		const body = this.world.createRigidBody(
			RAPIER.RigidBodyDesc.dynamic()
				.setTranslation(x, BOARD_THICKNESS + BALL_RADIUS + 0.002, z)
				.setLinearDamping(0.1)
				.setAngularDamping(0.18)
				.setCcdEnabled(true)
		);
		const collider = this.world.createCollider(
			RAPIER.ColliderDesc.ball(BALL_RADIUS)
				.setDensity(2.4)
				.setFriction(0.1)
				.setRestitution(0.7)
				.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
			body
		);
		this.tag(collider, { kind: 'ball', index: this.entries.length });

		body.setLinvel({ x: vx, y: 0, z: vz }, true);
		const entry: Entry = {
			id,
			body,
			collider,
			skin,
			stuck: false,
			hole: null,
			captured: false,
			gone: false
		};
		this.entries.push(entry);
		return this.snapshot(entry);
	}

	private pinToHole(entry: Entry, hole: number): void {
		const target = this.stage.holes[hole];
		entry.body.setBodyType(RAPIER.RigidBodyType.Fixed, true);
		entry.body.setTranslation({ x: target.x, y: STUCK_CENTER_Y, z: target.z }, true);
		entry.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
		entry.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
		entry.stuck = true;
		entry.hole = hole;
		this.filled[hole] = true;
	}

	/**
	 * 全埋めが成立したあと、ハマっていた玉を裏板の下へ落とす。
	 * 見た目は呼び出し側（scene）が演出し、物理は玉を取り除くだけ。
	 */
	releaseHoles(): void {
		for (const entry of this.entries) {
			if (!entry.stuck) continue;
			entry.stuck = false;
			entry.hole = null;
			entry.gone = true;
			this.tags.delete(entry.collider.handle);
			this.world.removeRigidBody(entry.body);
		}
		this.filled.fill(false);
	}

	// -----------------------------------------------------------------------
	// ステップと判定
	// -----------------------------------------------------------------------

	step(dt: number): void {
		if (this.disposed) return;
		this.accumulator += Math.min(Math.max(dt, 0), 0.1);
		let steps = 0;
		while (this.accumulator >= FIXED_STEP && steps < MAX_STEPS_PER_FRAME) {
			this.world.step(this.events);
			this.drainImpacts();
			this.capture();
			this.settlePockets();
			this.accumulator -= FIXED_STEP;
			steps++;
		}
		if (steps === MAX_STEPS_PER_FRAME) this.accumulator = 0;
	}

	/**
	 * 穴の捕捉。玉の中心が口の内側に入った時点で決める（乱数は使わない）。
	 * すでに埋まった穴は対象外なので、二度ハマりは起きない。
	 */
	private capture(): void {
		for (const entry of this.entries) {
			if (entry.captured || entry.stuck || entry.gone) continue;
			const p = entry.body.translation();
			if (p.y > BOARD_THICKNESS + BALL_RADIUS * 1.6) continue;
			const index = holeAt(
				{
					phase: 'playing',
					holes: this.stage.holes.map((hole, i) => ({ ...hole, ballId: this.filled[i] ? 0 : null })),
					likes: 0,
					rounds: 0,
					lastAward: 0,
					lastPayout: null
				},
				p.x,
				p.z
			);
			if (index < 0) continue;
			entry.captured = true;
			this.pinToHole(entry, index);
			this.onCapture?.(entry.id, index);
		}
	}

	/** 下部ポケット。板の手前の縁を越えた玉は、x でポケットを決めて取り除く。 */
	private settlePockets(): void {
		for (const entry of this.entries) {
			if (entry.gone || entry.stuck) continue;
			const p = entry.body.translation();
			if (p.z < this.pocketZ) continue;
			const index = pocketIndexOf(this.stage, p.x);
			if (index < 0) continue;
			entry.gone = true;
			entry.captured = true;
			// ポケットに入った玉は盤面から取り除く（docs/game-rules.md §4）。
			this.tags.delete(entry.collider.handle);
			this.world.removeRigidBody(entry.body);
			this.onPocket?.(entry.id, index, pocketPayout(this.stage, index));
		}
	}

	/** 音のための接触。玉の速さがしきい値を超えたときだけ返す。 */
	private drainImpacts(): void {
		const report = this.onImpact;
		const prev = new Map<number, { x: number; y: number; z: number }>();
		for (const entry of this.entries) {
			if (!entry.body.isValid()) continue;
			const v = entry.body.linvel();
			prev.set(entry.id, { x: v.x, y: v.y, z: v.z });
		}

		this.events.drainCollisionEvents((h1, h2, started) => {
			if (!started || !report) return;
			const t1 = this.tags.get(h1);
			const t2 = this.tags.get(h2);
			if (!t1 || !t2) return;

			const ballTag = t1.kind === 'ball' ? t1 : t2.kind === 'ball' ? t2 : null;
			if (!ballTag) return;
			const other = ballTag === t1 ? t2 : t1;
			const entry = this.entries[ballTag.index];
			if (!entry || entry.gone) return;
			const v = prev.get(entry.id);
			if (!v) return;
			const speed = Math.hypot(v.x, v.y, v.z);
			const p = entry.body.translation();

			if (other.kind === 'ball') {
				if (speed < 0.4) return;
				report({ surface: 'glass', speed, ball: entry.id, x: p.x, z: p.z });
			} else if (other.kind === 'nail') {
				if (speed < 0.7) return;
				report({ surface: 'nail', speed, ball: entry.id, x: p.x, z: p.z });
			} else if (other.kind === 'rubber') {
				if (speed < 0.5) return;
				report({ surface: 'rubber', speed, ball: entry.id, x: p.x, z: p.z });
			} else {
				if (speed < 1.1) return;
				report({ surface: 'wood', speed, ball: entry.id, x: p.x, z: p.z });
			}
		});
	}

	// -----------------------------------------------------------------------
	// 読み出し
	// -----------------------------------------------------------------------

	private snapshot(entry: Entry): StageBall {
		const p = entry.body.isValid()
			? entry.body.translation()
			: { x: 0, y: 0, z: 0 };
		return {
			id: entry.id,
			x: p.x,
			y: p.y,
			z: p.z,
			stuck: entry.stuck,
			hole: entry.hole,
			skin: entry.skin
		};
	}

	balls(): StageBall[] {
		return this.entries.filter((entry) => !entry.gone).map((entry) => this.snapshot(entry));
	}

	/** 盤面に残っている玉の数（ハマった玉を含む）。 */
	ballCount(): number {
		return this.entries.filter((entry) => !entry.gone).length;
	}

	/** まだハマっていない、転がっている玉。 */
	liveCount(): number {
		return this.entries.filter((entry) => !entry.gone && !entry.stuck).length;
	}

	/** ハマっている穴の番号（空なら null）。 */
	stuckHoles(): Array<number | null> {
		return this.stage.holes.map((_, index) => {
			const entry = this.entries.find((body) => body.hole === index && body.stuck);
			return entry ? entry.id : null;
		});
	}

	/** ラウンドの状態に、いまハマっている玉を写す。 */
	applyToRound(state: RoundState): RoundState {
		const stuck = this.stuckHoles();
		return {
			...state,
			holes: state.holes.map((hole, index) => ({ ...hole, ballId: stuck[index] }))
		};
	}

	/** 板の外へ落ちた玉を片づける（描画の玉も消える）。 */
	prune(): void {
		for (const entry of this.entries) {
			if (entry.gone || entry.stuck) continue;
			const p = entry.body.translation();
			if (p.y > -1.5 && Math.abs(p.x) < this.stage.board.innerHalfX + 1.2) continue;
			entry.gone = true;
			entry.captured = true;
			this.tags.delete(entry.collider.handle);
			this.world.removeRigidBody(entry.body);
		}
	}

	clearBalls(): void {
		for (const entry of this.entries) {
			if (entry.gone) continue;
			this.tags.delete(entry.collider.handle);
			if (entry.body.isValid()) this.world.removeRigidBody(entry.body);
		}
		this.entries.length = 0;
		this.filled.fill(false);
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.events.free();
		this.world.free();
	}
}

/** Quaternion (y 軸まわり)。板面座標は z が手前向きなので符号を取る。 */
function quatFromYAngle(angle: number): { x: number; y: number; z: number; w: number } {
	return { x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) };
}

/** 穴の位置（描画でも使う）。 */
export function holePosition(stage: StageDefinition, index: number): Vec2 {
	const hole = stage.holes[index];
	return { x: hole.x, z: hole.z };
}
