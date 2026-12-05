import * as THREE from 'three';

/**
 * Bent craft wood: a thin straight strip of pale wood steamed and curved.
 *
 * Everything here exists to make the grain *travel with the bend*. The strip is
 * swept along a path, and the shader is handed two coordinates instead of a
 * world position: distance along the path (`aAlong`) and distance across the
 * strip (`aAcross`). Growth rings, fibres, sanding marks and the fine
 * compression creases of a bend are all evaluated in that (path, cross) space,
 * so the same board runs continuously around the whole arch instead of being
 * projected through it like a decal.
 *
 * The cut ends get their own flag: the end of a bent strip shows rings closing
 * around the strip's pith, which is what tells the eye this is solid wood.
 *
 * The path also fixes the *inner* face: the strip's inner surface sits exactly
 * on the path, so the guide the marble touches and the wood it sees are the
 * same surface.
 */

export interface StripSample {
	x: number;
	z: number;
	/** Outward radial unit vector, in the board plane. */
	nx: number;
	nz: number;
	/** Distance along the path, in world units. */
	u: number;
}

/** A circular bend. `z = cz - sin(a) * radius`, so a = 90° is the top of the arch. */
export function arcPath(
	cx: number,
	cz: number,
	radius: number,
	a0: number,
	a1: number,
	segments: number
): StripSample[] {
	const out: StripSample[] = [];
	const span = a1 - a0;
	for (let i = 0; i <= segments; i++) {
		const t = i / segments;
		const a = a0 + span * t;
		out.push({
			x: cx + Math.cos(a) * radius,
			z: cz - Math.sin(a) * radius,
			nx: Math.cos(a),
			nz: -Math.sin(a),
			u: Math.abs(span) * radius * t
		});
	}
	return out;
}

/**
 * An inward spiral: radius shrinks linearly with angle.
 *
 * This is what makes a corinth arch *hold* a marble rather than merely bounce
 * it. A circular guide that is tangent to the launch lane can only touch the
 * ball at one point — past that point the circle curves away from the ball's
 * straight path and the ball leaves. A spiral whose radius tightens faster than
 * the ball's path departs the circle keeps catching it, so the wall presses the
 * ball all the way round and the ride is continuous. The tightening is small
 * (a few centimetres over the whole sweep), which is why the arch still reads
 * as a fair curve rather than a funnel.
 */
export function spiralPath(
	cx: number,
	cz: number,
	r0: number,
	tighten: number,
	a0: number,
	a1: number,
	segments: number
): StripSample[] {
	const out: StripSample[] = [];
	const span = a1 - a0;
	for (let i = 0; i <= segments; i++) {
		const t = i / segments;
		const a = a0 + span * t;
		const r = r0 - tighten * (a - a0);
		out.push({
			x: cx + Math.cos(a) * r,
			z: cz - Math.sin(a) * r,
			nx: Math.cos(a),
			nz: -Math.sin(a),
			u: Math.abs(span) * r * t
		});
	}
	return out;
}

export function linePath(
	x0: number,
	z0: number,
	x1: number,
	z1: number,
	segments: number
): StripSample[] {
	const out: StripSample[] = [];
	const dx = x1 - x0;
	const dz = z1 - z0;
	const len = Math.hypot(dx, dz) || 1e-6;
	const nx = dz / len;
	const nz = -dx / len;
	for (let i = 0; i <= segments; i++) {
		const t = i / segments;
		out.push({ x: x0 + dx * t, z: z0 + dz * t, nx, nz, u: len * t });
	}
	return out;
}

/** Append `b` after `a`, continuing its along-path coordinate. */
export function joinPaths(a: StripSample[], b: StripSample[]): StripSample[] {
	if (a.length === 0) return b.slice();
	const offset = a[a.length - 1].u;
	return a.concat(b.slice(1).map((s) => ({ ...s, u: s.u + offset })));
}

export interface StripOptions {
	height: number;
	thickness: number;
}

interface SectionPoint {
	dr: number;
	dy: number;
	s: number;
}

