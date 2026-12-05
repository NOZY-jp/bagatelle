import RAPIER from '@dimforge/rapier3d-compat';

/**
 * The rolling half of the marble study.
 *
 * Rapier owns the truth about where each glass ball is: a disc of tabletop, a
 * ring of thin walls standing in for the wooden rim, the tapered pins, and the
 * balls themselves. The renderer only reads translation and rotation back out,
 * so the ribbon inside a marble turns because the ball really turned.
 *
 * Rendering never touches this module's bodies directly except through the
 * helpers below, which is where the drag and "rap on the table" interactions
 * live.
 */

const FIXED_STEP = 1 / 60;
const MAX_STEPS_PER_FRAME = 5;
const WALL_SEGMENTS = 72;
const WALL_THICKNESS = 0.09;
const GRAVITY = -12;
const MAX_THROW = 8.5;
/** How hard the pointer pulls a held ball, and how fast it may follow. */
const DRAG_GAIN = 18;
const DRAG_MAX_SPEED = 9;
/** The most the hand can accelerate a ball: a push, never a teleport. */
const DRAG_ACCEL = 55;

export interface PinSpec {
	x: number;
	z: number;
	/** Radius of the part of the pin that the balls actually hit. */
	collisionRadius: number;
	/** Height above the tabletop that the pin blocks. */
	collisionHeight: number;
}

export interface MarbleBodySpec {
	radius: number;
	x: number;
	z: number;
}

export interface MarblePhysicsOptions {
	/** Y of the playing surface. */
	top: number;
	/** Inner face of the rim: balls are clamped inside this radius while held. */
	innerRadius: number;
	/** How high the rim blocks a ball. */
	wallHeight: number;
	marbles: MarbleBodySpec[];
	pins: PinSpec[];
	/** Called once when two colliders first touch, with their closing speed. */
	onImpact?: (impact: MarbleImpact) => void;
}

export type ImpactSurface = 'glass' | 'floor' | 'rim' | 'peg';

export interface MarbleImpact {
	surface: ImpactSurface;
	/** Closing speed at the moment of contact, in m/s. */
	speed: number;
	/** Radius of the marble involved (the smaller one for glass on glass). */
	radius: number;
	/** Index of the marble that reported the hit. */
	index: number;
	/** The other marble, for glass on glass. */
	otherIndex?: number;
}

export interface PhysicsMarble {
	readonly index: number;
	readonly radius: number;
	readonly body: RAPIER.RigidBody;
	readonly home: { x: number; y: number; z: number };
}

const ZERO = { x: 0, y: 0, z: 0 };

type ColliderTag =
	| { kind: 'floor' }
	| { kind: 'rim' }
	| { kind: 'peg' }
	| { kind: 'marble'; index: number };

export class MarblePhysics {
	private readonly world: RAPIER.World;
	private readonly marbles: PhysicsMarble[];
	private readonly innerRadius: number;
	private readonly events: RAPIER.EventQueue;
	private readonly colliderTags = new Map<number, ColliderTag>();
	private readonly previousVelocities: { x: number; y: number; z: number }[] = [];
	private readonly onImpact: ((impact: MarbleImpact) => void) | undefined;
	private accumulator = 0;
	private grabbed: PhysicsMarble | null = null;
	private dragTarget = { x: 0, z: 0 };

	private constructor(
		world: RAPIER.World,
		marbles: PhysicsMarble[],
		innerRadius: number,
		events: RAPIER.EventQueue,
		colliderTags: Map<number, ColliderTag>,
		onImpact: ((impact: MarbleImpact) => void) | undefined
	) {
		this.world = world;
		this.marbles = marbles;
		this.innerRadius = innerRadius;
		this.events = events;
		this.colliderTags = colliderTags;
		this.onImpact = onImpact;
		for (const marble of marbles) {
			this.previousVelocities[marble.index] = { x: 0, y: 0, z: 0 };
		}
	}

