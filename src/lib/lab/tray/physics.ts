import RAPIER from '@dimforge/rapier3d-compat';
import type { MarbleBodySpec, MarbleImpact } from '../marble/physics';

const FIXED_STEP = 1 / 60;
const MAX_STEPS_PER_FRAME = 5;
const GRAVITY = -12;
const MAX_THROW = 8.5;
const DRAG_GAIN = 18;
const DRAG_MAX_SPEED = 9;
const DRAG_ACCEL = 55;

/** Below this closing speed a contact is rolling or resting, not a knock. */
const WOOD_MIN_SPEED = 1.15;
const NAIL_MIN_SPEED = 0.7;
/** A marble rumbling along the floor must not retrigger the board every step. */
const WOOD_COOLDOWN = 0.16;
const NAIL_COOLDOWN = 0.09;

export interface TrayNailBodySpec {
	x: number;
	z: number;
	/** Radius of the solid cylinder the solver uses. */
	collisionRadius: number;
	/** World height of the top of the head. */
	top: number;
}

export interface TrayPhysicsOptions {
	top: number;
	innerHalfX: number;
	innerHalfZ: number;
	wallHeight: number;
	wallThickness: number;
	marbles: MarbleBodySpec[];
	nails?: TrayNailBodySpec[];
	onImpact?: (impact: MarbleImpact) => void;
}

export interface TrayMarbleBody {
	readonly index: number;
	readonly radius: number;
	readonly body: RAPIER.RigidBody;
	readonly home: { x: number; y: number; z: number };
}

const ZERO = { x: 0, y: 0, z: 0 };

type ColliderTag =
	| { kind: 'floor' }
	| { kind: 'wall' }
	| { kind: 'nail'; index: number }
	| { kind: 'marble'; index: number };

export class TrayPhysics {
	private readonly world: RAPIER.World;
	private readonly marbles: TrayMarbleBody[];
	private readonly innerHalfX: number;
	private readonly innerHalfZ: number;
	private readonly events: RAPIER.EventQueue;
	private readonly colliderTags = new Map<number, ColliderTag>();
	private readonly onImpact?: (impact: MarbleImpact) => void;
	private readonly prevLinvels: Array<{ x: number; y: number; z: number }>;
	/** Seconds since the last accepted hit, per marble / per nail pair. */
	private readonly woodCooldown: number[];
	private readonly nailCooldown: Map<string, number>;
	private accumulator = 0;

	private heldIndex: number | null = null;
	private holdTarget = { x: 0, z: 0 };
	private disposed = false;

	private constructor(
		world: RAPIER.World,
		marbles: TrayMarbleBody[],
		innerHalfX: number,
		innerHalfZ: number,
		events: RAPIER.EventQueue,
		colliderTags: Map<number, ColliderTag>,
		onImpact?: (impact: MarbleImpact) => void
	) {
		this.world = world;
		this.marbles = marbles;
		this.innerHalfX = innerHalfX;
		this.innerHalfZ = innerHalfZ;
		this.events = events;
		this.colliderTags = colliderTags;
		this.onImpact = onImpact;
		this.prevLinvels = marbles.map(() => ({ x: 0, y: 0, z: 0 }));
		this.woodCooldown = marbles.map(() => 0);
		this.nailCooldown = new Map();
	}

