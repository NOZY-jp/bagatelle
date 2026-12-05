import * as THREE from 'three';
import { MarbleAudio } from './audio';
import { createMarble, type Marble, type MarbleSpec } from './marble';
import { MarblePhysics, type PinSpec } from './physics';
import {
	makeCausticTexture,
	makeGlassWearTextures,
	makePaperTexture,
	makeSoftDiscTexture,
	makeWoodTextures
} from './textures';

/**
 * A playable marble study for bagatelle, after the light and material language
 * of Nintendo's "世界のアソビ大全51": honey wood, warm cream paper, a calm fixed
 * studio light with one long shadow, and glass that carries its colour inside.
 *
 * The lighting is deliberately still: a key, a cool fill and a warm rim, set
 * once. Nothing follows the pointer but the balls themselves. The pointer grabs
 * a ball and throws it across the board, where Rapier rolls it into the pins and
 * the rim; a rap on the wood shoves whatever sits nearby.
 */

const TABLE_TOP = 0.12;
const TABLE_RADIUS = 2.35;
/** Inner face of the wooden rim — also the wall the balls bounce off. */
const BOARD_INNER = 2.19;
/**
 * Taller than the largest marble's radius: a vertical wall only blocks a ball
 * while its top edge is above the ball's centre, otherwise the ball simply
 * rolls over it.
 */
const WALL_HEIGHT = 0.5;
const DEG = Math.PI / 180;

/**
 * Cap the drawing buffer by area, not by device pixel ratio alone. A 1600x1000
 * window at DPR 2 is 6.4 MP of shaded fragments, and every one of them runs the
 * glass shader, the transmission fetch and the shadow lookup.
 *
 * The cap has to leave the buffer close to native, though: the browser upscales
 * the canvas to the CSS size, and an aggressive cap (2.5 MP at this window gave
 * DPR 1.25) makes the ribbon inside the glass and the fine wear look soft even
 * with the transmission buffer at full resolution. Six million pixels is 94% of
 * DPR 2 at 1600x1000, which is indistinguishable in practice and still bounds a
 * huge window. Never go below 1: below CSS resolution everything blurs.
 */
const MAX_DRAWING_PIXELS = 6_000_000;

function drawingPixelRatio(width: number, height: number): number {
	const area = Math.max(1, width * height);
	const capped = Math.sqrt(MAX_DRAWING_PIXELS / area);
	return Math.min(window.devicePixelRatio || 1, 2, Math.max(1, capped));
}

const PIN_HEIGHT = 0.6;
const PIN_ROWS = [
	{ radius: 1.78, angles: [205, 239, 273, 307, 341] },
	{ radius: 1.1, angles: [218, 252, 286, 320] }
];

const MARBLES: MarbleSpec[] = [
	{ radius: 0.454, x: 0.021, z: 0.294, ribbonA: '#e44f3b', ribbonB: '#f4b24a', attenuation: '#e86a4a', seed: 1.2 },
	{ radius: 0.367, x: -0.819, z: 0.052, ribbonA: '#2fa88f', ribbonB: '#cfe86a', attenuation: '#4fb79a', seed: 2.4 },
	{ radius: 0.4, x: 0.882, z: 0.126, ribbonA: '#3f7fd0', ribbonB: '#9fd7f2', attenuation: '#5b93d6', seed: 3.6 },
	{ radius: 0.324, x: -0.55, z: 1.05, ribbonA: '#efb43a', ribbonB: '#f7e6b2', attenuation: '#e9b23f', seed: 4.1 },
	{ radius: 0.335, x: 0.55, z: 1.0, ribbonA: '#9a5fc4', ribbonB: '#e78fc0', attenuation: '#a06fc6', seed: 5.3 },
	{ radius: 0.292, x: 1.628, z: -0.084, ribbonA: '#e06178', ribbonB: '#f7c2a0', attenuation: '#e2788a', seed: 6.2 },
	{ radius: 0.302, x: -1.575, z: -0.158, ribbonA: '#2f8fa6', ribbonB: '#a9e5d6', attenuation: '#3f9bb0', seed: 7.4 }
];

