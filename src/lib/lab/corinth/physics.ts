import RAPIER from '@dimforge/rapier3d-compat';
import {
	ARCH,
	BOARD,
	LANE_X,
	LAUNCH_Z,
	MARBLE_RADIUS,
	PIN_COLLIDER,
	PLUNGER,
	POCKET_DIVIDER,
	POCKET_FRONT,
	POCKET_HEIGHT,
	POCKETS,
	LANE_WALL,
	QUEUE_GAP,
	STRIP_COLLIDER_HEIGHT,
	laneWallPath,
	pinLayout,
	pocketDividers,
	stripPath
} from './layout';
import { BUMPER_HEIGHT, BUMPER_PIN_RADIUS, bumperSpans, type BumperDefinition } from './bumpers';

const FIXED_STEP = 1 / 60;
const MAX_STEPS_PER_FRAME = 5;
const GRAVITY = 9.81;
/**
 * The lane is fed forever: three marbles wait in the mouth, and one is made
 * whenever the loaded one leaves. The pool is the *ceiling* on how many bodies
 * and glass meshes exist at once — a live shot is retired when it has been
 * still for a moment, oldest first, so a long session never grows.
 */
const QUEUE_SIZE = 3;
const POOL_SIZE = 16;
/** Above this many live marbles the oldest settled one is cleared at once. */
const MAX_LIVE = 11;
/** A marble that has not moved for this long is finished with. */
const STILL_RETIRE = 2.4;

/**
 * Power range of the plunger.
 *
 * Below `MIN` the shot dies in the lane; above `MAX` it clears the arch's
 * outer face and leaves the board. The range is one continuous ramp, so a held
 * press is a slider and not a two-position switch.
 */
export const LAUNCH_SPEED_MIN = 3.6;
export const LAUNCH_SPEED_MAX = 5.55;

export type ImpactSurface = 'glass' | 'pin' | 'wood' | 'strip' | 'rubber';

export interface CorinthImpact {
	surface: ImpactSurface;
	speed: number;
	index: number;
	otherIndex?: number;
	/** Where it happened, in board space — the bumpers use it to pick a span. */
	x: number;
	z: number;
}

export interface CorinthMarble {
	index: number;
	body: RAPIER.RigidBody;
	/** Waiting behind or under the plunger. */
	queued: boolean;
	/** On the board and worth drawing. */
	live: boolean;
	/** Set when it came to rest in a pocket, and which one. */
	pocket: number | null;
	/** Which colour/vane it wears (a stable hue per shot). */
	skin: number;
	/** Seconds it has been motionless on the board. */
	still: number;
}

export interface CorinthStats {
	shots: number;
	score: number;
	live: number;
	queued: number;
}

export interface CorinthPhysicsOptions {
	onImpact?: (impact: CorinthImpact) => void;
	onScore?: (pocket: number, label: number) => void;
	/** The bumpers hung on this board, so their spans get colliders. */
	bumpers?: BumperDefinition[];
}

const ZERO = { x: 0, y: 0, z: 0 };

type Tag =
	| { kind: 'wood' }
	| { kind: 'strip' }
	| { kind: 'pin' }
	| { kind: 'rubber'; bumper: number }
	| { kind: 'marble'; index: number };

const SIN = Math.sin(BOARD.slope);
const COS = Math.cos(BOARD.slope);

export class CorinthPhysics {
	private readonly world: RAPIER.World;
	private readonly events: RAPIER.EventQueue;
	/** Pool of marble bodies; `queue` and `live` decide which are on stage. */
	private readonly marbles: CorinthMarble[] = [];
	/** Indices of the waiting marbles, front (loaded) first. */
	private queue: number[] = [];
	private readonly tags = new Map<number, Tag>();
	private readonly prev: Array<{ x: number; y: number; z: number }> = [];
	private readonly onImpact?: (impact: CorinthImpact) => void;
	private readonly onScore?: (pocket: number, label: number) => void;

	private accumulator = 0;
	private disposed = false;
	/** 0..1: how far the plunger is drawn back. */
	private pull = 0;
	private shots = 0;
	private score = 0;

	private constructor(
		world: RAPIER.World,
		events: RAPIER.EventQueue,
		options: CorinthPhysicsOptions
	) {
		this.world = world;
		this.events = events;
		this.onImpact = options.onImpact;
		this.onScore = options.onScore;
	}

