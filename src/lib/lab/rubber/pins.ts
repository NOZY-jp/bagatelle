import * as THREE from 'three';

/**
 * The standing pins this lab hangs its rubber bands on.
 *
 * Deliberately simple and self-contained: a lathe-turned brass pin with a thin
 * shaft, a short neck and a round head, plus the small dark seat it pressed
 * into the wood. It is *not* the finished `/lab/wood` pin — that study has its
 * own hand-generated maps and hammer dents — but the interface is the one the
 * band cares about, so swapping in the real brass pin later is a matter of
 * handing `createRubberPins` a different mesh for the same placement list.
 *
 * What the band actually needs from a pin is one number per pin: the shaft
 * radius the rubber rests against, slightly under the visible shaft so the
 * band is drawn touching the metal.
 */

export interface RubberPinPlacement {
	/** Board-local XZ. */
	x: number;
	z: number;
	/** Shaft radius. */
	shaft: number;
	/** Head radius (a band can slip over the head if pulled hard, so the head
	 *  stays modestly wider than the shaft). */
	head: number;
	/** How far the top of the head stands above the board. */
	height: number;
}

export interface RubberPinSet {
	group: THREE.Group;
	placements: RubberPinPlacement[];
	/** Shaft radius the band wraps, per placement. */
	wrapRadius: (index: number) => number;
	dispose: () => void;
}

/**
 * The brass body: a thin shaft rising out of the board, a short neck, then a
 * round head. Built in world units (not a normalised profile) because a craft
 * pin is mostly shaft: the head is only a couple of shaft-widths across, and a
 * fake-looking pin is almost always a pin whose head grew too big.
 */
function createPinGeometry(placement: RubberPinPlacement): THREE.BufferGeometry {
	const shaft = placement.shaft;
	const head = placement.head;
	const total = placement.height;
	const headHeight = head * 1.05;
	const headBottom = total - headHeight;
	const below = -0.014;

	const profile: THREE.Vector2[] = [
		new THREE.Vector2(shaft * 0.3, below),
		new THREE.Vector2(shaft, below + 0.008),
		new THREE.Vector2(shaft, headBottom - 0.006),
		// Neck: the metal flares just under the head.
		new THREE.Vector2(shaft * 1.06, headBottom - 0.002),
		new THREE.Vector2(head * 0.8, headBottom + 0.0005),
		new THREE.Vector2(head * 0.97, headBottom + 0.0025)
	];

	// The dome, as a true half section: full radius at the base, closing to a
	// point at the top, with the curvature of a pressed nail head.
	const domeSteps = 5;
	for (let i = 1; i <= domeSteps; i++) {
		const a = (i / domeSteps) * (Math.PI / 2);
		profile.push(
			new THREE.Vector2(head * Math.cos(a), headBottom + 0.0025 + (headHeight - 0.0025) * Math.sin(a))
		);
	}

	const segments = 22;
	const positions: number[] = [];
	const uvs: number[] = [];
	const indices: number[] = [];

	for (let i = 0; i < profile.length; i++) {
		for (let j = 0; j <= segments; j++) {
			const u = j / segments;
			const a = u * Math.PI * 2;
			positions.push(Math.cos(a) * profile[i].x, profile[i].y, Math.sin(a) * profile[i].x);
			uvs.push(u, i / (profile.length - 1));
		}
	}
	const stride = segments + 1;
	for (let i = 0; i < profile.length - 1; i++) {
		for (let j = 0; j < segments; j++) {
			const a = i * stride + j;
			const b = a + 1;
			const c = a + stride;
			const d = c + 1;
			indices.push(a, c, b, b, c, d);
		}
	}

	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
	geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
	geometry.setIndex(indices);
	geometry.computeVertexNormals();
	// The seam column is a duplicate of the first, so its normal is already
	// right; the closing fan at the very top is degenerate and needs the axis.
	const normal = geometry.getAttribute('normal') as THREE.BufferAttribute;
	const lastRing = (profile.length - 1) * stride;
	for (let j = 0; j <= segments; j++) normal.setXYZ(lastRing + j, 0, 1, 0);
	normal.needsUpdate = true;
	geometry.computeBoundingSphere();
	return geometry;
}