const PINS: PinSpec[] = PIN_ROWS.flatMap((row) =>
	row.angles.map((angle) => ({
		x: Math.cos(angle * DEG) * row.radius,
		z: Math.sin(angle * DEG) * row.radius,
		collisionRadius: 0.052,
		collisionHeight: PIN_HEIGHT - 0.1
	}))
);

const WALL_PROFILE: [number, number][] = [
	[BOARD_INNER, -0.03],
	[BOARD_INNER + 0.002, 0.16],
	[BOARD_INNER + 0.014, 0.34],
	[BOARD_INNER + 0.034, 0.44],
	[BOARD_INNER + 0.072, 0.487],
	[BOARD_INNER + 0.114, 0.5],
	[BOARD_INNER + 0.152, 0.482],
	[BOARD_INNER + 0.158, 0.36],
	[BOARD_INNER + 0.16, 0.06],
	[BOARD_INNER + 0.16, -0.03]
];

const PIN_PROFILE: [number, number][] = [
	[0, 0],
	[0.078, 0],
	[0.078, 0.018],
	[0.058, 0.052],
	[0.05, 0.12],
	[0.046, 0.38],
	[0.051, 0.44],
	[0.058, 0.465],
	[0.062, 0.5],
	[0.058, 0.535],
	[0.042, 0.56],
	[0.02, 0.573],
	[0, 0.576]
];

/**
 * A softbox studio rendered into a PMREM cubemap: two large soft panels, a cool
 * strip and a warm bounce. Unlike RoomEnvironment it has no hard little boxes,
 * so the glass gets long, soft highlights instead of rows of white dots.
 */
function createStudioEnvironment(renderer: THREE.WebGLRenderer): {
	texture: THREE.Texture;
	dispose: () => void;
} {
	const pmrem = new THREE.PMREMGenerator(renderer);
	const envScene = new THREE.Scene();
	const geometries: THREE.BufferGeometry[] = [];
	const materials: THREE.Material[] = [];

	const shellGeometry = new THREE.SphereGeometry(30, 48, 32);
	const shellMaterial = new THREE.MeshBasicMaterial({
		color: new THREE.Color(0.09, 0.075, 0.06),
		side: THREE.BackSide
	});
	geometries.push(shellGeometry);
	materials.push(shellMaterial);
	envScene.add(new THREE.Mesh(shellGeometry, shellMaterial));

	// Panels are ellipses, not rectangles. A rectangular softbox reflects in the
	// glass as a floating white square -- the one thing that breaks the illusion
	// of a solid ball -- while the same light as a round softbox reads as a
	// natural, glossy highlight.
	const glowSize = 128;
	const glowCanvas = document.createElement('canvas');
	glowCanvas.width = glowSize;
	glowCanvas.height = glowSize;
	const glowContext = glowCanvas.getContext('2d');
	if (!glowContext) throw new Error('Could not create the studio panel texture');
	const glow = glowContext.createRadialGradient(
		glowSize / 2,
		glowSize / 2,
		0,
		glowSize / 2,
		glowSize / 2,
		glowSize / 2
	);
	glow.addColorStop(0, 'rgba(255,255,255,1)');
	glow.addColorStop(0.55, 'rgba(255,255,255,0.72)');
	glow.addColorStop(0.85, 'rgba(255,255,255,0.18)');
	glow.addColorStop(1, 'rgba(255,255,255,0)');
	glowContext.fillStyle = glow;
	glowContext.fillRect(0, 0, glowSize, glowSize);
	const glowTexture = new THREE.CanvasTexture(glowCanvas);
	glowTexture.colorSpace = THREE.SRGBColorSpace;

	const panel = (
		width: number,
		height: number,
		position: [number, number, number],
		color: [number, number, number],
		soft = false
	): void => {
		const geometry = soft
			? new THREE.PlaneGeometry(width, height)
			: new THREE.CircleGeometry(0.5, 48);
		const material = new THREE.MeshBasicMaterial({
			color: new THREE.Color(color[0], color[1], color[2]),
			map: soft ? glowTexture : null,
			transparent: soft,
			depthWrite: false,
			side: THREE.DoubleSide
		});
		geometries.push(geometry);
		materials.push(material);
		const mesh = new THREE.Mesh(geometry, material);
		mesh.position.set(position[0], position[1], position[2]);
		if (!soft) mesh.scale.set(width, height, 1);
		mesh.lookAt(0, 2, 0);
		envScene.add(mesh);
	};

	// The one hard catchlight: a small round dot.
	const dotGeometry = new THREE.CircleGeometry(1.35, 32);
	const dotMaterial = new THREE.MeshBasicMaterial({
		color: new THREE.Color(15, 14, 12),
		side: THREE.DoubleSide
	});
	geometries.push(dotGeometry);
	materials.push(dotMaterial);
	const dot = new THREE.Mesh(dotGeometry, dotMaterial);
	dot.position.set(-5, 13, 16);
	dot.lookAt(0, 2, 0);
	envScene.add(dot);

	const secondDotGeometry = new THREE.CircleGeometry(0.8, 24);
	geometries.push(secondDotGeometry);
	materials.push(dotMaterial);
	const secondDot = new THREE.Mesh(secondDotGeometry, dotMaterial);
	secondDot.position.set(9, 15, 8);
	secondDot.lookAt(0, 2, 0);
	envScene.add(secondDot);

	// Key softbox above the front-left, a cool strip at the right, a warm rim
	// behind, and a cream bounce from below.
	panel(7.5, 5, [-11, 19, 15], [14, 12.8, 10.6]);
	panel(2.4, 9, [17, 10, 4], [3, 4, 5.8]);
	panel(11, 4.4, [3, 8, -19], [4.2, 3.3, 2.4]);
	panel(22, 22, [0, -12, 0], [0.46, 0.38, 0.27]);

	const target = pmrem.fromScene(envScene, 0.012);
	for (const geometry of geometries) geometry.dispose();
	for (const material of materials) material.dispose();
	glowTexture.dispose();
	pmrem.dispose();

	return {
		texture: target.texture,
		dispose: () => target.dispose()
	};
}

