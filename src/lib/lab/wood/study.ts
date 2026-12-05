import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { makePaperTexture } from '../marble/textures';
import { createCraftWoodMaterial } from './material';
import { createNailSet, type NailSet } from './nails';

export type WoodViewPreset = 'angle' | 'endgrain' | 'top' | 'nails';

export interface WoodStudy {
	setView: (preset: WoodViewPreset) => void;
	reset: () => void;
	dispose: () => void;
	/** Read-only handles for automated verification shots. */
	__debug: {
		camera: THREE.PerspectiveCamera;
		controls: OrbitControls;
		scene: THREE.Scene;
		setNailMacro: (index: number) => void;
	};
}

const MAX_DRAWING_PIXELS = 6_000_000;

function drawingPixelRatio(width: number, height: number): number {
	const area = Math.max(1, width * height);
	const capped = Math.sqrt(MAX_DRAWING_PIXELS / area);
	return Math.min(window.devicePixelRatio || 1, 2, Math.max(1, capped));
}

function createStudioEnvironment(renderer: THREE.WebGLRenderer): {
	texture: THREE.Texture;
	dispose: () => void;
} {
	const pmrem = new THREE.PMREMGenerator(renderer);
	const envScene = new THREE.Scene();
	const geometries: THREE.BufferGeometry[] = [];
	const materials: THREE.Material[] = [];

	const shellGeo = new THREE.SphereGeometry(28, 40, 28);
	const shellMat = new THREE.MeshBasicMaterial({
		color: new THREE.Color(0.22, 0.20, 0.175),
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
	grad.addColorStop(0.85, 'rgba(255,255,255,0.16)');
	grad.addColorStop(1, 'rgba(255,255,255,0)');
	ctx.fillStyle = grad;
	ctx.fillRect(0, 0, glowSize, glowSize);
	const glowTex = new THREE.CanvasTexture(glowCanvas);
	glowTex.colorSpace = THREE.SRGBColorSpace;

	const addPanel = (
		pos: [number, number, number],
		scale: [number, number],
		color: THREE.Color
	) => {
		const geo = new THREE.CircleGeometry(1, 48);
		const mat = new THREE.MeshBasicMaterial({
			color,
			alphaMap: glowTex,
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

	// Soft warm overhead key softbox
	addPanel([-4.5, 9.5, 5.5], [10, 7], new THREE.Color(2.6, 2.48, 2.3));
	// Gentle cool side fill
	addPanel([9.0, 4.5, 2.5], [7, 5], new THREE.Color(1.45, 1.55, 1.72));
	// Warm rear rim to catch the sanded chamfered arris
	addPanel([1.5, 5.0, -8.5], [9, 4.5], new THREE.Color(1.9, 1.68, 1.38));
	// Warm cream tabletop bounce from below
	addPanel([0, -7.0, 0], [16, 16], new THREE.Color(0.95, 0.88, 0.78));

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

/** Soft rectangular contact-AO shadow directly beneath the resting wood block. */
function makeContactShadowTexture(): THREE.CanvasTexture {
	const w = 512;
	const h = 256;
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Could not create contact shadow texture');

	ctx.clearRect(0, 0, w, h);
	// Soft outer penumbra + tighter inner contact line
	const drawRoundedRect = (
		x: number,
		y: number,
		rw: number,
		rh: number,
		r: number
	) => {
		ctx.beginPath();
		ctx.roundRect(x, y, rw, rh, r);
		ctx.closePath();
	};

	ctx.filter = 'blur(18px)';
	ctx.fillStyle = 'rgba(42, 28, 16, 0.24)';
	drawRoundedRect(54, 46, w - 108, h - 92, 18);
	ctx.fill();

	ctx.filter = 'blur(6px)';
	ctx.fillStyle = 'rgba(34, 22, 12, 0.34)';
	drawRoundedRect(64, 54, w - 128, h - 108, 10);
	ctx.fill();

	ctx.filter = 'none';
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

const BLOCK_W = 2.04; // length along grain (X)
const BLOCK_H = 0.42; // thickness (Y)
const BLOCK_D = 0.96; // width (Z)
const CHAMFER = 0.016; // lightly sanded #240 edge

const PRESETS: Record<WoodViewPreset, { pos: THREE.Vector3; target: THREE.Vector3 }> = {
	angle: {
		pos: new THREE.Vector3(2.35, 1.55, 2.25),
		target: new THREE.Vector3(0, 0.16, 0)
	},
	endgrain: {
		pos: new THREE.Vector3(2.25, 0.62, 0.82),
		target: new THREE.Vector3(0.45, 0.19, 0.02)
	},
	top: {
		pos: new THREE.Vector3(0.05, 3.2, 0.85),
		target: new THREE.Vector3(0, 0.14, 0)
	},
	// Standing pins: low and close enough to read the shaft, the root and the
	// long shadow, with the whole pin in frame.
	nails: {
		pos: new THREE.Vector3(0.42, 1.16, 1.34),
		target: new THREE.Vector3(-0.06, 0.5, 0.1)
	}
};

export function createWoodStudy(host: HTMLElement): WoodStudy {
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
	renderer.toneMappingExposure = 1.06;
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFShadowMap;
	host.appendChild(renderer.domElement);

	const scene = new THREE.Scene();
	scene.background = new THREE.Color('#e6dfd3');

	const env = createStudioEnvironment(renderer);
	scene.environment = env.texture;

	const camera = new THREE.PerspectiveCamera(32, width / height, 0.05, 40);
	camera.position.copy(PRESETS.angle.pos);

	const controls = new OrbitControls(camera, renderer.domElement);
	controls.target.copy(PRESETS.angle.target);
	controls.enableDamping = true;
	controls.dampingFactor = 0.07;
	controls.enablePan = false;
	controls.minDistance = 0.2;
	controls.maxDistance = 6.2;
	controls.minPolarAngle = 0.12;
	controls.maxPolarAngle = Math.PI * 0.485;
	controls.update();

	// Warm studio lighting: directional key + subtle hemisphere fill
	const hemi = new THREE.HemisphereLight('#fffaf0', '#c8bba8', 0.42);
	scene.add(hemi);

	// Key deliberately a little lower than a pure overhead softbox: the standing
	// pins then throw a readable shadow across the board instead of a puddle
	// directly beneath themselves.
	const key = new THREE.DirectionalLight('#fff5e4', 2.05);
	key.position.set(-3.2, 4.1, 3.6);
	key.castShadow = true;
	key.shadow.mapSize.set(2048, 2048);
	key.shadow.camera.near = 1.0;
	key.shadow.camera.far = 14.0;
	const s = 2.6;
	key.shadow.camera.left = -s;
	key.shadow.camera.right = s;
	key.shadow.camera.top = s;
	key.shadow.camera.bottom = -s;
	key.shadow.bias = -0.00025;
	key.shadow.normalBias = 0.012;
	key.shadow.radius = 3.5;
	// Standing pins throw long shadows across the board; without a little more
	// shadow weight the soft fill washes them out to nothing.
	key.shadow.intensity = 0.82;
	scene.add(key);

	const rim = new THREE.DirectionalLight('#ffe4c2', 0.55);
	rim.position.set(3.8, 2.6, -3.4);
	scene.add(rim);

	// Warm cream studio paper tabletop
	const paperTex = makePaperTexture();
	paperTex.repeat.set(8, 8);
	paperTex.anisotropy = 4;
	const groundGeo = new THREE.PlaneGeometry(40, 40);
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

	// Contact AO shadow plane directly under the block
	const contactTex = makeContactShadowTexture();
	const contactGeo = new THREE.PlaneGeometry(BLOCK_W * 1.28, BLOCK_D * 1.48);
	const contactMat = new THREE.MeshBasicMaterial({
		map: contactTex,
		transparent: true,
		depthWrite: false,
		opacity: 0.85
	});
	const contactPlane = new THREE.Mesh(contactGeo, contactMat);
	contactPlane.rotation.x = -Math.PI / 2;
	contactPlane.position.y = 0.0012;
	scene.add(contactPlane);

	// The cut rectangular craft-wood block
	const blockGeo = new RoundedBoxGeometry(BLOCK_W, BLOCK_H, BLOCK_D, 6, CHAMFER);
	const blockMat = createCraftWoodMaterial();
	const block = new THREE.Mesh(blockGeo, blockMat);
	block.position.set(0, BLOCK_H / 2, 0);
	block.castShadow = true;
	block.receiveShadow = true;
	scene.add(block);

	// Hand-driven craft nails, with the seats they pressed into the wood.
	const nails: NailSet = createNailSet(BLOCK_H, BLOCK_H);
	scene.add(nails.group);

	// Nail macro views: the nearest cluster, at head height, so a single head
	// (and its crushed seat) fills the frame for verification shots.
	const closeups: Array<{ pos: THREE.Vector3; target: THREE.Vector3 }> = [
		// Framed on the pin's mid-height so the head, the full shaft and the
		// point it enters the wood all stay inside the shot.
		{
			pos: new THREE.Vector3(0.42, BLOCK_H + 0.5, 0.94),
			target: new THREE.Vector3(-0.14, BLOCK_H + 0.085, 0.15)
		},
		{
			pos: new THREE.Vector3(-0.8, BLOCK_H + 0.46, 0.72),
			target: new THREE.Vector3(-0.42, BLOCK_H + 0.08, 0.02)
		}
	];
	let closeupIndex = 0;

	// Smooth preset transition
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

	const setView = (preset: WoodViewPreset | 'nails-macro') => {
		// Asking for the nail view again steps closer, head by head.
		const dst =
			preset === 'nails-macro'
				? closeups[closeupIndex++ % closeups.length]
				: PRESETS[preset];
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
	};
	window.addEventListener('resize', onResize);

	let raf = 0;
	let lastTime = performance.now();

	const tick = (now: number) => {
		raf = requestAnimationFrame(tick);
		const dt = Math.min(0.05, (now - lastTime) / 1000);
		lastTime = now;

		if (transition) {
			transition.t = Math.min(1, transition.t + dt * 2.8);
			const ease = 1 - Math.pow(1 - transition.t, 3);
			camera.position.lerpVectors(transition.fromPos, transition.toPos, ease);
			controls.target.lerpVectors(transition.fromTarget, transition.toTarget, ease);
			if (transition.t >= 1) transition = null;
		}

		controls.update();
		renderer.render(scene, camera);
	};
	raf = requestAnimationFrame(tick);

	return {
		setView,
		reset: () => setView('angle'),
		__debug: { camera, controls, scene, setNailMacro: (i: number) => { closeupIndex = i; setView('nails-macro'); } },
		dispose: () => {
			cancelAnimationFrame(raf);
			window.removeEventListener('resize', onResize);
			controls.removeEventListener('start', cancelTransition);
			controls.dispose();
			blockGeo.dispose();
			blockMat.dispose();
			groundGeo.dispose();
			groundMat.dispose();
			paperTex.dispose();
			contactGeo.dispose();
			contactMat.dispose();
			contactTex.dispose();
			nails.dispose();
			env.dispose();
			renderer.dispose();
			renderer.domElement.remove();
		}
	};
}