	static async create(options: MarblePhysicsOptions): Promise<MarblePhysics> {
		// `init` is idempotent and must finish before any body is created.
		await RAPIER.init();

		const world = new RAPIER.World({ x: 0, y: GRAVITY, z: 0 });
		world.timestep = FIXED_STEP;
		world.numSolverIterations = 8;

		// One queue for the whole world. Contact starts are what the audio
		// needs; the closing speed is read from the velocities captured just
		// before each step, before the solver has absorbed the blow.
		const events = new RAPIER.EventQueue(true);
		const colliderTags = new Map<number, ColliderTag>();

		// The playing surface: a wide slab whose top face sits on the tabletop.
		const floor = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
		const floorCollider = world.createCollider(
			RAPIER.ColliderDesc.cuboid(9, 0.5, 9)
				.setTranslation(0, options.top - 0.5, 0)
				.setFriction(0.42)
				.setRestitution(0.3)
				.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
			floor
		);
		colliderTags.set(floorCollider.handle, { kind: 'floor' });

		// The rim, as short wall segments rather than one trimesh: cheap, smooth
		// enough at this radius, and it gives the same bounce everywhere.
		const rim = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
		const wallRadius = options.innerRadius + WALL_THICKNESS / 2;
		const halfChord = ((Math.PI * wallRadius) / WALL_SEGMENTS) * 1.08;
		for (let i = 0; i < WALL_SEGMENTS; i++) {
			const angle = (i / WALL_SEGMENTS) * Math.PI * 2;
			// Local +x is laid along the tangent at `angle`.
			const halfAngle = -(angle + Math.PI / 2) / 2;
			const wall = world.createCollider(
				RAPIER.ColliderDesc.cuboid(halfChord, options.wallHeight / 2, WALL_THICKNESS / 2)
					.setTranslation(
						Math.cos(angle) * wallRadius,
						options.top + options.wallHeight / 2,
						Math.sin(angle) * wallRadius
					)
					.setRotation({ x: 0, y: Math.sin(halfAngle), z: 0, w: Math.cos(halfAngle) })
					.setFriction(0.16)
					.setRestitution(0.42)
					.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
				rim
			);
			colliderTags.set(wall.handle, { kind: 'rim' });
		}

		// Pins: a fixed cylinder each, from the tabletop up to the head.
		const pins = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
		for (const pin of options.pins) {
			const peg = world.createCollider(
				RAPIER.ColliderDesc.cylinder(pin.collisionHeight / 2, pin.collisionRadius)
					.setTranslation(pin.x, options.top + pin.collisionHeight / 2, pin.z)
					.setFriction(0.26)
					.setRestitution(0.46)
					.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
				pins
			);
			colliderTags.set(peg.handle, { kind: 'peg' });
		}

		// Balls: small and fast, so CCD is not optional — without it they slip
		// through pins at a throw's speed.
		const marbles: PhysicsMarble[] = options.marbles.map((spec, index) => {
			const y = options.top + spec.radius;
			const body = world.createRigidBody(
				RAPIER.RigidBodyDesc.dynamic()
					.setTranslation(spec.x, y, spec.z)
					.setLinearDamping(0.5)
					.setAngularDamping(0.8)
					.setCcdEnabled(true)
			);
			const collider = world.createCollider(
				RAPIER.ColliderDesc.ball(spec.radius)
					.setFriction(0.14)
					.setRestitution(0.44)
					.setDensity(1.1)
					.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
				body
			);
			colliderTags.set(collider.handle, { kind: 'marble', index });
			return {
				index,
				radius: spec.radius,
				body,
				home: { x: spec.x, y, z: spec.z }
			};
		});

		return new MarblePhysics(world, marbles, options.innerRadius, events, colliderTags, options.onImpact);
	}

	get bodies(): readonly PhysicsMarble[] {
		return this.marbles;
	}

	get isDragging(): boolean {
		return this.grabbed !== null;
	}