export interface MarbleSnapshot {
	x: number;
	y: number;
	z: number;
	vx: number;
	vy: number;
	vz: number;
	speed: number;
	spin: number;
}

export interface MarbleStudy {
	dispose: () => void;
	/** Put every ball back where it started, at rest. */
	reset: () => void;
	snapshot: () => MarbleSnapshot[];
	/** Silence (or restore) all of the study's sound. */
	setMuted: (muted: boolean) => void;
}

export async function createMarbleStudy(host: HTMLElement): Promise<MarbleStudy> {
	const width = host.clientWidth || window.innerWidth;
	const height = host.clientHeight || window.innerHeight;
	const pixelRatio = drawingPixelRatio(width, height);

	// Native MSAA on the default framebuffer: no composer, no resolve pass.
	const renderer = new THREE.WebGLRenderer({
		antialias: true,
		alpha: false,
		powerPreference: 'high-performance'
	});
	renderer.setPixelRatio(pixelRatio);
	// Full resolution for the transmission buffer. Three keeps four samples
	// whatever the scale, so a lower scale is the one lever that lightens it --
	// and it is also the one that visibly blurs the ribbon inside the glass
	// into milk. The clear ball is the whole point of the study, so the saving
	// comes from drawing fewer pixels (the area cap above), not from blurring
	// the refraction. Keep this at 1.0.
	renderer.transmissionResolutionScale = 1.0;
	renderer.setSize(width, height, false);
	renderer.setClearColor(0xefe6d8, 1);
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 0.92;
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFShadowMap;
	renderer.domElement.style.display = 'block';
	renderer.domElement.style.width = '100%';
	renderer.domElement.style.height = '100%';
	renderer.domElement.style.touchAction = 'none';
	host.appendChild(renderer.domElement);

	// Sound is created on the first gesture, not here: browsers suspend an
	// AudioContext started without one.
	const audio = new MarbleAudio();

	const scene = new THREE.Scene();
	scene.background = new THREE.Color(0xefe6d8);
	scene.fog = new THREE.Fog(0xefe6d8, 11, 30);

	const camera = new THREE.PerspectiveCamera(30, width / height, 0.1, 60);
	camera.position.set(0, 4.4, 7.8);
	camera.lookAt(0, 0.15, 0);
	camera.updateProjectionMatrix();

	// --- studio environment -------------------------------------------------
	const studio = createStudioEnvironment(renderer);
	const environment = studio.texture;
	scene.environment = environment;
	scene.environmentIntensity = 0.3;

	// --- lights -------------------------------------------------------------
	const keyLight = new THREE.DirectionalLight(0xfff4e6, 2.6);
	keyLight.castShadow = true;
	keyLight.shadow.mapSize.set(2048, 2048);
	keyLight.shadow.camera.left = -4.2;
	keyLight.shadow.camera.right = 4.2;
	keyLight.shadow.camera.top = 4.2;
	keyLight.shadow.camera.bottom = -4.2;
	keyLight.shadow.camera.near = 1;
	keyLight.shadow.camera.far = 22;
	keyLight.shadow.camera.updateProjectionMatrix();
	keyLight.shadow.bias = -0.0004;
	keyLight.shadow.normalBias = 0.025;
	keyLight.shadow.radius = 3.5;
	keyLight.shadow.intensity = 0.52;
	keyLight.target.position.set(0, 0.25, 0);
	scene.add(keyLight, keyLight.target);

	// A fixed three-point rig: warm key, cool fill from the right and a low
	// warm rim from behind, which is what draws the bright edge of the glass.
	const fillLight = new THREE.DirectionalLight(0xdbe7f4, 0.25);
	fillLight.target.position.copy(keyLight.target.position);
	scene.add(fillLight, fillLight.target);

	const rimLight = new THREE.DirectionalLight(0xffe3bf, 0.5);
	rimLight.target.position.copy(keyLight.target.position);
	scene.add(rimLight, rimLight.target);

	const ambient = new THREE.HemisphereLight(0xfff6ea, 0xc4a780, 0.2);
	scene.add(ambient);

	/** Put a directional light at a fixed azimuth/elevation around the table. */
	const placeLight = (
		light: THREE.DirectionalLight,
		azimuth: number,
		elevation: number,
		distance: number
	): void => {
		const az = azimuth * DEG;
		const el = elevation * DEG;
		light.position.set(
			Math.sin(az) * Math.cos(el) * distance,
			Math.sin(el) * distance,
			Math.cos(az) * Math.cos(el) * distance
		);
		light.position.add(light.target.position);
		light.updateMatrixWorld();
	};

	placeLight(keyLight, -26, 57, 9);
	placeLight(fillLight, 64, 27, 10);
	placeLight(rimLight, 168, 33, 10);

	// --- paper and wood -----------------------------------------------------
	const wood = makeWoodTextures();
	const paperTexture = makePaperTexture();
	const disposableTextures: THREE.Texture[] = [
		wood.map,
		wood.roughnessMap,
		wood.bumpMap,
		paperTexture
	];

	const paper = new THREE.Mesh(
		new THREE.PlaneGeometry(80, 80),
		new THREE.MeshStandardMaterial({
			map: paperTexture,
			color: 0xf1e7d8,
			roughness: 0.94,
			metalness: 0
		})
	);
	paper.rotation.x = -Math.PI / 2;
	paper.receiveShadow = true;
	scene.add(paper);

	const tableBaseMaterial = new THREE.MeshPhysicalMaterial({
		map: wood.map,
		roughnessMap: wood.roughnessMap,
		bumpMap: wood.bumpMap,
		bumpScale: 0.0008,
		color: 0xae8154,
		roughness: 0.52,
		metalness: 0,
		clearcoat: 0.18,
		clearcoatRoughness: 0.5,
		envMapIntensity: 0.8
	});
	const tableTopMaterial = new THREE.MeshPhysicalMaterial({
		map: wood.map,
		roughnessMap: wood.roughnessMap,
		bumpMap: wood.bumpMap,
		bumpScale: 0.0007,
		color: 0xe6c69a,
		roughness: 0.55,
		metalness: 0,
		clearcoat: 0.3,
		clearcoatRoughness: 0.45,
		envMapIntensity: 0.85
	});

	const tableBase = new THREE.Mesh(
		new THREE.CylinderGeometry(TABLE_RADIUS, TABLE_RADIUS * 1.012, 0.075, 128, 1),
		tableBaseMaterial
	);
	tableBase.position.y = 0.0375;
	tableBase.castShadow = true;
	tableBase.receiveShadow = true;
	scene.add(tableBase);

	const tableTopMesh = new THREE.Mesh(
		new THREE.CylinderGeometry(TABLE_RADIUS * 0.93, TABLE_RADIUS * 0.93, 0.045, 128, 1),
		tableTopMaterial
	);
	tableTopMesh.position.y = TABLE_TOP - 0.0225;
	tableTopMesh.castShadow = true;
	tableTopMesh.receiveShadow = true;
	scene.add(tableTopMesh);

	// The rim is a lathed walnut wall with a rolled top, so a ball that runs out
	// of the playing area meets wood rather than an invisible edge.
	const rimGeometry = new THREE.LatheGeometry(
		WALL_PROFILE.map(([radius, height]) => new THREE.Vector2(radius, TABLE_TOP + height)),
		160
	);
	const rimMaterial = new THREE.MeshPhysicalMaterial({
		map: wood.map,
		roughnessMap: wood.roughnessMap,
		bumpMap: wood.bumpMap,
		bumpScale: 0.0008,
		color: 0xb98357,
		roughness: 0.48,
		metalness: 0,
		clearcoat: 0.42,
		clearcoatRoughness: 0.34,
		envMapIntensity: 0.85,
		side: THREE.DoubleSide
	});
	const rim = new THREE.Mesh(rimGeometry, rimMaterial);
	rim.castShadow = true;
	rim.receiveShadow = true;
	scene.add(rim);

	// Dark seam where the playing surface meets the wall.
	const seam = new THREE.Mesh(
		new THREE.TorusGeometry(BOARD_INNER + 0.004, 0.011, 8, 160),
		new THREE.MeshPhysicalMaterial({
			color: 0x3d2718,
			roughness: 0.42,
			metalness: 0,
			clearcoat: 0.5,
			clearcoatRoughness: 0.35
		})
	);
	seam.rotation.x = -Math.PI / 2;
	seam.position.y = TABLE_TOP + 0.002;
	scene.add(seam);

	// A light-catching chamfer on the outer edge of the frame.
	const chamfer = new THREE.Mesh(
		new THREE.TorusGeometry(TABLE_RADIUS * 0.995, 0.012, 8, 128),
		new THREE.MeshPhysicalMaterial({
			color: 0x9a7048,
			roughness: 0.38,
			metalness: 0,
			clearcoat: 0.5,
			clearcoatRoughness: 0.3
		})
	);
	chamfer.rotation.x = -Math.PI / 2;
	chamfer.position.y = 0.072;
	scene.add(chamfer);

	// --- pins ---------------------------------------------------------------
	const pegMaterial = new THREE.MeshPhysicalMaterial({
		color: 0xa9803f,
		roughness: 0.3,
		metalness: 0.6,
		clearcoat: 0.35,
		clearcoatRoughness: 0.28,
		envMapIntensity: 1.15
	});
	const pinGeometry = new THREE.LatheGeometry(
		PIN_PROFILE.map(([radius, height]) => new THREE.Vector2(radius, height)),
		40
	);
	for (const pin of PINS) {
		const peg = new THREE.Mesh(pinGeometry, pegMaterial);
		peg.position.set(pin.x, TABLE_TOP, pin.z);
		peg.rotation.y = (pin.x + pin.z) * 4.7;
		peg.castShadow = true;
		peg.receiveShadow = true;
		scene.add(peg);
	}

	// --- marbles ------------------------------------------------------------
	// One wear map for every ball: the scratches are a fraction of a millimetre
	// wide, so a shared pattern never reads as repetition, and it keeps the
	// material, not seven copies of it, in memory.
	const wear = makeGlassWearTextures(2048);
	disposableTextures.push(
		wear.polishNormalMap,
		wear.scratchNormalMap,
		wear.clearcoatRoughnessMap,
		wear.scratchGlowMap
	);

	const marbles: Marble[] = MARBLES.map((spec) => {
		const marble = createMarble(spec, TABLE_TOP, wear);
		scene.add(marble.group);
		return marble;
	});

	// Rapier owns the motion; the meshes are read back from it every frame.
	const physics = await MarblePhysics.create({
		top: TABLE_TOP,
		innerRadius: BOARD_INNER,
		wallHeight: WALL_HEIGHT,
		marbles: MARBLES.map((spec) => ({ radius: spec.radius, x: spec.x, z: spec.z })),
		pins: PINS,
		onImpact: (impact) => {
			// Only glass on glass has a voice. The floor, rim and pegs are
			// deliberately silent, as is rolling; the board is read, not heard.
			if (impact.surface !== 'glass') return;
			const low = Math.min(impact.index, impact.otherIndex ?? impact.index);
			const high = Math.max(impact.index, impact.otherIndex ?? impact.index);
			audio.impact(impact.speed, impact.radius, `glass-${low}-${high}`);
		}
	});

	const syncMarbles = (): void => {
		const bodies = physics.bodies;
		for (let i = 0; i < marbles.length; i++) {
			const body = bodies[i].body;
			const position = body.translation();
			const rotation = body.rotation();
			marbles[i].group.position.set(position.x, position.y, position.z);
			marbles[i].group.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
			const caustic = caustics[i];
			const spread = Math.max(0.25, 1 - (position.y - TABLE_TOP - marbles[i].radius) * 1.6);
			caustic.position.set(
				position.x + CAUSTIC_X * marbles[i].radius * 0.8,
				TABLE_TOP + 0.002,
				position.z + CAUSTIC_Z * marbles[i].radius * 0.8
			);
			caustic.scale.setScalar(marbles[i].radius * 1.5 * (2 - spread));
			caustic.visible = spread > 0.3;
		}
	};

	const shadowTexture = makeSoftDiscTexture(256, 0.26);
	const causticTexture = makeCausticTexture(256);
	disposableTextures.push(shadowTexture, causticTexture);

	// Glass focuses the key light into a bright ring inside its shadow. The
	// board's shadow alone reads as plastic; the caustic is what says glass.
	const causticGeometry = new THREE.PlaneGeometry(1, 1);
	causticGeometry.rotateX(-Math.PI / 2);
	const causticMaterial = new THREE.MeshBasicMaterial({
		map: causticTexture,
		transparent: true,
		opacity: 0.3,
		blending: THREE.AdditiveBlending,
		depthWrite: false,
		toneMapped: false
	});
	const caustics = marbles.map((marble) => {
		const caustic = new THREE.Mesh(causticGeometry, causticMaterial);
		caustic.scale.setScalar(marble.radius * 1.5);
		scene.add(caustic);
		return caustic;
	});
	const CAUSTIC_X = 0.589;
	const CAUSTIC_Z = -0.808;

	// Soft ambient occlusion where the table meets the paper.
	const tableShadowGeometry = new THREE.PlaneGeometry(1, 1);
	tableShadowGeometry.rotateX(-Math.PI / 2);
	const tableShadowMaterial = new THREE.MeshBasicMaterial({
		map: shadowTexture,
		transparent: true,
		opacity: 0.42,
		depthWrite: false,
		toneMapped: false
	});
	const tableShadow = new THREE.Mesh(tableShadowGeometry, tableShadowMaterial);
	tableShadow.scale.set(7.4, 1, 7.4);
	tableShadow.position.y = 0.0015;
	scene.add(tableShadow);

	// --- pointer -> balls ---------------------------------------------------
	const canvas = renderer.domElement;
	const raycaster = new THREE.Raycaster();
	const ndc = new THREE.Vector2();
	const up = new THREE.Vector3(0, 1, 0);
	const tablePlane = new THREE.Plane();
	const planeHit = new THREE.Vector3();
	const pickSphere = new THREE.Sphere();
	const pickPoint = new THREE.Vector3();
	const dragOffset = new THREE.Vector2();
	const dragTarget = new THREE.Vector3();
	const dragSamples: { x: number; z: number; time: number }[] = [];
	let grabbed: number | null = null;

	// The canvas fills the viewport, so its rect only changes with the window.
	// Reading it on every pointermove forces a layout at the mouse's polling
	// rate; the cache turns that into a resize-time read.
	let canvasRect = canvas.getBoundingClientRect();

	/**
	 * Point the pick ray at the pointer, in the canvas' own coordinates.
	 */
	const aim = (event: PointerEvent): void => {
		ndc.set(
			((event.clientX - canvasRect.left) / canvasRect.width) * 2 - 1,
			-((event.clientY - canvasRect.top) / canvasRect.height) * 2 + 1
		);
		raycaster.setFromCamera(ndc, camera);
	};

	/** Assign the cursor only when it changes: a style write per move is a
	 * style recalculation per move. */
	let cursor = '';
	const setCursor = (next: string): void => {
		if (next === cursor) return;
		cursor = next;
		canvas.style.cursor = next;
	};

	/** Where the pick ray meets a horizontal plane at `y`. Shared vector. */
	const onPlane = (y: number): THREE.Vector3 | null => {
		tablePlane.setFromNormalAndCoplanarPoint(up, planeHit.set(0, y, 0));
		return raycaster.ray.intersectPlane(tablePlane, planeHit);
	};

	const pickMarble = (): number | null => {
		let best: number | null = null;
		let bestDepth = Infinity;
		for (let i = 0; i < marbles.length; i++) {
			pickSphere.set(marbles[i].group.position, marbles[i].radius);
			if (!raycaster.ray.intersectSphere(pickSphere, pickPoint)) continue;
			const depth = pickPoint.distanceTo(raycaster.ray.origin);
			if (depth < bestDepth) {
				bestDepth = depth;
				best = i;
			}
		}
		return best;
	};

	const onPointerDown = (event: PointerEvent): void => {
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		aim(event);
		const index = pickMarble();
		if (index !== null) {
			const marble = marbles[index];
			const hit = onPlane(marble.group.position.y);
			dragOffset.set(
				hit ? marble.group.position.x - hit.x : 0,
				hit ? marble.group.position.z - hit.z : 0
			);
			physics.beginDrag(index);
			grabbed = index;
			dragSamples.length = 0;
			setCursor('grabbing');
			event.preventDefault();
			return;
		}

		// Nothing under the finger: a rap on the wood shoves the nearby balls.
		const point = onPlane(TABLE_TOP);
		if (point) physics.nudge(point.x, point.z, 1.05, 3.6);
	};

	const onDragMove = (event: PointerEvent): void => {
		aim(event);
		if (grabbed === null) {
			setCursor(pickMarble() !== null ? 'grab' : 'default');
			return;
		}

		const marble = marbles[grabbed];
		const point = onPlane(marble.group.position.y);
		if (!point) return;

		const limit = BOARD_INNER - marble.radius - 0.005;
		let x = point.x + dragOffset.x;
		let z = point.z + dragOffset.y;
		const length = Math.hypot(x, z);
		if (length > limit) {
			x = (x / length) * limit;
			z = (z / length) * limit;
		}
		dragTarget.set(x, marble.group.position.y, z);
		physics.dragTo(x, z);

		dragSamples.push({ x, z, time: performance.now() });
		if (dragSamples.length > 8) dragSamples.shift();
	};

	/** The pointer's own speed over the last few frames, as a throw. */
	const throwVelocity = (): { x: number; z: number } => {
		const now = performance.now();
		const recent = dragSamples.filter((sample) => now - sample.time < 140);
		if (recent.length < 2) return { x: 0, z: 0 };
		const first = recent[0];
		const last = recent[recent.length - 1];
		const seconds = (last.time - first.time) / 1000;
		if (seconds < 1e-3) return { x: 0, z: 0 };
		return { x: (last.x - first.x) / seconds, z: (last.z - first.z) / seconds };
	};

	const onPointerUp = (event: PointerEvent): void => {
		if (grabbed === null) return;
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		physics.endDrag(throwVelocity());
		grabbed = null;
		dragSamples.length = 0;
		setCursor('grab');
	};

	const dropMarble = (): void => {
		if (grabbed === null) return;
		physics.cancelDrag();
		grabbed = null;
		dragSamples.length = 0;
		setCursor('default');
	};

	canvas.addEventListener('pointerdown', onPointerDown);
	window.addEventListener('pointermove', onDragMove, { passive: true });
	window.addEventListener('pointerup', onPointerUp);
	window.addEventListener('pointercancel', dropMarble);
	window.addEventListener('blur', dropMarble);

	// Browsers only allow an AudioContext to start inside a gesture. A capture
	// listener sees the very first press before the canvas handles it, and
	// resuming here also recovers the context after the tab has been asleep.
	const unlockAudio = (): void => audio.unlock();
	window.addEventListener('pointerdown', unlockAudio, { capture: true, passive: true });
	window.addEventListener('keydown', unlockAudio);

	// --- resize -------------------------------------------------------------
	const resize = (): void => {
		const nextWidth = host.clientWidth || window.innerWidth;
		const nextHeight = host.clientHeight || window.innerHeight;
		if (nextWidth === 0 || nextHeight === 0) return;
		camera.aspect = nextWidth / nextHeight;
		camera.updateProjectionMatrix();
		renderer.setPixelRatio(drawingPixelRatio(nextWidth, nextHeight));
		renderer.setSize(nextWidth, nextHeight, false);
		canvasRect = canvas.getBoundingClientRect();
	};
	const resizeObserver = new ResizeObserver(resize);
	resizeObserver.observe(host);

	// --- loop ---------------------------------------------------------------
	let frameHandle = 0;
	let disposed = false;
	let last = performance.now();

	const tick = (now: number): void => {
		if (disposed) return;
		frameHandle = requestAnimationFrame(tick);
		const delta = Math.min((now - last) / 1000, 0.05);
		last = now;

		physics.step(delta);
		syncMarbles();
		renderer.render(scene, camera);
	};

	frameHandle = requestAnimationFrame(tick);

	const reset = (): void => {
		if (grabbed !== null) {
			grabbed = null;
			dragSamples.length = 0;
			setCursor('default');
		}
		physics.reset();
		syncMarbles();
	};

	const snapshot = (): MarbleSnapshot[] =>
		physics.bodies.map((marble) => {
			const position = marble.body.translation();
			const velocity = marble.body.linvel();
			const spin = marble.body.angvel();
			return {
				x: position.x,
				y: position.y,
				z: position.z,
				vx: velocity.x,
				vy: velocity.y,
				vz: velocity.z,
				speed: Math.hypot(velocity.x, velocity.y, velocity.z),
				spin: Math.hypot(spin.x, spin.y, spin.z)
			};
		});

	// --- teardown -----------------------------------------------------------
	const dispose = (): void => {
		if (disposed) return;
		disposed = true;
		cancelAnimationFrame(frameHandle);
		canvas.removeEventListener('pointerdown', onPointerDown);
		window.removeEventListener('pointermove', onDragMove);
		window.removeEventListener('pointerup', onPointerUp);
		window.removeEventListener('pointercancel', dropMarble);
		window.removeEventListener('blur', dropMarble);
		window.removeEventListener('pointerdown', unlockAudio, { capture: true });
		window.removeEventListener('keydown', unlockAudio);
		resizeObserver.disconnect();
		physics.dispose();
		audio.dispose();

		const geometries = new Set<THREE.BufferGeometry>();
		const materials = new Set<THREE.Material>();
		scene.traverse((object) => {
			const mesh = object as THREE.Mesh;
			if (mesh.geometry) geometries.add(mesh.geometry);
			if (mesh.material) {
				if (Array.isArray(mesh.material)) {
					for (const material of mesh.material) materials.add(material);
				} else {
					materials.add(mesh.material);
				}
			}
		});
		for (const geometry of geometries) geometry.dispose();
		for (const material of materials) material.dispose();
		for (const texture of disposableTextures) texture.dispose();
		studio.dispose();
		renderer.dispose();
		renderer.domElement.remove();
	};

	(window as unknown as { __bagatelleDebug?: unknown }).__bagatelleDebug = { scene, camera, renderer };
	const setMuted = (muted: boolean): void => audio.setMuted(muted);
	return { dispose, reset, snapshot, setMuted };
}
