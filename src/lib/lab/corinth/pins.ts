import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * The brass pins of the corinth board.
 *
 * Same physical pin as the wood study's standing nail — a lens-shaped round head
 * on a thin shaft that stands proud of the wood — rebuilt at corinth scale and
 * instanced per head size, because this board needs fifty of them in a field
 * rather than ten in a study.
 *
 * The head maps are authored in *disc space* (u = angle round the head, v =
 * radius) so the lathe UVs land on them exactly, and they are deliberately
 * cheap: at this size a head is a few dozen pixels wide, and what still reads
 * is the dark shoulder and the warm brass body, not the hammer dents.
 */

const TAU = Math.PI * 2;

export interface PinSpec {
	x: number;
	z: number;
	/** Head radius. */
	radius: number;
	/** Height of the head's widest point above the board. */
	stand: number;
	lean: number;
	leanDir: number;
	spin: number;
	/** 0..1 tint variance between pins. */
	tone: number;
}

const SEGMENTS = 20;
const COLS = SEGMENTS + 1;

function makeBrassHeadMaps(size = 128): {
	color: THREE.CanvasTexture;
	roughness: THREE.CanvasTexture;
	dispose: () => void;
} {
	const colorCanvas = document.createElement('canvas');
	const roughCanvas = document.createElement('canvas');
	for (const c of [colorCanvas, roughCanvas]) {
		c.width = size;
		c.height = size;
	}
	const cctx = colorCanvas.getContext('2d');
	const rctx = roughCanvas.getContext('2d');
	if (!cctx || !rctx) throw new Error('Could not create brass head maps');

	const colorData = cctx.createImageData(size, size);
	const roughData = rctx.createImageData(size, size);

	let seed = 20260101;
	const rand = () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
		return ((seed >>> 8) & 0xffffff) / 0x1000000;
	};

	for (let py = 0; py < size; py++) {
		const v = (size - 1 - py + 0.5) / size;
		for (let px = 0; px < size; px++) {
			const a = ((px + 0.5) / size) * TAU;
			const x = Math.cos(a) * v;
			const y = Math.sin(a) * v;
			const i = (py * size + px) * 4;

			// Broad, low-contrast patina: brass that has been handled, not zinc
			// that has crystallised.
			const patina =
				0.5 +
				0.5 *
					Math.sin(x * 3.1 + 1.7) *
					Math.cos(y * 2.7 - 0.6) *
					Math.sin((x + y) * 1.3 + 2.2);

			// The shoulder darkens so the dome keeps a form when it faces the key.
			const shoulder = Math.min(1, Math.max(0, (v - 0.78) / 0.22));
			let r = 0.88 - patina * 0.05;
			let g = 0.78 - patina * 0.04;
			let b = 0.46 - patina * 0.02;
			r -= shoulder * 0.2;
			g -= shoulder * 0.17;
			b -= shoulder * 0.1;

			colorData.data[i] = Math.round(Math.min(1, Math.max(0, r)) * 255);
			colorData.data[i + 1] = Math.round(Math.min(1, Math.max(0, g)) * 255);
			colorData.data[i + 2] = Math.round(Math.min(1, Math.max(0, b)) * 255);
			colorData.data[i + 3] = 255;

			const rough = Math.min(0.55, Math.max(0.15, 0.22 + patina * 0.05 + shoulder * 0.12));
			roughData.data[i] = Math.round(rough * 255);
			roughData.data[i + 1] = roughData.data[i];
			roughData.data[i + 2] = roughData.data[i];
			roughData.data[i + 3] = 255;
		}
	}

	cctx.putImageData(colorData, 0, 0);
	rctx.putImageData(roughData, 0, 0);

	const color = new THREE.CanvasTexture(colorCanvas);
	color.colorSpace = THREE.SRGBColorSpace;
	color.wrapS = THREE.RepeatWrapping;
	color.anisotropy = 4;
	const roughness = new THREE.CanvasTexture(roughCanvas);
	roughness.wrapS = THREE.RepeatWrapping;
	roughness.anisotropy = 4;

	void rand;
	return {
		color,
		roughness,
		dispose: () => {
			color.dispose();
			roughness.dispose();
		}
	};
}

interface ProfilePoint {
	r: number;
	y: number;
	v: number;
	shade: number;
}

/**
 * The pin, authored bottom-up in *board* space with `y = 0` on the wood: the
 * shaft is driven in and disappears, then the underside fillet opens out to the
 * widest point at `stand`, and the crown caps it. The head therefore sits on
 * top of the wire — the one thing a corinth pin must get right, because the
 * marble is struck by the head, not by a stem sticking up out of it.
 */
