import * as THREE from 'three';

/**
 * Geometry of a rubber band hanging on standing pins.
 *
 * A taut band around round pins is the outer boundary of the Minkowski sum of
 * the pin circles: a straight tangent span wherever two pins face each other,
 * and an arc wherever the band has to turn around one. That is the whole model
 * — every contact is a real tangent, so the band never cuts into a pin and
 * never floats off one.
 *
 * Choosing the tangents is the part that is easy to get wrong. Each span has
 * two outer tangents, and picking "the one farther from the camera" *per span*
 * makes both spans of a two-pin bumper fall on the same side: the loop then
 * runs out and back along one line and closes with a pair of C-rings, which is
 * not a rubber band. The band is one closed loop, so the tangents have to be
 * chosen *together* — see `chooseTangents`.
 */

const TAU = Math.PI * 2;

export interface BandPin {
	/** Pin centre in board-local XZ. */
	center: THREE.Vector2;
	/** Radius of the shaft the band rests against. */
	radius: number;
}

export interface PathStation {
	/** Band centreline, in board-local XZ. */
	p: THREE.Vector2;
	/** Unit tangent, the direction the band travels along the loop. */
	t: THREE.Vector2;
	/** Unit normal: perpendicular to `t`, pointing to the band's left. */
	n: THREE.Vector2;
	/** Arc length from the start of the loop. */
	s: number;
	/** Index of the pin this station wraps, or -1 on a straight span. */
	wrap: number;
	/** Index of the straight span this station belongs to, or -1 on an arc. */
	span: number;
	/** Position along that span, 0 at the first contact .. 1 at the second. */
	t01: number;
	/** On a wrap: the direction pointing away from the pin centre. */
	outward: THREE.Vector2;
}

export interface BandPath {
	stations: PathStation[];
	length: number;
	/** Loop order of the pin indices, as the band passes them. */
	order: number[];
	/** Number of straight spans (== number of wraps when pins > 1). */
	spans: number;
}

export interface BandPathOptions {
	/** Subdivisions of one full wrap arc (default 34). */
	arcSegments?: number;
	/** Target spacing along a straight span, in board units (default 0.01). */
	spanStep?: number;
}

function mod(a: number, m: number): number {
	return ((a % m) + m) % m;
}

/** The two outward common tangents of two circles. */
function outerTangents(
	c1: THREE.Vector2,
	r1: number,
	c2: THREE.Vector2,
	r2: number
): Array<{ n: THREE.Vector2; from: THREE.Vector2; to: THREE.Vector2 }> {
	const delta = c2.clone().sub(c1);
	const d = delta.length();
	const e = d > 1e-9 ? delta.clone().divideScalar(d) : new THREE.Vector2(1, 0);
	const k = Math.max(-0.9995, Math.min(0.9995, (r1 - r2) / Math.max(d, 1e-9)));
	const perp = new THREE.Vector2(-e.y, e.x);
	const lift = Math.sqrt(Math.max(0, 1 - k * k));

	return [1, -1].map((sign) => {
		const n = e.clone().multiplyScalar(k).addScaledVector(perp, lift * sign);
		return {
			n,
			from: c1.clone().addScaledVector(n, r1),
			to: c2.clone().addScaledVector(n, r2)
		};
	});
}

interface Candidate {
	stations: Omit<PathStation, 's'>[];
	area: number;
	length: number;
}

/**
 * Build one candidate loop from a specific choice of tangent per span.
 *
 * `sides[i]` picks which of the two tangents span i follows. The arc at each
 * pin then runs from the tangent coming in to the tangent going out, always on
 * the side away from the pin cluster — which is what makes the band stay
 * outside the pins.
 */