	static async create(options: CorinthPhysicsOptions = {}): Promise<CorinthPhysics> {
		await RAPIER.init();
		const bumpers = options.bumpers ?? [];

		// Physics runs in *board space*: the board's bottom board is horizontal
		// here and only gravity knows the board is tipped. The renderer applies
		// the same tip to the whole assembly, so every number in layout.ts reads
		// as x across / z down the slope.
		const world = new RAPIER.World({ x: 0, y: -GRAVITY * COS, z: GRAVITY * SIN });
		world.timestep = FIXED_STEP;
		world.numSolverIterations = 8;

		const events = new RAPIER.EventQueue(true);
		const self = new CorinthPhysics(world, events, options);
		const tags = self.tags;

		const halfZ = (BOARD.frontZ - BOARD.backZ) * 0.5;
		const centreZ = (BOARD.frontZ + BOARD.backZ) * 0.5;

		// Bottom board: a thick slab whose top face is the play surface.
		// The playing surface is waxed craft wood: a marble rolls across it for a
		// long way, and a high friction here scrubs a shot's speed off within the
		// first third of the board (measured: 5 m/s down to 1 m/s in half a
		// second, because a spinning contact ball is continuously sheared by the
		// solver's sliding friction model). Low friction on the board is what
		// lets a shot carry all the way round the arch.
		const floor = world.createCollider(
			RAPIER.ColliderDesc.cuboid(BOARD.innerHalfX + 0.6, 0.3, halfZ + 0.6)
				.setTranslation(0, BOARD.boardT - 0.3, centreZ)
				.setFriction(0.035)
				.setRestitution(0.16)
				.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
		);
		tags.set(floor.handle, { kind: 'wood' });

		// Frame rails: three full-height, and the front one is the wall the
		// pockets are cut into, so it stays full height too.
		const halfWall = BOARD.wallH * 0.5;
		const wallY = BOARD.boardT + halfWall;
		const addRail = (hx: number, hz: number, x: number, z: number) => {
			const c = world.createCollider(
				RAPIER.ColliderDesc.cuboid(hx, halfWall, hz)
					.setTranslation(x, wallY, z)
					.setFriction(0.14)
					.setRestitution(0.42)
			);
			tags.set(c.handle, { kind: 'wood' });
		};
		addRail(BOARD.wallT * 0.5, halfZ + BOARD.wallT, -BOARD.innerHalfX - BOARD.wallT * 0.5, centreZ);
		addRail(BOARD.wallT * 0.5, halfZ + BOARD.wallT, BOARD.innerHalfX + BOARD.wallT * 0.5, centreZ);
		addRail(
			BOARD.innerHalfX + BOARD.wallT,
			BOARD.wallT * 0.5,
			0,
			BOARD.backZ - BOARD.wallT * 0.5
		);
		addRail(
			BOARD.innerHalfX + BOARD.wallT,
			BOARD.wallT * 0.5,
			0,
			BOARD.frontZ + BOARD.wallT * 0.5
		);

		// Pocket fingers along the front: short boards standing on the bottom,
		// presenting flat edges to the marble so it cannot jam between them.
		const finHalfZ = (BOARD.frontZ - POCKET_FRONT) * 0.5;
		const finZ = (BOARD.frontZ + POCKET_FRONT) * 0.5;
		const finYs = BOARD.boardT + POCKET_HEIGHT * 0.5;
		for (const x of pocketDividers()) {
			const c = world.createCollider(
				RAPIER.ColliderDesc.cuboid(POCKET_DIVIDER * 0.5, POCKET_HEIGHT * 0.5, finHalfZ)
					.setTranslation(x, finYs, finZ)
					.setFriction(0.4)
					.setRestitution(0.12)
			);
			tags.set(c.handle, { kind: 'wood' });
		}

		// The bent strip, as a single trimesh ribbon.
		//
		// This rail is a *guide*, not a bumper: a shot that reaches it is meant
		// to be carried round by its own momentum. Two things had to change to
		// make that true.
		//
		// 1. **One continuous surface, not a chain of boxes.** Convex box chains
		//    chip the marble at every joint — measured: a 44° kick at the entry,
		//    which is exactly the "hits it and bounces" report. A trimesh of the
		//    same path has shared vertices, so the contact normal turns smoothly
		//    with the arc and there is no corner to catch at all.
		// 2. **Almost no bounce, almost no friction.** Anything springy turns
		//    the ride into a series of bounces; anything grippy drags the ball
		//    off the curve and it stalls. 0.06 / 0.03 lets the wall redirect the
		//    velocity without eating it.
		{
			const path = stripPath();
			const halfT = ARCH.thickness * 0.5;
			const bottom = BOARD.boardT - 0.04;
			const top = BOARD.boardT + STRIP_COLLIDER_HEIGHT;
			const columns = path.length;
			const vertices = new Float32Array(columns * 2 * 3);
			const indices = new Uint32Array((columns - 1) * 6);

			for (let i = 0; i < columns; i++) {
				const p = path[i];
				// Inner face on the path, body outside it: the visible face and
				// the collided face are the same surface.
				const x = p.x + p.nx * halfT;
				const z = p.z + p.nz * halfT;
				vertices[i * 6 + 0] = x;
				vertices[i * 6 + 1] = bottom;
				vertices[i * 6 + 2] = z;
				vertices[i * 6 + 3] = x;
				vertices[i * 6 + 4] = top;
				vertices[i * 6 + 5] = z;
			}
			for (let i = 0; i + 1 < columns; i++) {
				const a = i * 2;
				const b = a + 1;
				const c = a + 2;
				const d = a + 3;
				const k = i * 6;
				indices[k + 0] = a;
				indices[k + 1] = c;
				indices[k + 2] = b;
				indices[k + 3] = b;
				indices[k + 4] = c;
				indices[k + 5] = d;
			}

			const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
			const c = world.createCollider(
				RAPIER.ColliderDesc.trimesh(vertices, indices)
					// A rolling marble *spins*, and a spinning ball dragged along a
					// wall scrubs off most of its speed through friction even at
					// 0.03 (measured: 4.5 → 2.7 m/s in a fifth of a second, i.e. the
					// ride stalled half way round). The guide is waxed wood; treat it
					// as effectively frictionless so the ride is about direction, not
					// about drag.
					.setFriction(0.002)
					.setRestitution(0.0)
					// The marble is a bouncy glass ball (restitution 0.58). With
					// Rapier's default *average* combine rule that alone gives the
					// wall ~0.29, so every fresh contact is a bounce and the ride
					// breaks up into hits. `Min` makes the wall's own 0 win.
					.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
					.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min),
				body
			);
			tags.set(c.handle, { kind: 'strip' });
		}

