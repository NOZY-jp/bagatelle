import * as THREE from 'three';
import { makeNailHeadMaps, type NailHeadMaps } from '../wood/nails';

/**
 * Standing brass pins for the tray study — the same craft pin as `/lab/wood`,
 * scaled and spaced for a real marble field.
 *
 * `/lab/wood` is a macro specimen: its pins are a few centimetres tall next to
 * nothing else, and `createNailSet` piles ten of them in a 1.9 x 0.9 block. Put
 * that board inside the tray and every marble is bigger than the whole pin
 * cluster. So the geometry here is rebuilt at board scale — a lens-shaped head
 * 0.062 in radius on a 0.027 wire, the head's widest point 0.21 above the
 * floor — and the head maps are the approved `makeNailHeadMaps` discs, so the
 * brass is literally the same brass.
 *
 * The proportional rules the wood study settled on are kept: crown height is
 * 0.42 R, the underside fillet 0.22 R, the head is ~2.3 times the shank, the
 * shaft is pinned to v = 0.45 of the disc map and darkened towards the wood
 * with vertex colours, and the seat decal is unlit so it can only darken.
 */

export interface TrayNailSpec {
	x: number;
	z: number;
	/** Head radius, world units. */
	radius: number;
	/** Height of the head's widest point above the floor. */
	stand: number;
	/** Lean off vertical, radians (1-3 degrees, hand driven). */
	lean: number;
	leanDir: number;
	spin: number;
	/** 0..1 hand variance in the brass tone. */
	tone: number;
}

/**
 * Thirteen pins in three bands: a back row well behind the marbles so its heads
 * are never hidden by a ball in front of them, a looser second row between them,
 * and a front band in the open floor ahead of the near marbles, with one pin
 * standing in the left gap.
 *
 * Clearances were solved against the marble start positions rather than eyeballed:
 * no pin edge comes closer than 0.21 to a marble edge, no two head edges closer
 * than 0.35, and every pin stands at least 0.30 clear of a rail. Nothing starts
 * wedged, and there is always a line through the field for a thrown ball.
 *
 * Heads are 0.075-0.079 in radius — a little larger than a literal scale model
 * of the /lab/wood pin would be, because at the framing the tray is viewed from
 * a head smaller than that reads as a speck of dust rather than as brass.
 */
export const TRAY_NAILS: TrayNailSpec[] = [
	// back row (-Z), behind every marble
	{ x: -1.85, z: -1.38, radius: 0.078, stand: 0.222, lean: 0.021, leanDir: 2.4, spin: 0.4, tone: 0.3 },
	{ x: -0.62, z: -1.42, radius: 0.075, stand: 0.226, lean: 0.016, leanDir: 5.1, spin: 2.7, tone: 0.56 },
	{ x: 0.62, z: -1.4, radius: 0.079, stand: 0.22, lean: 0.026, leanDir: 0.7, spin: 1.1, tone: 0.22 },
	{ x: 1.85, z: -1.36, radius: 0.077, stand: 0.228, lean: 0.019, leanDir: 3.6, spin: 4.4, tone: 0.7 },
	// second row, threading between the marbles and the back row
	{ x: -1.35, z: -0.92, radius: 0.076, stand: 0.23, lean: 0.028, leanDir: 2.9, spin: 3.4, tone: 0.63 },
	{ x: 0.35, z: -0.96, radius: 0.078, stand: 0.221, lean: 0.013, leanDir: 4.5, spin: 0.9, tone: 0.38 },
	{ x: 1.35, z: -0.92, radius: 0.075, stand: 0.225, lean: 0.022, leanDir: 0.3, spin: 2.2, tone: 0.52 },
	// front band (+Z), in the open floor ahead of the near marbles
	{ x: -2.12, z: 1.24, radius: 0.077, stand: 0.222, lean: 0.024, leanDir: 3.2, spin: 5.0, tone: 0.4 },
	{ x: -1.15, z: 1.3, radius: 0.079, stand: 0.231, lean: 0.03, leanDir: 0.9, spin: 3.8, tone: 0.66 },
	{ x: 0.0, z: 1.34, radius: 0.076, stand: 0.224, lean: 0.017, leanDir: 4.7, spin: 1.9, tone: 0.5 },
	{ x: 1.15, z: 1.3, radius: 0.078, stand: 0.22, lean: 0.02, leanDir: 2.1, spin: 4.2, tone: 0.28 },
	{ x: 2.12, z: 1.24, radius: 0.077, stand: 0.227, lean: 0.025, leanDir: 5.5, spin: 0.6, tone: 0.58 },
	// one standing in the left gap, alone
	{ x: -2.2, z: 0.28, radius: 0.076, stand: 0.229, lean: 0.018, leanDir: 1.6, spin: 2.6, tone: 0.44 }
];

