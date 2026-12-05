import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { makePaperTexture } from '../marble/textures';
import { buildBandPath, createBandGeometry, updateBandGeometry, type BandSection } from './geometry';
import {
	BAND_LAYOUT,
	PIN_LAYOUT,
	createBandState,
	dragBandTo,
	grabNearest,
	releaseBand,
	stepBand,
	type RubberBand
} from './bands';
import { createAmberRubberMaterial } from './material';
import { createRubberPins, type RubberPinSet } from './pins';

export type RubberViewPreset = 'angle' | 'top' | 'macro' | 'tangent';

export interface RubberStudy {
	setView: (preset: RubberViewPreset) => void;
	reset: () => void;
	/** Pinch-and-pull a band at a screen position; returns whether it caught. */
	pinch: (clientX: number, clientY: number) => boolean;
	drag: (clientX: number, clientY: number) => void;
	release: () => void;
	dispose: () => void;
	__debug: {
		camera: THREE.PerspectiveCamera;
		controls: OrbitControls;
		scene: THREE.Scene;
		bands: RubberBand[];
		/** Fling every band at once, so a screenshot can catch it mid-ring. */
		pluckAll: () => void;
		peak: () => number;
		pins: RubberPinSet;
	};
}

const MAX_DRAWING_PIXELS = 6_000_000;

/** The board: a scrap of craft wood, long enough for a marble run. */
const BOARD_W = 1.9;
const BOARD_H = 0.16;
const BOARD_D = 1.05;
const PIN_HEIGHT = 0.22;

/**
 * A flat stationery band at board scale (one unit = 100 mm).
 *
 * A #16 band is a strip of sheet rubber about 3 mm wide and *1 mm* thick. Looped
 * over standing pins its axis is vertical, so it runs on edge: only about
 * 10 mm × 0.5 mm of rubber per side... and that thinness is the whole point.
 * The first passes used 1.5 mm and read as an O-ring of modelling clay. A real
 * band is a delicate ribbon, and its thin edge is what lets light through.
 */
const BAND_SECTION: BandSection = {
	/** Across the face, in the board plane (0.85 mm radial). */
	thickness: 0.0085,
	/** Standing height off the board (2.4 mm). */
	width: 0.024,
	squareness: 4.2
};

function drawingPixelRatio(width: number, height: number): number {
	const area = Math.max(1, width * height);
	const capped = Math.sqrt(MAX_DRAWING_PIXELS / area);
	return Math.min(window.devicePixelRatio || 1, 2, Math.max(1, capped));
}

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

/**
 * A board-shaped warm studio: one big warm softbox overhead-left, a cool fill
 * from the right, and a cream bounce from the table. Built here rather than
 * imported so this lab never depends on a sibling study that is being edited.
 */