function buildCandidate(
	circles: Array<{ c: THREE.Vector2; r: number }>,
	order: number[],
	tangents: Array<ReturnType<typeof outerTangents>>,
	sides: number[],
	centroid: THREE.Vector2,
	arcSegments: number,
	spanStep: number
): Candidate {
	const stations: Omit<PathStation, 's'>[] = [];
	const n = order.length;

	for (let i = 0; i < n; i++) {
		const circle = circles[order[i]];
		const incoming = n > 1 ? tangents[(i - 1 + n) % n][sides[(i - 1 + n) % n]].to : null;
		const outgoing = n > 1 ? tangents[i][sides[i]].from : null;

		const entryPoint = incoming ?? circle.c.clone().add(new THREE.Vector2(circle.r, 0));
		const exitPoint = outgoing ?? circle.c.clone().add(new THREE.Vector2(circle.r, 0));

		const aIn = Math.atan2(entryPoint.y - circle.c.y, entryPoint.x - circle.c.x);
		const aOut = Math.atan2(exitPoint.y - circle.c.y, exitPoint.x - circle.c.x);

		const ccw = mod(aOut - aIn, TAU);
		const cw = ccw - TAU;

		// The band has to pass the side of the pin that faces away from the
		// cluster; the arc that contains that direction is the outside one.
		const toAway = circle.c.clone().sub(centroid);
		if (toAway.lengthSq() < 1e-12) toAway.set(1, 0);
		const aAway = Math.atan2(toAway.y, toAway.x);

		let sweep: number;
		if (n === 1) {
			sweep = TAU;
		} else {
			const has = (from: number, total: number) => {
				const dir = total >= 0 ? 1 : -1;
				const d = dir > 0 ? mod(aAway - from, TAU) : mod(from - aAway, TAU);
				return d <= Math.abs(total) + 1e-6;
			};
			const ccwHas = has(aIn, ccw);
			const cwHas = has(aIn, cw);
			if (ccwHas && !cwHas) sweep = ccw;
			else if (cwHas && !ccwHas) sweep = cw;
			else sweep = Math.abs(ccw) >= Math.abs(cw) ? ccw : cw;
		}

		const segments = Math.max(2, Math.round((arcSegments * Math.abs(sweep)) / TAU) + 2);
		for (let j = 0; j <= segments; j++) {
			const a = aIn + (sweep * j) / segments;
			const outward = new THREE.Vector2(Math.cos(a), Math.sin(a));
			const direction = new THREE.Vector2(-outward.y, outward.x).multiplyScalar(sweep >= 0 ? 1 : -1);
			stations.push({
				p: circle.c.clone().addScaledVector(outward, circle.r),
				t: direction,
				n: new THREE.Vector2(-direction.y, direction.x),
				wrap: order[i],
				span: -1,
				t01: 0,
				outward
			});
		}

		if (n === 1) break;

		// The straight span to the next pin, starting one step in (the arc
		// already ends exactly on the contact point).
		const tangent = tangents[i][sides[i]];
		const span = tangent.to.clone().sub(tangent.from);
		const spanLength = span.length();
		const direction =
			spanLength > 1e-9 ? span.clone().divideScalar(spanLength) : new THREE.Vector2(1, 0);
		const normal = new THREE.Vector2(-direction.y, direction.x);
		const steps = Math.max(2, Math.round(spanLength / spanStep));
		for (let j = 1; j < steps; j++) {
			stations.push({
				p: tangent.from.clone().addScaledVector(span, j / steps),
				t: direction.clone(),
				n: normal.clone(),
				wrap: -1,
				span: i,
				t01: j / steps,
				outward: new THREE.Vector2()
			});
		}
	}

	// Signed area and perimeter, from the closed polyline of stations.
	let area = 0;
	let length = 0;
	for (let i = 0; i < stations.length; i++) {
		const a = stations[i].p;
		const b = stations[(i + 1) % stations.length].p;
		area += a.x * b.y - b.x * a.y;
		length += a.distanceTo(b);
	}

	return { stations, area: area * 0.5, length };
}

function pointInPolygon(point: THREE.Vector2, polygon: THREE.Vector2[]): boolean {
	let inside = false;
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		const a = polygon[i];
		const b = polygon[j];
		if (a.y > point.y !== b.y > point.y) {
			const x = ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x;
			if (point.x < x) inside = !inside;
		}
	}
	return inside;
}

/**
 * Pick the tangent per span so the result is one simple loop that encloses
 * every pin. With two or three pins there are only 4 or 8 combinations, so the
 * answer is found by trying them all rather than by a heuristic that can put
 * both spans of a bumper on the same side. A loop that does not enclose the
 * pins (or encloses almost no area) is exactly the there-and-back degenerate
 * case, and it is rejected outright.
 */