/** The one pin the hammer sent in a touch crooked, so the field is not a grid. */
const PROUD = 8;

const CROWN = 0.42;
const UNDER = 0.22;
const SEGMENTS = 56;
/** Duplicated closing column: without it the last quad's u wraps the whole map. */
const COLS = SEGMENTS + 1;

interface ProfilePoint {
	r: number;
	y: number;
	v: number;
	shade: number;
}

/**
 * Head + underside fillet + shaft, authored from the crown down. `y = 0` is the
 * head's widest point, which is why the crown and the underside can share one
 * radius basis and the disc map's v = 1 lands exactly on the rim.
 */
function profilePoints(radius: number, shank: number, shaftLength: number): ProfilePoint[] {
	const pts: ProfilePoint[] = [];
	const top = radius * CROWN;
	const under = radius * UNDER;

	// Crown: a spherical cap, so the silhouette is round and the highlight
	// slides instead of snapping at a shoulder.
	const K = 30;
	for (let i = 0; i <= K; i++) {
		const t = (i / K) * (Math.PI / 2);
		pts.push({
			r: radius * Math.sin(t),
			y: top * Math.cos(t),
			v: Math.min(1, Math.sin(t)),
			shade: 1 - 0.05 * Math.sin(t) * Math.sin(t)
		});
	}

	// Underside: a shallow ellipsoidal fillet back in to the wire. This is what
	// stops the head reading as a washer with a dome stuck on it.
	const Ku = 12;
	for (let i = 1; i <= Ku; i++) {
		const t = (i / Ku) * (Math.PI / 2);
		pts.push({
			r: shank + (radius - shank) * Math.cos(t),
			y: -under * Math.sin(t),
			v: 1,
			shade: 0.95 - 0.1 * t
		});
	}

	// Shaft: straight down into the loop of the wood.
	const shaftTop = -under;
	const rings = 6;
	for (let i = 1; i <= rings; i++) {
		const t = i / rings;
		pts.push({
			r: shank,
			y: shaftTop - (shaftLength - under) * t,
			// v = 0.45 sits in the middle of the head's disc: the wire keeps the
			// brass tone instead of picking up the darkened rim.
			v: 0.45,
			shade: 1.0 - 0.3 * t
		});
	}

	return pts;
}

