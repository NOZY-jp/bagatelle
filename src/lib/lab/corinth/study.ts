import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { MarbleAudio } from '../marble/audio';
import { makeCausticTexture, makePaperTexture } from '../marble/textures';
import { createCraftWoodMaterial } from '../wood/material';
import { CorinthAudio } from '../sound/audio';
import { buildStripGeometry, createBentWoodMaterial } from './bendwood';
import {
	ARCH,
	BOARD,
	LANE_X,
	LAUNCH_Z,
	MARBLE_RADIUS,
	PLUNGER,
	POCKET_DIVIDER,
	POCKET_FRONT,
	POCKET_HEIGHT,
	LANE_WALL,
	POCKETS,
	QUEUE_GAP,
	BUMPER_PLANS,
	pinLayout,
	stripPath
} from './layout';
import { createPinField } from './pins';
import { createBumperField, resolveBumpers, verifyBumpers, type BumperDefinition } from './bumpers';
import { makeStickerTexture } from './stickers';
import { MarbleKit, MARBLE_SKINS, type ClearMarble } from './glass';
import { createPlunger } from './plunger';
import { CorinthPhysics, type CorinthImpact } from './physics';

export interface CorinthHud {
	/** 0..1 while the plunger is being drawn back. */
	charge: number;
	charging: boolean;
	shots: number;
	score: number;
	live: number;
}

export interface CorinthDebug {
	scene: THREE.Scene;
	camera: THREE.PerspectiveCamera;
	/** Frame the bent wood arch from the outside, for a close look at the bend. */
	setArchView: () => void;
	setOverview: () => void;
	/** Frame a marble close up, for a photograph of the glass. */
	setMarbleView: (index?: number) => void;
	launch: (charge?: number) => number;
	/** Ring a bumper so its elastic motion can be photographed. */
	kickBumper: (index: number, strength?: number) => void;
	bumpers: () => Array<{ id: string; peak: number; points: Array<{ x: number; z: number }> }>;
	state: () => {
		marbles: Array<{ x: number; y: number; z: number; pocket: number | null; live: boolean }>;
		shots: number;
		score: number;
		charge: number;
		pull: number;
	};
}

export interface CorinthStudy {
	launch: () => void;
	setCharge: (charge: number) => void;
	setPull: (pull: number) => void;
	reset: () => void;
	setMuted: (muted: boolean) => void;
	__debug: CorinthDebug;
	dispose: () => void;
}

const MAX_DRAWING_PIXELS = 6_000_000;
/** Seconds to draw the plunger all the way back. */
const CHARGE_TIME = 1.2;

function drawingPixelRatio(width: number, height: number): number {
	const area = Math.max(1, width * height);
	const capped = Math.sqrt(MAX_DRAWING_PIXELS / area);
	return Math.min(window.devicePixelRatio || 1, 2, Math.max(1, capped));
}

/** The high-key studio the marble study settled on: no visible softboxes. */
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
		color: new THREE.Color(0.16, 0.145, 0.125),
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
	grad.addColorStop(0.55, 'rgba(255,255,255,0.7)');
	grad.addColorStop(0.85, 'rgba(255,255,255,0.16)');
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
		const geo = new THREE.CircleGeometry(1, 40);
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
		mesh.lookAt(0, 0.3, 0);
		envScene.add(mesh);
	};

	addPanel([-4.6, 10.0, 5.6], [9.0, 6.0], new THREE.Color(2.85, 2.7, 2.48));
	addPanel([9.0, 5.0, 2.6], [6.2, 4.2], new THREE.Color(1.35, 1.5, 1.75));
	addPanel([1.6, 4.6, -8.8], [8.0, 3.6], new THREE.Color(2.15, 1.86, 1.5));
	addPanel([0, -7.0, 0], [15, 15], new THREE.Color(0.82, 0.74, 0.63));
	// Small, hard catchlights: a clear marble's glitter is mostly these.
	addPanel([-2.6, 7.2, 5.0], [0.44, 0.44], new THREE.Color(9.6, 9.3, 8.9), false);
	addPanel([3.6, 6.0, 4.2], [0.26, 0.26], new THREE.Color(7.8, 8.0, 8.4), false);
	addPanel([-5.2, 4.4, -3.4], [0.18, 0.18], new THREE.Color(6.4, 6.8, 7.2), false);

	const rt = pmrem.fromScene(envScene, 0.04);
	glowTex.dispose();
	for (const g of geometries) g.dispose();
	for (const m of materials) m.dispose();
	pmrem.dispose();

	return { texture: rt.texture, dispose: () => rt.dispose() };
}