/** The small shadowed seat the shaft presses into the board. */
function createSeatTexture(): THREE.CanvasTexture {
	const size = 128;
	const canvas = document.createElement('canvas');
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Could not create pin seat texture');

	const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
	g.addColorStop(0.0, 'rgba(28, 18, 10, 0.62)');
	g.addColorStop(0.28, 'rgba(34, 22, 12, 0.5)');
	g.addColorStop(0.46, 'rgba(52, 36, 20, 0.26)');
	g.addColorStop(0.72, 'rgba(70, 50, 30, 0.1)');
	g.addColorStop(1.0, 'rgba(80, 60, 40, 0)');
	ctx.fillStyle = g;
	ctx.fillRect(0, 0, size, size);

	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

export function createRubberPins(placements: RubberPinPlacement[]): RubberPinSet {
	const group = new THREE.Group();

	// Brass against a bright cream studio. Two failure modes to avoid: too much
	// environment and the thin shaft turns into a pale cream stick; a too-dark
	// base colour under a high metalness and it turns olive. This lands warm.
	const brass = new THREE.MeshPhysicalMaterial({
		// Not quite a pure metal: at metalness 0.9 the shaft is only a mirror of
		// the studio, so it turns cream wherever it faces the big softbox and
		// dark wherever it does not. Keeping a little diffuse keeps the brass
		// reading as brass from every angle, which matters more here than
		// physical purity — this pin is a stand-in anyway.
		color: new THREE.Color('#d4ad60'),
		roughness: 0.3,
		metalness: 0.62,
		envMapIntensity: 0.72,
		clearcoat: 0.3,
		clearcoatRoughness: 0.45
	});

	const seatTexture = createSeatTexture();
	const seatMaterial = new THREE.MeshBasicMaterial({
		map: seatTexture,
		transparent: true,
		depthWrite: false,
		polygonOffset: true,
		polygonOffsetFactor: -2,
		toneMapped: true
	});

	const geometries: THREE.BufferGeometry[] = [];
	const meshes: THREE.Mesh[] = [];
	const seats: THREE.Mesh[] = [];

	placements.forEach((placement, index) => {
		const geometry = createPinGeometry(placement);
		geometries.push(geometry);
		const mesh = new THREE.Mesh(geometry, brass);
		mesh.position.set(placement.x, 0, placement.z);
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		// A touch of hand variance: each pin leans a hair off vertical and is
		// spun so the lathe seam never lines up between neighbours.
		const seedAngle = index * 2.399963;
		mesh.rotation.y = seedAngle;
		const lean = 0.004 + (index % 3) * 0.003;
		mesh.rotation.x = Math.sin(seedAngle) * lean;
		mesh.rotation.z = Math.cos(seedAngle) * lean;
		group.add(mesh);
		meshes.push(mesh);

		const seatGeo = new THREE.PlaneGeometry(placement.shaft * 8, placement.shaft * 8);
		const seat = new THREE.Mesh(seatGeo, seatMaterial);
		seat.rotation.x = -Math.PI / 2;
		seat.position.set(placement.x, 0.0008 + index * 0.00004, placement.z);
		seat.renderOrder = 1;
		group.add(seat);
		seats.push(seat);
	});

	return {
		group,
		placements,
		// The band sits a hair inside the visible shaft so it reads as pressing
		// into the metal instead of hovering off it.
		wrapRadius: (index: number) => placements[index].shaft * 0.985,
		dispose: () => {
			for (const geometry of geometries) geometry.dispose();
			for (const seat of seats) seat.geometry.dispose();
			brass.dispose();
			seatMaterial.dispose();
			seatTexture.dispose();
			group.clear();
		}
	};
}
