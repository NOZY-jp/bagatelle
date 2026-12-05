import * as THREE from 'three';
import type { BandPath } from './geometry';

/**
 * Band layouts and their elastic behaviour.
 *
 * A rubber band on pins behaves like this: the arcs that wrap a pin are pinned
 * to the metal and do not move; the straight spans between pins are the only
 * elastic part; and because rubber is taut, pulling a span turns it into a
 * *straight V* from one pin to your finger and on to the next pin. Let go and
 * it snaps back hard and stops — it does not wobble for seconds.
 *
 * That is what this models, literally: only span stations carry displacement,
 * a pull lays a tent (linear ramp) across one span so the span stays a clean
 * V, and release is a strongly damped spring that is still inside 0.3 s.
 */

const TAU = Math.PI * 2;

export interface BandDefinition {
	id: string;
	label: string;
	/** Indices into the pin placement list, in loop order. */
	pins: number[];
	/** Slightly different caramel per band, so a row of them is not a decal. */
	tint: string;
}

export interface RubberBand {
	definition: BandDefinition;
	path: BandPath;
	ox: Float32Array;
	oz: Float32Array;
	oy: Float32Array;
	vx: Float32Array;
	vz: Float32Array;
	vy: Float32Array;
	thinning: Float32Array;
	scratch: Float32Array;
	scratchZ: Float32Array;
	scratchY: Float32Array;
	/** The span station under the fingers, or -1. */
	grabbed: number;
	/** The span index being pulled, or -1. */
	grabbedSpan: number;
	/** Peak displacement right now, for the lab's readouts. */
	peak: number;
}

/**
 * Tuning, in board units (1 unit = 100 mm) and seconds.
 *
 * `omega` 36 rad/s with `dampingRatio` 0.45 is a 0.17 s period: the band
 * overshoots once by about 20%, is under 10% of the pull by 0.25 s and under a
 * millimetre by 0.3 s. Faster than this reads as a plucked string rather than a
 * rubber band; slower reads as jelly, which is what this replaced.
 */
export const BAND_PHYSICS = {
	omega: 36,
	dampingRatio: 0.45,
	/** Gentle pull from neighbours, so a V does not collapse to a kink. */
	coupling: 900,
	verticalOmega: 46,
	verticalDampingRatio: 0.75,
	/** How far a pinch can drag a span, in board units (18 mm). */
	maxPull: 0.18,
	/** Hard cap on any single station's displacement. */
	maxOffset: 0.2,
	substeps: 6
} as const;

export function createBandState(definition: BandDefinition, path: BandPath): RubberBand {
	const n = path.stations.length;
	return {
		definition,
		path,
		ox: new Float32Array(n),
		oz: new Float32Array(n),
		oy: new Float32Array(n),
		vx: new Float32Array(n),
		vz: new Float32Array(n),
		vy: new Float32Array(n),
		thinning: new Float32Array(n),
		scratch: new Float32Array(n),
		scratchZ: new Float32Array(n),
		scratchY: new Float32Array(n),
		grabbed: -1,
		grabbedSpan: -1,
		peak: 0
	};
}

/**
 * Park the fingers on the span station nearest a board-plane point.
 *
 * Pin arcs are deliberately not grabbable: a band that is pushed onto a pin is
 * held there, and letting the pointer peel it off is both wrong and the reason
 * earlier passes had the corners flying out.
 */
export function grabNearest(band: RubberBand, point: THREE.Vector2, radius: number): boolean {
	const stations = band.path.stations;
	let best = -1;
	let bestDistance = radius;
	for (let i = 0; i < stations.length; i++) {
		if (stations[i].span < 0) continue;
		const d = stations[i].p.distanceTo(point);
		if (d < bestDistance) {
			bestDistance = d;
			best = i;
		}
	}
	if (best < 0) return false;
	band.grabbed = best;
	band.grabbedSpan = stations[best].span;
	return true;
}

