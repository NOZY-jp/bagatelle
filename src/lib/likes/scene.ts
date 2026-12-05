/**
 * `/likes` の枠の描画。
 *
 * 完成済みの工作素材（`/lab`）をそのまま使う: 無垢材の台と四方の壁は
 * `createCraftWoodMaterial`、ビー玉は `/lab/corinth` の `MarbleKit`
 * （クリア小径ガラス＋3枚リボン）。物理（`likes/physics`）が持つ玉の位置を
 * そのまま描くだけなので、見えている玉と当たる玉は同じ 1 個。
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { MarbleKit, MARBLE_SKINS, type ClearMarble } from '../lab/corinth/glass';
import { makeCausticTexture, makeSoftDiscTexture } from '../lab/marble/textures';
import { createCraftWoodMaterial } from '../lab/wood/material';
import { BALL_RADIUS } from '../screen/stages/types';
import { FLOOR_Y, TRAY, type LikesBall } from './physics';

export type Viewport = { width: number; height: number };

export type LikesScene = {
	resize(viewport: Viewport): void;
	sync(balls: LikesBall[]): void;
	render(dt: number): void;
	dispose(): void;
	/** 検証用のフック。 */
	__debug: {
		/** いま描いている玉の位置（1 個ずつ目で見るための控え）。 */
		ballPositions(): Array<{ id: number; x: number; y: number; z: number }>;
		camera: THREE.PerspectiveCamera;
	};
};

const BACKGROUND = '#e6dfd3';
const MAX_DRAWING_PIXELS = 6_000_000;

function drawingPixelRatio(width: number, height: number): number {
	const area = Math.max(1, width * height);
	const capped = Math.sqrt(MAX_DRAWING_PIXELS / area);
	return Math.min(window.devicePixelRatio || 1, 2, Math.max(1, capped));
}

