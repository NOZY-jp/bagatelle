import * as THREE from 'three';
import {
	createBandState,
	releaseBand,
	stepBand,
	type BandDefinition,
	type RubberBand
} from '../rubber/bands';
import { buildBandPath, createBandGeometry, updateBandGeometry, type BandSection } from '../rubber/geometry';
import { createAmberRubberMaterial } from '../rubber/material';
import { FIELDS_AXIS, BUMPER_PLANS, bumperPolygon, BUMPER_CLEARANCE, MARBLE_RADIUS } from './layout';
import { pinLayout } from './layout';

/**
 * Rubber bands strung between pins on the corinth board.
 *
 * These are the finished `/lab/rubber` bands, unchanged: the same flat ribbon
 * section (0.012 × 0.026, i.e. a #16 stationery band at board scale), the same
 * tangent-and-arc taut path, the same Jacobi-spring elasticity. What is new is
 * the *job*. On this board a band is a bumper — a marble that reaches it is
 * thrown back harder than it arrived, and the band is knocked into a short ring
 * so the hit is visible as well as audible.
 *
 * The band's rest path is built from the pins it hangs on, and those are taken
 * from the board's own pin field (see `resolveBumpers`), so a band that looks
 * like it is hooked round a brass pin really is hooked round that pin.
 */

/** A #16 band on edge: 0.85 mm across its face would vanish, 12 mm reads. */
export const BAND_SECTION: BandSection = {
	// A shade wider than the `/lab/rubber` study's band: on this board a band is
	// a game element the player aims at, and at 0.026 it read as a pencil line
	// on the wood. 0.034 is still a #16 stationery band to scale.
	thickness: 0.014,
	width: 0.034,
	squareness: 4.2
};

export interface BumperDefinition extends BandDefinition {
	/** Pin positions in board space, matching `pins` one for one. */
	points: Array<{ x: number; z: number }>;
}

/** A band as it hangs on the board, with its elastic state. */
export interface RubberBumper {
	definition: BumperDefinition;
	band: RubberBand;
	mesh: THREE.Mesh;
	geometry: THREE.BufferGeometry;
}

/** Shaft radius the band's inner face rests against. */
export const BUMPER_PIN_RADIUS = 0.0165;

/**
 * A violation of the "no pin may lie under a band" rule.
 *
 * This is reported rather than thrown during construction so the study can log
 * it and still render: a board that draws a band through a pin is wrong but
 * debuggable, and the test in `verifyBumpers` turns it into a failure.
 */
export interface BumperViolation {
	band: string;
	kind: 'inside' | 'too-close' | 'crosses-lane' | 'unresolved';
	/** The offending pin, in board space, when there is one. */
	pin?: { x: number; z: number };
	/** How close the pin came to the rubber's centreline. */
	distance?: number;
}

function pointInPolygon(x: number, z: number, poly: Array<{ x: number; z: number }>): boolean {
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const a = poly[i];
		const b = poly[j];
		if (a.z > z !== b.z > z) {
			const cross = ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x;
			if (x < cross) inside = !inside;
		}
	}
	return inside;
}

/** Nearest distance from a point to a closed polyline. */
function distanceToLoop(x: number, z: number, loop: Array<{ x: number; z: number }>): number {
	let best = Infinity;
	for (let i = 0; i < loop.length; i++) {
		const a = loop[i];
		const b = loop[(i + 1) % loop.length];
		const ex = b.x - a.x;
		const ez = b.z - a.z;
		const lengthSq = ex * ex + ez * ez || 1e-9;
		let t = ((x - a.x) * ex + (z - a.z) * ez) / lengthSq;
		t = t < 0 ? 0 : t > 1 ? 1 : t;
		const d = Math.hypot(x - (a.x + ex * t), z - (a.z + ez * t));
		if (d < best) best = d;
	}
	return best;
}

/**
 * Check every band against every pin, using the *same* taut path the band is
 * built and drawn from — not the anchor triangle.
 *
 * The taut path is a Minkowski outline, so its straight spans bulge away from
 * the anchor polygon: a pin can sit outside the triangle yet still be under the
 * rubber. Testing the anchors alone would therefore miss exactly the failure the
 * board had. Both cases are reported here, and both are prevented upstream by
 * `pinLayout` reserving `BUMPER_CLEARANCE` around each band.
 */
