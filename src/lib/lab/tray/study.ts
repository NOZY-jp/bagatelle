import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { MarbleAudio } from '../marble/audio';
import { createMarble, type Marble, type MarbleSpec } from '../marble/marble';
import {
	makeCausticTexture,
	makeGlassWearTextures,
	makePaperTexture
} from '../marble/textures';
import { CorinthAudio } from '../sound/audio';
import { createCraftWoodMaterial } from '../wood/material';
import { createTrayNails, type TrayNailSet } from './nails';
import { TrayPhysics } from './physics';

export interface TrayStudy {
	reset: () => void;
	setMuted: (muted: boolean) => void;
	dispose: () => void;
	/** Read-only handles for automated checks. */
	__debug: {
		corinth: CorinthAudio;
		marble: MarbleAudio;
		physics: TrayPhysics;
		/** Hits that reached each voice since load. */
		counts: { glass: number; nail: number; wood: number };
	};
}

const MAX_DRAWING_PIXELS = 6_000_000;

function drawingPixelRatio(width: number, height: number): number {
	const area = Math.max(1, width * height);
	const capped = Math.sqrt(MAX_DRAWING_PIXELS / area);
	return Math.min(window.devicePixelRatio || 1, 2, Math.max(1, capped));
}

// Rectangular handmade craft-wood tray dimensions
const FLOOR_H = 0.14;
const TABLE_TOP = FLOOR_H;
// One size up from the first tray (4.16 x 2.76 inner): a fuller field for the
// pins, with the marbles still starting well clear of every rail.
const INNER_HALF_X = 2.72;
const INNER_HALF_Z = 1.8;
const WALL_T = 0.24;
const WALL_H = 0.56;
const OUTER_W = INNER_HALF_X * 2 + WALL_T * 2;
const OUTER_D = INNER_HALF_Z * 2 + WALL_T * 2;
const CHAMFER = 0.015;

const MARBLES: MarbleSpec[] = [
	{ radius: 0.454, x: 0.02, z: -0.02, ribbonA: '#e44f3b', ribbonB: '#f4b24a', attenuation: '#e86a4a', seed: 1.2 },
	{ radius: 0.367, x: -1.05, z: -0.28, ribbonA: '#2fa88f', ribbonB: '#cfe86a', attenuation: '#4fb79a', seed: 2.4 },
	{ radius: 0.4, x: 1.12, z: -0.18, ribbonA: '#3f7fd0', ribbonB: '#9fd7f2', attenuation: '#5b93d6', seed: 3.6 },
	{ radius: 0.324, x: -0.72, z: 0.86, ribbonA: '#efb43a', ribbonB: '#f7e6b2', attenuation: '#e9b23f', seed: 4.1 },
	{ radius: 0.335, x: 0.66, z: 0.84, ribbonA: '#9a5fc4', ribbonB: '#e78fc0', attenuation: '#a06fc6', seed: 5.3 },
	{ radius: 0.292, x: 1.9, z: -0.42, ribbonA: '#e06178', ribbonB: '#f7c2a0', attenuation: '#e2788a', seed: 6.2 },
	{ radius: 0.302, x: -1.9, z: -0.46, ribbonA: '#2f8fa6', ribbonB: '#a9e5d6', attenuation: '#3f9bb0', seed: 7.4 }
];

/**
 * Elliptical studio softbox PMREM matching the approved marble study so the
 * glass reflections stay round and crisp without floating rectangles.
 */