/** A pull shapes the span into a V: displacement ramps linearly to the finger. */
function tentFactor(u: number, u0: number): number {
	if (u0 < 1e-4) return u > u0 ? Math.max(0, 1 - (u - u0) / Math.max(1e-4, 1 - u0)) : 1;
	if (u0 > 1 - 1e-4) return u < u0 ? Math.max(0, u / Math.max(1e-4, u0)) : 1;
	return u <= u0 ? u / u0 : (1 - u) / (1 - u0);
}

/** Pull the grabbed span to a point in the board plane. */
export function dragBandTo(band: RubberBand, point: THREE.Vector2, dt: number): void {
	if (band.grabbed < 0) return;
	const stations = band.path.stations;
	const grab = stations[band.grabbed];
	const u0 = grab.t01;

	const delta = point.clone().sub(grab.p);
	if (delta.length() > BAND_PHYSICS.maxPull) delta.setLength(BAND_PHYSICS.maxPull);

	for (let i = 0; i < stations.length; i++) {
		if (stations[i].span !== band.grabbedSpan) continue;
		const w = tentFactor(stations[i].t01, u0);
		const tx = delta.x * w;
		const tz = delta.y * w;
		if (dt > 1e-5) {
			const maxSpeed = 8;
			const vx = (tx - band.ox[i]) / dt;
			const vz = (tz - band.oz[i]) / dt;
			const speed = Math.hypot(vx, vz);
			const k = speed > maxSpeed ? maxSpeed / speed : 1;
			band.vx[i] = vx * k;
			band.vz[i] = vz * k;
		}
		band.ox[i] = tx;
		band.oz[i] = tz;
	}
	updateThinning(band);
}

/**
 * Let go. The displacement stays exactly where the fingers left it — the
 * spring does the rest, which is what produces the snap.
 */
export function releaseBand(band: RubberBand): void {
	if (band.grabbed < 0) return;
	const stations = band.path.stations;
	const u0 = stations[band.grabbed].t01;
	for (let i = 0; i < stations.length; i++) {
		if (stations[i].span !== band.grabbedSpan) continue;
		// A band pulled off the board and let go flicks up a little at the point
		// it was held; keep it small, it is a detail, not the motion.
		band.vy[i] = 0.35 * tentFactor(stations[i].t01, u0);
	}
	band.grabbed = -1;
	band.grabbedSpan = -1;
}

/** Local strain, written into the thinning field (0 = slack, 1 = stretched). */
function updateThinning(band: RubberBand): void {
	const stations = band.path.stations;
	const n = stations.length;
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n;
		const restLength = stations[i].p.distanceTo(stations[j].p);
		if (restLength < 1e-6) {
			band.thinning[i] = 0;
			continue;
		}
		const dx = stations[j].p.x + band.ox[j] - (stations[i].p.x + band.ox[i]);
		const dz = stations[j].p.y + band.oz[j] - (stations[i].p.y + band.oz[i]);
		const strain = Math.hypot(dx, dz) / restLength - 1;
		band.thinning[i] = Math.max(0, Math.min(0.42, strain * 5));
	}
}

/**
 * Advance one band.
 *
 * Each span station is its own strongly damped spring toward the taut position,
 * with a light pull toward its neighbours so the span keeps a smooth shape. Pin
 * arcs have zero displacement and are never integrated, so no amount of pulling
 * can move a corner off its pin.
 *
 * The neighbour term is read from a snapshot (Jacobi). Updating in place lets
 * each station see an already-updated neighbour, which is an upwind scheme and
 * is unconditionally unstable for short wavelengths — it blew a 2 mm pluck up
 * by 40× in eleven frames. With the snapshot it decays as asked.
 */