export function verifyBumpers(
	definitions: BumperDefinition[],
	pins: Array<{ x: number; z: number }>
): BumperViolation[] {
	const violations: BumperViolation[] = [];
	for (const definition of definitions) {
		const path = buildBandPath(
			definition.points.map((p) => ({
				center: new THREE.Vector2(p.x, p.z),
				radius: BUMPER_PIN_RADIUS
			})),
			new THREE.Vector2(0, 6),
			BAND_SECTION.thickness,
			{ arcSegments: 48, spanStep: 0.008 }
		);
		const loop = path.stations.map((s) => ({ x: s.p.x, z: s.p.y }));
		const anchors = definition.points;

		for (const pin of pins) {
			if (anchors.some((a) => Math.abs(a.x - pin.x) < 1e-6 && Math.abs(a.z - pin.z) < 1e-6)) continue;
			if (pointInPolygon(pin.x, pin.z, loop)) {
				violations.push({ band: definition.id, kind: 'inside', pin });
				continue;
			}
			const d = distanceToLoop(pin.x, pin.z, loop);
			if (d < BUMPER_CLEARANCE) {
				violations.push({ band: definition.id, kind: 'too-close', pin, distance: d });
			}
		}

		// The central chute must stay uncrossed: a band may not reach into it.
		for (const p of loop) {
			if (Math.abs(p.x - FIELDS_AXIS) < MARBLE_RADIUS * 2) {
				violations.push({ band: definition.id, kind: 'crosses-lane' });
				break;
			}
		}
	}
	return violations;
}

/**
 * How high up the wire a band sits.
 *
 * A real band stretched between standing pins slides down until the board stops
 * it, so it hangs *low* — the height is set by the rubber lying on the wood,
 * not by anything holding it up. The ribbon's own half-width is the clearance,
 * which also keeps the underside from z-fighting the board.
 */
export const BUMPER_HEIGHT = 0.014;

/**
 * Where the bumpers go, given the board's pin field.
 *
 * The plan itself lives in `layout.ts` (`BUMPER_PLANS`), next to the pin field
 * it has to be compatible with, so the two can be checked against each other
 * in one place. Here we only resolve the plan's anchors onto real pins.
 *
 * The shape of the arrangement: **six triangles, three mirrored tiers, and
 * nothing across the centre.** A band is a flank feature — a shot that drifts
 * wide meets one and is thrown back toward the open centre lane — rather than a
 * wall the board is divided by. The earlier two-pin bars spanned the middle of
 * the field, which both cut through pins and closed the one route a player
 * wants to see a shot take.
 *
 * Each anchor is an exact lattice point and `pinLayout` keeps the field off the
 * bands, so snapping never has to search: if an anchor is missing, the field and
 * the plan have drifted apart and the band is dropped loudly rather than moved
 * somewhere else.
 */

/** Map each plan's anchors onto real pins, dropping anything that does not fit. */
export function resolveBumpers(
	pins: Array<{ x: number; z: number }>
): BumperDefinition[] {
	const out: BumperDefinition[] = [];
	for (const plan of BUMPER_PLANS) {
		const chosen: Array<{ x: number; z: number }> = [];
		let ok = true;
		for (const anchor of bumperPolygon(plan)) {
			let best = -1;
			let bestDistance = Infinity;
			for (let i = 0; i < pins.length; i++) {
				const d = Math.hypot(pins[i].x - anchor.x, pins[i].z - anchor.z);
				if (d < bestDistance) {
					bestDistance = d;
					best = i;
				}
			}
			// Anchors are exact lattice points, so the nearest pin must be *the*
			// pin. Anything further means the field no longer matches the plan.
			if (best < 0 || bestDistance > 1e-3) {
				ok = false;
				break;
			}
			chosen.push({ x: pins[best].x, z: pins[best].z });
		}
		if (!ok) continue;
		out.push({
			id: plan.id,
			label: plan.label,
			tint: plan.tint,
			pins: chosen.map((_, i) => i),
			points: chosen
		});
	}
	return out;
}

/**
 * The straight spans of a bumper, as line segments in board space. This is what
 * the physics collides against, so the rubber the ball bounces off is the rubber
 * drawn on the board.
 */
export function bumperSpans(
	definition: BumperDefinition
): Array<{ ax: number; az: number; bx: number; bz: number; length: number }> {
	const out: Array<{ ax: number; az: number; bx: number; bz: number; length: number }> = [];
	const n = definition.points.length;
	if (n < 2) return out;
	for (let i = 0; i < n; i++) {
		const a = definition.points[i];
		const b = definition.points[(i + 1) % n];
		out.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, length: Math.hypot(b.x - a.x, b.z - a.z) });
	}
	return out;
}

export interface BumperField {
	group: THREE.Group;
	bumpers: RubberBumper[];
	/** Kick the bands near a board point, as an impact would. */
	kick: (x: number, z: number, energy: number, direction: THREE.Vector2) => void;
	/** Settle every band, e.g. on reset. */
	rest: () => void;
	update: (dt: number) => void;
	dispose: () => void;
}

