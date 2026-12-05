/** Board coordinates: x right, z toward the hand. All distances are shared with rendering. */
export const PHONE = {
	width: 6,
	bottom: 12.4,
	radius: 0.34,
	laneX: 4.95,
	laneWidth: 0.98,
	laneLeft: 4.46,
	laneRight: 5.44,
	mouthTop: 7.65,
	mouthBottom: 8.9,
	face: 7.8,
	pull: 1.65,
	rodLength: 2.9,
	// Keep a generous visible run-up, with a fixed roof before the viewport edge.
	coverEdge: 3.2,
	coverClearance: 0.76,
	coverThickness: 0.18,
	// /screen uses a stage-specific climb minimum and a 6.6 m/s full shot.
	// Squaring normalized energy keeps gentle flicks close to that minimum.
	transferCurve: 2,
	maxTransferSpeed: 18.5,
	stock: 8,
	gravity: 18,
	loadPull: 0.78,
	handSpeed: 60,
	handAcceleration: 800,
	pinZ: 9.45,
	pinLeft: 4.27,
	pinRight: 5.63
} as const;
export type StockBall = {
	id: number;
	x: number;
	z: number;
	vx: number;
	vz: number;
};
export type PhonePhase = 'ready' | 'drawing' | 'loading' | 'returning' | 'flying';
export class PhoneSession {
	// Transfer only after the trailing edge is safely beneath the wooden roof.
	readonly exitZ = PHONE.coverEdge - PHONE.radius - 0.04;
	phase: PhonePhase = 'ready';
	pull = 0;
	velocity = 0;
	ball: {
		id: number;
		x: number;
		vx: number;
		z: number;
		velocity: number;
	} | null = null;
	stock: StockBall[] = [];
	feed: StockBall | null = null;
	counts = { loads: 0, shots: 0, exits: 0 };
	private released = false;
	private cancelled = false;
	private accumulator = 0;
	private targetPull = 0;
	private loadedThisGesture = false;
	private launched = false;
	private softReturn = false;
	private nextId = 0;
	onExit: (power: number) => void = () => {};
	onHit: (kind: 'wood' | 'nail', speed: number) => void = () => {};
	constructor() {
		this.refill();
	}
	refill() {
		if (this.stock.length || this.feed) return;
		for (let i = 0; i < PHONE.stock; i++)
			this.stock.push({
				id: this.nextId++,
				x: 1.12 + (i % 3) * 0.79,
				z: 5.6 - Math.floor(i / 3) * 0.76,
				vx: 0,
				vz: 0
			});
	}
	/** Replenishment enters above the visible board and joins the same disk contacts. */
	addStock(count: number, top = 0) {
		if (!Number.isInteger(count) || count <= 0) return;
		const ceiling = this.stock.reduce((z, ball) => Math.min(z, ball.z - PHONE.radius * 2.5), top);
		for (let i = 0; i < count; i++) {
			this.stock.push({ id: this.nextId++, x: 1.05 + (i % 3) * 0.95,
				z: ceiling - Math.floor(i / 3) * 0.9, vx: 0.35 * ((i % 3) - 1), vz: 0 });
		}
	}
	begin() {
		if (this.phase !== 'ready') return false;
		this.phase = 'drawing';
		this.released = false;
		this.cancelled = false;
		this.targetPull = this.pull;
		this.loadedThisGesture = !!this.ball;
		return true;
	}
	draw(value: number) {
		if (this.phase !== 'drawing' && this.phase !== 'loading') return;
		this.targetPull = Math.max(0, Math.min(PHONE.pull, value));
	}
	private load() {
		if (
			!this.ball &&
			!this.feed &&
			!this.loadedThisGesture &&
			this.pull >= PHONE.loadPull &&
			this.stock.length
		) {
			// The withdrawn square rod exposes a single-ball mouth. Close it as soon as one enters.
			const distance = (b: StockBall) => Math.hypot(4.12 - b.x, 8.2 - b.z);
			const selected = this.stock.reduce((a, b) =>
				distance(a) < distance(b) ? a : b
			);
			this.stock = this.stock.filter((b) => b !== selected);
			this.loadedThisGesture = true;
			this.feed = {
				id: selected.id,
				x: selected.x,
				z: selected.z,
				vx: selected.vx,
				vz: selected.vz
			};
			this.phase = 'loading';
		}
	}
	end(cancel = false) {
		if (this.phase !== 'drawing' && this.phase !== 'loading') return;
		this.released = true;
		this.cancelled = cancel;
		// A quick draw/release still completes the requested loading stroke.
		if (!this.feed && Math.abs(this.pull - this.targetPull) < 0.001)
			this.release();
	}
	private release() {
		this.phase = 'returning';
		this.targetPull = 0;
		this.softReturn = this.cancelled || this.pull < 0.18;
	}
	step(dt: number) {
		this.accumulator += Math.min(Math.max(dt, 0), 0.1);
		while (this.accumulator >= 1 / 240) {
			this.integrate(1 / 240);
			this.accumulator -= 1 / 240;
		}
	}
	private integrate(dt: number) {
		const r = PHONE.radius;
		// A flat diagonal retaining board and pair contacts settle the loose stock.
		for (const b of this.stock) {
			b.vx += 1.8 * dt;
			b.vz += PHONE.gravity * dt;
			b.x += b.vx * dt;
			b.z += b.vz * dt;
			if (b.x < 0.57 + r) {
				b.x = 0.57 + r;
				b.vx = Math.abs(b.vx) * 0.15;
			}
			if (b.x > 4.12 - r) {
				b.x = 4.12 - r;
				b.vx = -Math.abs(b.vx) * 0.12;
			}
			const floor = 7.65 + 0.25 * (b.x - 0.6) - r * 1.031;
			if (b.z > floor) {
				b.z = floor;
				const impact = b.vz - b.vx * 0.25;
				if (impact > 0.8) {
					// Bounce off the diagonal normal, transferring some fall into rolling.
					const impulse = impact * 1.28 / 1.0625;
					b.vx += impulse * 0.25;
					b.vz -= impulse;
					this.onHit('wood', impact * 0.14);
				} else b.vz = b.vx * 0.25;
				b.vx *= 0.997;
			}
		}
		const loose = this.feed ? [...this.stock, this.feed] : this.stock;
		for (let pass = 0; pass < 3; pass++)
			for (let i = 0; i < loose.length; i++)
				for (let j = i + 1; j < loose.length; j++) {
					const a = loose[i],
						b = loose[j];
					const dx = b.x - a.x,
						dz = b.z - a.z,
						d = Math.hypot(dx, dz);
					if (d < r * 2 && d > 0.00001) {
						const push = (r * 2 - d) / 2;
						a.x -= (dx / d) * push;
						a.z -= (dz / d) * push;
						b.x += (dx / d) * push;
						b.z += (dz / d) * push;
						const relative =
							((b.vx - a.vx) * dx) / d + ((b.vz - a.vz) * dz) / d;
						if (relative < 0) {
							a.vx += ((relative * dx) / d) * 0.72;
							a.vz += ((relative * dz) / d) * 0.72;
							b.vx -= ((relative * dx) / d) * 0.72;
							b.vz -= ((relative * dz) / d) * 0.72;
						}
					}
				}
		// The hand drives a finite-speed rod, never the marble. Acceleration and
		// braking are resolved at the same 240 Hz as its unilateral contact.
		const previousPull = this.pull;
		if (this.phase === 'drawing' || this.phase === 'loading') {
			const target = Math.max(this.feed ? PHONE.loadPull : 0, this.targetPull);
			const delta = target - this.pull;
			const acceleration = PHONE.handAcceleration;
			const desired = Math.sign(delta) * Math.min(
				PHONE.handSpeed, Math.sqrt(2 * acceleration * Math.abs(delta))
			);
			this.velocity += Math.max(
				-acceleration * dt, Math.min(acceleration * dt, desired - this.velocity)
			);
			const next = this.pull + this.velocity * dt;
			this.pull = delta * (target - next) <= 0
				? target : Math.max(0, Math.min(PHONE.pull, next));
			this.load();
			if (
				this.released && !this.feed && Math.abs(this.pull - target) < 0.001 &&
				(this.loadedThisGesture || !this.stock.length || target < PHONE.loadPull)
			) this.release();
		} else if (this.phase === 'returning') {
			this.velocity += (
				-(180 * this.pull + 40) - (this.softReturn ? 28 : 1.8) * this.velocity
			) * dt;
			// Cancellation engages a brake; the marble still receives only contact impulses.
			if (this.softReturn) this.velocity = Math.max(-1.8, this.velocity);
			this.pull = Math.max(0, this.pull + this.velocity * dt);
		}
		// Use the actual swept face displacement, including a truncated stop step.
		const faceVelocity = (this.pull - previousPull) / dt;
		if (this.feed) {
			const f = this.feed;
			f.vz += PHONE.gravity * dt;
			f.x += f.vx * dt;
			f.z += f.vz * dt;
			// Roll on the same diagonal as the loose stock, then fall past its end.
			const floor = 7.65 + 0.25 * (f.x - 0.6) - r * 1.031;
			if (f.x < 4.28 && f.z > floor) {
				f.z = floor;
				const tangent = (f.vx + 0.25 * f.vz) / 1.0625;
				f.vx = tangent * 0.999;
				f.vz = f.vx * 0.25;
			}
			if (f.x >= 4.28) {
				this.ball = { id: f.id, x: f.x, vx: f.vx, z: f.z, velocity: f.vz };
				this.feed = null;
				this.counts.loads++;
				if (this.released) this.release();
				else this.phase = 'drawing';
			}
		}
		if (this.phase === 'returning' && this.pull === 0) {
			this.onHit('wood', Math.abs(this.velocity) * 0.14);
			this.velocity = 0;
			this.phase = this.ball ? 'flying' : 'ready';
		}
		if (this.ball) {
			this.ball.x += this.ball.vx * dt;
			const inMouth = this.ball.z > PHONE.mouthTop + r &&
				this.ball.z < PHONE.mouthBottom - r;
			const left = inMouth ? 4.28 : PHONE.laneLeft + r;
			const right = PHONE.laneRight - r;
			if (this.ball.x > right || this.ball.x < left) {
				this.ball.x = Math.max(left, Math.min(right, this.ball.x));
				this.onHit('wood', Math.abs(this.ball.vx));
				this.ball.vx *= -0.22;
			}
			this.ball.vx *= Math.exp(-2 * dt);
			this.ball.velocity += PHONE.gravity * dt;
			this.ball.z += this.ball.velocity * dt;
			if (this.ball.z < this.exitZ && this.ball.velocity < 0) {
				// Preserve the energy left after climbing to the roof. /screen also
				// interpolates squared speed, so weak shots stay weak on that board.
				const energy = Math.min(1, (this.ball.velocity / PHONE.maxTransferSpeed) ** 2);
				const power = energy ** PHONE.transferCurve;
				this.ball = null;
				this.launched = false;
				if (this.phase === 'flying') this.phase = 'ready';
				this.counts.exits++;
				this.onExit(power);
			} else if (this.ball.z >= PHONE.face + this.pull - r) {
				this.ball.z = PHONE.face + this.pull - r;
				const impact = faceVelocity - this.ball.velocity;
				// A small restitution makes a falling marble tap the wood and settle.
				this.ball.velocity = impact < -0.4 && faceVelocity === 0
					? faceVelocity + impact * 0.16
					: Math.min(this.ball.velocity, faceVelocity);
				if (impact < -0.5) this.onHit('wood', -impact * 0.14);
				if (this.ball.velocity < -2 && !this.launched) {
					this.launched = true;
					this.counts.shots++;
				}
				if (Math.abs(this.ball.velocity) < 0.05 && faceVelocity === 0) {
					this.launched = false;
					if (this.phase === 'flying') this.phase = 'ready';
				}
			}
		}
	}
}