/**
 * The strip's cross-section, standing on the board. `dr` runs from 0 at the
 * guide (concave, ball-side) face out to `thickness`; `dy` is up from the
 * board. The bottom is left square — it is buried in its own contact shade —
 * and the two top corners get the sanded round-over that catches the light.
 */
function section(height: number, thickness: number): SectionPoint[] {
	const rc = Math.min(thickness * 0.45, height * 0.2);
	const pts: Array<{ dr: number; dy: number }> = [];

	// `dr` runs from 0 on the guide (concave) face out to `thickness`.
	pts.push({ dr: 0, dy: 0 });
	pts.push({ dr: 0, dy: height - rc });

	const corner = (cdr: number, cdy: number, a0: number, a1: number) => {
		const steps = 3;
		for (let i = 1; i <= steps; i++) {
			const a = a0 + ((a1 - a0) * i) / steps;
			pts.push({ dr: cdr + Math.cos(a) * rc, dy: cdy + Math.sin(a) * rc });
		}
	};
	corner(rc, height - rc, Math.PI, Math.PI / 2);
	pts.push({ dr: thickness - rc, dy: height });
	corner(thickness - rc, height - rc, Math.PI / 2, 0);
	pts.push({ dr: thickness, dy: 0 });
	// The closing point duplicates the first so the last quad does not smear a
	// whole texture width across the bottom edge.
	pts.push({ dr: 0, dy: 0 });

	let s = 0;
	return pts.map((p, i) => {
		if (i > 0) s += Math.hypot(p.dr - pts[i - 1].dr, p.dy - pts[i - 1].dy);
		return { dr: p.dr, dy: p.dy, s };
	});
}

export interface StripGeometry {
	geometry: THREE.BufferGeometry;
	length: number;
}

export function buildStripGeometry(path: StripSample[], options: StripOptions): StripGeometry {
	const { height, thickness } = options;
	const sec = section(height, thickness);
	const cols = sec.length;
	const rows = path.length;
	const capCols = cols - 1;

	// Body vertices + two end-cap fans (centre + closed section).
	const bodyCount = rows * cols;
	const capCount = capCols + 1;
	const count = bodyCount + capCount * 2;

	const positions = new Float32Array(count * 3);
	const uvs = new Float32Array(count * 2);
	const along = new Float32Array(count);
	const across = new Float32Array(count);
	const inner = new Float32Array(count);
	const end = new Float32Array(count);
	const indices: number[] = [];

	const perimeter = sec[cols - 1].s || 1;

	for (let i = 0; i < rows; i++) {
		const p = path[i];
		for (let j = 0; j < cols; j++) {
			const sp = sec[j];
			const k = i * cols + j;
			positions[k * 3] = p.x + p.nx * sp.dr;
			positions[k * 3 + 1] = sp.dy;
			positions[k * 3 + 2] = p.z + p.nz * sp.dr;
			uvs[k * 2] = p.u;
			uvs[k * 2 + 1] = sp.s / perimeter;
			along[k] = p.u;
			// One cross coordinate around the whole section, so the grain runs
			// along the path on the wide faces and across the thickness on the
			// top edge without a discontinuity at the round-over.
			// The rings are concentric about the strip's underside, so the across
			// coordinate is dominated by the height and only leans with the
			// thickness: the wide faces then carry long ring lines along the bend
			// and the cut ends close them.
			across[k] = sp.dy + sp.dr * 0.55;
			inner[k] = 1 - Math.min(1, Math.max(0, sp.dr / thickness));
			end[k] = 0;
		}
	}

	for (let i = 0; i < rows - 1; i++) {
		for (let j = 0; j < cols - 1; j++) {
			const a = i * cols + j;
			const b = a + 1;
			const c = a + cols;
			const d = c + 1;
			indices.push(a, c, b, b, c, d);
		}
	}

	const pushCap = (sample: StripSample, dir: number, base: number) => {
		let cdr = 0;
		let cdy = 0;
		for (let j = 0; j < capCols; j++) {
			cdr += sec[j].dr;
			cdy += sec[j].dy;
		}
		cdr /= capCols;
		cdy /= capCols;

		positions[base * 3] = sample.x + sample.nx * cdr;
		positions[base * 3 + 1] = cdy;
		positions[base * 3 + 2] = sample.z + sample.nz * cdr;
		uvs[base * 2] = cdr;
		uvs[base * 2 + 1] = cdy;
		along[base] = cdr;
		across[base] = cdy;
		inner[base] = 0;
		end[base] = 1;

		for (let j = 0; j < capCols; j++) {
			const sp = sec[j];
			const k = base + 1 + j;
			positions[k * 3] = sample.x + sample.nx * sp.dr;
			positions[k * 3 + 1] = sp.dy;
			positions[k * 3 + 2] = sample.z + sample.nz * sp.dr;
			uvs[k * 2] = sp.dr;
			uvs[k * 2 + 1] = sp.dy;
			along[k] = sp.dr;
			across[k] = sp.dy;
			inner[k] = 0;
			end[k] = 1;
		}

		for (let j = 0; j < capCols - 1; j++) {
			if (dir > 0) indices.push(base, base + 1 + j + 1, base + 1 + j);
			else indices.push(base, base + 1 + j, base + 1 + j + 1);
		}
	};

	pushCap(path[0], -1, bodyCount);
	pushCap(path[path.length - 1], 1, bodyCount + capCount);

	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
	geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
	geometry.setAttribute('aAlong', new THREE.BufferAttribute(along, 1));
	geometry.setAttribute('aAcross', new THREE.BufferAttribute(across, 1));
	geometry.setAttribute('aInner', new THREE.BufferAttribute(inner, 1));
	geometry.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
	geometry.setIndex(indices);
	geometry.computeVertexNormals();

	return { geometry, length: path[path.length - 1].u };
}

