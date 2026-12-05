/**
 * ビー玉 36 種類のデバッグ一覧（Issue #42）。
 *
 * 6 行 = ガラスの地の色、6 列 = 中の模様の色。並んだ玉はドラッグで
 * そのまま動かせる（`/lab/tray` のドラッグ投げと同じ、板の平面に沿って
 * 掴んだ位置を保つ方式）。物理は載せず、色を見比べるための画面。
 */
import * as THREE from 'three';
import { MarbleKit } from '../corinth/glass';
import {
	MARBLE_BASE_COLORS,
	MARBLE_VARIANT_COUNT,
	marbleVariant
} from '../../screen/marble-variants';

/** 一覧では小さすぎるので、玉を 3 倍で見せる。 */
export const GALLERY_SCALE = 3;
/** 並べる間隔。 */
const SPACING = 0.86;
/** 玉の中心の高さ（スケール後の半径）。 */
const BALL_Y = 0.08 * GALLERY_SCALE;

export type MarbleGallery = {
	/** 元の並びに戻す。 */
	reset: () => void;
	dispose: () => void;
	/** デバッグ表示用の状態。 */
	stats: () => { marbles: number; sceneChildren: number; camera: string; drawn: number };
};

export function createMarbleGallery(host: HTMLElement): MarbleGallery {
	const renderer = new THREE.WebGLRenderer({ antialias: true });
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.05;
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFShadowMap;
	renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
	host.appendChild(renderer.domElement);
	renderer.domElement.style.display = 'block';
	renderer.domElement.style.width = '100%';
	renderer.domElement.style.height = '100%';
	renderer.domElement.style.touchAction = 'none';

	const scene = new THREE.Scene();
	scene.background = new THREE.Color('#e9dfcd');

	const env = makeStudioEnvironment(renderer);
	scene.environment = env.texture;

	const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 80);
	camera.position.set(0, 7.0, 7.8);
	camera.lookAt(0, 0, 0.1);

	scene.add(new THREE.HemisphereLight('#fffaf0', '#c6b9a6', 0.45));
	const key = new THREE.DirectionalLight('#fff5e4', 1.9);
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
	const rim = new THREE.DirectionalLight('#ffe6c6', 0.5);
	rim.position.set(4.2, 3.4, -4.6);
	scene.add(rim);

	// 玉を置く板。
	const floorGeo = new THREE.PlaneGeometry(80, 80);
	const floorMat = new THREE.MeshStandardMaterial({ color: '#e9dfcd', roughness: 0.92, metalness: 0 });
	const floor = new THREE.Mesh(floorGeo, floorMat);
	floor.rotation.x = -Math.PI / 2;
	floor.receiveShadow = true;
	scene.add(floor);

	const kit = new MarbleKit();
	const marbles: Array<{ group: THREE.Group; glass: THREE.Mesh; home: THREE.Vector3 }> = [];

	for (let index = 0; index < MARBLE_VARIANT_COUNT; index++) {
		const marble = kit.create(index);
		marble.glass.castShadow = true;
		marble.group.scale.setScalar(GALLERY_SCALE);
		// MarbleKit は置く側が visible を立てる前提（既定は false）。
		marble.group.visible = true;
		const row = Math.floor(index / MARBLE_BASE_COLORS.length);
		const col = index % MARBLE_BASE_COLORS.length;
		const home = new THREE.Vector3((col - 2.5) * SPACING, BALL_Y, (row - 2.5) * SPACING);
		marble.group.position.copy(home);
		marble.group.userData.variant = marbleVariant(index);
		scene.add(marble.group);
		marbles.push({ group: marble.group, glass: marble.glass, home });
	}

	const glassMeshes = marbles.map((marble) => marble.glass);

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
		const owner = marbles.find((marble) => marble.glass === mesh);
		if (!owner) return;
		if (!raycaster.ray.intersectPlane(dragPlane, hitPoint)) return;
		grabbed = owner.group;
		grabOffset.x = owner.group.position.x - hitPoint.x;
		grabOffset.z = owner.group.position.z - hitPoint.z;
		try {
			renderer.domElement.setPointerCapture(event.pointerId);
		} catch {
			// 合成イベントなど、掴めないポインタでも動かせるようにする。
		}
		renderer.domElement.style.cursor = 'grabbing';
		scene.remove(owner.group);
		scene.add(owner.group);
	};

	const onPointerMove = (event: PointerEvent) => {
		toNdc(event);
		raycaster.setFromCamera(ndc, camera);
		if (grabbed) {
			if (raycaster.ray.intersectPlane(dragPlane, hitPoint)) {
				grabbed.position.set(hitPoint.x + grabOffset.x, BALL_Y, hitPoint.z + grabOffset.z);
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

	let drawn = 0;
	const loop = () => {
		frame = requestAnimationFrame(loop);
		renderer.render(scene, camera);
		drawn++;
	};
	loop();

	return {
		stats: () => ({
			marbles: marbles.length,
			sceneChildren: scene.children.length,
			camera: `${camera.position.x.toFixed(1)},${camera.position.y.toFixed(1)},${camera.position.z.toFixed(1)}`,
			drawn
		}),
		reset: () => {
			for (const marble of marbles) marble.group.position.copy(marble.home);
		},
		dispose: () => {
			cancelAnimationFrame(frame);
			window.removeEventListener('resize', onResize);
			renderer.domElement.removeEventListener('pointerdown', onPointerDown);
			renderer.domElement.removeEventListener('pointermove', onPointerMove);
			renderer.domElement.removeEventListener('pointerup', finishGrab);
			renderer.domElement.removeEventListener('pointercancel', finishGrab);
			for (const marble of marbles) scene.remove(marble.group);
			kit.dispose();
			env.dispose();
			floorGeo.dispose();
			floorMat.dispose();
			renderer.dispose();
			renderer.domElement.remove();
		}
	};
}

/** スタジオの環境光（`/screen` の盤と同じ考え方の簡易版）。 */
function makeStudioEnvironment(renderer: THREE.WebGLRenderer): {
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

	const addPanel = (pos: [number, number, number], radius: number, color: THREE.Color) => {
		const geo = new THREE.CircleGeometry(radius, 32);
		const mat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
		geometries.push(geo);
		materials.push(mat);
		const mesh = new THREE.Mesh(geo, mat);
		mesh.position.set(pos[0], pos[1], pos[2]);
		mesh.lookAt(0, 0, 0);
		envScene.add(mesh);
	};

	addPanel([-9, 12, 7], 5.4, new THREE.Color(2.6, 2.5, 2.3));
	addPanel([10, 7, -6], 3.6, new THREE.Color(1.4, 1.25, 1.05));
	addPanel([0, -10, 4], 6, new THREE.Color(0.5, 0.46, 0.4));

	const target = pmrem.fromScene(envScene, 0.04);
	pmrem.dispose();
	for (const geo of geometries) geo.dispose();
	for (const mat of materials) mat.dispose();

	return {
		texture: target.texture,
		dispose: () => {
			target.dispose();
		}
	};
}