function createStudioEnvironment(renderer: THREE.WebGLRenderer): {
	texture: THREE.Texture;
	dispose: () => void;
} {
	const pmrem = new THREE.PMREMGenerator(renderer);
	const envScene = new THREE.Scene();
	const geometries: THREE.BufferGeometry[] = [];
	const materials: THREE.Material[] = [];

	const shellGeo = new THREE.SphereGeometry(26, 40, 28);
	const shellMat = new THREE.MeshBasicMaterial({
		color: new THREE.Color(0.24, 0.215, 0.185),
		side: THREE.BackSide
	});
	geometries.push(shellGeo);
	materials.push(shellMat);
	envScene.add(new THREE.Mesh(shellGeo, shellMat));

	const size = 128;
	const canvas = document.createElement('canvas');
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Could not create studio texture');
	const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
	grad.addColorStop(0, 'rgba(255,255,255,1)');
	grad.addColorStop(0.5, 'rgba(255,255,255,0.7)');
	grad.addColorStop(0.86, 'rgba(255,255,255,0.14)');
	grad.addColorStop(1, 'rgba(255,255,255,0)');
	ctx.fillStyle = grad;
	ctx.fillRect(0, 0, size, size);
	const glow = new THREE.CanvasTexture(canvas);
	glow.colorSpace = THREE.SRGBColorSpace;

	const addPanel = (pos: [number, number, number], scale: [number, number], color: THREE.Color) => {
		const geo = new THREE.CircleGeometry(1, 48);
		const mat = new THREE.MeshBasicMaterial({
			color,
			alphaMap: glow,
			transparent: true,
			depthWrite: false,
			side: THREE.DoubleSide
		});
		geometries.push(geo);
		materials.push(mat);
		const mesh = new THREE.Mesh(geo, mat);
		mesh.position.set(pos[0], pos[1], pos[2]);
		mesh.scale.set(scale[0], scale[1], 1);
		mesh.lookAt(0, 0.2, 0);
		envScene.add(mesh);
	};

	addPanel([-4.2, 8.6, 5.0], [9.5, 6.5], new THREE.Color(2.5, 2.4, 2.24));
	addPanel([8.0, 4.0, 2.2], [6.5, 4.6], new THREE.Color(1.4, 1.5, 1.66));
	addPanel([1.2, 4.6, -7.6], [8.5, 4.2], new THREE.Color(1.85, 1.62, 1.32));
	addPanel([0, -6.4, 0], [15, 15], new THREE.Color(0.9, 0.84, 0.75));

	const rt = pmrem.fromScene(envScene, 0.04);
	glow.dispose();
	for (const g of geometries) g.dispose();
	for (const m of materials) m.dispose();
	pmrem.dispose();

	return { texture: rt.texture, dispose: () => rt.dispose() };
}

