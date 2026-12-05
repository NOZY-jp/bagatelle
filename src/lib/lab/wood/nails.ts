import * as THREE from 'three';

/**
 * Standing Corinth-game pins for the craft-wood study.
 *
 * A Corinth pin is not hammered flush: it stands proud of the board so the
 * marble has something to strike. Each one here is a lathe-turned brass pin —
 * a thin shaft rising out of the wood, a short tapered neck, and a plump round
 * head on top — and the head carries the hammer dents, die hairlines and the
 * soft polish marks that say it was made in a workshop. Brass, not steel: the
 * board wants a warm glint, not a cold one.
 *
 * The head maps are authored in *disc space* — u is the angle around the head,
 * v is the radius — so the lathe UVs line up with the pattern exactly.
 * The wood gets its own small decal per pin: a dark hole the shaft enters, a
 * compressed lip of fibre around it, and a soft patch of contact shade.
 */

const TAU = Math.PI * 2;

export type NailKind = 'round';

interface NailPlacement {
	x: number;
	z: number;
	kind: NailKind;
	/** Head radius, in world units. */
	radius: number;
	/** How far the head stands above the wood. */
	stand: number;
	/** Lean off the vertical, in radians. */
	lean: number;
	/** Which way the lean points. */
	leanDir: number;
	/** Millimetres of shaft left showing under the head, on top of `stand`. */
	seat: number;
	spin: number;
	/** 0..1 hand variance in the metal tone. */
	tone: number;
}

/**
 * A Corinth-board pin field: a zig-zag row a marble threads through, a small
 * triangle behind it, and two slightly heavier pins at the ends. Every pin is
 * a round-head brass pin. Positions stay clear of the natural knot near
 * (0.46, -0.22).
 *
 * Head heights sit around 0.24 of the block's 0.42 thickness — high enough to
 * stop a marble, low enough to still read as a craft board rather than a fence.
 */
const LAYOUT: NailPlacement[] = [
	{ x: -0.82, z: 0.3, kind: 'round', radius: 0.027, stand: 0.245, lean: 0.019, leanDir: 2.1, seat: 0.0, spin: 0.4, tone: 0.32 },
	{ x: -0.44, z: 0.13, kind: 'round', radius: 0.028, stand: 0.232, lean: 0.027, leanDir: 0.6, seat: -0.004, spin: 2.7, tone: 0.58 },
	{ x: -0.04, z: 0.3, kind: 'round', radius: 0.026, stand: 0.258, lean: 0.034, leanDir: 3.9, seat: 0.004, spin: 1.1, tone: 0.22 },
	{ x: 0.36, z: 0.13, kind: 'round', radius: 0.0275, stand: 0.239, lean: 0.016, leanDir: 5.2, seat: 0.0, spin: 4.4, tone: 0.71 },
	{ x: 0.78, z: 0.3, kind: 'round', radius: 0.027, stand: 0.251, lean: 0.024, leanDir: 1.4, seat: -0.005, spin: 5.6, tone: 0.45 },
	{ x: -0.4, z: -0.08, kind: 'round', radius: 0.027, stand: 0.236, lean: 0.029, leanDir: 2.8, seat: 0.002, spin: 3.4, tone: 0.64 },
	{ x: -0.08, z: -0.08, kind: 'round', radius: 0.027, stand: 0.247, lean: 0.013, leanDir: 4.7, seat: 0.0, spin: 0.9, tone: 0.38 },
	{ x: -0.25, z: -0.32, kind: 'round', radius: 0.0255, stand: 0.262, lean: 0.021, leanDir: 0.2, seat: 0.006, spin: 2.2, tone: 0.55 },
	{ x: -0.72, z: -0.34, kind: 'round', radius: 0.03, stand: 0.233, lean: 0.014, leanDir: 3.1, seat: 0.0, spin: 1.7, tone: 0.5 },
	{ x: 0.76, z: -0.34, kind: 'round', radius: 0.029, stand: 0.245, lean: 0.026, leanDir: 5.9, seat: -0.003, spin: 5.1, tone: 0.27 }
];