	static async create(options: TrayPhysicsOptions): Promise<TrayPhysics> {
		await RAPIER.init();

		const world = new RAPIER.World({ x: 0, y: GRAVITY, z: 0 });
		world.timestep = FIXED_STEP;
		world.numSolverIterations = 8;

		const events = new RAPIER.EventQueue(true);
		const colliderTags = new Map<number, ColliderTag>();

		const floorHalfH = 0.25;
		const floorCol = world.createCollider(
			RAPIER.ColliderDesc.cuboid(
				options.innerHalfX + options.wallThickness + 0.5,
				floorHalfH,
				options.innerHalfZ + options.wallThickness + 0.5
			)
				.setTranslation(0, options.top - floorHalfH, 0)
				.setFriction(0.32)
				.setRestitution(0.28)
				.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
		);
		colliderTags.set(floorCol.handle, { kind: 'floor' });

		// 4 solid rectangular walls matching the craft-wood tray
		const halfT = options.wallThickness * 0.5;
		const halfH = options.wallHeight * 0.5;
		const wallY = options.top + halfH;
		const spanX = options.innerHalfX + options.wallThickness;
		const spanZ = options.innerHalfZ + options.wallThickness;

		const addWall = (hx: number, hz: number, tx: number, tz: number) => {
			const c = world.createCollider(
				RAPIER.ColliderDesc.cuboid(hx, halfH, hz)
					.setTranslation(tx, wallY, tz)
					.setFriction(0.16)
					.setRestitution(0.55)
					.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
			);
			colliderTags.set(c.handle, { kind: 'wall' });
		};

		// Back (-Z) and Front (+Z)
		addWall(spanX, halfT, 0, -(options.innerHalfZ + halfT));
		addWall(spanX, halfT, 0, options.innerHalfZ + halfT);
		// Left (-X) and Right (+X)
		addWall(halfT, spanZ, -(options.innerHalfX + halfT), 0);
		addWall(halfT, spanZ, options.innerHalfX + halfT, 0);

		// Standing brass pins: one fixed body holding a cylinder each, from the
		// floor up past the widest point of the head. The head's own lens shape
		// is a drawing detail; a cylinder is what the ball actually strikes, and
		// it strikes it the same way from every direction.
		if (options.nails && options.nails.length > 0) {
			const pins = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
			options.nails.forEach((nail, index) => {
				const height = nail.top - options.top;
				const col = world.createCollider(
					RAPIER.ColliderDesc.cylinder(height / 2, nail.collisionRadius)
						.setTranslation(nail.x, options.top + height / 2, nail.z)
						.setFriction(0.22)
						.setRestitution(0.5)
						.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
					pins
				);
				colliderTags.set(col.handle, { kind: 'nail', index });
			});
		}

		const marbles: TrayMarbleBody[] = options.marbles.map((spec, index) => {
			const home = { x: spec.x, y: options.top + spec.radius, z: spec.z };
			const body = world.createRigidBody(
				RAPIER.RigidBodyDesc.dynamic()
					.setTranslation(home.x, home.y, home.z)
					.setLinearDamping(0.26)
					.setAngularDamping(0.32)
					.setCcdEnabled(true)
					.setCanSleep(true)
			);
			const col = world.createCollider(
				RAPIER.ColliderDesc.ball(spec.radius)
					.setDensity(2.5)
					.setFriction(0.28)
					.setRestitution(0.72)
					.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
				body
			);
			colliderTags.set(col.handle, { kind: 'marble', index });
			return { index, radius: spec.radius, body, home };
		});

		return new TrayPhysics(
			world,
			marbles,
			options.innerHalfX,
			options.innerHalfZ,
			events,
			colliderTags,
			options.onImpact
		);
	}

	get bodies(): readonly TrayMarbleBody[] {
		return this.marbles;
	}

	grab(index: number, x: number, z: number): void {
		const m = this.marbles[index];
		if (!m) return;
		this.heldIndex = index;
		this.setHoldTarget(index, x, z);
		m.body.wakeUp();
	}

	moveHold(x: number, z: number): void {
		if (this.heldIndex === null) return;
		this.setHoldTarget(this.heldIndex, x, z);
	}

	release(vx: number, vz: number): void {
		if (this.heldIndex === null) return;
		const m = this.marbles[this.heldIndex];
		this.heldIndex = null;
		if (!m) return;

		const cur = m.body.linvel();
		let tx = cur.x * 0.55 + vx * 0.45;
		let tz = cur.z * 0.55 + vz * 0.45;
		const speed = Math.hypot(tx, tz);
		if (speed > MAX_THROW) {
			const k = MAX_THROW / speed;
			tx *= k;
			tz *= k;
		}
		m.body.setLinvel({ x: tx, y: Math.min(cur.y, 0), z: tz }, true);
		m.body.setAngvel({ x: tz / m.radius, y: 0, z: -tx / m.radius }, true);
	}

	rap(x: number, z: number): void {
		for (const m of this.marbles) {
			const p = m.body.translation();
			const dx = p.x - x;
			const dz = p.z - z;
			const dist = Math.hypot(dx, dz);
			if (dist > 1.85) continue;
			const strength = (1 - dist / 1.85) * 3.1;
			const nx = dist > 0.01 ? dx / dist : 0;
			const nz = dist > 0.01 ? dz / dist : 1;
			m.body.wakeUp();
			const mass = m.body.mass();
			m.body.applyImpulse({ x: nx * strength * mass, y: 0, z: nz * strength * mass }, true);
		}
	}

	reset(): void {
		this.heldIndex = null;
		this.accumulator = 0;
		for (let i = 0; i < this.woodCooldown.length; i++) this.woodCooldown[i] = 0;
		this.nailCooldown.clear();
		for (const m of this.marbles) {
			m.body.setTranslation(m.home, true);
			m.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
			m.body.setLinvel(ZERO, true);
			m.body.setAngvel(ZERO, true);
			m.body.sleep();
		}
	}

	step(dt: number): void {
		if (this.disposed) return;
		this.accumulator += dt;
		let steps = 0;
		while (this.accumulator >= FIXED_STEP && steps < MAX_STEPS_PER_FRAME) {
			this.applyHoldForce();
			this.captureLinvels();
			this.world.step(this.events);
			this.tickCooldowns(FIXED_STEP);
			this.drainImpacts();
			this.accumulator -= FIXED_STEP;
			steps++;
		}
		if (steps === MAX_STEPS_PER_FRAME) this.accumulator = 0;
	}