/** Soft contact shade under the board, so it sits on the table. */
function makeContactShadowTexture(): THREE.CanvasTexture {
	const w = 512;
	const h = 256;
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Could not create contact shadow texture');

	ctx.clearRect(0, 0, w, h);
	ctx.filter = 'blur(20px)';
	ctx.fillStyle = 'rgba(44, 30, 16, 0.22)';
	ctx.beginPath();
	ctx.roundRect(46, 44, w - 92, h - 88, 20);
	ctx.fill();
	ctx.filter = 'blur(7px)';
	ctx.fillStyle = 'rgba(34, 22, 12, 0.3)';
	ctx.beginPath();
	ctx.roundRect(58, 52, w - 116, h - 104, 12);
	ctx.fill();

	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

/**
 * A strip of craft wood for the pins to stand in. Plain boards are cheap; this
 * one only needs to read as a scrap under the bands, so it is a small
 * procedural grain rather than the full 3D lumber of the wood study.
 */
function createBoardMaterial(): THREE.MeshStandardMaterial {
	const size = 512;
	const canvas = document.createElement('canvas');
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Could not create board texture');

	const rand = mulberry32(0x9e3779b9);
	ctx.fillStyle = '#cbb08c';
	ctx.fillRect(0, 0, size, size);

	// Grain: long soft bands along X with a slow wobble.
	for (let i = 0; i < 260; i++) {
		const y = rand() * size;
		const amp = 1.2 + rand() * 4.5;
		const freq = 0.004 + rand() * 0.01;
		const phase = rand() * Math.PI * 2;
		const dark = rand();
		ctx.strokeStyle =
			dark > 0.72
				? `rgba(120, 84, 48, ${0.07 + rand() * 0.12})`
				: `rgba(160, 120, 76, ${0.05 + rand() * 0.09})`;
		ctx.lineWidth = 0.6 + rand() * 2.4;
		ctx.beginPath();
		for (let x = 0; x <= size; x += 8) {
			const yy = y + Math.sin(x * freq + phase) * amp + Math.sin(x * freq * 3.1) * amp * 0.3;
			if (x === 0) ctx.moveTo(x, yy);
			else ctx.lineTo(x, yy);
		}
		ctx.stroke();
	}

	// A knot, low and off to one side.
	const kx = size * 0.76;
	const ky = size * 0.62;
	for (let r = 26; r > 2; r -= 3) {
		ctx.strokeStyle = `rgba(96, 62, 34, ${0.04 + (26 - r) * 0.006})`;
		ctx.lineWidth = 1.6;
		ctx.beginPath();
		ctx.ellipse(kx, ky, r * 1.5, r * 0.7, 0.35, 0, Math.PI * 2);
		ctx.stroke();
	}

	// Fine pores.
	for (let i = 0; i < 2600; i++) {
		ctx.fillStyle = `rgba(104, 72, 42, ${0.04 + rand() * 0.07})`;
		ctx.fillRect(rand() * size, rand() * size, 1 + rand() * 2.2, 0.7 + rand() * 0.8);
	}

	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.anisotropy = 8;

	// Pine takes a lot of the studio instead of reflecting it: high roughness,
	// no sheen washing the grain out, and only a little of the environment.
	const material = new THREE.MeshPhysicalMaterial({
		map: texture,
		color: '#efe7d6',
		roughness: 0.9,
		metalness: 0,
		sheen: 0.08,
		sheenRoughness: 0.85,
		sheenColor: new THREE.Color('#e8d2b0'),
		envMapIntensity: 0.4
	});
	return material;
}

const PRESETS: Record<RubberViewPreset, { pos: THREE.Vector3; target: THREE.Vector3 }> = {
	angle: {
		pos: new THREE.Vector3(1.26, 1.02, 1.2),
		target: new THREE.Vector3(-0.02, 0.06, 0.0)
	},
	top: {
		pos: new THREE.Vector3(0.0, 1.82, 0.62),
		target: new THREE.Vector3(0, 0.05, 0)
	},
	// A whole two-pin bumper: both parallel spans and both 180° turns, which is
	// the shape the eye judges first. Framed from above and slightly to the
	// front of the loop, so both spans and both turns stay in shot.
	macro: {
		pos: new THREE.Vector3(-0.163, 0.58, 1.231),
		target: new THREE.Vector3(-0.32, 0.16, 0.32)
	},
	// A whole three-pin triangle from just above the band: the corners are where
	// a swept strip either keeps its frame or rolls over.
	tangent: {
		pos: new THREE.Vector3(-0.315, 0.681, 0.687),
		target: new THREE.Vector3(-0.38, 0.16, -0.247)
	}
};

export function createRubberStudy(host: HTMLElement): RubberStudy {
	const width = host.clientWidth || window.innerWidth;
	const height = host.clientHeight || window.innerHeight;

	const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
	renderer.setPixelRatio(drawingPixelRatio(width, height));
	renderer.setSize(width, height);
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 0.95;
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFShadowMap;
	host.appendChild(renderer.domElement);

	const scene = new THREE.Scene();
	scene.background = new THREE.Color('#e9e1d4');

	const env = createStudioEnvironment(renderer);
	scene.environment = env.texture;

	const camera = new THREE.PerspectiveCamera(30, width / height, 0.02, 40);
	camera.position.copy(PRESETS.angle.pos);

	const controls = new OrbitControls(camera, renderer.domElement);
	controls.target.copy(PRESETS.angle.target);
	controls.enableDamping = true;
	controls.dampingFactor = 0.075;
	controls.enablePan = false;
	controls.minDistance = 0.28;
	controls.maxDistance = 4.6;
	controls.minPolarAngle = 0.1;
	controls.maxPolarAngle = Math.PI * 0.482;
	controls.zoomSpeed = 0.85;
	controls.update();

	const hemi = new THREE.HemisphereLight('#fffaf0', '#c9bcaa', 0.32);
	scene.add(hemi);

	const key = new THREE.DirectionalLight('#fff4e2', 1.7);
	key.position.set(-2.6, 3.6, 3.2);
	key.castShadow = true;
	key.shadow.mapSize.set(2048, 2048);
	key.shadow.camera.near = 0.8;
	key.shadow.camera.far = 12;
	const s = 1.7;
	key.shadow.camera.left = -s;
	key.shadow.camera.right = s;
	key.shadow.camera.top = s;
	key.shadow.camera.bottom = -s;
	key.shadow.bias = -0.00022;
	key.shadow.normalBias = 0.006;
	key.shadow.radius = 3.2;
	key.shadow.intensity = 0.8;
	scene.add(key);

	const rim = new THREE.DirectionalLight('#ffe3bf', 0.5);
	rim.position.set(3.2, 2.2, -2.8);
	scene.add(rim);

	const paper = makePaperTexture();
	paper.repeat.set(9, 9);
	paper.anisotropy = 4;
	const groundGeo = new THREE.PlaneGeometry(30, 30);
	const groundMat = new THREE.MeshStandardMaterial({
		color: '#e2d9ca',
		map: paper,
		roughness: 0.96,
		metalness: 0
	});
	const ground = new THREE.Mesh(groundGeo, groundMat);
	ground.rotation.x = -Math.PI / 2;
	ground.receiveShadow = true;
	scene.add(ground);

	const contactTex = makeContactShadowTexture();
	const contactGeo = new THREE.PlaneGeometry(BOARD_W * 1.32, BOARD_D * 1.5);
	const contactMat = new THREE.MeshBasicMaterial({
		map: contactTex,
		transparent: true,
		depthWrite: false,
		opacity: 0.9
	});
	const contact = new THREE.Mesh(contactGeo, contactMat);
	contact.rotation.x = -Math.PI / 2;
	contact.position.y = 0.0011;
	scene.add(contact);

	const boardGeo = new RoundedBoxGeometry(BOARD_W, BOARD_H, BOARD_D, 5, 0.012);
	const boardMat = createBoardMaterial();
	const board = new THREE.Mesh(boardGeo, boardMat);
	board.position.set(0, BOARD_H / 2, 0);
	board.castShadow = true;
	board.receiveShadow = true;
	scene.add(board);

	const top = BOARD_H;

	// Pins: self-contained stand-ins for the brass standing pins, with the shaft
	// radius the band wraps as their one shared contract.
	//
	// Proportions are the real thing (1 unit = 100 mm): a 1.5 mm-diameter shaft
	// standing about 20 mm proud, with a 2.6 mm head. That makes the pin *thin*
	// against the band, which is what a rubber band on a nail actually looks
	// like — the band is the chunky object and the pin is the wire it wraps.
	// Oversized pins (an earlier pass used a 4.4 mm shaft) make the band read as
	// a fat noodle loosely draped around a post.
	const pins = createRubberPins(
		PIN_LAYOUT.map((p, index) => ({
			x: p.x,
			z: p.z,
			shaft: 0.0115,
			head: 0.0195 + (index % 4) * 0.0006,
			height: PIN_HEIGHT
		}))
	);
	pins.group.position.y = top;
	scene.add(pins.group);

	// Bands: build each taut path from the pins it hangs on, then one swept strip
	// per band that is re-written every frame from the elastic offsets.
	const reference = new THREE.Vector2(0, 6);
	const bandGeometries: THREE.BufferGeometry[] = [];
	const bandMeshes: THREE.Mesh[] = [];
	const bands: RubberBand[] = [];

	BAND_LAYOUT.forEach((definition) => {
		const bandPins = definition.pins.map((index) => ({
			center: new THREE.Vector2(PIN_LAYOUT[index].x, PIN_LAYOUT[index].z),
			radius: pins.wrapRadius(index)
		}));
		const path = buildBandPath(bandPins, reference, BAND_SECTION.thickness, {
			arcSegments: 56,
			spanStep: 0.006
		});
		const band = createBandState(definition, path);
		const geometry = createBandGeometry(BAND_SECTION, path.stations.length);
		bandGeometries.push(geometry);

		const material = createAmberRubberMaterial({
			color: definition.tint,
			translucency: 1,
			// The key light's own direction, so the back-light glow lines up
			// with the lighting instead of being a decorative gradient.
			lightDirection: key.position.clone().sub(key.target.position).normalize(),
			seed: definition.pins[0] * 0.37
		});
		const mesh = new THREE.Mesh(geometry, material);
		// A hair off the board: the band's underside and the board's top face are
		// otherwise coplanar at rest and z-fight into black slivers.
		mesh.position.y = top + 0.0004;
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		scene.add(mesh);
		bandMeshes.push(mesh);

		updateBandGeometry(
			geometry,
			path,
			BAND_SECTION,
			new Array(path.stations.length).fill(0).map(() => new THREE.Vector2()),
			new Array(path.stations.length).fill(0),
			null,
			26
		);
		bands.push(band);
	});

	// One pair of scratch buffers, reused by every band every frame: a band is
	// ~120 stations, and fresh arrays per frame would be pure garbage.
	const stationCount = bands.reduce((m, band) => Math.max(m, band.path.stations.length), 0);
	const offsets: THREE.Vector2[] = Array.from({ length: stationCount }, () => new THREE.Vector2());
	const thinning = new Array<number>(stationCount).fill(0);

	// -----------------------------------------------------------------------
	// Interaction: pinch a taught span, pull it, let go.
	// -----------------------------------------------------------------------

	const raycaster = new THREE.Raycaster();
	const pointer = new THREE.Vector2();
	const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(top + 0.0004));
	const hitPoint = new THREE.Vector3();
	let dragging = false;

	const rectOf = () => renderer.domElement.getBoundingClientRect();
	let cachedRect = rectOf();

	const boardPoint = (clientX: number, clientY: number): THREE.Vector2 | null => {
		const rect = cachedRect;
		pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
		pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
		raycaster.setFromCamera(pointer, camera);
		if (!raycaster.ray.intersectPlane(plane, hitPoint)) return null;
		return new THREE.Vector2(hitPoint.x, hitPoint.z);
	};

	const pinch = (clientX: number, clientY: number): boolean => {
		const point = boardPoint(clientX, clientY);
		if (!point) return false;
		// Grab radius scales with the camera distance, so a pulled-back view is
		// still easy to catch a band in.
		const grabRadius = 0.014 + camera.position.distanceTo(controls.target) * 0.012;
		let caught = false;
		for (const band of bands) {
			if (grabNearest(band, point, grabRadius)) caught = true;
		}
		dragging = caught;
		return caught;
	};

	const drag = (clientX: number, clientY: number): void => {
		if (!dragging) return;
		const point = boardPoint(clientX, clientY);
		if (!point) return;
		for (const band of bands) {
			if (band.grabbed >= 0) dragBandTo(band, point, 1 / 60);
		}
	};

	const release = (): void => {
		for (const band of bands) {
			if (band.grabbed >= 0) releaseBand(band);
		}
		dragging = false;
	};

	const onPointerDown = (event: PointerEvent) => {
		if (event.button !== 0) return;
		if (pinch(event.clientX, event.clientY)) {
			event.preventDefault();
			event.stopPropagation();
			controls.enabled = false;
			renderer.domElement.setPointerCapture(event.pointerId);
			renderer.domElement.style.cursor = 'grabbing';
		}
	};

	const onPointerMove = (event: PointerEvent) => {
		if (dragging) {
			drag(event.clientX, event.clientY);
			return;
		}
		// Hover feedback only: the cursor changes when a band is under it.
		const point = boardPoint(event.clientX, event.clientY);
		if (!point) return;
		const grabRadius = 0.014 + camera.position.distanceTo(controls.target) * 0.012;
		let over = false;
		for (const band of bands) {
			for (const station of band.path.stations) {
				if (station.span >= 0 && station.p.distanceTo(point) < grabRadius) {
					over = true;
					break;
				}
			}
			if (over) break;
		}
		const next = over ? 'grab' : '';
		if (renderer.domElement.style.cursor !== next) renderer.domElement.style.cursor = next;
	};

	const onPointerUp = (event: PointerEvent) => {
		if (!dragging) return;
		release();
		controls.enabled = true;
		if (renderer.domElement.hasPointerCapture(event.pointerId)) {
			renderer.domElement.releasePointerCapture(event.pointerId);
		}
		renderer.domElement.style.cursor = '';
	};

	renderer.domElement.addEventListener('pointerdown', onPointerDown);
	renderer.domElement.addEventListener('pointermove', onPointerMove);
	renderer.domElement.addEventListener('pointerup', onPointerUp);
	renderer.domElement.addEventListener('pointercancel', onPointerUp);

	// Smooth view transitions.
	let transition: {
		fromPos: THREE.Vector3;
		toPos: THREE.Vector3;
		fromTarget: THREE.Vector3;
		toTarget: THREE.Vector3;
		t: number;
	} | null = null;

	const cancelTransition = () => {
		transition = null;
	};
	controls.addEventListener('start', cancelTransition);

	const setView = (preset: RubberViewPreset) => {
		const dst = PRESETS[preset];
		transition = {
			fromPos: camera.position.clone(),
			toPos: dst.pos.clone(),
			fromTarget: controls.target.clone(),
			toTarget: dst.target.clone(),
			t: 0
		};
	};

	const onResize = () => {
		const w = host.clientWidth || window.innerWidth;
		const h = host.clientHeight || window.innerHeight;
		camera.aspect = w / h;
		camera.updateProjectionMatrix();
		renderer.setPixelRatio(drawingPixelRatio(w, h));
		renderer.setSize(w, h);
		cachedRect = rectOf();
	};
	window.addEventListener('resize', onResize);

	// A band left still for long enough is dead flat; this is the resting check
	// cheap enough to run every frame.
	const updateBands = (dt: number) => {
		for (let b = 0; b < bands.length; b++) {
			const band = bands[b];
			stepBand(band, dt);
			const geometry = bandGeometries[b];
			// The stretch tint only matters while a band is actually moving, so
			// the per-band caramels are re-applied from the definition each frame.
			for (let i = 0; i < band.path.stations.length; i++) {
				offsets[i].set(band.ox[i], band.oz[i]);
				thinning[i] = band.thinning[i];
			}
			updateBandGeometry(
				geometry,
				band.path,
				BAND_SECTION,
				offsets,
				thinning,
				band.oy,
				26
			);
			// Vertical lift is folded into the same buffer's Y (see `updateBands`);
			// the band's own mesh stays at the board surface.
		}
	};

	let raf = 0;
	let last = performance.now();

	const tick = (now: number) => {
		raf = requestAnimationFrame(tick);
		const dt = Math.min(0.05, (now - last) / 1000);
		last = now;

		if (transition) {
			transition.t = Math.min(1, transition.t + dt * 2.6);
			const ease = 1 - Math.pow(1 - transition.t, 3);
			camera.position.lerpVectors(transition.fromPos, transition.toPos, ease);
			controls.target.lerpVectors(transition.fromTarget, transition.toTarget, ease);
			if (transition.t >= 1) transition = null;
		}

		updateBands(dt);
		controls.update();
		renderer.render(scene, camera);
	};
	raf = requestAnimationFrame(tick);

	const pluckAll = () => {
		for (const band of bands) {
			const stations = band.path.stations;
			const mid = Math.floor(stations.length / 2);
			band.grabbed = mid;
			const anchor = stations[mid].p;
			const dir = new THREE.Vector2(0, 1).multiplyScalar(0.11);
			dragBandTo(band, anchor.clone().add(dir), 1 / 60);
			releaseBand(band);
		}
	};

	return {
		setView,
		reset: () => setView('angle'),
		pinch,
		drag,
		release,
		__debug: {
			camera,
			controls,
			scene,
			bands,
			pluckAll,
			peak: () => bands.reduce((m, band) => Math.max(m, band.peak), 0),
			pins
		},
		dispose: () => {
			cancelAnimationFrame(raf);
			window.removeEventListener('resize', onResize);
			renderer.domElement.removeEventListener('pointerdown', onPointerDown);
			renderer.domElement.removeEventListener('pointermove', onPointerMove);
			renderer.domElement.removeEventListener('pointerup', onPointerUp);
			renderer.domElement.removeEventListener('pointercancel', onPointerUp);
			controls.removeEventListener('start', cancelTransition);
			controls.dispose();
			for (const geometry of bandGeometries) geometry.dispose();
			for (const mesh of bandMeshes) (mesh.material as THREE.Material).dispose();
			pins.dispose();
			boardGeo.dispose();
			boardMat.dispose();
			groundGeo.dispose();
			groundMat.dispose();
			paper.dispose();
			contactGeo.dispose();
			contactMat.dispose();
			contactTex.dispose();
			env.dispose();
			renderer.dispose();
			renderer.domElement.remove();
		}
	};
}

const materials: THREE.Material[] = [];