function makeBoardShadow(): THREE.CanvasTexture {
	const w = 512;
	const h = 512;
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Could not create board shadow');
	ctx.filter = 'blur(22px)';
	ctx.fillStyle = 'rgba(44, 29, 17, 0.2)';
	ctx.beginPath();
	ctx.roundRect(58, 40, w - 116, h - 80, 14);
	ctx.fill();
	ctx.filter = 'blur(8px)';
	ctx.fillStyle = 'rgba(36, 23, 13, 0.28)';
	ctx.beginPath();
	ctx.roundRect(70, 52, w - 140, h - 104, 9);
	ctx.fill();
	ctx.filter = 'none';
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

/** Corners of the finished cabinet, in world space, for framing the camera. */
function boardCorners(): THREE.Vector3[] {
	const halfX = BOARD.innerHalfX + BOARD.wallT;
	const back = BOARD.backZ - BOARD.wallT;
	const front = BOARD.frontZ + BOARD.wallT;
	const ys = [-0.02, BOARD.boardT + BOARD.wallH];
	const xzs: Array<[number, number]> = [
		[-halfX, back],
		[halfX, back],
		[-halfX, front],
		[halfX, front]
	];
	const tip = new THREE.Matrix4().makeRotationX(BOARD.slope);
	const out: THREE.Vector3[] = [];
	for (const y of ys) {
		for (const [x, z] of xzs) {
			out.push(new THREE.Vector3(x, y, z).applyMatrix4(tip));
		}
	}
	return out;
}

export async function createCorinthStudy(
	host: HTMLElement,
	onHud?: (hud: CorinthHud) => void
): Promise<CorinthStudy> {
	const width = host.clientWidth || window.innerWidth;
	const height = host.clientHeight || window.innerHeight;

	const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
	renderer.setPixelRatio(drawingPixelRatio(width, height));
	renderer.setSize(width, height);
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.06;
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFShadowMap;
	host.appendChild(renderer.domElement);

	const scene = new THREE.Scene();
	scene.background = new THREE.Color('#e5ded2');
	const env = createStudioEnvironment(renderer);
	scene.environment = env.texture;

	const camera = new THREE.PerspectiveCamera(30, width / height, 0.1, 80);

	// The cabinet is portrait, so the view is too: a high three-quarter looking
	// down the length of the board, with the lane on the right nearest the
	// viewer. The direction is fixed; the distance is fitted so the whole case
	// is inside the frame at any window shape.
	const VIEW_DIR = new THREE.Vector3(0.24, 0.94, 0.62).normalize();
	const VIEW_TARGET = new THREE.Vector3(0, 0.26, -0.42);
	const corners = boardCorners();

	const fitCamera = () => {
		let distance = 4;
		for (let i = 0; i < 40; i++) {
			camera.position.copy(VIEW_TARGET).addScaledVector(VIEW_DIR, distance);
			camera.lookAt(VIEW_TARGET);
			camera.updateMatrixWorld();
			camera.updateProjectionMatrix();
			let extent = 0;
			for (const c of corners) {
				const p = c.clone().project(camera);
				extent = Math.max(extent, Math.abs(p.x), Math.abs(p.y));
			}
			if (extent > 0.9) distance *= 1 + (extent - 0.9) * 1.4;
			else if (extent < 0.84) distance *= 0.985;
			else break;
		}
		camera.position.copy(VIEW_TARGET).addScaledVector(VIEW_DIR, distance);
		camera.lookAt(VIEW_TARGET);
		return distance;
	};
	const overviewDistance = fitCamera();

	const hemi = new THREE.HemisphereLight('#fffaf0', '#c6b9a6', 0.42);
	scene.add(hemi);

	const key = new THREE.DirectionalLight('#fff5e4', 2.1);
	key.position.set(-3.6, 7.4, 4.6);
	key.castShadow = true;
	key.shadow.mapSize.set(2048, 2048);
	key.shadow.camera.near = 1.6;
	key.shadow.camera.far = 26;
	const S = 5.4;
	key.shadow.camera.left = -S;
	key.shadow.camera.right = S;
	key.shadow.camera.top = S;
	key.shadow.camera.bottom = -S;
	key.shadow.bias = -0.0003;
	key.shadow.normalBias = 0.012;
	key.shadow.radius = 3.2;
	scene.add(key);
	// The shadow camera is aimed at the board, which sits tipped and off-origin.
	key.target.position.set(0, 0.2, 0);
	scene.add(key.target);

	const rim = new THREE.DirectionalLight('#ffe6c6', 0.5);
	rim.position.set(3.8, 3.2, -4.2);
	scene.add(rim);

	// Paper tabletop.
	const paperTex = makePaperTexture();
	paperTex.repeat.set(9, 9);
	paperTex.anisotropy = 4;
	const groundGeo = new THREE.PlaneGeometry(60, 60);
	const groundMat = new THREE.MeshStandardMaterial({
		color: '#eae3d7',
		map: paperTex,
		roughness: 0.94,
		metalness: 0
	});
	const ground = new THREE.Mesh(groundGeo, groundMat);
	ground.rotation.x = -Math.PI / 2;
	ground.position.y = -1.5;
	ground.receiveShadow = true;
	scene.add(ground);

	const shadowTex = makeBoardShadow();
	const shadowGeo = new THREE.PlaneGeometry(5.6, 7.4);
	const shadowMat = new THREE.MeshBasicMaterial({
		map: shadowTex,
		transparent: true,
		depthWrite: false,
		opacity: 0.9
	});
	const shadow = new THREE.Mesh(shadowGeo, shadowMat);
	shadow.rotation.x = -Math.PI / 2;
	shadow.position.set(0.06, -1.498, 0.05);
	scene.add(shadow);

	// ---- the board itself, tipped about x so the front edge drops ---------
	const board = new THREE.Group();
	board.name = 'corinth-board';
	board.rotation.x = BOARD.slope;
	scene.add(board);

	const disposables: Array<{ dispose: () => void }> = [];
	const OUTER_HALF_X = BOARD.innerHalfX + BOARD.wallT;
	const OUTER_BACK = BOARD.backZ - BOARD.wallT;
	const OUTER_FRONT = BOARD.frontZ + BOARD.wallT;
	const OUTER_HALF_Z = (OUTER_FRONT - OUTER_BACK) * 0.5;
	const OUTER_CZ = (OUTER_FRONT + OUTER_BACK) * 0.5;

	const addWood = (
		w: number,
		h: number,
		d: number,
		pos: [number, number, number],
		rotY: number,
		offset: [number, number, number],
		knot: boolean
	) => {
		const geo = new RoundedBoxGeometry(w, h, d, 4, BOARD.chamfer);
		const mat = createCraftWoodMaterial({
			offset: new THREE.Vector3(offset[0], offset[1], offset[2]),
			knot
		});
		disposables.push(geo, mat);
		const mesh = new THREE.Mesh(geo, mat);
		mesh.position.set(pos[0], pos[1], pos[2]);
		mesh.rotation.y = rotY;
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		board.add(mesh);
		return mesh;
	};

	// Bottom board: the hagiita panel everything is pinned to.
	addWood(
		OUTER_HALF_X * 2,
		BOARD.boardT,
		OUTER_HALF_Z * 2,
		[0, BOARD.boardT / 2, OUTER_CZ],
		0,
		[0.2, 0.0, -0.1],
		true
	);

	// Frame: two long rails, two short ones tucked between them.
	const wallY = BOARD.boardT + BOARD.wallH / 2 - 0.002;
	addWood(
		OUTER_HALF_X * 2,
		BOARD.wallH,
		BOARD.wallT,
		[0, wallY, BOARD.backZ - BOARD.wallT / 2],
		0,
		[1.3, 0.3, 0.8],
		false
	);
	addWood(
		OUTER_HALF_X * 2,
		BOARD.wallH,
		BOARD.wallT,
		[0, wallY, BOARD.frontZ + BOARD.wallT / 2],
		0,
		[-1.6, -0.2, 1.4],
		false
	);
	const sideLen = BOARD.frontZ - BOARD.backZ + 0.004;
	addWood(
		sideLen,
		BOARD.wallH,
		BOARD.wallT,
		[-BOARD.innerHalfX - BOARD.wallT / 2, wallY, (BOARD.frontZ + BOARD.backZ) * 0.5],
		Math.PI / 2,
		[0.8, 0.4, -1.2],
		false
	);
	addWood(
		sideLen,
		BOARD.wallH,
		BOARD.wallT,
		[BOARD.innerHalfX + BOARD.wallT / 2, wallY, (BOARD.frontZ + BOARD.backZ) * 0.5],
		Math.PI / 2,
		[-0.7, -0.3, 1.7],
		false
	);

	// The bent strip: the whole point of the board.
	const path = stripPath();
	const strip = buildStripGeometry(path, { height: ARCH.height, thickness: ARCH.thickness });
	const stripMat = createBentWoodMaterial({ seed: 2.4, tone: 1.0, strip: true });
	disposables.push(strip.geometry, stripMat);
	const stripMesh = new THREE.Mesh(strip.geometry, stripMat);
	stripMesh.name = 'bent-arch';
	stripMesh.position.y = BOARD.boardT;
	stripMesh.castShadow = true;
	stripMesh.receiveShadow = true;
	board.add(stripMesh);

	// The lane partition: a straight offcut of the same pale stock, screwed down
	// between the lane and the pins. It stops short of the arch on purpose, so
	// the lane is open at the top and the shot leaves over its end.
	{
		const len = LANE_WALL.z0 - LANE_WALL.z1;
		const geo = new RoundedBoxGeometry(
			LANE_WALL.thickness,
			LANE_WALL.height,
			len,
			4,
			BOARD.chamfer
		);
		const mat = createBentWoodMaterial({ seed: 5.3, tone: 1.0 });
		disposables.push(geo, mat);
		const mesh = new THREE.Mesh(geo, mat);
		mesh.position.set(
			LANE_WALL.x + LANE_WALL.thickness / 2,
			BOARD.boardT + LANE_WALL.height / 2,
			(LANE_WALL.z0 + LANE_WALL.z1) / 2
		);
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		board.add(mesh);
	}

	// Pocket dividers, also bent-wood stock.
	{
		const len = BOARD.frontZ - POCKET_FRONT;
		for (const x of POCKETS.map((p) => p.x + p.width * 0.5).slice(0, -1)) {
			const geo = new RoundedBoxGeometry(POCKET_DIVIDER, POCKET_HEIGHT, len, 3, 0.008);
			const mat = createBentWoodMaterial({
				seed: 3.1 + x * 2.2,
				tone: 0.99 + (x + 2) * 0.01
			});
			disposables.push(geo, mat);
			const mesh = new THREE.Mesh(geo, mat);
			mesh.position.set(x, BOARD.boardT + POCKET_HEIGHT / 2, (BOARD.frontZ + POCKET_FRONT) / 2);
			mesh.castShadow = true;
			mesh.receiveShadow = true;
			board.add(mesh);
		}
	}

	// Paper stickers, one per pocket, lying on the board in front of the divider.
	{
		const stickerGeo = new THREE.PlaneGeometry(1, 1);
		disposables.push(stickerGeo);
		for (const pocket of POCKETS) {
			const tex = makeStickerTexture(pocket.label, pocket.color, 256);
			disposables.push(tex);
			const mat = new THREE.MeshStandardMaterial({
				map: tex,
				transparent: true,
				roughness: 0.86,
				metalness: 0,
				polygonOffset: true,
				polygonOffsetFactor: -1,
				polygonOffsetUnits: -1,
				depthWrite: false
			});
			disposables.push(mat);
			const mesh = new THREE.Mesh(stickerGeo, mat);
			const size = 0.19;
			mesh.scale.set(size, size, size);
			mesh.rotation.x = -Math.PI / 2;
			mesh.rotation.z = (pocket.label % 5) * 0.06 - 0.12;
			mesh.position.set(pocket.x, BOARD.boardT + 0.0026, POCKET_FRONT + 0.2);
			mesh.renderOrder = 1;
			board.add(mesh);
		}
	}

	// Brass pins, one merged mesh.
	const pinField = createPinField(pinLayout());
	disposables.push(pinField);
	pinField.mesh.position.y = BOARD.boardT;
	board.add(pinField.mesh);

	// Rubber bumpers, hung on pins drawn from the same field.
	const bumperDefinitions: BumperDefinition[] = resolveBumpers(
		pinField.pins.map((p) => ({ x: p.x, z: p.z }))
	);
	// Every band is declared in `layout.ts` and every one of its pins is in the
	// field, so this must be all six. A band that failed to resolve means the
	// plan and the lattice drifted apart.
	const missingBands = BUMPER_PLANS.filter(
		(plan) => !bumperDefinitions.some((definition) => definition.id === plan.id)
	);
	if (missingBands.length) {
		console.warn('[corinth] bumper plan did not resolve:', missingBands.map((p) => p.id));
	}
	// The guarantee the board depends on: no pin under any band, and no band in
	// the central chute. Checked on the taut path the band is actually drawn
	// from, every load, so a retuned lattice cannot ship a pierced band.
	const bumperViolations = verifyBumpers(
		bumperDefinitions,
		pinField.pins.map((p) => ({ x: p.x, z: p.z }))
	);
	if (bumperViolations.length) {
		console.warn('[corinth] bumper clearance violations:', bumperViolations);
	}
	const bumpers = createBumperField(
		bumperDefinitions,
		key.position.clone().sub(key.target.position).normalize()
	);
	bumpers.group.position.y = BOARD.boardT;
	board.add(bumpers.group);

	// The plunger, at the foot of the lane.
	const plunger = createPlunger();
	plunger.group.position.set(LANE_X, BOARD.boardT + MARBLE_RADIUS, 0);
	board.add(plunger.group);

	// Marbles, with their caustics.
	const causticTex = makeCausticTexture();
	const kit = new MarbleKit();
	const caustics: THREE.Mesh[] = [];
	const causticDir = new THREE.Vector3().copy(key.position).normalize();
	const causticGroup = new THREE.Group();
	causticGroup.position.y = BOARD.boardT + 0.0022;
	board.add(causticGroup);

	const physics = await CorinthPhysics.create({
		onImpact: (impact) => onImpact(impact),
		bumpers: bumperDefinitions
	});

	// One glass ball per pool slot, each wearing a fixed skin so the palette
	// cycles visibly as shots are fired.
	const marbles: ClearMarble[] = physics.bodies.map((body) => {
		const m = kit.create(body.skin % MARBLE_SKINS.length);
		board.add(m.group);
		return m;
	});

	/**
	 * A marble that finishes on the board is cleared rather than piling up, and
	 * the clear has to read as the board tidying itself instead of the ball
	 * vanishing: it shrinks away where it stopped. The position is frozen at the
	 * moment it retires (the body has already been parked off the board).
	 */
	const fades = physics.bodies.map(() => ({ left: 0, wasLive: false }));
	const FADE_TIME = 0.42;

	const causticGeometry = new THREE.PlaneGeometry(MARBLE_RADIUS * 2.8, MARBLE_RADIUS * 2.8);
	disposables.push(causticGeometry);
	physics.bodies.forEach((body) => {
		const spec = MARBLE_SKINS[body.skin % MARBLE_SKINS.length];
		const cMat = new THREE.MeshBasicMaterial({
			map: causticTex,
			color: new THREE.Color(spec.attenuation).lerp(new THREE.Color('#fff4dc'), 0.35),
			transparent: true,
			opacity: 0.22,
			depthWrite: false,
			blending: THREE.AdditiveBlending
		});
		disposables.push(cMat);
		const cMesh = new THREE.Mesh(causticGeometry, cMat);
		cMesh.rotation.x = -Math.PI / 2;
		causticGroup.add(cMesh);
		caustics.push(cMesh);
	});

	// Sound: the marble clack, the brass pin and the wood, exactly as
	// `/lab/tray` uses them. The bent strip and the rubber bands borrow the wood
	// voice — a band is rubber over wood, so a wood tick with the band's own
	// ring in front of it is right.
	const marbleAudio = new MarbleAudio();
	const boardAudio = new CorinthAudio({ volume: 0.8 });

	function onImpact(impact: CorinthImpact): void {
		switch (impact.surface) {
			case 'glass':
				marbleAudio.impact(impact.speed, MARBLE_RADIUS, `g:${impact.index}-${impact.otherIndex ?? 0}`);
				break;
			case 'pin':
				boardAudio.hit(
					'nail',
					impact.speed,
					`n:${impact.index}:${impact.x.toFixed(2)}:${impact.z.toFixed(2)}`,
					MARBLE_RADIUS
				);
				break;
			case 'rubber': {
				boardAudio.hit(
					'wood',
					impact.speed * 1.15,
					`r:${impact.index}:${impact.otherIndex ?? 0}:${impact.x.toFixed(2)}`,
					MARBLE_RADIUS
				);
				// Push the band the way the marble came from, so it bulges away
				// from the impact instead of in a decorative direction.
				const body = physics.bodies[impact.index]?.body;
				const velocity = body?.linvel() ?? { x: 0, y: 0, z: 0 };
				const away = new THREE.Vector2(velocity.x, velocity.z);
				if (away.lengthSq() < 1e-4) away.set(0, 1);
				away.normalize().negate();
				bumpers.kick(impact.x, impact.z, Math.min(1, impact.speed / 5), away);
				break;
			}
			case 'wood':
			case 'strip':
				boardAudio.hit(
					'wood',
					impact.speed,
					`w:${impact.surface}:${impact.index}:${impact.z.toFixed(2)}`,
					MARBLE_RADIUS
				);
				break;
		}
	}

	let charge = 0;
	let charging = false;
	let chargeAt = 0;

	const pushHud = (() => {
		let last = { charge: -1, charging: false, shots: -1, score: -1, live: -1 };
		return (hud: CorinthHud) => {
			if (!onHud) return;
			if (
				Math.abs(hud.charge - last.charge) < 0.01 &&
				hud.charging === last.charging &&
				hud.shots === last.shots &&
				hud.score === last.score &&
				hud.live === last.live
			) {
				return;
			}
			last = { ...hud };
			onHud(hud);
		};
	})();

	const fire = (): void => {
		marbleAudio.unlock();
		boardAudio.unlock();
		physics.setPull(0);
		physics.launch(charge);
		charge = 0;
	};

	const beginCharge = (): void => {
		marbleAudio.unlock();
		boardAudio.unlock();
		charging = true;
		chargeAt = performance.now();
		charge = 0;
	};
	const endCharge = (fire_: boolean): void => {
		if (!charging) return;
		charging = false;
		if (fire_) fire();
		else {
			charge = 0;
			physics.setPull(0);
		}
	};

	const onPointerDown = (e: PointerEvent) => {
		if (e.button !== 0) return;
		e.preventDefault();
		renderer.domElement.setPointerCapture?.(e.pointerId);
		beginCharge();
	};
	const onPointerUp = (e: PointerEvent) => {
		if (e.button !== 0) return;
		endCharge(e.type === 'pointerup');
	};
	const onPointerCancel = () => endCharge(false);

	renderer.domElement.addEventListener('pointerdown', onPointerDown);
	renderer.domElement.addEventListener('pointerup', onPointerUp);
	renderer.domElement.addEventListener('pointercancel', onPointerCancel);

	const onKeyDown = (e: KeyboardEvent) => {
		if (e.metaKey || e.ctrlKey || e.altKey) return;
		if (e.code === 'Space') {
			e.preventDefault();
			if (!e.repeat && !charging) beginCharge();
		} else if (e.key === 'r' || e.key === 'R') {
			e.preventDefault();
			physics.reset();
			bumpers.rest();
			charge = 0;
			charging = false;
			plunger.setPull(0);
		}
	};
	const onKeyUp = (e: KeyboardEvent) => {
		if (e.code !== 'Space') return;
		e.preventDefault();
		endCharge(true);
	};
	window.addEventListener('keydown', onKeyDown);
	window.addEventListener('keyup', onKeyUp);

	const onResize = () => {
		const w = host.clientWidth || window.innerWidth;
		const h = host.clientHeight || window.innerHeight;
		camera.aspect = w / h;
		camera.updateProjectionMatrix();
		renderer.setPixelRatio(drawingPixelRatio(w, h));
		renderer.setSize(w, h);
		// Keep the whole case in frame on any window shape.
		fitCamera();
	};
	window.addEventListener('resize', onResize);

	let raf = 0;
	let last = performance.now();

	const tick = (now: number) => {
		raf = requestAnimationFrame(tick);
		const dt = Math.min(0.05, (now - last) / 1000);
		last = now;

		if (charging) {
			// The plunger is a spring under your hand: the pull grows steadily
			// while held and stops at full draw, so releasing at any moment gives
			// a shot between the extremes.
			charge = Math.min(1, (now - chargeAt) / (CHARGE_TIME * 1000));
			physics.setPull(charge);
			plunger.setPull(charge);
		} else {
			plunger.setPull(0);
		}

		physics.step(dt);
		bumpers.update(dt);

		const bodies = physics.bodies;
		for (let i = 0; i < marbles.length; i++) {
			const body = bodies[i];
			const m = marbles[i];
			const fade = fades[i];
			if (!body.live) {
				// The body is already parked off the board, so the ball keeps the
				// position it was drawn at last frame and shrinks there.
				if (fade.wasLive) {
					fade.wasLive = false;
					fade.left = FADE_TIME;
				}
				if (fade.left > 0) {
					fade.left = Math.max(0, fade.left - dt);
					const k = fade.left / FADE_TIME;
					m.group.scale.setScalar(0.002 + k * k * 0.998);
					caustics[i].visible = false;
					if (fade.left === 0) m.group.visible = false;
				} else {
					m.group.visible = false;
					caustics[i].visible = false;
				}
				continue;
			}
			if (!fade.wasLive) {
				fade.wasLive = true;
				fade.left = 0;
			}
			const p = body.body.translation();
			const q = body.body.rotation();
			m.group.visible = true;
			m.group.scale.setScalar(1);
			m.group.position.set(p.x, p.y, p.z);
			m.group.quaternion.set(q.x, q.y, q.z, q.w);
			caustics[i].position.set(
				p.x - causticDir.x * MARBLE_RADIUS * 0.45,
				0.001,
				p.z - causticDir.z * MARBLE_RADIUS * 0.45
			);
			caustics[i].visible = p.y < BOARD.boardT + MARBLE_RADIUS * 1.6;
		}

		const stats = physics.stats;
		pushHud({ charge, charging, shots: stats.shots, score: stats.score, live: stats.live });

		renderer.render(scene, camera);
	};
	raf = requestAnimationFrame(tick);
	pushHud({ charge: 0, charging: false, shots: 0, score: 0, live: 0 });

	const setCharge = (value: number) => {
		charge = Math.min(1, Math.max(0, value));
		physics.setPull(charge);
		plunger.setPull(charge);
	};

	return {
		launch: () => {
			marbleAudio.unlock();
			boardAudio.unlock();
			// A fired debug shot uses whatever charge is set, and the pull resets.
			physics.setPull(0);
			physics.launch(charge);
			charge = 0;
		},
		setCharge,
		setPull: (pull: number) => {
			charge = pull;
			physics.setPull(pull);
			plunger.setPull(pull);
		},
		reset: () => {
			marbleAudio.unlock();
			boardAudio.unlock();
			physics.reset();
			bumpers.rest();
			charge = 0;
			charging = false;
			plunger.setPull(0);
		},
		setMuted: (muted: boolean) => {
			boardAudio.setMuted(muted);
			marbleAudio.setMuted(muted);
		},
		__debug: {
			scene,
			camera,
			setArchView: () => {
				// From above and outside, sighting along the bend so the grain has
				// to run round the curve to look right.
				const target = new THREE.Vector3(0.1, 0.5, ARCH.cz - 0.3);
				camera.position.set(target.x + 2.6, target.y + 2.2, target.z + 3.0);
				camera.lookAt(target);
			},
			setOverview: () => {
				camera.position.copy(VIEW_TARGET).addScaledVector(VIEW_DIR, overviewDistance);
				camera.lookAt(VIEW_TARGET);
				camera.updateProjectionMatrix();
			},
			setMarbleView: (index?: number) => {
				const live = physics.bodies.find((b) => b.live);
				const body = index === undefined ? live : physics.bodies[index];
				if (!body) return;
				const p = body.body.translation();
				const target = new THREE.Vector3(p.x, p.y, p.z);
				const tip = new THREE.Matrix4().makeRotationX(BOARD.slope);
				target.applyMatrix4(tip);
				camera.fov = 20;
				camera.position.set(target.x - 0.42, target.y + 0.34, target.z + 0.62);
				camera.lookAt(target);
				camera.updateProjectionMatrix();
			},
			launch: (c = charge) => {
				marbleAudio.unlock();
				boardAudio.unlock();
				physics.setPull(0);
				charge = 0;
				return physics.launch(c);
			},
			/** Ring a bumper, for a screenshot of the elastic motion. */
			kickBumper: (index: number, strength = 0.9) => {
				const bumper = bumpers.bumpers[index];
				if (!bumper) return;
				// The longest span is the one a marble is most likely to land on,
				// so that is the one the lab shot rings.
				let p0 = bumper.definition.points[0];
				let p1 = bumper.definition.points[1 % bumper.definition.points.length];
				let bestLength = -1;
				for (let i = 0; i < bumper.definition.points.length; i++) {
					const a = bumper.definition.points[i];
					const b = bumper.definition.points[(i + 1) % bumper.definition.points.length];
					const len = Math.hypot(b.x - a.x, b.z - a.z);
					if (len > bestLength) {
						bestLength = len;
						p0 = a;
						p1 = b;
					}
				}
				const midX = (p0.x + p1.x) * 0.5;
				const midZ = (p0.z + p1.z) * 0.5;
				const dx = midX - ARCH.cx;
				const dz = midZ - ARCH.cz;
				const len = Math.hypot(dx, dz) || 1;
				bumpers.kick(midX, midZ, strength, new THREE.Vector2(dx / len, dz / len));
			},
			bumpers: () =>
				bumpers.bumpers.map((b) => ({
					id: b.definition.id,
					peak: b.band.peak,
					points: b.definition.points
				})),
			state: () => ({
				marbles: physics.bodies.map((b) => {
					const p = b.body.translation();
					return { x: p.x, y: p.y, z: p.z, pocket: b.pocket, live: b.live };
				}),
				shots: physics.stats.shots,
				score: physics.stats.score,
				charge,
				pull: physics.plunger.pull
			})
		},
		dispose: () => {
			cancelAnimationFrame(raf);
			window.removeEventListener('resize', onResize);
			window.removeEventListener('keydown', onKeyDown);
			window.removeEventListener('keyup', onKeyUp);
			renderer.domElement.removeEventListener('pointerdown', onPointerDown);
			renderer.domElement.removeEventListener('pointerup', onPointerUp);
			renderer.domElement.removeEventListener('pointercancel', onPointerCancel);
			physics.dispose();
			marbleAudio.dispose();
			boardAudio.dispose();
			bumpers.dispose();
			plunger.dispose();
			kit.dispose();
			for (const d of disposables) d.dispose();
			causticTex.dispose();
			groundGeo.dispose();
			groundMat.dispose();
			paperTex.dispose();
			shadowGeo.dispose();
			shadowMat.dispose();
			shadowTex.dispose();
			env.dispose();
			renderer.dispose();
			renderer.domElement.remove();
		}
	};
}