function chooseTangents(
	circles: Array<{ c: THREE.Vector2; r: number }>,
	order: number[],
	tangents: Array<ReturnType<typeof outerTangents>>,
	centroid: THREE.Vector2,
	arcSegments: number,
	spanStep: number
): Candidate {
	const n = order.length;
	if (n === 1) {
		return buildCandidate(circles, order, tangents, [], centroid, arcSegments, spanStep);
	}
	if (n > 6) {
		// Beyond six pins this enumeration is pointless; fall back to the
		// "left of travel" rule, which is correct for a convex outline.
		const sides = tangents.map((pair, i) => {
			const from = circles[order[i]].c;
			const to = circles[order[(i + 1) % n]].c;
			const e = to.clone().sub(from).normalize();
			const left = new THREE.Vector2(-e.y, e.x);
			return pair[0].n.dot(left) >= pair[1].n.dot(left) ? 0 : 1;
		});
		return buildCandidate(circles, order, tangents, sides, centroid, arcSegments, spanStep);
	}

	const minArea = Math.max(1e-6, Math.PI * 0.0004);
	let best: Candidate | null = null;

	for (let mask = 0; mask < 1 << n; mask++) {
		const sides = tangents.map((_, i) => (mask >> i) & 1);
		const candidate = buildCandidate(
			circles,
			order,
			tangents,
			sides,
			centroid,
			arcSegments,
			spanStep
		);
		if (Math.abs(candidate.area) < minArea) continue;
		const polygon = candidate.stations.map((station) => station.p);
		const encloses = circles.every((circle) => pointInPolygon(circle.c, polygon));
		if (!encloses) continue;
		if (!best || candidate.length < best.length) best = candidate;
	}

	if (!best) throw new Error('Could not close a band loop around these pins');
	return best;
}

/**
 * Walk the band around a set of pins.
 *
 * `bandThickness` is the gauge of the rubber: the centreline rides half a
 * gauge off the pin so the inner face touches the metal exactly.
 */
export function buildBandPath(
	pins: BandPin[],
	_guide: THREE.Vector2,
	bandThickness: number,
	options: BandPathOptions = {}
): BandPath {
	const arcSegments = options.arcSegments ?? 40;
	const spanStep = options.spanStep ?? 0.01;

	if (pins.length < 1) throw new Error('A band needs at least one pin');

	const circles = pins.map((pin) => ({
		c: pin.center.clone(),
		r: pin.radius + bandThickness * 0.5
	}));

	const centroid = circles
		.reduce((acc, circle) => acc.add(circle.c), new THREE.Vector2())
		.divideScalar(circles.length);

	// Counter-clockwise by angle around the cluster. With two pins this puts
	// them in a stable order (either is equivalent, the loop is the same).
	const order =
		circles.length === 1
			? [0]
			: circles
					.map((circle, index) => ({
						index,
						angle: Math.atan2(circle.c.y - centroid.y, circle.c.x - centroid.x)
					}))
					.sort((a, b) => a.angle - b.angle)
					.map((entry) => entry.index);

	const tangents: Array<ReturnType<typeof outerTangents>> = [];
	for (let i = 0; i < order.length; i++) {
		const a = circles[order[i]];
		const b = circles[order[(i + 1) % order.length]];
		tangents.push(outerTangents(a.c, a.r, b.c, b.r));
	}

	const chosen = chooseTangents(circles, order, tangents, centroid, arcSegments, spanStep);

	const stations: PathStation[] = [];
	let s = 0;
	for (let i = 0; i < chosen.stations.length; i++) {
		const station = chosen.stations[i];
		if (i > 0) s += chosen.stations[i - 1].p.distanceTo(station.p);
		stations.push({ ...station, s });
	}

	return {
		stations,
		length: chosen.length,
		order,
		spans: order.length === 1 ? 0 : order.length
	};
}

// ---------------------------------------------------------------------------
// Swept strip: a closed band profile extruded once around the loop.
// ---------------------------------------------------------------------------

export interface BandSection {
	/** Gauge: thickness across the band's face, in the board plane. */
	thickness: number;
	/** Width: the height of the band standing off the board. */
	width: number;
	/** Roundness of the edges, 2 (circle) .. 8 (nearly a rectangle). */
	squareness?: number;
}