export function createLikesScene(canvas: HTMLCanvasElement, viewport: Viewport): LikesScene {
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
	renderer.setPixelRatio(drawingPixelRatio(viewport.width, viewport.height));
	renderer.setSize(viewport.width, viewport.height, false);
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.05;
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFShadowMap;

	const scene = new THREE.Scene();
	scene.background = new THREE.Color(BACKGROUND);
	// `/screen` のスタジオ環境は 6 枚の板を焼いて作っているが、枠だけの画面に
	// その大きさは要らない。`RoomEnvironment`（部屋ほどの柔らかい箱）で
	// 十分にガラスが読める。PMREM のテクスチャはここで 1 回だけ作る。
	const pmrem = new THREE.PMREMGenerator(renderer);
	const room = new RoomEnvironment();
	const envTexture = pmrem.fromScene(room, 0.04).texture;
	room.dispose();
	pmrem.dispose();
	scene.environment = envTexture;

	const camera = new THREE.PerspectiveCamera(32, viewport.width / viewport.height, 0.05, 80);

	const hemi = new THREE.HemisphereLight('#fffaf0', '#c6b9a6', 0.45);
	scene.add(hemi);

	const key = new THREE.DirectionalLight('#fff5e4', 2.0);
	key.position.set(-2.4, 4.6, 2.8);
	key.castShadow = true;
	key.shadow.mapSize.set(2048, 2048);
	key.shadow.camera.near = 0.5;
	key.shadow.camera.far = 20;
	const S = 2.2;
	key.shadow.camera.left = -S;
	key.shadow.camera.right = S;
	key.shadow.camera.top = S;
	key.shadow.camera.bottom = -S;
	key.shadow.bias = -0.0003;
	key.shadow.normalBias = 0.012;
	key.shadow.radius = 3.2;
	key.target.position.set(0, FLOOR_Y, 0);
	scene.add(key.target);
	scene.add(key);

	const rim = new THREE.DirectionalLight('#ffe6c6', 0.5);
	rim.position.set(2.6, 2.0, -2.6);
	scene.add(rim);

	const disposables: Array<{ dispose: () => void }> = [];

	// ---- 台と四方の壁 -----------------------------------------------------
	const { innerHalfX, innerHalfZ, wallHeight, wallThickness } = TRAY;
	const halfX = innerHalfX + wallThickness;
	const halfZ = innerHalfZ + wallThickness;
	const CHAMFER = 0.01;
	const boardThickness = 0.1;

	const addWood = (
		w: number,
		h: number,
		d: number,
		x: number,
		y: number,
		z: number,
		offset: [number, number, number],
		knot = false
	) => {
		const geo = new RoundedBoxGeometry(w, h, d, 4, CHAMFER);
		const mat = createCraftWoodMaterial({
			offset: new THREE.Vector3(offset[0], offset[1], offset[2]),
			knot
		});
		disposables.push(geo, mat);
		const mesh = new THREE.Mesh(geo, mat);
		mesh.position.set(x, y, z);
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		scene.add(mesh);
		return mesh;
	};

	// 床（上面が FLOOR_Y）。
	addWood(halfX * 2, boardThickness, halfZ * 2, 0, FLOOR_Y - boardThickness / 2, 0, [0.2, 0, 0.1], true);
	// 四方の壁。外側の面が台の縁と揃う。
	const wallY = FLOOR_Y + wallHeight / 2;
	addWood(wallThickness, wallHeight, halfZ * 2, -halfX + wallThickness / 2, wallY, 0, [1.4, 0.3, 0.6]);
	addWood(wallThickness, wallHeight, halfZ * 2, halfX - wallThickness / 2, wallY, 0, [0.7, 0.4, -1.2]);
	addWood(halfX * 2, wallHeight, wallThickness, 0, wallY, -halfZ + wallThickness / 2, [1.1, 0.2, 0.9]);
	addWood(halfX * 2, wallHeight, wallThickness, 0, wallY, halfZ - wallThickness / 2, [0.5, 0.6, 1.3]);

	// 机（枠の下の面）。枠が宙に浮いて見えないように、広い紙の面を敷く。
	const paperSize = 30;
	const paperGeo = new THREE.PlaneGeometry(paperSize, paperSize);
	const paperMat = new THREE.MeshStandardMaterial({
		color: '#eae3d7',
		roughness: 0.95,
		metalness: 0
	});
	disposables.push(paperGeo, paperMat);
	const paper = new THREE.Mesh(paperGeo, paperMat);
	paper.rotation.x = -Math.PI / 2;
	paper.position.y = FLOOR_Y - boardThickness - 0.001;
	paper.receiveShadow = true;
	scene.add(paper);

	// ---- ビー玉 -------------------------------------------------------------
	const kit = new MarbleKit();
	disposables.push(kit);
	const causticTex = makeCausticTexture();
	disposables.push(causticTex);
	const shadowTex = makeSoftDiscTexture();
	disposables.push(shadowTex);

	const causticGeometry = new THREE.PlaneGeometry(BALL_RADIUS * 2.6, BALL_RADIUS * 2.6);
	const shadowGeometry = new THREE.PlaneGeometry(BALL_RADIUS * 3.4, BALL_RADIUS * 3.4);
	disposables.push(causticGeometry, shadowGeometry);
	const shadowMaterial = new THREE.MeshBasicMaterial({
		map: shadowTex,
		transparent: true,
		depthWrite: false,
		opacity: 0.85,
		polygonOffset: true,
		polygonOffsetFactor: -1
	});
	disposables.push(shadowMaterial);

	const ballMeshes = new Map<
		number,
		{ marble: ClearMarble; caustic: THREE.Mesh; shadow: THREE.Mesh }
	>();
	const lastPositions = new Map<number, { x: number; z: number }>();

	function addBallMesh(id: number, skin: number) {
		const marble = kit.create(skin % MARBLE_SKINS.length);
		// MarbleKit は「まだ使っていない」印に visible = false で返す。
		marble.group.visible = true;
		scene.add(marble.group);
		const spec = MARBLE_SKINS[skin % MARBLE_SKINS.length];
		const mat = new THREE.MeshBasicMaterial({
			map: causticTex,
			color: new THREE.Color(spec.attenuation).lerp(new THREE.Color('#fff4dc'), 0.35),
			transparent: true,
			opacity: 0.2,
			depthWrite: false,
			blending: THREE.AdditiveBlending
		});
		disposables.push(mat);
		const caustic = new THREE.Mesh(causticGeometry, mat);
		caustic.rotation.x = -Math.PI / 2;
		scene.add(caustic);
		const shadow = new THREE.Mesh(shadowGeometry, shadowMaterial);
		shadow.rotation.x = -Math.PI / 2;
		scene.add(shadow);
		const entry = { marble, caustic, shadow };
		ballMeshes.set(id, entry);
		return entry;
	}

	function removeBallMesh(id: number) {
		const entry = ballMeshes.get(id);
		if (!entry) return;
		scene.remove(entry.marble.group);
		scene.remove(entry.caustic);
		scene.remove(entry.shadow);
		ballMeshes.delete(id);
	}

	function sync(balls: LikesBall[]) {
		const alive = new Set<number>();
		for (const ball of balls) {
			alive.add(ball.id);
			let entry = ballMeshes.get(ball.id);
			if (!entry) entry = addBallMesh(ball.id, ball.skin);
			entry.marble.group.visible = true;
			entry.marble.group.position.set(ball.x, ball.y, ball.z);

			const previous = lastPositions.get(ball.id);
			if (previous) {
				const dx = ball.x - previous.x;
				const dz = ball.z - previous.z;
				const distance = Math.hypot(dx, dz);
				if (distance > 1e-5) {
					const axis = new THREE.Vector3(dz, 0, -dx).normalize();
					entry.marble.group.rotateOnWorldAxis(axis, distance / BALL_RADIUS);
				}
			}
			lastPositions.set(ball.id, { x: ball.x, z: ball.z });

			// 接地の陰と caustic は床の近くにいるときだけ。
			const nearFloor = ball.y < FLOOR_Y + BALL_RADIUS + 0.04;
			entry.caustic.visible = nearFloor;
			entry.shadow.visible = nearFloor;
			entry.caustic.position.set(ball.x - 0.015, FLOOR_Y + 0.0012, ball.z - 0.01);
			entry.shadow.position.set(ball.x, FLOOR_Y + 0.0006, ball.z);
		}
		for (const id of [...ballMeshes.keys()]) {
			if (!alive.has(id)) removeBallMesh(id);
		}
		for (const id of [...lastPositions.keys()]) {
			if (!alive.has(id)) lastPositions.delete(id);
		}
	}

	// ---- カメラ -------------------------------------------------------------
	// 枠を斜め上から見下ろす。枠だけの画面なので、玉が溜まる内側が
	// 画面いっぱいに来るように寄せる。
	const centre = new THREE.Vector3(0, FLOOR_Y + 0.16, 0);
	const VIEW_DIR = new THREE.Vector3(0.1, 1.2, 0.72).normalize();

	function fitCamera(aspect: number) {
		camera.aspect = aspect;
		camera.updateProjectionMatrix();
		// 枠の内側の四隅（壁の内側）が収まる距離を二分探索する。
		const corners: THREE.Vector3[] = [];
		for (const x of [-innerHalfX, innerHalfX]) {
			for (const z of [-innerHalfZ, innerHalfZ]) {
				corners.push(new THREE.Vector3(x, FLOOR_Y, z));
				corners.push(new THREE.Vector3(x, FLOOR_Y + wallHeight, z));
			}
		}
		let distance = 4;
		for (let i = 0; i < 50; i++) {
			camera.position.copy(centre).addScaledVector(VIEW_DIR, distance);
			camera.lookAt(centre);
			camera.updateMatrixWorld();
			camera.updateProjectionMatrix();
			let extent = 0;
			for (const p of corners) {
				const q = p.clone().project(camera);
				extent = Math.max(extent, Math.abs(q.x), Math.abs(q.y));
			}
			if (extent > 0.92) distance *= 1 + (extent - 0.92) * 1.6;
			else if (extent < 0.84) distance *= 0.985;
			else break;
		}
		camera.position.copy(centre).addScaledVector(VIEW_DIR, distance);
		camera.lookAt(centre);
	}
	fitCamera(viewport.width / viewport.height);

	return {
		resize(next: Viewport) {
			renderer.setSize(next.width, next.height, false);
			fitCamera(Math.max(0.1, next.width / Math.max(1, next.height)));
		},
		sync,
		render() {
			renderer.render(scene, camera);
		},
		dispose() {
			ballMeshes.clear();
			envTexture.dispose();
			for (const d of disposables) d.dispose();
			renderer.dispose();
		},
		__debug: {
			ballPositions: () =>
				[...ballMeshes.entries()].map(([id, entry]) => ({
					id,
					x: entry.marble.group.position.x,
					y: entry.marble.group.position.y,
					z: entry.marble.group.position.z
				})),
			camera
		}
	};
}