	/** Advance the simulation with a fixed step, however the frame time wobbles. */
	step(delta: number): void {
		this.accumulator += Math.min(delta, 0.2);
		let steps = 0;
		while (this.accumulator >= FIXED_STEP && steps < MAX_STEPS_PER_FRAME) {
			this.driveGrabbedBall();
			this.captureVelocities();
			this.world.step(this.events);
			this.collectImpacts();
			this.accumulator -= FIXED_STEP;
			steps++;
		}
		// A long stall (tab in the background) must not cause a burst of steps.
		if (steps === MAX_STEPS_PER_FRAME) this.accumulator = 0;
	}

	/** Snapshot velocities before the solver changes them, for impact speed. */
	private captureVelocities(): void {
		for (const marble of this.marbles) {
			const velocity = marble.body.linvel();
			const previous = this.previousVelocities[marble.index];
			previous.x = velocity.x;
			previous.y = velocity.y;
			previous.z = velocity.z;
		}
	}

	/**
	 * Turn the contact starts of one step into material-tagged impacts. A
	 * collision start is used rather than a contact-force event because a ball
	 * at rest under gravity produces force every step; this fires once, when
	 * two things actually meet, and is then gated by speed and cooldown in the
	 * audio layer.
	 */
	private collectImpacts(): void {
		const report = this.onImpact;
		if (!report) return;
		this.events.drainCollisionEvents((handle1, handle2, started) => {
			if (!started) return;
			const first = this.colliderTags.get(handle1);
			const second = this.colliderTags.get(handle2);
			if (!first || !second) return;

			if (first.kind === 'marble' && second.kind === 'marble') {
				const a = this.previousVelocities[first.index];
				const b = this.previousVelocities[second.index];
				const speed = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
				if (speed < 0.05) return;
				report({
					surface: 'glass',
					speed,
					radius: Math.min(
						this.marbles[first.index].radius,
						this.marbles[second.index].radius
					),
					index: first.index,
					otherIndex: second.index
				});
				return;
			}

			const marbleTag = first.kind === 'marble' ? first : second.kind === 'marble' ? second : null;
			const surfaceTag = first.kind === 'marble' ? second : first;
			if (!marbleTag || surfaceTag.kind === 'marble') return;
			const velocity = this.previousVelocities[marbleTag.index];
			const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
			if (speed < 0.05) return;
			report({
				surface: surfaceTag.kind,
				speed,
				radius: this.marbles[marbleTag.index].radius,
				index: marbleTag.index
			});
		});
	}

	/**
	 * The held ball stays a normal rigid body: the pointer pushes it toward the
	 * target with a capped acceleration. Teleporting a kinematic body instead
	 * sweeps a huge velocity into anything in the way, and assigning the
	 * velocity every step squeezes the ball into whatever it touches, which the
	 * contact solver turns into a launch over the rim.
	 */
	private driveGrabbedBall(): void {
		const marble = this.grabbed;
		if (!marble) return;
		const position = marble.body.translation();
		const velocity = marble.body.linvel();
		let targetX = (this.dragTarget.x - position.x) * DRAG_GAIN;
		let targetZ = (this.dragTarget.z - position.z) * DRAG_GAIN;
		const targetSpeed = Math.hypot(targetX, targetZ);
		if (targetSpeed > DRAG_MAX_SPEED) {
			targetX = (targetX / targetSpeed) * DRAG_MAX_SPEED;
			targetZ = (targetZ / targetSpeed) * DRAG_MAX_SPEED;
		}
		// A hand can only push so hard. Steering the ball by force instead of
		// assigning its velocity means a ball pressed against the rim or another
		// marble simply stops there, rather than being forced through and
		// launched by the contact solver. Gravity and spin stay the world's job.
		const maxDelta = DRAG_ACCEL * FIXED_STEP;
		const deltaX = Math.max(-maxDelta, Math.min(maxDelta, targetX - velocity.x));
		const deltaZ = Math.max(-maxDelta, Math.min(maxDelta, targetZ - velocity.z));
		const mass = marble.body.mass();
		marble.body.applyImpulse({ x: deltaX * mass, y: 0, z: deltaZ * mass }, true);
	}