/**
 * Build the band meshes.
 *
 * The elastic state lives in `bands.ts`; every frame it is copied into the
 * ribbon's vertices. That mirroring is the whole "見た目がビッと弾性振動する"
 * requirement — the numbers the solver pushes around are the ones the rubber is
 * drawn from, so the shape that bounces is the shape you see.
 */
export function createBumperField(
	definitions: BumperDefinition[],
	lightDirection: THREE.Vector3
): BumperField {
	const group = new THREE.Group();
	group.name = 'corinth-bumpers';

	const bumpers: RubberBumper[] = [];
	const disposables: Array<{ dispose: () => void }> = [];
	const reference = new THREE.Vector2(0, 6);

	for (const definition of definitions) {
		const bandPins = definition.points.map((p) => ({
			center: new THREE.Vector2(p.x, p.z),
			radius: BUMPER_PIN_RADIUS
		}));
		const path = buildBandPath(bandPins, reference, BAND_SECTION.thickness, {
			arcSegments: 48,
			spanStep: 0.008
		});
		const band = createBandState(definition, path);
		const geometry = createBandGeometry(BAND_SECTION, path.stations.length);

		const material = createAmberRubberMaterial({
			color: definition.tint,
			translucency: 1,
			lightDirection: lightDirection.clone(),
			seed: definition.points[0].x * 0.37
		});
		const mesh = new THREE.Mesh(geometry, material);
		// A hair above the board so the band's underside and the wood do not
		// z-fight into black slivers at rest.
		mesh.position.y = BUMPER_HEIGHT;
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		group.add(mesh);

		updateBandGeometry(
			geometry,
			path,
			BAND_SECTION,
			path.stations.map(() => new THREE.Vector2()),
			path.stations.map(() => 0),
			null,
			26
		);

		disposables.push(geometry, material);
		bumpers.push({ definition, band, mesh, geometry });
	}

	// One scratch set reused by every band: a band is a few hundred stations and
	// fresh arrays each frame would be pure garbage.
	const maxStations = bumpers.reduce((m, b) => Math.max(m, b.band.path.stations.length), 0);
	const scratchOffsets: THREE.Vector2[] = Array.from(
		{ length: Math.max(1, maxStations) },
		() => new THREE.Vector2()
	);
	const scratchThinning = new Array<number>(Math.max(1, maxStations)).fill(0);

	return {
		group,
		bumpers,
		kick: (x, z, energy, direction) => {
			const point = new THREE.Vector2(x, z);
			for (const bumper of bumpers) {
				const band = bumper.band;
				const stations = band.path.stations;
				// The nearest span station is where the ball actually landed.
				let best = -1;
				let bestDistance = 0.2;
				for (let i = 0; i < stations.length; i++) {
					if (stations[i].span < 0) continue;
					const d = stations[i].p.distanceTo(point);
					if (d < bestDistance) {
						bestDistance = d;
						best = i;
					}
				}
				if (best < 0) continue;

				const u0 = stations[best].t01;
				const span = stations[best].span;
				// A bumper takes a real hit, not a finger-touch: push it far enough
				// that the ring is visible from the board's normal camera distance.
				const push = 0.10 + 0.16 * Math.min(1, energy);
				const dx = direction.x * push;
				const dz = direction.y * push;
				for (let i = 0; i < stations.length; i++) {
					if (stations[i].span !== span) continue;
					const u = stations[i].t01;
					// A tent, exactly what a finger pulling the span produces: the
					// hit point moves furthest and the pins stay pinned to the metal.
					const w = u <= u0 ? u / Math.max(1e-4, u0) : (1 - u) / Math.max(1e-4, 1 - u0);
					band.ox[i] = dx * w;
					band.oz[i] = dz * w;
					band.vx[i] = dx * w * 2.4;
					band.vz[i] = dz * w * 2.4;
				}
				releaseBand(band);
			}
		},
		rest: () => {
			for (const bumper of bumpers) {
				const band = bumper.band;
				band.ox.fill(0);
				band.oz.fill(0);
				band.oy.fill(0);
				band.vx.fill(0);
				band.vz.fill(0);
				band.vy.fill(0);
				band.grabbed = -1;
				band.grabbedSpan = -1;
			}
		},
		update: (dt) => {
			for (const bumper of bumpers) {
				const band = bumper.band;
				stepBand(band, dt);
				const stations = band.path.stations;
				for (let i = 0; i < stations.length; i++) {
					scratchOffsets[i].set(band.ox[i], band.oz[i]);
					scratchThinning[i] = band.thinning[i];
				}
				updateBandGeometry(
					bumper.geometry,
					band.path,
					BAND_SECTION,
					scratchOffsets,
					scratchThinning,
					band.oy,
					26
				);
			}
		},
		dispose: () => {
			for (const d of disposables) d.dispose();
		}
	};
}