function buildPinGeometry(headRadius: number, stand: number): THREE.BufferGeometry {
	// The real pin is a long, nearly straight wire with a small pressed head —
	// measured off the reference photo: head diameter ≈ 1.4× the shank, and the
	// standing length ≈ 9× the shank diameter. An earlier pass had the head as
	// wide as the visible wire was tall, which read as a tack, not a corinth pin.
	const shank = headRadius * 0.66;
	const crown = headRadius * 0.34;
	const under = headRadius * 0.16;
	// Long enough to vanish into the board with room to spare, so a leaning pin
	// cannot show its cut end above the wood.
	const buried = stand * 0.9;

	const pts: ProfilePoint[] = [];

	// 1. Shaft: a bare wire from under the wood up to the head's underside.
	const rings = 6;
	for (let i = 0; i <= rings; i++) {
		const t = i / rings;
		pts.push({
			r: shank,
			y: -buried + t * (stand - under + buried),
			v: 0.45,
			shade: 0.7 + 0.3 * t
		});
	}

	// 2. Underside: an ellipsoidal fillet that opens from the wire out to the
	//    head's widest point. It must arrive at the widest point exactly where
	//    the crown starts — a fillet that reaches full radius at its own height
	//    leaves a cylindrical wall between the two, which reads as a washer
	//    stuck under the head.
	const Ku = 6;
	for (let i = 1; i <= Ku; i++) {
		const t = (i / Ku) * (Math.PI / 2);
		pts.push({
			r: shank + (headRadius - shank) * Math.sin(t),
			y: stand - under * Math.cos(t),
			v: 1,
			shade: 0.95 - 0.1 * t
		});
	}

	// 3. Crown: a shallow spherical cap from the widest point to the top.
	const K = 9;
	for (let i = 1; i <= K; i++) {
		const t = (i / K) * (Math.PI / 2);
		pts.push({
			r: headRadius * Math.cos(t),
			y: stand + crown * Math.sin(t),
			// v runs from the crown's centre (0) to the widest point (1) so the
			// disc-space maps land with their centre on top of the head.
			v: Math.cos(t),
			shade: 1 - 0.05 * Math.cos(t) * Math.cos(t)
		});
	}

	const positions = new Float32Array(pts.length * COLS * 3);
	const uvs = new Float32Array(pts.length * COLS * 2);
	const colors = new Float32Array(pts.length * COLS * 3);
	const indices: number[] = [];

	pts.forEach((p, i) => {
		for (let j = 0; j < COLS; j++) {
			const a = (j / SEGMENTS) * TAU;
			const k = i * COLS + j;
			positions[k * 3] = Math.cos(a) * p.r;
			positions[k * 3 + 1] = p.y;
			positions[k * 3 + 2] = Math.sin(a) * p.r;
			uvs[k * 2] = j / SEGMENTS;
			uvs[k * 2 + 1] = p.v;
			colors[k * 3] = p.shade;
			colors[k * 3 + 1] = p.shade;
			colors[k * 3 + 2] = p.shade;
		}
	});

	for (let i = 0; i < pts.length - 1; i++) {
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

	// Winding: the shaft must face away from its own axis.
	const probe = 0;
	const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
	const probeNormal = new THREE.Vector3().fromArray(
		(geometry.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array,
		probe * 3
	);
	const radial = new THREE.Vector3(pos.getX(probe), 0, pos.getZ(probe));
	if (probeNormal.dot(radial) < 0) {
		for (let i = 0; i < indices.length; i += 3) {
			const tmp = indices[i + 1];
			indices[i + 1] = indices[i + 2];
			indices[i + 2] = tmp;
		}
		geometry.setIndex(indices);
		geometry.computeVertexNormals();
	}

	// The crown fan collapses to one point at the top; its computed normal is
	// noise, so force the apex to face straight up.
	const normals = geometry.getAttribute('normal') as THREE.BufferAttribute;
	const apex = pts.length - 1;
	for (let j = 0; j < COLS; j++) normals.setXYZ(apex * COLS + j, 0, 1, 0);
	normals.needsUpdate = true;

	return geometry;
}

interface MergedPinField {
	geometry: THREE.BufferGeometry;
	pins: PinSpec[];
}

/**
 * Every pin body in the field merged into one buffer, in world space, so the
 * field is a single draw call. The pins themselves are static: the head stands
 * clear of the wood and never moves, which is exactly what makes them cheap.
 */
function buildMergedField(pins: PinSpec[]): MergedPinField {
	const parts: THREE.BufferGeometry[] = [];
	const owned: THREE.BufferGeometry[] = [];

	for (const pin of pins) {
		const geo = buildPinGeometry(pin.radius, pin.stand);
		const m = new THREE.Matrix4();
		const q = new THREE.Quaternion().setFromEuler(
			new THREE.Euler(
				pin.lean * Math.cos(pin.leanDir),
				pin.spin,
				pin.lean * Math.sin(pin.leanDir),
				'YXZ'
			)
		);
		m.compose(new THREE.Vector3(pin.x, 0, pin.z), q, new THREE.Vector3(1, 1, 1));
		geo.applyMatrix4(m);
		parts.push(geo);
		owned.push(geo);
	}

	const merged = mergeGeometries(parts, false);
	if (!merged) throw new Error('Could not merge the pin field');
	for (const g of owned) g.dispose();
	merged.computeBoundingSphere();

	return { geometry: merged, pins };
}

export interface PinField {
	mesh: THREE.Mesh;
	/** Where each pin's head projects onto the board, for the root decals. */
	pins: PinSpec[];
	dispose: () => void;
}

export function createPinField(pins: PinSpec[]): PinField {
	const field = buildMergedField(pins);
	const maps = makeBrassHeadMaps(128);
	const material = new THREE.MeshPhysicalMaterial({
		map: maps.color,
		roughnessMap: maps.roughness,
		vertexColors: true,
		metalness: 0.88,
		roughness: 1,
		envMapIntensity: 1.45,
		// Brass reads through the map's own gold; the tint stays a whisper or the
		// whole pin turns into a single plastic colour (measured on /lab/wood).
		color: new THREE.Color().setHSL(0.13, 0.3, 0.72)
	});
	const mesh = new THREE.Mesh(field.geometry, material);
	mesh.name = 'corinth-pins';
	mesh.castShadow = true;
	mesh.receiveShadow = true;

	return {
		mesh,
		pins,
		dispose: () => {
			field.geometry.dispose();
			material.dispose();
			maps.dispose();
		}
	};
}