function buildNailGeometry(radius: number, shank: number, shaftLength: number): THREE.BufferGeometry {
	const pts = profilePoints(radius, shank, shaftLength);
	const rings = pts.length;
	const count = rings * COLS;
	const positions = new Float32Array(count * 3);
	const uvs = new Float32Array(count * 2);
	const colors = new Float32Array(count * 3);
	const indices: number[] = [];

	for (let i = 0; i < rings; i++) {
		const { r, y, v, shade } = pts[i];
		for (let j = 0; j < COLS; j++) {
			const a = (j / SEGMENTS) * Math.PI * 2;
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
	geometry.computeVertexNormals();

	// The crown fan collapses to one point, so its normals are noise; force the
	// centre of the crown to face straight up.
	const normals = geometry.getAttribute('normal') as THREE.BufferAttribute;
	for (let j = 0; j < COLS; j++) normals.setXYZ(j, 0, 1, 0);
	normals.needsUpdate = true;

	// Winding: a vertex on the shank must face away from the axis, or the wire
	// is lit from inside and reads as a black rod.
	const probe = (rings - 1) * COLS;
	const px = positions[probe * 3];
	const pz = positions[probe * 3 + 2];
	if (px * normals.getX(probe) + pz * normals.getZ(probe) < 0) {
		for (let i = 0; i < indices.length; i += 3) {
			const tmp = indices[i + 1];
			indices[i + 1] = indices[i + 2];
			indices[i + 2] = tmp;
		}
		geometry.setIndex(indices);
		geometry.computeVertexNormals();
		for (let j = 0; j < COLS; j++) normals.setXYZ(j, 0, 1, 0);
		normals.needsUpdate = true;
	}

	return geometry;
}

/**
 * The seat each wire pressed into the floor: a dark mouth, a thin ring of
 * crushed fibre, a soft pool of contact shade. Drawn with 2D gradients so the
 * ring survives mip-mapping (a hand-written 1 px circle breaks into dashes).
 *
 * Unlit on purpose: a lit decal adds specular and environment over the blend,
 * which on this bright set paints a pale halo around the darkening.
 */
function makeRootTexture(size = 256, holeRatio = 3.4): THREE.CanvasTexture {
	const canvas = document.createElement('canvas');
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Could not create tray pin root texture');

	const c = size / 2;
	const hole = c / holeRatio;

	const shade = ctx.createRadialGradient(c, c, hole * 0.8, c, c, size * 0.46);
	shade.addColorStop(0, 'rgba(38, 25, 13, 0.42)');
	shade.addColorStop(0.28, 'rgba(42, 28, 15, 0.24)');
	shade.addColorStop(0.58, 'rgba(48, 32, 18, 0.09)');
	shade.addColorStop(1, 'rgba(48, 32, 18, 0)');
	ctx.fillStyle = shade;
	ctx.fillRect(0, 0, size, size);

	const lip = ctx.createRadialGradient(c, c, hole * 0.85, c, c, hole * 1.9);
	lip.addColorStop(0, 'rgba(26, 15, 8, 0.85)');
	lip.addColorStop(0.34, 'rgba(38, 23, 12, 0.5)');
	lip.addColorStop(0.72, 'rgba(46, 29, 15, 0.16)');
	lip.addColorStop(1, 'rgba(46, 29, 15, 0)');
	ctx.fillStyle = lip;
	ctx.beginPath();
	ctx.arc(c, c, hole * 1.9, 0, Math.PI * 2);
	ctx.fill();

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

	const mouth = ctx.createRadialGradient(c, c, 0, c, c, hole);
	mouth.addColorStop(0, 'rgba(12, 7, 4, 1)');
	mouth.addColorStop(0.72, 'rgba(16, 9, 5, 1)');
	mouth.addColorStop(0.94, 'rgba(34, 20, 11, 0.98)');
	mouth.addColorStop(1, 'rgba(52, 33, 18, 0)');
	ctx.fillStyle = mouth;
	ctx.beginPath();
	ctx.arc(c, c, hole, 0, Math.PI * 2);
	ctx.fill();

	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.anisotropy = 8;
	return tex;
}

export interface TrayNailCollider {
	/** Head radius as drawn. */
	radius: number;
	/** The solid cylinder the physics uses. */
	collisionRadius: number;
	/** World height of the top of the head. */
	top: number;
	x: number;
	z: number;
}

export interface TrayNailSet {
	group: THREE.Group;
	colliders: TrayNailCollider[];
	dispose: () => void;
}

export function createTrayNails(surfaceY: number, floorThickness = 0.14): TrayNailSet {
	const group = new THREE.Group();
	group.name = 'tray-nails';

	const maps: NailHeadMaps[] = [makeNailHeadMaps(1201), makeNailHeadMaps(7717)];
	const rootTex = makeRootTexture();
	const owned: Array<{ dispose: () => void }> = [];

	const geometries = new Map<string, THREE.BufferGeometry>();
	const geometryFor = (radius: number, shank: number, shaftLength: number) => {
		const key = `${radius.toFixed(4)}-${shank.toFixed(4)}-${shaftLength.toFixed(3)}`;
		let geo = geometries.get(key);
		if (!geo) {
			geo = buildNailGeometry(radius, shank, shaftLength);
			geometries.set(key, geo);
			owned.push(geo);
		}
		return geo;
	};

	const materials = new Map<number, THREE.MeshPhysicalMaterial>();
	const materialFor = (index: number, headMaps: NailHeadMaps, tone: number) => {
		const existing = materials.get(index);
		if (existing) return existing;
		const material = new THREE.MeshPhysicalMaterial({
			map: headMaps.color,
			roughnessMap: headMaps.roughness,
			normalMap: headMaps.normal,
			normalScale: new THREE.Vector2(0.9, 0.9),
			vertexColors: true,
			// Brass reads through its tint and a little diffuse, not through a
			// mirror: a vertical wire reflecting the dark upper shell goes black.
			metalness: 0.88,
			roughness: 1.0,
			envMapIntensity: 1.45,
			color: new THREE.Color().setHSL(0.14 - tone * 0.006, 0.3 + tone * 0.05, 0.7 - tone * 0.04)
		});
		materials.set(index, material);
		owned.push(material);
		return material;
	};

	const rootMat = new THREE.MeshBasicMaterial({
		map: rootTex,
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
	const roots = new THREE.InstancedMesh(rootGeo, rootMat, TRAY_NAILS.length);
	roots.name = 'tray-nail-roots';
	roots.renderOrder = 1;
	roots.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
	owned.push(roots);

	const dummy = new THREE.Object3D();
	const quat = new THREE.Quaternion();
	const flatQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
	const spinAxis = new THREE.Vector3(0, 1, 0);

	const colliders: TrayNailCollider[] = [];

	TRAY_NAILS.forEach((spec, index) => {
		// A fixed wire gauge for the whole board — but this board's gauge: the
		// wood study's 0.0115 is a macro specimen's wire, 2.3 head radii small
		// there, and at pinch-pin thickness here it would be invisible under the
		// head.
		const shank = spec.radius / 2.3;
		// Deep enough to hold the wire, shallow enough that the buried end never
		// reaches the underside of the floor board, whatever the lean.
		const shaftLength = spec.stand + floorThickness * 0.6;
		const mesh = new THREE.Mesh(geometryFor(spec.radius, shank, shaftLength), materialFor(index, maps[index % maps.length], spec.tone));

		const lean = spec.lean * (index === PROUD ? 1.7 : 1);
		const stand = spec.stand + (index === PROUD ? 0.006 : 0);

		mesh.position.set(spec.x, surfaceY + stand, spec.z);
		mesh.rotation.order = 'YXZ';
		mesh.rotation.set(lean * Math.cos(spec.leanDir), spec.spin, lean * Math.sin(spec.leanDir));
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		group.add(mesh);

		colliders.push({
			x: spec.x,
			z: spec.z,
			radius: spec.radius,
			// A hair inside the drawn head: a marble must not visibly stop short
			// of the brass.
			collisionRadius: spec.radius * 0.94,
			top: surfaceY + stand + spec.radius * CROWN
		});

		// The seat sits where the wire enters the wood, not under the head —
		// which is now well above it.
		const patch = shank * 2 * 3.6;
		dummy.position.set(spec.x, surfaceY + 0.0011, spec.z);
		dummy.scale.set(patch, patch, patch);
		quat.setFromAxisAngle(spinAxis, (index * 0.47) % 0.6 - 0.3).multiply(flatQ);
		dummy.quaternion.copy(quat);
		dummy.updateMatrix();
		roots.setMatrixAt(index, dummy.matrix);
	});
	roots.instanceMatrix.needsUpdate = true;
	group.add(roots);

	return {
		group,
		colliders,
		dispose: () => {
			for (const entry of owned) entry.dispose();
			for (const m of maps) m.dispose();
			rootTex.dispose();
		}
	};
}