function createStudioEnvironment(renderer: THREE.WebGLRenderer): {
	texture: THREE.Texture;
	dispose: () => void;
} {
	const pmrem = new THREE.PMREMGenerator(renderer);
	const envScene = new THREE.Scene();
	const geometries: THREE.BufferGeometry[] = [];
	const materials: THREE.Material[] = [];

	const shellGeo = new THREE.SphereGeometry(30, 48, 32);
	const shellMat = new THREE.MeshBasicMaterial({
		color: new THREE.Color(0.11, 0.095, 0.08),
		side: THREE.BackSide
	});
	geometries.push(shellGeo);
	materials.push(shellMat);
	envScene.add(new THREE.Mesh(shellGeo, shellMat));

	const glowSize = 128;
	const glowCanvas = document.createElement('canvas');
	glowCanvas.width = glowSize;
	glowCanvas.height = glowSize;
	const ctx = glowCanvas.getContext('2d');
	if (!ctx) throw new Error('Could not create studio panel texture');
	const grad = ctx.createRadialGradient(
		glowSize / 2,
		glowSize / 2,
		0,
		glowSize / 2,
		glowSize / 2,
		glowSize / 2
	);
	grad.addColorStop(0, 'rgba(255,255,255,1)');
	grad.addColorStop(0.55, 'rgba(255,255,255,0.72)');
	grad.addColorStop(0.85, 'rgba(255,255,255,0.18)');
	grad.addColorStop(1, 'rgba(255,255,255,0)');
	ctx.fillStyle = grad;
	ctx.fillRect(0, 0, glowSize, glowSize);
	const glowTex = new THREE.CanvasTexture(glowCanvas);
	glowTex.colorSpace = THREE.SRGBColorSpace;

	const addPanel = (
		pos: [number, number, number],
		scale: [number, number],
		color: THREE.Color,
		soft = true
	) => {
		const geo = new THREE.CircleGeometry(1, 48);
		const mat = new THREE.MeshBasicMaterial({
			color,
			...(soft ? { alphaMap: glowTex, transparent: true, depthWrite: false } : {}),
			side: THREE.DoubleSide
		});
		geometries.push(geo);
		materials.push(mat);
		const mesh = new THREE.Mesh(geo, mat);
		mesh.position.set(pos[0], pos[1], pos[2]);
		mesh.scale.set(scale[0], scale[1], 1);
		mesh.lookAt(0, 0.4, 0);
		envScene.add(mesh);
	};

	addPanel([-4.2, 10.5, 5.2], [9.5, 6.2], new THREE.Color(2.9, 2.75, 2.52));
	addPanel([9.5, 5.2, 2.2], [6.5, 4.5], new THREE.Color(1.4, 1.55, 1.8));
	addPanel([1.2, 4.8, -9.2], [8.5, 3.8], new THREE.Color(2.2, 1.9, 1.52));
	addPanel([0, -7.2, 0], [16, 16], new THREE.Color(0.85, 0.76, 0.65));
	// Small crisp round catchlights for the glass marbles
	addPanel([-2.8, 7.6, 5.2], [0.46, 0.46], new THREE.Color(9.0, 8.8, 8.4), false);
	addPanel([3.8, 6.4, 4.4], [0.28, 0.28], new THREE.Color(7.2, 7.4, 7.8), false);

	const rt = pmrem.fromScene(envScene, 0.04);
	glowTex.dispose();
	for (const g of geometries) g.dispose();
	for (const m of materials) m.dispose();
	pmrem.dispose();

	return {
		texture: rt.texture,
		dispose: () => rt.dispose()
	};
}