		// The lane partition: a plain box, its guide face on LANE_WALL.x.
		const laneLen = LANE_WALL.z0 - LANE_WALL.z1;
		const laneC = world.createCollider(
			RAPIER.ColliderDesc.cuboid(
				LANE_WALL.thickness * 0.5,
				LANE_WALL.height * 0.5,
				laneLen * 0.5
			)
				.setTranslation(
					LANE_WALL.x + LANE_WALL.thickness * 0.5,
					BOARD.boardT + LANE_WALL.height * 0.5,
					(LANE_WALL.z0 + LANE_WALL.z1) * 0.5
				)
				.setFriction(0.14)
				.setRestitution(0.4)
		);
		tags.set(laneC.handle, { kind: 'wood' });

		// Pins: static capsules. CCD on the marble makes thin targets survivable,
		// but the collider is still fattened slightly past the visible head.
		const pinY = BOARD.boardT + PIN_COLLIDER.centre;
		for (const pin of pinLayout()) {
			const c = world.createCollider(
				RAPIER.ColliderDesc.capsule(PIN_COLLIDER.halfHeight, PIN_COLLIDER.radius)
					.setTranslation(pin.x, pinY, pin.z)
					.setFriction(0.18)
					.setRestitution(0.55)
			);
			tags.set(c.handle, { kind: 'pin' });
		}