/** A rounded-rectangle cross-section, as a superellipse ring. */
function sectionRing(section: BandSection, count: number): THREE.Vector2[] {
	const n = section.squareness ?? 4.4;
	const halfThickness = section.thickness * 0.5;
	const halfWidth = section.width * 0.5;
	const ring: THREE.Vector2[] = [];
	const exponent = 2 / n;
	for (let i = 0; i < count; i++) {
		const a = (i / count) * TAU;
		const c = Math.cos(a);
		const s = Math.sin(a);
		const x = Math.sign(c) * Math.pow(Math.abs(c), exponent) * halfThickness;
		const y = Math.sign(s) * Math.pow(Math.abs(s), exponent) * halfWidth + halfWidth;
		ring.push(new THREE.Vector2(x, y));
	}
	return ring;
}

/**
 * 16 points round the section. The strip is very thin compared with its width,
 * so the ring is packed a little more densely across the faces than at the
 * edges — that is where the highlight and the translucency show.
 */
export const SECTION_POINTS = 16;

export function createBandGeometry(section: BandSection, stationCount: number): THREE.BufferGeometry {
	const geometry = new THREE.BufferGeometry();
	const vertexCount = stationCount * SECTION_POINTS;

	const positions = new Float32Array(vertexCount * 3);
	const normals = new Float32Array(vertexCount * 3);
	const uvs = new Float32Array(vertexCount * 2);
	const colors = new Float32Array(vertexCount * 3);
	const band = new Float32Array(vertexCount * 2);

	const indices: number[] = [];
	for (let i = 0; i < stationCount; i++) {
		const next = (i + 1) % stationCount;
		for (let j = 0; j < SECTION_POINTS; j++) {
			const jn = (j + 1) % SECTION_POINTS;
			const a = i * SECTION_POINTS + j;
			const b = i * SECTION_POINTS + jn;
			const c = next * SECTION_POINTS + j;
			const d = next * SECTION_POINTS + jn;
			indices.push(a, c, b, b, c, d);
		}
	}

	geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
	geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
	geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
	geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
	geometry.setAttribute('aBand', new THREE.BufferAttribute(band, 2));
	geometry.setIndex(indices);

	return geometry;
}

/**
 * Write a deformed band into an existing geometry.
 *
 * The frame is built from the path normal (in the board plane) and the world up
 * axis, never from a previous frame. Carrying an up vector along the strip is
 * what makes a swept band twist at a sharp corner; taking up = (0,1,0) every
 * time keeps every cross-section flat on its own, so no corner can roll the
 * ribbon over.
 */
export function updateBandGeometry(
	geometry: THREE.BufferGeometry,
	path: BandPath,
	section: BandSection,
	offsets: THREE.Vector2[],
	thinning: number[],
	heights: Float32Array | null,
	textureRepeat: number
): void {
	const position = geometry.getAttribute('position') as THREE.BufferAttribute;
	const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
	const color = geometry.getAttribute('color') as THREE.BufferAttribute;
	const band = geometry.getAttribute('aBand') as THREE.BufferAttribute;

	const ring = sectionRing(section, SECTION_POINTS);
	const stations = path.stations;
	const count = stations.length;
	const loop = Math.max(1e-6, path.length);

	for (let i = 0; i < count; i++) {
		const station = stations[i];
		const offset = offsets[i] ?? new THREE.Vector2();
		const thin = 1 - Math.max(0, Math.min(0.45, thinning[i] ?? 0));
		const lift = heights ? heights[i] : 0;
		const cx = station.p.x + offset.x;
		const cz = station.p.y + offset.y;
		const nx = station.n.x;
		const nz = station.n.y;
		const u = (station.s / loop) * textureRepeat;

		// Drawn rubber pales as it stretches.
		const tint = 1 + (1 - thin) * 0.55;

		for (let j = 0; j < SECTION_POINTS; j++) {
			const point = ring[j];
			const across = point.x * thin;
			const up = point.y * thin + lift;
			const vertex = i * SECTION_POINTS + j;

			position.setXYZ(vertex, cx + nx * across, up, cz + nz * across);
			uv.setXY(vertex, u, j / SECTION_POINTS);
			color.setXYZ(vertex, tint, tint, tint);
			band.setXY(vertex, j / SECTION_POINTS, point.y / Math.max(1e-6, section.width));
		}
	}

	position.needsUpdate = true;
	uv.needsUpdate = true;
	color.needsUpdate = true;
	band.needsUpdate = true;
	geometry.computeVertexNormals();
	geometry.computeBoundingSphere();
	geometry.computeBoundingBox();
}