	private setHoldTarget(index: number, x: number, z: number): void {
		const m = this.marbles[index];
		if (!m) return;
		const pad = m.radius + 0.02;
		const limX = Math.max(0.1, this.innerHalfX - pad);
		const limZ = Math.max(0.1, this.innerHalfZ - pad);
		this.holdTarget.x = Math.min(limX, Math.max(-limX, x));
		this.holdTarget.z = Math.min(limZ, Math.max(-limZ, z));
	}

	private applyHoldForce(): void {
		if (this.heldIndex === null) return;
		const m = this.marbles[this.heldIndex];
		if (!m) return;
		const p = m.body.translation();
		const v = m.body.linvel();
		let desVx = (this.holdTarget.x - p.x) * DRAG_GAIN;
		let desVz = (this.holdTarget.z - p.z) * DRAG_GAIN;
		const desSpeed = Math.hypot(desVx, desVz);
		if (desSpeed > DRAG_MAX_SPEED) {
			const k = DRAG_MAX_SPEED / desSpeed;
			desVx *= k;
			desVz *= k;
		}
		let dvx = desVx - v.x;
		let dvz = desVz - v.z;
		const maxDv = DRAG_ACCEL * FIXED_STEP;
		const dv = Math.hypot(dvx, dvz);
		if (dv > maxDv) {
			const k = maxDv / dv;
			dvx *= k;
			dvz *= k;
		}
		const mass = m.body.mass();
		m.body.applyImpulse({ x: dvx * mass, y: 0, z: dvz * mass }, true);
	}

	private captureLinvels(): void {
		for (let i = 0; i < this.marbles.length; i++) {
			const v = this.marbles[i].body.linvel();
			this.prevLinvels[i].x = v.x;
			this.prevLinvels[i].y = v.y;
			this.prevLinvels[i].z = v.z;
		}
	}

	private tickCooldowns(dt: number): void {
		for (let i = 0; i < this.woodCooldown.length; i++) {
			if (this.woodCooldown[i] > 0) this.woodCooldown[i] -= dt;
		}
		for (const [key, left] of this.nailCooldown) {
			if (left - dt <= 0) this.nailCooldown.delete(key);
			else this.nailCooldown.set(key, left - dt);
		}
	}

	private drainImpacts(): void {
		if (!this.onImpact) {
			this.events.drainCollisionEvents(() => {});
			return;
		}
		const report = this.onImpact;
		this.events.drainCollisionEvents((h1, h2, started) => {
			if (!started) return;
			const t1 = this.colliderTags.get(h1);
			const t2 = this.colliderTags.get(h2);
			if (!t1 || !t2) return;

			if (t1.kind === 'marble' && t2.kind === 'marble') {
				const a = this.marbles[t1.index];
				const b = this.marbles[t2.index];
				const pa = a.body.translation();
				const pb = b.body.translation();
				const dx = pb.x - pa.x;
				const dy = pb.y - pa.y;
				const dz = pb.z - pa.z;
				const len = Math.hypot(dx, dy, dz) || 1;
				const va = this.prevLinvels[t1.index];
				const vb = this.prevLinvels[t2.index];
				const closing = ((va.x - vb.x) * dx + (va.y - vb.y) * dy + (va.z - vb.z) * dz) / len;
				if (closing > 0.25) {
					report({
						surface: 'glass',
						speed: closing,
						radius: Math.min(a.radius, b.radius),
						index: Math.min(t1.index, t2.index),
						otherIndex: Math.max(t1.index, t2.index)
					});
				}
				return;
			}

			const marbleTag = t1.kind === 'marble' ? t1 : t2.kind === 'marble' ? t2 : null;
			const otherTag = marbleTag === t1 ? t2 : t1;
			if (!marbleTag) return;

			const marble = this.marbles[marbleTag.index];
			const v = this.prevLinvels[marbleTag.index];
			const speed = Math.hypot(v.x, v.y, v.z);

			if (otherTag.kind === 'nail') {
				// The pin is solid and fixed: the marble's own speed at the moment
				// of contact is the energy it brings. A ball resting against a pin
				// reads 0, a ball rolling past it reads well under 1, and only a
				// real strike passes the threshold.
				if (speed < NAIL_MIN_SPEED) return;
				const key = `${marbleTag.index}:${otherTag.index}`;
				if (this.nailCooldown.has(key)) return;
				this.nailCooldown.set(key, NAIL_COOLDOWN);
				report({
					surface: 'peg',
					speed,
					radius: marble.radius,
					index: marbleTag.index
				});
				return;
			}

			// Floor and rails. Only a genuine knock counts: a marble sitting on
			// the board is asleep, and one rolling along it is well under the
			// threshold, so the board is silent between hits.
			if (speed < WOOD_MIN_SPEED) return;
			if (this.woodCooldown[marbleTag.index] > 0) return;
			this.woodCooldown[marbleTag.index] = WOOD_COOLDOWN;
			report({
				surface: otherTag.kind === 'wall' ? 'rim' : 'floor',
				speed,
				radius: marble.radius,
				index: marbleTag.index
			});
		});
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.events.free();
		this.world.free();
	}
}