export interface BendWoodOptions {
	seed?: number;
	tone?: number;
	/** True for the swept strip (which carries its own path attributes). */
	strip?: boolean;
}

/**
 * Pale bent strip (steam-bent pine / maple): the frame boards' material
 * pipeline, but the grain field is parameterised by (along the bend, across)
 * rather than by object-space XYZ, so the board's figure wraps with the wood.
 */
export function createBentWoodMaterial(options: BendWoodOptions = {}): THREE.MeshPhysicalMaterial {
	const seed = options.seed ?? 0;
	const tone = options.tone ?? 1;

	const material = new THREE.MeshPhysicalMaterial({
		color: 0xffffff,
		roughness: 0.8,
		metalness: 0,
		sheen: 0.07,
		sheenRoughness: 0.9,
		sheenColor: new THREE.Color('#f4e3c8'),
		envMapIntensity: 0.5,
		side: THREE.DoubleSide
	});

	// A defining flag per material, so the box-shaped offcuts and the swept strip
	// can share this one shader.
	const isStrip = options.strip === true;
	material.defines = isStrip ? { USE_BEND_STRIP: '' } : {};

	material.onBeforeCompile = (shader) => {
		shader.uniforms.uBendSeed = { value: seed };
		shader.uniforms.uBendTone = { value: tone };

		// The strip attributes are optional: the same material also dresses the
		// straight offcuts (partition, pocket dividers) which are ordinary boxes
		// without them, so they fall back to the vertex's own local position and
		// get the same grain field laid out along their length.
		const prev = shader.vertexShader;
		shader.vertexShader = prev
			.replace(
				'#include <common>',
				`#include <common>
				#ifdef USE_BEND_STRIP
				attribute float aAlong;
				attribute float aAcross;
				attribute float aInner;
				attribute float aEnd;
				#endif
				varying float vBendAlong;
				varying float vBendAcross;
				varying float vBendInner;
				varying float vBendEnd;`
			)
			.replace(
				'#include <begin_vertex>',
				`#include <begin_vertex>
				#ifdef USE_BEND_STRIP
					vBendAlong = aAlong;
					vBendAcross = aAcross;
					vBendInner = aInner;
					vBendEnd = aEnd;
				#else
					// Straight board: the grain runs along its long axis.
					vBendAlong = position.z;
					vBendAcross = position.x + position.y * 0.7;
					vBendInner = 0.0;
					vBendEnd = 0.0;
				#endif`
			);

		shader.fragmentShader = shader.fragmentShader
			.replace(
				'#include <common>',
				`#include <common>
				uniform float uBendSeed;
				uniform float uBendTone;
				varying float vBendAlong;
				varying float vBendAcross;
				varying float vBendInner;
				varying float vBendEnd;

				float bendHash21(vec2 p) {
					p = fract(p * vec2(0.1031, 0.1030));
					p += dot(p, p.yx + 33.33);
					return fract((p.x + p.y) * p.x);
				}

				float bendNoise2(vec2 p) {
					vec2 i = floor(p);
					vec2 f = fract(p);
					f = f * f * (3.0 - 2.0 * f);
					float a = bendHash21(i);
					float b = bendHash21(i + vec2(1.0, 0.0));
					float c = bendHash21(i + vec2(0.0, 1.0));
					float d = bendHash21(i + vec2(1.0, 1.0));
					return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
				}

				float bendFbm2(vec2 p) {
					float sum = 0.0;
					float amp = 0.5;
					for (int i = 0; i < 4; i++) {
						sum += amp * bendNoise2(p);
						p = p * 2.03 + vec2(11.7, 5.3);
						amp *= 0.5;
					}
					return sum;
				}

				struct BendSample {
					vec3 albedo;
					float roughness;
					float height;
				};

				BendSample evalBentWood(vec2 q, float innerFace, float endFace) {
					float seed = uBendSeed;

					// Cut end: rings closing on the strip's own pith.
					vec2 e = vec2(q.y * 3.0, q.x * 1.0) + vec2(seed * 1.7, seed * 2.3);
					float er = length(e - vec2(0.03, 0.0));
					float endRings = fract(er * 22.0 + (bendNoise2(e * 26.0) - 0.5) * 0.8);
					float endLate = smoothstep(0.55, 0.9, endRings) * (1.0 - smoothstep(0.9, 1.0, endRings));
					vec3 endCol = mix(vec3(0.80, 0.68, 0.52), vec3(0.55, 0.41, 0.26), endLate * 0.8);
					endCol *= mix(0.93, 1.05, bendNoise2(q * vec2(220.0, 180.0)));

					// Face grain, entirely in (along, across) space.
					vec2 p = q + vec2(seed * 3.1, seed * 1.9);

					// The growth rings of a straight board are planes parallel to
					// its length; bend the board and those planes follow the bend,
					// which is why the lines in the strip run round the arc instead
					// of cutting across it. The across coordinate measures through
					// the board thickness, so one ring period is a few millimetres.
					// The lines run the length of the strip, but a real board's rings
					// are not parallel: they rise and fall along the grain, bunch
					// where the tree grew slowly, and open where it grew fast. Both
					// the wander and the period vary along the path, so following
					// the bend the figure changes instead of repeating.
					float wander = (bendFbm2(vec2(p.x * 1.1, p.y * 4.2)) - 0.5) * 0.10;
					float wanderFine = (bendNoise2(vec2(p.x * 3.4, p.y * 26.0)) - 0.5) * 0.022;
					float ringVar = (bendNoise2(vec2(p.x * 0.45, 4.7)) - 0.5) * 2.0;
					float period = 11.0 + (bendFbm2(vec2(p.x * 0.55, 2.2)) - 0.5) * 7.0
						+ (bendNoise2(vec2(p.x * 0.22, 8.1)) - 0.5) * 3.0;
					float f = fract((p.y + wander + wanderFine) * period + ringVar);
					float lateBand = smoothstep(0.60, 0.92, f) * (1.0 - smoothstep(0.92, 1.0, f));
					float lateSharp = smoothstep(0.80, 0.94, f) * (1.0 - smoothstep(0.94, 1.0, f));

					float fiberCoarse = bendFbm2(vec2(p.x * 4.5, p.y * 55.0));
					float fiberFine = bendNoise2(vec2(p.x * 14.0, p.y * 170.0));
					float pores = smoothstep(0.82, 0.96, bendNoise2(vec2(p.x * 22.0, p.y * 300.0)));

					// Pale bleached maple/pine, but still wood: linear values close
					// to the frame boards' honey tone, a shade lighter.
					// Steam-bent pine / shina strip: pale, almost bleached, a shade
					// lighter than the frame boards so the bend reads as a thinner,
					// more flexible stock than the box around it.
					vec3 early = vec3(0.560, 0.375, 0.195);
					vec3 late = vec3(0.290, 0.170, 0.070);
					vec3 pore = vec3(0.190, 0.110, 0.048);

					float boardTone = bendFbm2(vec2(p.x * 0.7, p.y * 2.6));
					float streak = bendFbm2(vec2(p.x * 6.0, p.y * 22.0));
					early *= mix(0.955, 1.04, boardTone);
					late *= mix(0.94, 1.06, boardTone);

					vec3 col = mix(early, late, lateBand * 0.34 + lateSharp * 0.2);
					col *= mix(0.90, 1.10, fiberCoarse)
						* mix(0.955, 1.045, fiberFine)
						* mix(0.90, 1.10, streak)
						* mix(0.94, 1.06, boardTone);
					col = mix(col, pore, pores * 0.3);

					// Compression creases on the inside of the bend: short, tight
					// wrinkles, which is how real bent wood says it was formed.
					float crease = smoothstep(0.66, 0.99, bendNoise2(vec2(p.x * 26.0, p.y * 9.0 + 7.0)));
					col = mix(col, late * 0.92, crease * innerFace * 0.22);
					col *= mix(1.0, 0.955, innerFace * smoothstep(0.2, 0.7, boardTone));
					col *= uBendTone;

					float rough = mix(0.76, 0.86, lateBand) + (fiberFine - 0.5) * 0.05 + pores * 0.1;
					rough = mix(rough, 0.86, innerFace * 0.2);

					float height = -lateBand * 0.12 - lateSharp * 0.07
						+ (fiberCoarse - 0.5) * 0.2
						+ (fiberFine - 0.5) * 0.13
						- pores * 0.32
						- crease * innerFace * 0.3;

					BendSample res;
					res.albedo = mix(col, endCol, endFace);
					res.roughness = mix(rough, 0.88, endFace);
					res.height = mix(height, -endLate * 0.2, endFace);
					return res;
				}`
			)
			.replace(
				'#include <color_fragment>',
				`#include <color_fragment>
				BendSample bend = evalBentWood(
					vec2(vBendAlong, vBendAcross),
					clamp(vBendInner, 0.0, 1.0),
					clamp(vBendEnd, 0.0, 1.0)
				);
				diffuseColor.rgb *= bend.albedo;`
			)
			.replace(
				'#include <roughnessmap_fragment>',
				`#include <roughnessmap_fragment>
				roughnessFactor = bend.roughness;`
			)
			.replace(
				'#include <normal_fragment_maps>',
				`#include <normal_fragment_maps>
				{
					// Screen-space bump from the analytic height: no texture, no UV
					// seams, and the fine grain stays crisp at any distance.
					float bumpScale = 0.0012;
					vec3 dPosX = dFdx(vViewPosition);
					vec3 dPosY = dFdy(vViewPosition);
					float dHx = dFdx(bend.height);
					float dHy = dFdy(bend.height);
					vec3 r1 = cross(dPosY, normal);
					vec3 r2 = cross(normal, dPosX);
					float det = dot(dPosX, r1);
					if (abs(det) > 1e-10) {
						vec3 surfGrad = sign(det) * (dHx * r1 + dHy * r2);
						normal = normalize(abs(det) * normal - bumpScale * surfGrad);
					}
				}`
			);
	};

	material.customProgramCacheKey = () => `bent-wood-${seed}-${tone}-${isStrip ? 'strip' : 'board'}`;
	return material;
}