function makeTrayContactShadow(outerW: number, outerD: number): THREE.CanvasTexture {
	// The canvas aspect follows the tray's own, so the soft edge stays an even
	// width on all four sides instead of smearing along the long one.
	const h = 384;
	const w = Math.round(h * (outerW / outerD));
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Could not create tray shadow texture');
	ctx.clearRect(0, 0, w, h);

	const padX = Math.round(w * 0.1);
	const padY = Math.round(h * 0.125);

	ctx.filter = 'blur(20px)';
	ctx.fillStyle = 'rgba(42, 28, 16, 0.22)';
	ctx.beginPath();
	ctx.roundRect(padX, padY, w - padX * 2, h - padY * 2, 16);
	ctx.fill();

	ctx.filter = 'blur(7px)';
	ctx.fillStyle = 'rgba(34, 22, 12, 0.30)';
	ctx.beginPath();
	ctx.roundRect(padX + 10, padY + 10, w - padX * 2 - 20, h - padY * 2 - 20, 10);
	ctx.fill();

	ctx.filter = 'none';
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

export async function createTrayStudy(host: HTMLElement): Promise<TrayStudy> {
	const width = host.clientWidth || window.innerWidth;
	const height = host.clientHeight || window.innerHeight;

	const renderer = new THREE.WebGLRenderer({
		antialias: true,
		powerPreference: 'high-performance'
	});
	renderer.setPixelRatio(drawingPixelRatio(width, height));
	renderer.setSize(width, height);
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.04;
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFShadowMap;
	host.appendChild(renderer.domElement);

	const scene = new THREE.Scene();
	scene.background = new THREE.Color('#e6dfd3');

	const env = createStudioEnvironment(renderer);
	scene.environment = env.texture;

	const camera = new THREE.PerspectiveCamera(31, width / height, 0.1, 60);
	// Pulled back along the same line as the first tray (×1.31, the tray's own
	// growth) so the larger field frames exactly as the small one did.
	camera.position.set(0.42, 6.32, 8.28);
	camera.lookAt(0, 0.3, 0.16);

	const hemi = new THREE.HemisphereLight('#fffaf0', '#c8bba8', 0.4);
	scene.add(hemi);

	const key = new THREE.DirectionalLight('#fff5e4', 2.05);
	key.position.set(-5.4, 8.2, 4.9);
	key.castShadow = true;
	key.shadow.mapSize.set(2048, 2048);
	key.shadow.camera.near = 2.0;
	key.shadow.camera.far = 24.0;
	// The pins throw long shadows; the frustum has to hold the whole tray plus
	// the paper margin the light spills onto, or the far rail loses its shadow.
	const s = 5.4;
	key.shadow.camera.left = -s;
	key.shadow.camera.right = s;
	key.shadow.camera.top = s;
	key.shadow.camera.bottom = -s;
	key.shadow.bias = -0.0003;
	key.shadow.normalBias = 0.014;
	key.shadow.radius = 3.5;
	scene.add(key);

	const rim = new THREE.DirectionalLight('#ffe4c2', 0.48);
	rim.position.set(5.2, 3.6, -5.4);
	scene.add(rim);

	// Warm cream studio paper tabletop
	const paperTex = makePaperTexture();
	paperTex.repeat.set(8, 8);
	paperTex.anisotropy = 4;
	const groundGeo = new THREE.PlaneGeometry(50, 50);
	const groundMat = new THREE.MeshStandardMaterial({
		color: '#ebe4d8',
		map: paperTex,
		roughness: 0.94,
		metalness: 0.0
	});
	const ground = new THREE.Mesh(groundGeo, groundMat);
	ground.rotation.x = -Math.PI / 2;
	ground.receiveShadow = true;
	scene.add(ground);

	// Subtle contact shadow under the wooden tray
	const trayShadowTex = makeTrayContactShadow(OUTER_W, OUTER_D);
	const trayShadowGeo = new THREE.PlaneGeometry(OUTER_W * 1.18, OUTER_D * 1.24);
	const trayShadowMat = new THREE.MeshBasicMaterial({
		map: trayShadowTex,
		transparent: true,
		depthWrite: false,
		opacity: 0.85
	});
	const trayShadow = new THREE.Mesh(trayShadowGeo, trayShadowMat);
	trayShadow.rotation.x = -Math.PI / 2;
	trayShadow.position.y = 0.0012;
	scene.add(trayShadow);

	// Handmade rectangular craft-wood tray: 5 separate cut boards assembled with butt joints
	const woodDisposables: Array<{ dispose: () => void }> = [];

	const addBoard = (
		w: number,
		h: number,
		d: number,
		pos: [number, number, number],
		rotY: number,
		offset: [number, number, number],
		knot: boolean
	) => {
		const geo = new RoundedBoxGeometry(w, h, d, 5, CHAMFER);
		const mat = createCraftWoodMaterial({
			offset: new THREE.Vector3(offset[0], offset[1], offset[2]),
			knot
		});
		woodDisposables.push(geo, mat);
		const mesh = new THREE.Mesh(geo, mat);
		mesh.position.set(pos[0], pos[1], pos[2]);
		mesh.rotation.y = rotY;
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		scene.add(mesh);
		return mesh;
	};

	// 1. Bottom board (底板)
	addBoard(OUTER_W, FLOOR_H, OUTER_D, [0, FLOOR_H / 2, 0], 0, [0.15, 0.0, -0.08], true);

	const wallCenterY = FLOOR_H + WALL_H / 2 - 0.003;
	// 2. Back long rail (-Z, full length along X -> cut end-grain visible at ±X corners)
	addBoard(
		OUTER_W,
		WALL_H,
		WALL_T,
		[0, wallCenterY, -(INNER_HALF_Z + WALL_T / 2)],
		0,
		[1.4, 0.25, 0.7],
		false
	);
	// 3. Front long rail (+Z, full length along X)
	addBoard(
		OUTER_W,
		WALL_H,
		WALL_T,
		[0, wallCenterY, INNER_HALF_Z + WALL_T / 2],
		0,
		[-1.8, -0.15, 1.2],
		false
	);
	// 4. Left short rail (-X, rotated 90 deg so grain runs along Z, tucked neatly between long rails)
	const sideLen = INNER_HALF_Z * 2 + 0.004;
	addBoard(
		sideLen,
		WALL_H,
		WALL_T,
		[-(INNER_HALF_X + WALL_T / 2), wallCenterY, 0],
		Math.PI / 2,
		[0.7, 0.4, -1.5],
		false
	);
	// 5. Right short rail (+X)
	addBoard(
		sideLen,
		WALL_H,
		WALL_T,
		[INNER_HALF_X + WALL_T / 2, wallCenterY, 0],
		Math.PI / 2,
		[-0.9, -0.35, 1.9],
		false
	);

	// Completed glass marbles + caustics
	const wear = makeGlassWearTextures(2048);
	const causticTex = makeCausticTexture();
	const marbles: Marble[] = [];
	const caustics: THREE.Mesh[] = [];
	const causticDisposables: Array<{ dispose: () => void }> = [];

	const causticDir = new THREE.Vector3().copy(key.position).normalize();

	for (const spec of MARBLES) {
		const m = createMarble(spec, TABLE_TOP, wear);
		m.group.position.set(spec.x, TABLE_TOP + spec.radius, spec.z);
		m.center.copy(m.group.position);
		scene.add(m.group);
		marbles.push(m);

		const cGeo = new THREE.PlaneGeometry(spec.radius * 2.1, spec.radius * 2.1);
		const cMat = new THREE.MeshBasicMaterial({
			map: causticTex,
			color: new THREE.Color(spec.attenuation).lerp(new THREE.Color('#fff4dc'), 0.45),
			transparent: true,
			opacity: 0.28,
			depthWrite: false,
			blending: THREE.AdditiveBlending
		});
		causticDisposables.push(cGeo, cMat);
		const cMesh = new THREE.Mesh(cGeo, cMat);
		cMesh.rotation.x = -Math.PI / 2;
		cMesh.position.set(
			spec.x - causticDir.x * spec.radius * 0.48,
			TABLE_TOP + 0.0018,
			spec.z - causticDir.z * spec.radius * 0.48
		);
		scene.add(cMesh);
		caustics.push(cMesh);
	}

	// Standing brass pins from the approved /lab/wood pin, rebuilt at board
	// scale. They share the same unlit seats, lean and lens-shaped heads.
	const nails: TrayNailSet = createTrayNails(TABLE_TOP, FLOOR_H);
	scene.add(nails.group);

	// Real CC0 marble-on-marble audio, plus the Corinth board's two voices:
	// brass pin (nail) and wood. `MarbleAudio` keeps its own context; the two
	// are unlocked and muted together.
	const audio = new MarbleAudio();
	const corinth = new CorinthAudio({ volume: 0.8 });

	const counts = { glass: 0, nail: 0, wood: 0 };

	// Rapier 3D rectangular tray physics
	const physics = await TrayPhysics.create({
		top: TABLE_TOP,
		innerHalfX: INNER_HALF_X,
		innerHalfZ: INNER_HALF_Z,
		wallHeight: WALL_H,
		wallThickness: WALL_T,
		marbles: MARBLES.map((m) => ({ radius: m.radius, x: m.x, z: m.z })),
		nails: nails.colliders.map((n) => ({
			x: n.x,
			z: n.z,
			collisionRadius: n.collisionRadius,
			top: n.top
		})),
		onImpact: (impact) => {
			switch (impact.surface) {
				case 'glass':
					counts.glass++;
					audio.impact(impact.speed, impact.radius, `g:${impact.index}-${impact.otherIndex ?? 0}`);
					break;
				case 'peg':
					counts.nail++;
					// The pin's voice is the Corinth board's: a click, then the light
					// low ring that makes the 「ピロ」 rather than a beep.
					corinth.hit('nail', impact.speed, `n:${impact.index}`, impact.radius);
					break;
				case 'floor':
				case 'rim':
					counts.wood++;
					corinth.hit('wood', impact.speed, `w:${impact.surface}:${impact.index}`, impact.radius);
					break;
			}
		}
	});

	// Pointer interactions: drag-throw marbles or tap the wooden floor
	const raycaster = new THREE.Raycaster();
	const ndc = new THREE.Vector2();
	const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -TABLE_TOP);
	const hitPoint = new THREE.Vector3();
	const glassMeshes = marbles.map((m) => m.glass);

	let canvasRect = renderer.domElement.getBoundingClientRect();
	let lastCursor = '';
	const setCursor = (c: string) => {
		if (c !== lastCursor) {
			lastCursor = c;
			renderer.domElement.style.cursor = c;
		}
	};

	const toNdc = (e: PointerEvent) => {
		ndc.x = ((e.clientX - canvasRect.left) / Math.max(1, canvasRect.width)) * 2 - 1;
		ndc.y = -((e.clientY - canvasRect.top) / Math.max(1, canvasRect.height)) * 2 + 1;
	};

	let grabbed: number | null = null;
	const grabOffset = { x: 0, z: 0 };
	const trail: Array<{ x: number; z: number; t: number }> = [];

	const pushTrail = (x: number, z: number, t: number) => {
		trail.push({ x, z, t });
		while (trail.length > 6) trail.shift();
	};

	const onPointerDown = (e: PointerEvent) => {
		audio.unlock();
		corinth.unlock();
		toNdc(e);
		raycaster.setFromCamera(ndc, camera);
		const hits = raycaster.intersectObjects(glassMeshes, false);
		if (hits.length > 0) {
			const idx = glassMeshes.indexOf(hits[0].object as THREE.Mesh);
			if (idx >= 0) {
				const m = marbles[idx];
				dragPlane.constant = -(TABLE_TOP + m.radius);
				if (raycaster.ray.intersectPlane(dragPlane, hitPoint)) {
					const pos = physics.bodies[idx].body.translation();
					grabbed = idx;
					grabOffset.x = pos.x - hitPoint.x;
					grabOffset.z = pos.z - hitPoint.z;
					trail.length = 0;
					pushTrail(pos.x, pos.z, performance.now());
					physics.grab(idx, pos.x, pos.z);
					renderer.domElement.setPointerCapture(e.pointerId);
					setCursor('grabbing');
					return;
				}
			}
		}

		// Tap wooden tray floor to shove nearby marbles
		dragPlane.constant = -TABLE_TOP;
		if (raycaster.ray.intersectPlane(dragPlane, hitPoint)) {
			if (
				Math.abs(hitPoint.x) <= INNER_HALF_X &&
				Math.abs(hitPoint.z) <= INNER_HALF_Z
			) {
				physics.rap(hitPoint.x, hitPoint.z);
			}
		}
	};

	const onPointerMove = (e: PointerEvent) => {
		toNdc(e);
		raycaster.setFromCamera(ndc, camera);
		if (grabbed !== null) {
			if (raycaster.ray.intersectPlane(dragPlane, hitPoint)) {
				const tx = hitPoint.x + grabOffset.x;
				const tz = hitPoint.z + grabOffset.z;
				physics.moveHold(tx, tz);
				pushTrail(tx, tz, performance.now());
			}
			return;
		}
		const hits = raycaster.intersectObjects(glassMeshes, false);
		setCursor(hits.length > 0 ? 'grab' : 'default');
	};

	const finishGrab = (e: PointerEvent) => {
		if (grabbed === null) return;
		let vx = 0;
		let vz = 0;
		if (trail.length >= 2) {
			const first = trail[0];
			const last = trail[trail.length - 1];
			const dt = (last.t - first.t) / 1000;
			if (dt > 0.004 && dt < 0.25) {
				vx = (last.x - first.x) / dt;
				vz = (last.z - first.z) / dt;
			}
		}
		physics.release(vx, vz);
		grabbed = null;
		trail.length = 0;
		if (renderer.domElement.hasPointerCapture(e.pointerId)) {
			renderer.domElement.releasePointerCapture(e.pointerId);
		}
		setCursor('default');
	};

	renderer.domElement.addEventListener('pointerdown', onPointerDown);
	renderer.domElement.addEventListener('pointermove', onPointerMove);
	renderer.domElement.addEventListener('pointerup', finishGrab);
	renderer.domElement.addEventListener('pointercancel', finishGrab);

	const onResize = () => {
		const w = host.clientWidth || window.innerWidth;
		const h = host.clientHeight || window.innerHeight;
		camera.aspect = w / h;
		camera.updateProjectionMatrix();
		renderer.setPixelRatio(drawingPixelRatio(w, h));
		renderer.setSize(w, h);
		canvasRect = renderer.domElement.getBoundingClientRect();
	};
	window.addEventListener('resize', onResize);

	let raf = 0;
	let lastTime = performance.now();

	const tick = (now: number) => {
		raf = requestAnimationFrame(tick);
		const dt = Math.min(0.05, (now - lastTime) / 1000);
		lastTime = now;

		physics.step(dt);

		const bodies = physics.bodies;
		for (let i = 0; i < marbles.length; i++) {
			const body = bodies[i].body;
			const p = body.translation();
			const q = body.rotation();
			const m = marbles[i];
			m.group.position.set(p.x, p.y, p.z);
			m.group.quaternion.set(q.x, q.y, q.z, q.w);
			m.center.set(p.x, p.y, p.z);

			caustics[i].position.set(
				p.x - causticDir.x * m.radius * 0.48,
				TABLE_TOP + 0.0018,
				p.z - causticDir.z * m.radius * 0.48
			);
		}

		renderer.render(scene, camera);
	};
	raf = requestAnimationFrame(tick);

	return {
		reset: () => {
			audio.unlock();
			corinth.unlock();
			physics.reset();
		},
		setMuted: (muted: boolean) => {
			audio.setMuted(muted);
			corinth.setMuted(muted);
		},
		__debug: { corinth, marble: audio, physics, counts },
		dispose: () => {
			cancelAnimationFrame(raf);
			window.removeEventListener('resize', onResize);
			renderer.domElement.removeEventListener('pointerdown', onPointerDown);
			renderer.domElement.removeEventListener('pointermove', onPointerMove);
			renderer.domElement.removeEventListener('pointerup', finishGrab);
			renderer.domElement.removeEventListener('pointercancel', finishGrab);
			physics.dispose();
			audio.dispose();
			corinth.dispose();
			nails.dispose();
			for (const d of woodDisposables) d.dispose();
			for (const d of causticDisposables) d.dispose();
			for (const m of marbles) {
				m.ribbon.geometry.dispose();
				(m.ribbon.material as THREE.Material).dispose();
				m.glass.geometry.dispose();
				(m.glass.material as THREE.Material).dispose();
			}
			wear.polishNormalMap.dispose();
			wear.scratchNormalMap.dispose();
			wear.clearcoatRoughnessMap.dispose();
			wear.scratchGlowMap.dispose();
			causticTex.dispose();
			groundGeo.dispose();
			groundMat.dispose();
			paperTex.dispose();
			trayShadowGeo.dispose();
			trayShadowMat.dispose();
			trayShadowTex.dispose();
			env.dispose();
			renderer.dispose();
			renderer.domElement.remove();
		}
	};
}
