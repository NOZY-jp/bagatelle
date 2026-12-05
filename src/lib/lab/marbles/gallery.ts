/**
 * ビー玉 42 種類の一覧（Issue #42）。
 *
 * 見た目は `/lab/tray` のビー玉に準拠する。新しいシェーダーは作らず、
 * 同じ `createMarble` と質感テクスチャをそのまま使う。色は 7 種類で、
 * 中のリボンも地の色と同じ色味。玉はドラッグでそのまま動かせる
 * （`/lab/tray` のドラッグ投げと同じ、盤の平面へ投影して掴んだ位置を保つ方式）。
 */
import * as THREE from 'three';
import { createMarble, type Marble } from '../marble/marble';
import { createRibbonGeometry } from '../marble/marble';
import { makeGlassWearTextures } from '../marble/textures';
import { MARBLE_VARIANT_COUNT, MARBLE_VARIANTS, marbleVariant } from '../../screen/marble-variants';

/** 一覧の玉の半径。 */
const RADIUS = 0.34;
const SPACING = 0.86;
const TABLE_TOP = 0;
const BALL_Y = TABLE_TOP + RADIUS;

export type MarbleGallery = {
	reset: () => void;
	dispose: () => void;
};

export function createMarbleGallery(host: HTMLElement): MarbleGallery {
	const renderer = new THREE.WebGLRenderer({ antialias: true });
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.04;
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFShadowMap;
	renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
	host.appendChild(renderer.domElement);
	renderer.domElement.style.display = 'block';
	renderer.domElement.style.width = '100%';
	renderer.domElement.style.height = '100%';
	renderer.domElement.style.touchAction = 'none';

	const scene = new THREE.Scene();
	scene.background = new THREE.Color('#e6dfd3');
	const env = makeStudioEnvironment(renderer);
	scene.environment = env.texture;

	const camera = new THREE.PerspectiveCamera(36, 1, 0.05, 80);
	camera.position.set(0, 9.0, 9.8);
	camera.lookAt(0, 0, 0);

	scene.add(new THREE.HemisphereLight('#fffaf0', '#c6b9a6', 0.45));
	const key = new THREE.DirectionalLight('#fff5e4', 2.05);
	key.position.set(-4.2, 8.4, 5.2);
	key.castShadow = true;
	key.shadow.mapSize.set(2048, 2048);
	key.shadow.camera.left = -5;
	key.shadow.camera.right = 5;
	key.shadow.camera.top = 5;
	key.shadow.camera.bottom = -5;
	key.shadow.bias = -0.0003;
	key.shadow.normalBias = 0.012;
	key.shadow.radius = 3.2;
	scene.add(key);
	const rim = new THREE.DirectionalLight('#ffe4c2', 0.48);
	rim.position.set(4.2, 3.4, -4.6);
	scene.add(rim);

	const floorGeo = new THREE.PlaneGeometry(80, 80);
	const floorMat = new THREE.MeshStandardMaterial({ color: '#e9dfcd', roughness: 0.94, metalness: 0 });
	const floor = new THREE.Mesh(floorGeo, floorMat);
	floor.rotation.x = -Math.PI / 2;
	floor.position.y = TABLE_TOP;
	floor.receiveShadow = true;
	scene.add(floor);

	const wear = makeGlassWearTextures(1024);
	const marbles: Array<{ marble: Marble; home: THREE.Vector3 }> = [];

	// マット系・暗色系は色ごとに 1 つだけ材質を作って共有する（36 個ぶん作らない）。
	const matteMaterials = new Map<string, THREE.MeshPhysicalMaterial>();
	const darkMaterials = new Map<string, THREE.MeshPhysicalMaterial>();
	const patternMaterials = new Map<string, THREE.MeshPhysicalMaterial>();

	function matteMaterial(colorKey: string, color: string): THREE.MeshPhysicalMaterial {
		let material = matteMaterials.get(colorKey);
		if (!material) {
			material = new THREE.MeshPhysicalMaterial({
				color: new THREE.Color(color),
				roughness: 0.62,
				metalness: 0,
				sheen: 0.7,
				sheenRoughness: 0.55,
				sheenColor: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.55),
				clearcoat: 0.12,
				clearcoatRoughness: 0.7,
				envMapIntensity: 0.55
			});
			matteMaterials.set(colorKey, material);
		}
		return material;
	}

	function patternMaterial(colorKey: string, patternColor: string): THREE.MeshPhysicalMaterial {
		let material = patternMaterials.get(colorKey);
		if (!material) {
			material = new THREE.MeshPhysicalMaterial({
				color: new THREE.Color('#efe9dd'),
				map: patternTexture(patternColor),
				roughness: 0.68,
				metalness: 0,
				sheen: 0.45,
				sheenRoughness: 0.6,
				sheenColor: new THREE.Color('#fffaf0'),
				clearcoat: 0.1,
				clearcoatRoughness: 0.8,
				envMapIntensity: 0.5
			});
			patternMaterials.set(colorKey, material);
		}
		return material;
	}

	function darkMaterial(colorKey: string, color: string): THREE.MeshPhysicalMaterial {
		let material = darkMaterials.get(colorKey);
		if (!material) {
			material = new THREE.MeshPhysicalMaterial({
				color: new THREE.Color(color).multiplyScalar(0.18),
				roughness: 0.06,
				metalness: 0.25,
				clearcoat: 1,
				clearcoatRoughness: 0.04,
				envMapIntensity: 2.0,
				emissive: new THREE.Color(color).multiplyScalar(0.08),
				emissiveIntensity: 1
			});
			darkMaterials.set(colorKey, material);
		}
		return material;
	}

	for (let index = 0; index < MARBLE_VARIANT_COUNT; index++) {
		const variant = marbleVariant(index);
		const col = index % 6;
		const row = Math.floor(index / 6);
		const home = new THREE.Vector3((col - 2.5) * SPACING, BALL_Y, (row - 2.5) * SPACING);
		const solid = variant.kind === 'matte' || variant.kind === 'matte-white' || variant.kind === 'patterned';
		const marble = createMarble(
			{
				radius: RADIUS,
				x: home.x,
				z: home.z,
				ribbonA: variant.ribbonA,
				ribbonB: variant.ribbonB,
				attenuation: variant.kind === 'clear-inner' ? '#ffffff' : variant.body,
				seed: variant.seed,
				tilt: variant.seed * 0.9
			},
			TABLE_TOP,
			wear
		);
		if (solid) {
			// 中模様を持たない質感。リボンとガラスを差し替える。
			if (marble.ribbon.parent) marble.group.remove(marble.ribbon);
			marble.glass.material =
				variant.kind === 'patterned' && variant.patternColor
					? patternMaterial(variant.id, variant.patternColor)
					: matteMaterial(variant.id, variant.body);
		} else if (variant.kind === 'dark') {
			marble.glass.material = darkMaterial(variant.id, variant.body);
		}
		marble.group.position.copy(home);
		scene.add(marble.group);
		marbles.push({ marble, home });
	}

	const glassMeshes = marbles.map((entry) => entry.marble.glass);

	// ---- ドラッグ（`/lab/tray` と同じ方式） ---------------------------------
	const raycaster = new THREE.Raycaster();
	const ndc = new THREE.Vector2();
	const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BALL_Y);
	const hitPoint = new THREE.Vector3();
	const grabOffset = { x: 0, z: 0 };
	let grabbed: THREE.Group | null = null;

	const toNdc = (event: PointerEvent) => {
		const rect = renderer.domElement.getBoundingClientRect();
		ndc.x = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
		ndc.y = -((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
	};

	const onPointerDown = (event: PointerEvent) => {
		toNdc(event);
		raycaster.setFromCamera(ndc, camera);
		const hits = raycaster.intersectObjects(glassMeshes, false);
		if (hits.length === 0) return;
		const mesh = hits[0].object as THREE.Mesh;
		const owner = marbles.find((entry) => entry.marble.glass === mesh);
		if (!owner) return;
		if (!raycaster.ray.intersectPlane(dragPlane, hitPoint)) return;
		grabbed = owner.marble.group;
		grabOffset.x = owner.marble.group.position.x - hitPoint.x;
		grabOffset.z = owner.marble.group.position.z - hitPoint.z;
		try {
			renderer.domElement.setPointerCapture(event.pointerId);
		} catch {
			// 合成イベントなど、掴めないポインタでも動かせるようにする。
		}
		renderer.domElement.style.cursor = 'grabbing';
		scene.remove(owner.marble.group);
		scene.add(owner.marble.group);
	};

	const onPointerMove = (event: PointerEvent) => {
		toNdc(event);
		raycaster.setFromCamera(ndc, camera);
		if (grabbed) {
			if (raycaster.ray.intersectPlane(dragPlane, hitPoint)) {
				grabbed.position.set(hitPoint.x + grabOffset.x, BALL_Y, hitPoint.z + grabOffset.z);
				(grabbed as THREE.Group & { center?: THREE.Vector3 }).center?.copy(grabbed.position);
			}
			return;
		}
		const hits = raycaster.intersectObjects(glassMeshes, false);
		renderer.domElement.style.cursor = hits.length > 0 ? 'grab' : 'default';
	};

	const finishGrab = (event: PointerEvent) => {
		grabbed = null;
		if (renderer.domElement.hasPointerCapture(event.pointerId)) {
			renderer.domElement.releasePointerCapture(event.pointerId);
		}
		renderer.domElement.style.cursor = 'default';
	};

	renderer.domElement.addEventListener('pointerdown', onPointerDown);
	renderer.domElement.addEventListener('pointermove', onPointerMove);
	renderer.domElement.addEventListener('pointerup', finishGrab);
	renderer.domElement.addEventListener('pointercancel', finishGrab);

	let frame = 0;
	const onResize = () => {
		const w = host.clientWidth || window.innerWidth;
		const h = host.clientHeight || window.innerHeight;
		camera.aspect = w / h;
		camera.updateProjectionMatrix();
		renderer.setSize(w, h, false);
	};
	onResize();
	window.addEventListener('resize', onResize);

	const loop = () => {
		frame = requestAnimationFrame(loop);
		renderer.render(scene, camera);
	};
	loop();

	return {
		reset: () => {
			for (const entry of marbles) entry.marble.group.position.copy(entry.home);
		},
		dispose: () => {
			cancelAnimationFrame(frame);
			window.removeEventListener('resize', onResize);
			renderer.domElement.removeEventListener('pointerdown', onPointerDown);
			renderer.domElement.removeEventListener('pointermove', onPointerMove);
			renderer.domElement.removeEventListener('pointerup', finishGrab);
			renderer.domElement.removeEventListener('pointercancel', finishGrab);
			for (const entry of marbles) {
				scene.remove(entry.marble.group);
				entry.marble.glass.geometry.dispose();
				(entry.marble.glass.material as THREE.Material).dispose();
				entry.marble.ribbon.geometry.dispose();
				(entry.marble.ribbon.material as THREE.Material).dispose();
			}
			wear.polishNormalMap.dispose();
			wear.scratchNormalMap.dispose();
			wear.clearcoatRoughnessMap.dispose();
			wear.scratchGlowMap.dispose();
			env.dispose();
			floorGeo.dispose();
			floorMat.dispose();
			renderer.dispose();
			renderer.domElement.remove();
		}
	};
}

/**
 * スタジオの環境光。`/lab/tray` のものと同じ（ソフトボックスの楕円パネルと
 * 小さなキャッチライト）。
 */
/** 外模様のテクスチャ（色ごとに 1 枚だけ作って共有する）。 */
const patternTextures = new Map<string, THREE.CanvasTexture>();

function patternTexture(color: string): THREE.CanvasTexture {
	let texture = patternTextures.get(color);
	if (!texture) {
		const size = 256;
		const canvas = document.createElement('canvas');
		canvas.width = size;
		canvas.height = size;
		const ctx = canvas.getContext('2d');
		if (ctx) {
			ctx.fillStyle = '#efe9dd';
			ctx.fillRect(0, 0, size, size);
			ctx.strokeStyle = color;
			ctx.lineCap = 'round';
			ctx.lineWidth = 14;
			for (let i = -size; i < size * 2; i += 46) {
				ctx.beginPath();
				ctx.moveTo(i, -10);
				ctx.bezierCurveTo(i + 60, size * 0.35, i - 40, size * 0.7, i + 20, size + 10);
				ctx.stroke();
			}
			ctx.globalAlpha = 0.55;
			ctx.lineWidth = 6;
			for (let i = -size; i < size * 2; i += 46) {
				ctx.beginPath();
				ctx.moveTo(i + 23, -10);
				ctx.bezierCurveTo(i + 83, size * 0.35, i - 17, size * 0.7, i + 43, size + 10);
				ctx.stroke();
			}
			ctx.globalAlpha = 1;
		}
		texture = new THREE.CanvasTexture(canvas);
		texture.colorSpace = THREE.SRGBColorSpace;
		texture.wrapS = THREE.RepeatWrapping;
		patternTextures.set(color, texture);
	}
	return texture;
}

function makeStudioEnvironment(renderer: THREE.WebGLRenderer): {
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
	const grad = ctx.createRadialGradient(glowSize / 2, glowSize / 2, 0, glowSize / 2, glowSize / 2, glowSize / 2);
	grad.addColorStop(0, 'rgba(255,255,255,1)');
	grad.addColorStop(0.55, 'rgba(255,255,255,0.72)');
	grad.addColorStop(0.85, 'rgba(255,255,255,0.18)');
	grad.addColorStop(1, 'rgba(255,255,255,0)');
	ctx.fillStyle = grad;
	ctx.fillRect(0, 0, glowSize, glowSize);
	const glowTex = new THREE.CanvasTexture(glowCanvas);
	glowTex.colorSpace = THREE.SRGBColorSpace;

	const addPanel = (pos: [number, number, number], scale: [number, number], color: THREE.Color, soft = true) => {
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