/** The one pin the hammer sent in a touch crooked and a touch high. */
const PROUD = 7;

function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function clamp01(v: number): number {
	return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
	const t = clamp01((x - e0) / (e1 - e0));
	return t * t * (3 - 2 * t);
}

function hash2(ix: number, iy: number): number {
	let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Seamless in x (so the disc's angular seam disappears) and in y. */
function tileNoise(x: number, y: number, period: number): number {
	const xi = Math.floor(x);
	const yi = Math.floor(y);
	const fx = x - xi;
	const fy = y - yi;
	const sx = fx * fx * (3 - 2 * fx);
	const sy = fy * fy * (3 - 2 * fy);
	const wrap = (v: number) => ((v % period) + period) % period;
	const x0 = wrap(xi);
	const x1 = wrap(xi + 1);
	const n00 = hash2(x0, yi);
	const n10 = hash2(x1, yi);
	const n01 = hash2(x0, yi + 1);
	const n11 = hash2(x1, yi + 1);
	const a = n00 + (n10 - n00) * sx;
	const b = n01 + (n11 - n01) * sx;
	return a + (b - a) * sy;
}

function tileFbm(x: number, y: number, period: number, octaves: number): number {
	let sum = 0;
	let amp = 0.5;
	let p = period;
	let fx = x;
	let fy = y;
	for (let i = 0; i < octaves; i++) {
		sum += amp * tileNoise(fx, fy, p);
		fx *= 2;
		fy *= 2;
		p *= 2;
		amp *= 0.5;
	}
	return sum;
}

interface Stroke {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
	w: number;
	amp: number;
}

interface Dent {
	x: number;
	y: number;
	rad: number;
	amp: number;
}

export interface NailHeadMaps {
	color: THREE.CanvasTexture;
	roughness: THREE.CanvasTexture;
	normal: THREE.CanvasTexture;
	dispose: () => void;
}

/**
 * Disc-space head maps: hammer dents, die hairlines, concentric forming ridges
 * and the brass patina, baked into colour, roughness and a normal map.
 */
export function makeNailHeadMaps(seed: number, size = 512): NailHeadMaps {
	const rand = mulberry32(seed);

	const strokes: Stroke[] = [];
	for (let i = 0; i < 96; i++) {
		const r = 0.34 + rand() * 0.62;
		const a = rand() * TAU;
		// Die polishing leaves mostly circumferential hairlines; a few grit
		// scratches cut across them at a random angle.
		// A stamped head gets polished in every direction by the die and by
		// whatever it was rattling against in the box, so the hairlines are not
		// aligned: random short dashes, not a radial or circular comb.
		const dir = rand() * TAU;
		const len = 0.02 + rand() * 0.085;
		const x0 = Math.cos(a) * r;
		const y0 = Math.sin(a) * r;
		strokes.push({
			x0,
			y0,
			x1: x0 + Math.cos(dir) * len,
			y1: y0 + Math.sin(dir) * len,
			w: 0.0016 + rand() * 0.003,
			amp: 0.08 + rand() * 0.16
		});
	}

	const dents: Dent[] = [];
	for (let i = 0; i < 4; i++) {
		const r = 0.2 + rand() * 0.5;
		const a = rand() * TAU;
		dents.push({
			x: Math.cos(a) * r,
			y: Math.sin(a) * r,
			rad: 0.22 + rand() * 0.22,
			amp: 0.02 + rand() * 0.035
		});
	}

	const count = size * size;
	const height = new Float32Array(count);

	for (let py = 0; py < size; py++) {
		const v = (size - 1 - py + 0.5) / size; // 0 at the crown, 1 at the rim
		for (let px = 0; px < size; px++) {
			const a = ((px + 0.5) / size) * TAU;
			const x = Math.cos(a) * v;
			const y = Math.sin(a) * v;

			// At the crown the lathe UV collapses to a point, so any angular
			// detail there turns into a starburst. Fade it out near the centre.
			const centreFade = smoothstep(0.02, 0.3, v);

			// Lathe-turned crown: a whisper of concentric forming ridges that
			// only survive on the outer half of the head.
			let h = 0.02 * Math.sin(v * 52 + 1.1) * smoothstep(0.4, 0.95, v);
			// The die face is never perfectly flat.
			h += (tileFbm(x * 3.6 + 8, y * 3.6 + 3, 16, 3) - 0.5) * 0.1 * centreFade;

			for (const d of dents) {
				const dx = x - d.x;
				const dy = y - d.y;
				const q = (dx * dx + dy * dy) / (d.rad * d.rad);
				if (q < 5) h -= d.amp * Math.exp(-q * 1.6) * centreFade;
			}

			for (const s of strokes) {
				const ex = s.x1 - s.x0;
				const ey = s.y1 - s.y0;
				const len2 = ex * ex + ey * ey;
				let t = ((x - s.x0) * ex + (y - s.y0) * ey) / len2;
				t = t < 0 ? 0 : t > 1 ? 1 : t;
				const dx = x - (s.x0 + ex * t);
				const dy = y - (s.y0 + ey * t);
				const q = (dx * dx + dy * dy) / (s.w * s.w);
				if (q < 6) h -= s.amp * 0.5 * Math.exp(-q) * centreFade;
			}

			// The rim is where a nail head gets knocked about: a worn bevel.
			h -= 0.12 * smoothstep(0.93, 1.0, v);

			height[py * size + px] = h;
		}
	}

	const colorCanvas = document.createElement('canvas');
	const roughCanvas = document.createElement('canvas');
	const normalCanvas = document.createElement('canvas');
	for (const canvas of [colorCanvas, roughCanvas, normalCanvas]) {
		canvas.width = size;
		canvas.height = size;
	}
	const colorCtx = colorCanvas.getContext('2d');
	const roughCtx = roughCanvas.getContext('2d');
	const normalCtx = normalCanvas.getContext('2d');
	if (!colorCtx || !roughCtx || !normalCtx) throw new Error('Could not create nail head maps');

	const colorData = colorCtx.createImageData(size, size);
	const roughData = roughCtx.createImageData(size, size);
	const normalData = normalCtx.createImageData(size, size);

	const at = (px: number, py: number) => {
		const cx = ((px % size) + size) % size;
		const cy = py < 0 ? 0 : py >= size ? size - 1 : py;
		return height[cy * size + cx];
	};

	// Height unit -> slope scale. The whole dent field is a few microns deep on
	// a ~1.6 mm head, which is why it only reads as a glint, not as damage.
	const slope = 0.09;

	for (let py = 0; py < size; py++) {
		const v = (size - 1 - py + 0.5) / size;
		for (let px = 0; px < size; px++) {
			const a = ((px + 0.5) / size) * TAU;
			const x = Math.cos(a) * v;
			const y = Math.sin(a) * v;
			const i = (py * size + px) * 4;
			const h = height[py * size + px];

			// Old brass has no crystal spangle: it has a mottled patina where the
			// zinc boiled out of the alloy and a polish that never quite reaches
			// the shoulder. Both are broad and low-contrast.
			const patina = tileFbm(x * 2.6 + 21, y * 2.6 + 9, 8, 3);
			const patinaMix = smoothstep(0.02, 0.34, v);
			const patch = smoothstep(0.44, 0.68, patina) * patinaMix;
			const grime = smoothstep(-0.02, -0.16, h) * 0.5 + smoothstep(0.8, 1.0, v) * 0.35;

			// Warm brass: golden yellow with a green cast in the tarnish, darker
			// round the shoulder so the dome has some form even facing the key.
			const shoulder = smoothstep(0.82, 1.0, v);
			let r = 0.87 - patch * 0.06 + (patina - 0.5) * 0.05;
			let g = 0.78 - patch * 0.05 + (patina - 0.5) * 0.04;
			let b = 0.44 - patch * 0.02 + (patina - 0.5) * 0.02;
			r -= shoulder * 0.16;
			g -= shoulder * 0.14;
			b -= shoulder * 0.09;
			const shade = 1 + h * 0.22;
			r *= shade;
			g *= shade;
			b *= shade;
			// Tarnish lands in the dents and along the shoulder as a browner,
			// less saturated brass rather than a grey film.
			r += (0.5 - r) * grime * 0.55;
			g += (0.42 - g) * grime * 0.55;
			b += (0.22 - b) * grime * 0.55;

			colorData.data[i] = Math.round(clamp01(r) * 255);
			colorData.data[i + 1] = Math.round(clamp01(g) * 255);
			colorData.data[i + 2] = Math.round(clamp01(b) * 255);
			colorData.data[i + 3] = 255;

			// Roughness: the polished crown is glossier than the shoulder, and
			// the dents and patina are duller. Brass wants a legible highlight,
			// so the low end goes lower than zinc ever did.
			let rough = 0.24 + patch * 0.05 + (0.55 - patina) * 0.08 + (0.5 - h) * 0.2;
			rough += grime * 0.1 + shoulder * 0.1;
			rough = rough < 0.14 ? 0.14 : rough > 0.55 ? 0.55 : rough;
			roughData.data[i] = Math.round(rough * 255);
			roughData.data[i + 1] = roughData.data[i];
			roughData.data[i + 2] = roughData.data[i];
			roughData.data[i + 3] = 255;

			// Normal: central differences on the height field, converted from
			// (angle, radius) steps into true surface distance.
			const du = (TAU * Math.max(v, 0.08)) / size;
			const dv = 1 / size;
			const dhdu = (at(px + 1, py) - at(px - 1, py)) / (2 * du);
			const dhdv = (at(px, py + 1) - at(px, py - 1)) / (2 * dv);
			const radial = Math.cos(a) * dhdv + Math.sin(a) * dhdu;
			const tang = -Math.sin(a) * dhdv + Math.cos(a) * dhdu;
			let nx = -tang * slope;
			let ny = -radial * slope;
			let nz = 1;
			const inv = 1 / Math.hypot(nx, ny, nz);
			nx *= inv;
			ny *= inv;
			nz *= inv;
			normalData.data[i] = Math.round((nx * 0.5 + 0.5) * 255);
			normalData.data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
			normalData.data[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
			normalData.data[i + 3] = 255;
		}
	}

	colorCtx.putImageData(colorData, 0, 0);
	roughCtx.putImageData(roughData, 0, 0);
	normalCtx.putImageData(normalData, 0, 0);

	const color = new THREE.CanvasTexture(colorCanvas);
	color.colorSpace = THREE.SRGBColorSpace;
	color.wrapS = THREE.RepeatWrapping;
	color.wrapT = THREE.ClampToEdgeWrapping;
	color.anisotropy = 8;

	const roughness = new THREE.CanvasTexture(roughCanvas);
	roughness.wrapS = THREE.RepeatWrapping;
	roughness.wrapT = THREE.ClampToEdgeWrapping;
	roughness.anisotropy = 8;

	const normal = new THREE.CanvasTexture(normalCanvas);
	normal.wrapS = THREE.RepeatWrapping;
	normal.wrapT = THREE.ClampToEdgeWrapping;
	normal.anisotropy = 8;

	return {
		color,
		roughness,
		normal,
		dispose: () => {
			color.dispose();
			roughness.dispose();
			normal.dispose();
		}
	};
}

interface NailProfile {
	radius: number;
	/** Height of the dome above the head's widest point. */
	crownHeight: number;
	/** Depth of the underside, from the widest point back in to the wire. */
	underDepth: number;
	/** Radius of the wire that becomes the shaft. */
	shankRadius: number;
	/** Total shaft length; the last few millimetres stay buried. */
	shaftLength: number;
}

/**
 * A round-head brass pin: a plump ball on a stem. The head is widest slightly
 * below its middle, the crown is a near-spherical cap, and the underside curves
 * back in to the wire with an ellipsoidal fillet — no collar plate, which is
 * what made the first brass attempt read as an umbrella.
 */
const ROUND_PROFILE = (
	radius: number,
	shankRadius: number,
	shaftLength: number
): NailProfile => ({
	radius,
	// A brass pin head is a shallow lens, not a ball: measured off the real pin
	// board it is about a third of its own radius high over the crown, with a
	// thin rolled edge and a shallow underside. Height and width together are
	// what keep it from turning into a mushroom.
	crownHeight: radius * 0.42,
	underDepth: radius * 0.22,
	shankRadius,
	shaftLength
});

interface ProfilePoint {
	r: number;
	y: number;
	v: number;
	/** 1 on the face of the head, darker down the neck and the shaft. */
	shade: number;
}

/**
 * Head + underside fillet + standing shaft, authored from the crown down.
 * `y = 0` is the head's widest point and `v` tracks the head radius there, so
 * the disc-space maps land on the dome exactly as they were painted.
 */
function profilePoints(p: NailProfile): ProfilePoint[] {
	const pts: ProfilePoint[] = [];
	const R = p.radius;
	const top = p.crownHeight;

	// Crown: a spherical cap, so the silhouette is a circle and the highlight
	// slides across it instead of snapping at a shoulder.
	const K = 30;
	for (let i = 0; i <= K; i++) {
		const t = (i / K) * (Math.PI / 2);
		pts.push({
			r: R * Math.sin(t),
			y: top * Math.cos(t),
			v: Math.min(1, Math.sin(t)),
			// Shade runs continuously into the underside below; a step at the
			// equator shows up as a hard ring around every head.
			shade: 1 - 0.05 * Math.sin(t) * Math.sin(t)
		});
	}

	// Underside: an ellipsoidal fillet from the widest point back in to the
	// wire. This is the part that makes the head look pressed onto the pin
	// rather than balanced on a plate.
	const Ku = 12;
	for (let i = 1; i <= Ku; i++) {
		const t = (i / Ku) * (Math.PI / 2);
		pts.push({
			r: p.shankRadius + (R - p.shankRadius) * Math.cos(t),
			y: -p.underDepth * Math.sin(t),
			v: 1,
			shade: 0.95 - 0.1 * t
		});
	}

	// The shaft: a straight cylinder down into the wood. Its UV pins to the
	// middle of the head's disc map so the wire keeps the brass tone instead of
	// picking up the darkened rim.
	const shaftTop = -p.underDepth;
	const rings = 6;
	for (let i = 1; i <= rings; i++) {
		const t = i / rings;
		pts.push({
			r: p.shankRadius,
			y: shaftTop - (p.shaftLength - p.underDepth) * t,
			v: 0.45,
			shade: 1.0 - 0.3 * t
		});
	}

	return pts;
}

const SEGMENTS = 56;
/**
 * One duplicated column closes the lathe. Without it the final quad's u wraps
 * from 55/56 back to 0 across the whole texture, which shows up as a dark
 * radial seam on the head — an easy hour to lose.
 */
const COLS = SEGMENTS + 1;

function buildNailGeometry(p: NailProfile): THREE.BufferGeometry {
	const pts = profilePoints(p);
	const rings = pts.length;
	const count = rings * COLS;
	const positions = new Float32Array(count * 3);
	const uvs = new Float32Array(count * 2);
	const colors = new Float32Array(count * 3);
	const indices: number[] = [];

	for (let i = 0; i < rings; i++) {
		const { r, y, v, shade } = pts[i];
		for (let j = 0; j < COLS; j++) {
			const a = (j / SEGMENTS) * TAU;
			const k = i * COLS + j;
			positions[k * 3] = Math.cos(a) * r;
			positions[k * 3 + 1] = y;
			positions[k * 3 + 2] = Math.sin(a) * r;
			uvs[k * 2] = j / SEGMENTS;
			uvs[k * 2 + 1] = v;
			colors[k * 3] = shade;
			colors[k * 3 + 1] = shade;
			colors[k * 3 + 2] = shade;
		}
	}

	for (let i = 0; i < rings - 1; i++) {
		for (let j = 0; j < SEGMENTS; j++) {
			const a = i * COLS + j;
			const b = a + 1;
			const c = a + COLS;
			const d = c + 1;
			indices.push(a, c, b, b, c, d);
		}
	}

	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
	geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
	geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
	geometry.setIndex(indices);

	// Winding check: a point on the shank must face outward, away from the axis.
	const probeIndex = (rings - 1) * COLS;
	const probe = new THREE.Vector3().fromArray(positions, probeIndex * 3);
	geometry.computeVertexNormals();
	const normalAttr = geometry.getAttribute('normal') as THREE.BufferAttribute;
	const probeNormal = new THREE.Vector3().fromArray(
		normalAttr.array as Float32Array,
		probeIndex * 3
	);
	const radial = new THREE.Vector3(probe.x, 0, probe.z);
	if (probeNormal.dot(radial) < 0) {
		for (let i = 0; i < indices.length; i += 3) {
			const tmp = indices[i + 1];
			indices[i + 1] = indices[i + 2];
			indices[i + 2] = tmp;
		}
		geometry.setIndex(indices);
		geometry.computeVertexNormals();
	}

	// The crown fan collapses to coincident vertices, so its computed normals
	// are noise; force the centre to face straight up.
	const normals = geometry.getAttribute('normal') as THREE.BufferAttribute;
	for (let j = 0; j < COLS; j++) normals.setXYZ(j, 0, 1, 0);
	normals.needsUpdate = true;

	return geometry;
}

interface RootTextures {
	color: THREE.CanvasTexture;
	dispose: () => void;
}

/**
 * Where a standing pin enters the wood: the dark mouth of the hole the wire was
 * driven into, a narrow ring of crushed fibre around it, and a soft patch of
 * contact shade dying out well before the patch edge. The pin's own shaft and
 * head cast the real shadow; this only has to stop the wire looking pasted on.
 *
 * Drawn with 2D gradients rather than a per-pixel field: a 1px ring written by
 * hand into a small texture aliases into a dashed circle once it is mip-mapped,
 * which is exactly how it looked at first.
 *
 * `holeRatio` is the patch half-width in shaft radii.
 */
function makeRootTextures(size = 256, holeRatio = 3.6): RootTextures {
	const canvas = document.createElement('canvas');
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Could not create pin root texture');

	const c = size / 2;
	const hole = (size / 2) / holeRatio; // hole radius in pixels

	// 1. The contact shade: a soft pool under and around the pin, gone long
	//    before the patch edge so the decal never shows as a disc.
	const shade = ctx.createRadialGradient(c, c, hole * 0.8, c, c, size * 0.46);
	shade.addColorStop(0, 'rgba(38, 25, 13, 0.42)');
	shade.addColorStop(0.28, 'rgba(42, 28, 15, 0.24)');
	shade.addColorStop(0.58, 'rgba(48, 32, 18, 0.09)');
	shade.addColorStop(1, 'rgba(48, 32, 18, 0)');
	ctx.fillStyle = shade;
	ctx.fillRect(0, 0, size, size);

	// 2. The crushed lip: a thin ring of fibre flattened by the wire. A single
	//    soft annulus, not wedges — wedges read as a starburst.
	const lip = ctx.createRadialGradient(c, c, hole * 0.85, c, c, hole * 1.9);
	lip.addColorStop(0, 'rgba(26, 15, 8, 0.85)');
	lip.addColorStop(0.34, 'rgba(38, 23, 12, 0.5)');
	lip.addColorStop(0.72, 'rgba(46, 29, 15, 0.16)');
	lip.addColorStop(1, 'rgba(46, 29, 15, 0)');
	ctx.fillStyle = lip;
	ctx.beginPath();
	ctx.arc(c, c, hole * 1.9, 0, Math.PI * 2);
	ctx.fill();

	// 3. A few short splinters at the mouth: subtle, so the hole looks made in
	//    wood instead of punched through a photo.
	ctx.save();
	ctx.translate(c, c);
	ctx.strokeStyle = 'rgba(30, 18, 9, 0.4)';
	ctx.lineCap = 'round';
	for (let i = 0; i < 12; i++) {
		const a = ((i * 61) % 360) * (Math.PI / 180);
		const inner = hole * (0.98 + ((i * 7) % 5) / 22);
		const outer = inner + hole * (0.1 + ((i * 11) % 7) / 40);
		ctx.lineWidth = Math.max(1, size / 320);
		ctx.beginPath();
		ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
		ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
		ctx.stroke();
	}
	ctx.restore();

	// 4. The hole itself: near-black, with a warm rim so it reads as a hole in
	//    wood rather than a black dot stamped on top of it.
	const mouth = ctx.createRadialGradient(c, c, 0, c, c, hole);
	mouth.addColorStop(0, 'rgba(12, 7, 4, 1)');
	mouth.addColorStop(0.72, 'rgba(16, 9, 5, 1)');
	mouth.addColorStop(0.94, 'rgba(34, 20, 11, 0.98)');
	mouth.addColorStop(1, 'rgba(52, 33, 18, 0)');
	ctx.fillStyle = mouth;
	ctx.beginPath();
	ctx.arc(c, c, hole, 0, Math.PI * 2);
	ctx.fill();

	const color = new THREE.CanvasTexture(canvas);
	color.colorSpace = THREE.SRGBColorSpace;
	color.anisotropy = 8;

	return {
		color,
		dispose: () => color.dispose()
	};
}

export interface NailSet {
	group: THREE.Group;
	/** Centre of the closest cluster — the camera preset looks at this. */
	focus: THREE.Vector3;
	/** Height of the tallest head above the wood, for framing. */
	top: number;
	dispose: () => void;
}

/**
 * @param surfaceY World height of the top face of the block.
 * @param blockThickness How deep the block is, so shafts are long enough to
 *   disappear into it without poking out of the bottom.
 */
export function createNailSet(surfaceY: number, blockThickness: number): NailSet {
	const group = new THREE.Group();
	group.name = 'nails';

	const maps = [makeNailHeadMaps(1201), makeNailHeadMaps(7717)];
	const rootTex = makeRootTextures();

	const geometries = new Map<string, THREE.BufferGeometry>();
	const owned: Array<{ dispose: () => void }> = [];

	// The wire is a fixed gauge for the whole board: a Corinth pin is driven
	// from the same stock, so the shaft radius does not scale with the head.
	const SHANK = 0.0115;

	const geometryFor = (radius: number, shaftLength: number) => {
		const key = `${radius.toFixed(4)}-${shaftLength.toFixed(4)}`;
		let geo = geometries.get(key);
		if (!geo) {
			geo = buildNailGeometry(ROUND_PROFILE(radius, SHANK, shaftLength));
			geometries.set(key, geo);
			owned.push(geo);
		}
		return geo;
	};

	const makeMaterial = (headMaps: NailHeadMaps, tone: number) => {
		const material = new THREE.MeshPhysicalMaterial({
			map: headMaps.color,
			roughnessMap: headMaps.roughness,
			normalMap: headMaps.normal,
			normalScale: new THREE.Vector2(0.9, 0.9),
			// Brass reads as brass through its tint, not through mirror strength:
			// a straight vertical wire mirrors the dark upper half of the studio
			// dome and would go black, so keep a little diffuse at 0.88.
			vertexColors: true,
			metalness: 0.88,
			roughness: 1.0,
			envMapIntensity: 1.45,
			// A warm brass base under the map's own gold, varied a touch pin to
			// pin the way an old box of brass tacks always is.
			color: new THREE.Color().setHSL(0.14 - tone * 0.006, 0.3 + tone * 0.05, 0.7 - tone * 0.04)
			// No `anisotropy` here: with lathe UVs it collapses at the crown and
			// paints a starburst of radial streaks on the top of the head.
		});
		owned.push(material);
		return material;
	};

	// Unlit on purpose: any lit material adds its own specular and environment
	// term over the blend, which on this bright set paints a pale halo around
	// whatever the decal is supposed to darken. Unlit, it can only darken.
	const rootMat = new THREE.MeshBasicMaterial({
		map: rootTex.color,
		transparent: true,
		depthWrite: false,
		color: 0xffffff,
		polygonOffset: true,
		polygonOffsetFactor: -2,
		polygonOffsetUnits: -2
	});
	owned.push(rootMat);

	const rootGeo = new THREE.PlaneGeometry(1, 1);
	owned.push(rootGeo);
	const roots = new THREE.InstancedMesh(rootGeo, rootMat, LAYOUT.length);
	roots.name = 'nail-roots';
	roots.renderOrder = 1;
	roots.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

	const rand = mulberry32(99);
	const dummy = new THREE.Object3D();
	const quat = new THREE.Quaternion();
	const flatQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
	const spinAxis = new THREE.Vector3(0, 1, 0);

	let top = 0;

	LAYOUT.forEach((spec, index) => {
		const material = makeMaterial(maps[index % maps.length], spec.tone);

		// Long enough that the buried end never reaches the underside of the
		// block, whatever the pin's lean.
		const shaftLength = blockThickness * 0.62;
		const mesh = new THREE.Mesh(geometryFor(spec.radius, shaftLength), material);

		// The profile hangs downwards from the head rim, so the mesh origin is
		// the point where the head meets the shaft. Standing the pin means
		// putting that origin `stand` above the wood, plus the millimetre or
		// two of wire the hammer left showing on this particular pin.
		const stand = spec.stand + spec.seat * 0.4;
		const headRise = spec.radius * 0.42;

		// Hand-driven: a degree or two of lean, never the same way twice, and
		// one pin left visibly crooked as well as high.
		const lean = spec.lean * (index === PROUD ? 1.6 : 1);

		mesh.position.set(spec.x, surfaceY + stand - (index === PROUD ? 0.004 : 0), spec.z);
		mesh.rotation.order = 'YXZ';
		mesh.rotation.set(lean * Math.cos(spec.leanDir), spec.spin, lean * Math.sin(spec.leanDir));
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		group.add(mesh);

		top = Math.max(top, stand + headRise);

		// The root decal sits at the point the wire enters the wood — not under
		// the head, which is now well above it.
		const patch = SHANK * 2 * 3.6;
		dummy.position.set(spec.x, surfaceY + 0.0011, spec.z);
		dummy.scale.set(patch, patch, patch);
		quat.setFromAxisAngle(spinAxis, (rand() - 0.5) * 0.6).multiply(flatQ);
		dummy.quaternion.copy(quat);
		dummy.updateMatrix();
		roots.setMatrixAt(index, dummy.matrix);
	});
	roots.instanceMatrix.needsUpdate = true;
	group.add(roots);

	const focus = new THREE.Vector3(-0.06, surfaceY + 0.13, 0.1);

	return {
		group,
		focus,
		top,
		dispose: () => {
			for (const entry of owned) entry.dispose();
			for (const m of maps) m.dispose();
			rootTex.dispose();
			roots.dispose();
		}
	};
}