		// Rubber bands: thin static slabs lying along each band's straight
		// spans, standing on edge like the ribbon itself. A high restitution is
		// what makes a bumper a bumper — a ball that arrives is thrown back
		// faster than it came — and the band's own elastic ring is rendered
		// separately from the band solver, from the impact report.
		for (let b = 0; b < bumpers.length; b++) {
			for (const span of bumperSpans(bumpers[b])) {
				const yaw = Math.atan2(-(span.bz - span.az), span.bx - span.ax);
				const q = new RAPIER.Quaternion(0, Math.sin(yaw * 0.5), 0, Math.cos(yaw * 0.5));
				const c = world.createCollider(
					RAPIER.ColliderDesc.cuboid(
						span.length * 0.5 + BUMPER_PIN_RADIUS,
						0.021,
						0.014
					)
						.setTranslation(
							(span.ax + span.bx) * 0.5,
							BOARD.boardT + BUMPER_HEIGHT + 0.013,
							(span.az + span.bz) * 0.5
						)
						.setRotation(q)
						// Rubber: nearly everything comes back.
						.setFriction(0.5)
						.setRestitution(0.86)
				);
				tags.set(c.handle, { kind: 'rubber', bumper: b });
			}
		}

		// The marble pool. Every body exists from the start and is parked; the
		// queue and the retiring rules decide which of them are on the board, so
		// spawning a fresh marble never allocates during play.
		for (let i = 0; i < POOL_SIZE; i++) {
			const body = world.createRigidBody(
				RAPIER.RigidBodyDesc.dynamic()
					.setTranslation(LANE_X, BOARD.boardT + MARBLE_RADIUS, LAUNCH_Z + i * QUEUE_GAP)
					.setLinearDamping(0.02)
					.setAngularDamping(0.02)
					.setCcdEnabled(true)
					.setCanSleep(true)
			);
			const col = world.createCollider(
				RAPIER.ColliderDesc.ball(MARBLE_RADIUS)
					.setDensity(2.5)
					// Glass on waxed wood barely grips. Any real friction here is
					// applied as *rolling* friction by the solver (the contact point
					// slides), which brakes a shot to a crawl in a couple of metres —
					// measured on a flat board: 5 m/s → 0.6 m/s in 2 s at μ = 0.25.
					// Nearly zero lets a shot carry its speed round the arch the way
					// the real board's marbles do.
					.setFriction(0.008)
					.setRestitution(0.5)
					.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
				body
			);
			tags.set(col.handle, { kind: 'marble', index: i });
			self.marbles.push({
				index: i,
				body,
				queued: false,
				live: false,
				pocket: null,
				skin: i,
				still: 0
			});
			self.prev.push({ x: 0, y: 0, z: 0 });
			body.sleep();
		}

		// Fill the mouth.
		for (let i = 0; i < QUEUE_SIZE; i++) self.queue.push(i);
		self.placeQueue();