export function stepBand(band: RubberBand, dt: number): void {
	const stations = band.path.stations;
	const n = stations.length;
	if (n < 3) return;

	const { omega, dampingRatio, coupling, verticalOmega, verticalDampingRatio, substeps } =
		BAND_PHYSICS;

	const h = Math.min(dt, 1 / 30) / substeps;
	const k = omega * omega;
	const c = 2 * dampingRatio * omega;
	const kv = verticalOmega * verticalOmega;
	const cv = 2 * verticalDampingRatio * verticalOmega;

	if (band.grabbed < 0) {
		for (let step = 0; step < substeps; step++) {
			band.scratch.set(band.ox);
			band.scratchZ.set(band.oz);
			band.scratchY.set(band.oy);

			for (let i = 0; i < n; i++) {
				if (stations[i].span < 0) continue;
				const prev = (i - 1 + n) % n;
				const next = (i + 1) % n;

				const lapX = band.scratch[prev] + band.scratch[next] - 2 * band.scratch[i];
				const lapZ = band.scratchZ[prev] + band.scratchZ[next] - 2 * band.scratchZ[i];
				const lapY = band.scratchY[prev] + band.scratchY[next] - 2 * band.scratchY[i];

				band.vx[i] += (coupling * lapX - k * band.ox[i] - c * band.vx[i]) * h;
				band.vz[i] += (coupling * lapZ - k * band.oz[i] - c * band.vz[i]) * h;
				band.vy[i] += (0.3 * kv * lapY - kv * band.oy[i] - cv * band.vy[i]) * h;

				band.ox[i] += band.vx[i] * h;
				band.oz[i] += band.vz[i] * h;
				band.oy[i] += band.vy[i] * h;

				// A band is stretchy, not infinitely so.
				const r = Math.hypot(band.ox[i], band.oz[i]);
				if (r > BAND_PHYSICS.maxOffset) {
					const s = BAND_PHYSICS.maxOffset / r;
					band.ox[i] *= s;
					band.oz[i] *= s;
					band.vx[i] *= s;
					band.vz[i] *= s;
				}
				band.oy[i] = Math.max(-0.002, Math.min(0.03, band.oy[i]));
			}
		}
	}

	let peak = 0;
	for (let i = 0; i < n; i++) {
		if (stations[i].span < 0) {
			// Pin arcs are rigid to the metal; make that true even if a stale
			// value survived a layout change.
			band.ox[i] = 0;
			band.oz[i] = 0;
			band.oy[i] = 0;
			band.vx[i] = 0;
			band.vz[i] = 0;
			band.vy[i] = 0;
			continue;
		}
		peak = Math.max(peak, Math.abs(band.ox[i]), Math.abs(band.oz[i]));
	}
	band.peak = peak;
	updateThinning(band);
}

/**
 * The board layout. One unit is 100 mm, so these are a real board's spacings:
 * pins 60 mm apart on the long bumpers, a triangle with 50–60 mm sides — what
 * a hand stretching a #16 band between pins would actually produce.
 *
 * It is not a grid: a Corinth board is laid out by eye around the paths a
 * marble takes, so the bumpers are staggered and none of them line up.
 */
export const PIN_LAYOUT = [
	// Two-pin bumper across the upper left.
	{ x: -0.62, z: 0.32 },
	{ x: -0.02, z: 0.32 },
	// Two-pin bumper turned across the right channel.
	{ x: 0.24, z: 0.34 },
	{ x: 0.24, z: -0.2 },
	// Three-pin triangle bumper, low left.
	{ x: -0.66, z: -0.12 },
	{ x: -0.1, z: -0.12 },
	{ x: -0.38, z: -0.52 },
	// Three-pin triangle, the tight one, low right.
	{ x: 0.36, z: -0.14 },
	{ x: 0.72, z: -0.26 },
	{ x: 0.48, z: -0.56 }
] as const;

export const BAND_LAYOUT: BandDefinition[] = [
	{ id: 'bar-a', label: '2本掛け・横棒', pins: [0, 1], tint: '#b8802f' },
	{ id: 'bar-b', label: '2本掛け・縦棒', pins: [2, 3], tint: '#b27a2b' },
	{ id: 'tri-a', label: '3本掛け・三角', pins: [4, 5, 6], tint: '#bb8332' },
	{ id: 'tri-b', label: '3本掛け・三角', pins: [7, 8, 9], tint: '#ae7628' }
];

export { TAU };
