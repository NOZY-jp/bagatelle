/** Board coordinates: x right, z toward the hand. All distances are shared with rendering. */
export const PHONE = {
	width: 6,
	bottom: 12.4,
	radius: 0.34,
	laneX: 4.72,
	laneWidth: 0.84,
	face: 7.8,
	pull: 1.65,
	rodLength: 2.9,
	exit: -1.4,
	stock: 8,
	pinZ: 9.45,
	pinLeft: 4.08,
	pinRight: 5.36
} as const;
export type StockBall = {
	id: number;
	x: number;
	z: number;
	vx: number;
	vz: number;
};
export type PhonePhase =
	'ready' | 'drawing' | 'loading' | 'returning' | 'flying';
export class PhoneSession {
	exitZ: number = PHONE.exit;
	phase: PhonePhase = 'ready';
	pull = 0;
	velocity = 0;
	ball: { id: number; z: number; velocity: number } | null = null;
	stock: StockBall[] = [];
	feed: {
		id: number;
		x: number;
		z: number;
		fromX: number;
		fromZ: number;
		t: number;
	} | null = null;
	counts = { loads: 0, shots: 0, exits: 0 };
	private released = false;
	private cancelled = false;
	private accumulator = 0;
	private shotPower = 0;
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
	begin() {
		if (this.phase !== 'ready') return false;
		this.phase = 'drawing';
		this.released = false;
		this.cancelled = false;
		return true;
	}
	draw(value: number) {
		if (this.phase !== 'drawing' && this.phase !== 'loading') return;
		this.pull = Math.max(
			this.feed ? PHONE.pull * 0.88 : 0,
			Math.min(PHONE.pull, value)
		);
		if (this.ball) this.ball.z = PHONE.face + this.pull - PHONE.radius;
		if (
			!this.ball &&
			!this.feed &&
			this.pull > PHONE.pull * 0.88 &&
			this.stock.length
		) {
			// The withdrawn square rod exposes a single-ball mouth. Close it as soon as one enters.
			const distance = (b: StockBall) => Math.hypot(4.12 - b.x, 8.2 - b.z);
			const selected = this.stock.reduce((a, b) =>
				distance(a) < distance(b) ? a : b
			);
			this.stock = this.stock.filter((b) => b !== selected);
			this.feed = {
				id: selected.id,
				x: selected.x,
				z: selected.z,
				fromX: selected.x,
				fromZ: selected.z,
				t: 0
			};
			this.phase = 'loading';
		}
	}
	end(cancel = false) {
		if (this.phase !== 'drawing' && this.phase !== 'loading') return;
		this.released = true;
		this.cancelled = cancel;
		if (!this.feed) this.release();
	}
	private release() {
		this.phase = 'returning';
		this.velocity = 0;
		this.shotPower =
			!this.cancelled && this.pull >= 0.18 ? this.pull / PHONE.pull : 0;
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
			b.vz += 8 * dt;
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
				b.vz = b.vx * 0.25;
				b.vx *= 0.997;
			}
		}
		for (let pass = 0; pass < 3; pass++)
			for (let i = 0; i < this.stock.length; i++)
				for (let j = i + 1; j < this.stock.length; j++) {
					const a = this.stock[i],
						b = this.stock[j];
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
							a.vx += ((relative * dx) / d) * 0.55;
							a.vz += ((relative * dz) / d) * 0.55;
							b.vx -= ((relative * dx) / d) * 0.55;
							b.vz -= ((relative * dz) / d) * 0.55;
						}
					}
				}
		if (this.feed) {
			const f = this.feed;
			f.t = Math.min(1, f.t + dt / 0.32);
			// Clear the end of the sloping board before rolling down onto the face.
			const mouthZ = 7.65 + 0.25 * (PHONE.laneX - 0.6) - r * 1.031;
			const along = Math.min(1, f.t / 0.65);
			const across = along * along * (3 - 2 * along);
			const down = Math.max(0, (f.t - 0.65) / 0.35);
			const settle = down * down * (3 - 2 * down);
			f.x = f.fromX + (PHONE.laneX - f.fromX) * across;
			f.z =
				f.fromZ +
				(mouthZ - f.fromZ) * across +
				(PHONE.face + this.pull - r - mouthZ) * settle;
			if (f.t === 1) {
				this.ball = { id: f.id, z: f.z, velocity: 0 };
				this.feed = null;
				this.counts.loads++;
				this.onHit('nail', 0.7);
				this.phase = 'drawing';
				if (this.released) this.release();
			}
		}
		if (this.phase === 'returning') {
			// Elastic force grows with extension. Heavy damping only applies to a cancelled draw.
			this.velocity +=
				(-(110 * this.pull + 26) -
					(this.shotPower ? 1.8 : 28) * this.velocity) *
				dt;
			this.pull = Math.max(0, this.pull + this.velocity * dt);
			// The marble rides the accelerating face until the rod reaches its stop.
			if (this.ball) this.ball.z = PHONE.face + this.pull - r;
			if (this.pull === 0) {
				if (this.ball && this.shotPower) {
					this.ball.velocity = this.velocity;
					this.counts.shots++;
				}
				this.onHit('wood', Math.abs(this.velocity) * 0.14);
				this.velocity = 0;
				this.phase = this.ball && this.shotPower ? 'flying' : 'ready';
			}
		}
		if (this.ball && this.ball.velocity !== 0) {
			this.ball.velocity += 2.6 * dt;
			this.ball.z += this.ball.velocity * dt;
			if (this.ball.z < this.exitZ) {
				const power = this.shotPower;
				this.ball = null;
				this.phase = 'ready';
				this.counts.exits++;
				this.onExit(power);
			} else if (this.ball.z >= PHONE.face + this.pull - r) {
				this.ball.z = PHONE.face + this.pull - r;
				this.ball.velocity = 0;
				if (this.phase === 'flying') this.phase = 'ready';
			}
		}
	}
}