		return self;
	}

	get bodies(): readonly CorinthMarble[] {
		return this.marbles;
	}

	/** 0..1: how far the plunger is drawn back, and where its face is. */
	get plunger(): { pull: number; z: number } {
		return { pull: this.pull, z: PLUNGER.zRest + PLUNGER.pull * this.pull };
	}

	get stats(): CorinthStats {
		let live = 0;
		for (const m of this.marbles) if (m.live) live++;
		return { shots: this.shots, score: this.score, live, queued: this.queue.length };
	}

	/**
	 * Draw the plunger back. The waiting marbles follow the face down the slope
	 * (on a tipped board gravity would keep them against it), so the pull is
	 * legible twice over: the handle comes out of the case and the marble it is
	 * about to hit visibly backs off.
	 */
	setPull(pull: number): void {
		this.pull = Math.max(0, Math.min(1, pull));
		this.placeQueue();
	}

	private placeQueue(): void {
		const faceZ = PLUNGER.zRest + PLUNGER.pull * this.pull;
		for (let i = 0; i < this.queue.length; i++) {
			const m = this.marbles[this.queue[i]];
			m.queued = true;
			m.live = true;
			m.pocket = null;
			m.still = 0;
			m.body.setTranslation(
				{ x: LANE_X, y: BOARD.boardT + MARBLE_RADIUS, z: faceZ - MARBLE_RADIUS + i * QUEUE_GAP },
				false
			);
			if (m.body.isSleeping() === false) m.body.sleep();
		}
	}

	/** Hand the next waiting marble to whoever needs it (after a shot leaves). */
	private fillQueue(): void {
		while (this.queue.length < QUEUE_SIZE) {
			const index = this.marbles.findIndex((m) => !m.live && !this.queue.includes(m.index));
			if (index < 0) break;
			this.queue.push(index);
		}
		this.placeQueue();
	}

	/** Fire the loaded marble up the lane. `charge` is 0..1. */
	launch(charge: number): number {
		const index = this.queue[0];
		if (index === undefined) return -1;
		const m = this.marbles[index];
		const c = Math.max(0, Math.min(1, charge));
		const speed = LAUNCH_SPEED_MIN + (LAUNCH_SPEED_MAX - LAUNCH_SPEED_MIN) * c;

		// A tight jitter so repeated shots do not trace the same line through
		// the pins — the board should feel like a game of chance, not a machine.
		const jitter = (Math.random() - 0.5) * 0.03;
		m.body.setTranslation(
			{ x: LANE_X + jitter, y: BOARD.boardT + MARBLE_RADIUS, z: LAUNCH_Z },
			true
		);
		m.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
		m.body.setLinvel({ x: 0, y: 0, z: -speed }, true);
		// Rolling forward: ω about +x with |ω| = v / r throws the ball into the
		// lane without skidding, so it leaves the wax of the board immediately.
		m.body.setAngvel({ x: speed / MARBLE_RADIUS, y: 0, z: 0 }, true);
		m.body.wakeUp();
		m.queued = false;
		m.live = true;
		m.pocket = null;
		m.still = 0;
		m.skin = this.shots % POOL_SIZE;
		this.shots++;

		this.queue.shift();
		// The next marble rolls to the face, and a new one is made behind it.
		this.pull = 0;
		this.fillQueue();
		this.retire();
		return index;
	}

	/** Park a marble: off the board, asleep, waiting to be born again. */
	private retireIndex(index: number): void {
		const m = this.marbles[index];
		m.body.setLinvel(ZERO, false);
		m.body.setAngvel(ZERO, false);
		m.body.setTranslation({ x: LANE_X, y: -4, z: LAUNCH_Z }, false);
		m.body.sleep();
		m.live = false;
		m.queued = false;
		m.pocket = null;
		m.still = 0;
	}

	/**
	 * Keep the board honest: a marble that has stopped is scenery, and scenery
	 * is cleared oldest-first once there is enough of it. The hard cap on live
	 * marbles is what bounds the glass cost over a long session.
	 */
	private retire(): void {
		const candidates: Array<{ index: number; age: number }> = [];
		for (const m of this.marbles) {
			if (!m.live || m.queued) continue;
			if (m.still >= STILL_RETIRE) candidates.push({ index: m.index, age: m.still });
		}
		candidates.sort((a, b) => b.age - a.age);
		for (const c of candidates) this.retireIndex(c.index);

		let live = 0;
		for (const m of this.marbles) if (m.live && !m.queued) live++;
		if (live <= MAX_LIVE) return;
		// Still over: take the slowest ones, oldest first, regardless of age.
		const rest = this.marbles
			.filter((m) => m.live && !m.queued)
			.sort((a, b) => b.still - a.still);
		for (const m of rest) {
			if (live <= MAX_LIVE) break;
			this.retireIndex(m.index);
			live--;
		}
	}

	/** Put every marble back in the plunger. */
	reset(): void {
		this.accumulator = 0;
		this.pull = 0;
		this.shots = 0;
		this.score = 0;
		this.queue = [];
		for (const m of this.marbles) this.retireIndex(m.index);
		for (let i = 0; i < QUEUE_SIZE; i++) this.queue.push(i);
		this.placeQueue();
	}

	/** Marbles that have come to rest in a pocket — read by the HUD. */
	scored(): Array<{ index: number; pocket: number; label: number }> {
		const out: Array<{ index: number; pocket: number; label: number }> = [];
		for (const m of this.marbles) {
			if (m.pocket === null) continue;
			const p = POCKETS[m.pocket];
			if (p) out.push({ index: m.index, pocket: m.pocket, label: p.label });
		}
		return out;
	}

	step(dt: number): void {
		if (this.disposed) return;
		this.accumulator += dt;
		let steps = 0;
		while (this.accumulator >= FIXED_STEP && steps < MAX_STEPS_PER_FRAME) {
			for (let i = 0; i < this.marbles.length; i++) {
				const v = this.marbles[i].body.linvel();
				this.prev[i].x = v.x;
				this.prev[i].y = v.y;
				this.prev[i].z = v.z;
			}
			this.world.step(this.events);
			this.drainImpacts();
			this.checkPockets();
			this.accumulator -= FIXED_STEP;
			steps++;
		}
		if (steps === MAX_STEPS_PER_FRAME) this.accumulator = 0;

		// Age the settled marbles only at frame rate, not per substep.
		for (const m of this.marbles) {
			if (!m.live || m.queued) continue;
			const v = m.body.linvel();
			const speed = Math.hypot(v.x, v.y, v.z);
			if (speed < 0.06) m.still += dt;
			else m.still = 0;
			const p = m.body.translation();
			// A marble that has left the board (over a rail, off the front) is
			// not coming back; clear it so the pool stays honest.
			if (
				p.z > BOARD.frontZ + 0.5 ||
				p.z < BOARD.backZ - 0.5 ||
				Math.abs(p.x) > BOARD.innerHalfX + 0.5 ||
				p.y < BOARD.boardT - 0.4
			) {
				this.retireIndex(m.index);
			}
		}
		this.retire();
	}

	private drainImpacts(): void {
		this.events.drainCollisionEvents((h1, h2, started) => {
			if (!started || !this.onImpact) return;
			const t1 = this.tags.get(h1);
			const t2 = this.tags.get(h2);
			if (!t1 || !t2) return;

			if (t1.kind === 'marble' && t2.kind === 'marble') {
				if (!this.marbles[t1.index].live || !this.marbles[t2.index].live) return;
				const a = this.marbles[t1.index];
				const b = this.marbles[t2.index];
				const pa = a.body.translation();
				const pb = b.body.translation();
				const dx = pb.x - pa.x;
				const dy = pb.y - pa.y;
				const dz = pb.z - pa.z;
				const len = Math.hypot(dx, dy, dz) || 1;
				const va = this.prev[t1.index];
				const vb = this.prev[t2.index];
				const closing =
					((va.x - vb.x) * dx + (va.y - vb.y) * dy + (va.z - vb.z) * dz) / len;
				if (closing > 0.25) {
					this.onImpact({
						surface: 'glass',
						speed: closing,
						index: Math.min(t1.index, t2.index),
						otherIndex: Math.max(t1.index, t2.index),
						x: (pa.x + pb.x) * 0.5,
						z: (pa.z + pb.z) * 0.5
					});
				}
				return;
			}

			const marbleTag = t1.kind === 'marble' ? t1 : t2.kind === 'marble' ? t2 : null;
			if (!marbleTag) return;
			if (!this.marbles[marbleTag.index].live) return;
			const other = t1.kind === 'marble' ? t2 : t1;
			if (other.kind === 'marble') return;
			const v = this.prev[marbleTag.index];
			const speed = Math.hypot(v.x, v.y, v.z);
			if (speed < 0.5) return;
			const p = this.marbles[marbleTag.index].body.translation();
			this.onImpact({
				surface:
					other.kind === 'pin'
						? 'pin'
						: other.kind === 'strip'
							? 'strip'
							: other.kind === 'rubber'
								? 'rubber'
								: 'wood',
				speed,
				index: marbleTag.index,
				otherIndex: other.kind === 'rubber' ? other.bumper : undefined,
				x: p.x,
				z: p.z
			});
		});
	}

	private checkPockets(): void {
		for (const m of this.marbles) {
			if (m.pocket !== null || m.queued || !m.live) continue;
			const p = m.body.translation();
			const v = m.body.linvel();
			const speed = Math.hypot(v.x, v.y, v.z);
			if (p.z < POCKET_FRONT + 0.02 || speed > 0.22) {
				continue;
			}
			for (let i = 0; i < POCKETS.length; i++) {
				const pocket = POCKETS[i];
				if (Math.abs(p.x - pocket.x) <= pocket.width * 0.5) {
					m.pocket = i;
					this.score += pocket.label;
					this.onScore?.(i, pocket.label);
					break;
				}
			}
		}
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.events.free();
		this.world.free();
	}
}