	/** Take hold of a ball; the pointer now pushes it across the wood. */
	beginDrag(index: number): void {
		const marble = this.marbles[index];
		if (!marble) return;
		if (this.grabbed && this.grabbed !== marble) this.cancelDrag();
		this.grabbed = marble;
		marble.body.wakeUp();
		const position = marble.body.translation();
		this.dragTarget = { x: position.x, z: position.z };
	}

	/** Move the held ball on the table plane, kept inside the rim. */
	dragTo(x: number, z: number): void {
		const marble = this.grabbed;
		if (!marble) return;
		const limit = Math.max(0, this.innerRadius - marble.radius - 0.005);
		const length = Math.hypot(x, z);
		const scale = length > limit ? limit / length : 1;
		this.dragTarget = { x: x * scale, z: z * scale };
	}

	/**
	 * Let go: the ball leaves with the speed it has picked up, plus a fraction
	 * of the pointer's own speed for a quick flick. Setting the spin to rolling
	 * is what makes the ribbon turn from the first frame instead of skidding.
	 */
	endDrag(flick: { x: number; z: number }): void {
		const marble = this.grabbed;
		this.grabbed = null;
		if (!marble) return;

		// The marble leaves with the speed it actually has; the flick only adds
		// the momentum the pointer had that the ball has not caught up with yet.
		const velocity = marble.body.linvel();
		let x = velocity.x * 0.72 + flick.x * 0.28;
		let z = velocity.z * 0.72 + flick.z * 0.28;
		const speed = Math.hypot(x, z);
		if (speed > MAX_THROW) {
			x = (x / speed) * MAX_THROW;
			z = (z / speed) * MAX_THROW;
		}

		marble.body.setLinvel({ x, y: velocity.y, z }, true);
		// Rolling without slipping: omega = up × v / radius.
		marble.body.setAngvel(
			{ x: z / marble.radius, y: 0, z: -x / marble.radius },
			true
		);
	}

	/** Put a held ball back down where it is, without a throw. */
	cancelDrag(): void {
		const marble = this.grabbed;
		this.grabbed = null;
		if (!marble) return;
		marble.body.setLinvel(ZERO, true);
		marble.body.setAngvel(ZERO, true);
	}

	/**
	 * Rap on the table near (x, z): everything within `radius` gets a shove away
	 * from the finger, strongest right under it and gone at the edge.
	 */
	nudge(x: number, z: number, radius: number, strength: number): void {
		for (const marble of this.marbles) {
			if (marble === this.grabbed) continue;
			const t = marble.body.translation();
			const dx = t.x - x;
			const dz = t.z - z;
			const distance = Math.hypot(dx, dz);
			if (distance > radius) continue;
			const falloff = 1 - distance / radius;
			const push = strength * falloff * falloff * marble.body.mass();
			const nx = distance > 1e-4 ? dx / distance : 1;
			const nz = distance > 1e-4 ? dz / distance : 0;
			marble.body.applyImpulse({ x: nx * push, y: 0, z: nz * push }, true);
		}
	}

	/** Return every ball to its opening position, at rest. */
	reset(): void {
		this.grabbed = null;
		for (const marble of this.marbles) {
			marble.body.setTranslation(marble.home, true);
			marble.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
			marble.body.setLinvel(ZERO, true);
			marble.body.setAngvel(ZERO, true);
			marble.body.sleep();
			const previous = this.previousVelocities[marble.index];
			previous.x = 0;
			previous.y = 0;
			previous.z = 0;
		}
		this.accumulator = 0;
	}

	dispose(): void {
		this.events.free();
		this.world.free();
	}
}
