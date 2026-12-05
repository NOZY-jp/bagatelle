/**
 * ステージの描画。完成済みの工作素材（`/lab`）を組み合わせる。
 *
 * - 板と枠・仕切り: `createCraftWoodMaterial`（無垢材の板目・木口・挽き目）
 * - 立ち真鍮釘: `/lab/corinth` の `createPinField`（レンズ型の丸頭・軸・根元）
 * - 輪ゴム: `/lab/corinth` の `createBumperField`（平帯断面・接線で張る・弾性）
 * - ビー玉: `/lab/corinth` の `MarbleKit`（クリア小径ガラス＋3枚リボン）
 *
 * 座標は板面座標（x は幅、y は板の上、z は板を下る向き）。板全体を傾けて置き、
 * 物理側は同じ傾きを重力の向きとして持つ（板の座標系と重力が一致する）。
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { createBumperField, type BumperDefinition } from '../../lab/corinth/bumpers';
import { MarbleKit, MARBLE_SKINS, type ClearMarble } from '../../lab/corinth/glass';
import { createPinField } from '../../lab/corinth/pins';
import { makeCausticTexture, makePaperTexture } from '../../lab/marble/textures';
import { createCraftWoodMaterial } from '../../lab/wood/material';
import { STUCK_CENTER_Y, type StageBall } from './physics';
import { BALL_RADIUS, BOARD_THICKNESS, type StageDefinition } from '../stages/types';

export type Viewport = { width: number; height: number };

export type StageScene = {
	resize(viewport: Viewport): void;
	/** 物理の玉を描く。 */
	sync(balls: StageBall[]): void;
	/** 全埋め: ハマっていた玉が裏へ落ちて、いいね！枠へ飛ぶ。 */
	celebrate(holePositions: Array<{ x: number; z: number }>, done?: () => void): void;
	/** 切り替え時のリセット（飛んでいる玉も消す）。 */
	reset(): void;
	render(dt: number): void;
	dispose(): void;
	/** テストと目視のためのフック。 */
	__debug: {
		/** いいね！枠のワールド座標。 */
		trayCenter: THREE.Vector3;
		/** カメラが収めている点（スクリーンショットの検証用）。 */
		framePoints: THREE.Vector3[];
		camera: THREE.PerspectiveCamera;
		boardGroup: THREE.Group;
	};
};

const MAX_DRAWING_PIXELS = 6_000_000;

function drawingPixelRatio(width: number, height: number): number {
	const area = Math.max(1, width * height);
	const capped = Math.sqrt(MAX_DRAWING_PIXELS / area);
	return Math.min(window.devicePixelRatio || 1, 2, Math.max(1, capped));
}

/** スタジオの環境（`/lab/corinth` と同じ、柔らかい箱と硬いキャッチライト）。 */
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
	addPanel([-2.6, 7.2, 5.0], [0.44, 0.44], new THREE.Color(9.6, 9.3, 8.9), false);
	addPanel([3.6, 6.0, 4.2], [0.26, 0.26], new THREE.Color(7.8, 8.0, 8.4), false);

	const rt = pmrem.fromScene(envScene, 0.04);
	glowTex.dispose();
	for (const g of geometries) g.dispose();
	for (const m of materials) m.dispose();
	pmrem.dispose();

	return { texture: rt.texture, dispose: () => rt.dispose() };
}

/** ポケットの数字。紙に刷った数字ではなく、木に焼いた数字として描く。 */
function makeNumberTexture(payout: number, highlight: boolean): THREE.CanvasTexture {
	const size = 256;
	const canvas = document.createElement('canvas');
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Could not create pocket number texture');

	ctx.clearRect(0, 0, size, size);
	// 焼き印の円。
	ctx.fillStyle = highlight ? 'rgba(176, 106, 42, 0.92)' : 'rgba(74, 54, 38, 0.55)';
	ctx.beginPath();
	ctx.arc(size / 2, size / 2, size * 0.42, 0, Math.PI * 2);
	ctx.fill();

	ctx.fillStyle = highlight ? '#fff6e6' : '#e9dcc4';
	ctx.font = `700 ${Math.round(size * 0.46)}px ui-rounded, "Hiragino Maru Gothic ProN", system-ui, sans-serif`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(String(payout), size / 2, size / 2 + size * 0.03);

	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.anisotropy = 4;
	return tex;
}

type Flying = {
	marble: ClearMarble;
	from: THREE.Vector3;
	to: THREE.Vector3;
	/** 0..1 の経過。 */
	t: number;
	delay: number;
	arc: number;
};

const CLEAR_FLIGHT = 0.62;

export function createStageScene(
	canvas: HTMLCanvasElement,
	stage: StageDefinition,
	viewport: Viewport
): StageScene {
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
	renderer.setPixelRatio(drawingPixelRatio(viewport.width, viewport.height));
	renderer.setSize(viewport.width, viewport.height, false);
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.05;
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFShadowMap;

	const scene = new THREE.Scene();
	scene.background = new THREE.Color('#e6dfd3');
	const env = createStudioEnvironment(renderer);
	scene.environment = env.texture;

	const camera = new THREE.PerspectiveCamera(30, viewport.width / viewport.height, 0.05, 90);
	const slope = ((stage.board.slopeDeg ?? 16) * Math.PI) / 180;

	const hemi = new THREE.HemisphereLight('#fffaf0', '#c6b9a6', 0.4);
	scene.add(hemi);

	const key = new THREE.DirectionalLight('#fff5e4', 2.05);
	key.position.set(-4.2, 8.4, 5.2);
	key.castShadow = true;
	key.shadow.mapSize.set(2048, 2048);
	key.shadow.camera.near = 1.5;
	key.shadow.camera.far = 30;
	const S = 5.6;
	key.shadow.camera.left = -S;
	key.shadow.camera.right = S;
	key.shadow.camera.top = S;
	key.shadow.camera.bottom = -S;
	key.shadow.bias = -0.0003;
	key.shadow.normalBias = 0.012;
	key.shadow.radius = 3.2;
	key.target.position.set(0, 0.2, 0);
	scene.add(key.target);
	scene.add(key);

	const rim = new THREE.DirectionalLight('#ffe6c6', 0.48);
	rim.position.set(4.2, 3.4, -4.6);
	scene.add(rim);

	const paperTex = makePaperTexture();
	paperTex.repeat.set(9, 9);
	paperTex.anisotropy = 4;
	const groundGeo = new THREE.PlaneGeometry(80, 80);
	const groundMat = new THREE.MeshStandardMaterial({
		color: '#eae3d7',
		map: paperTex,
		roughness: 0.94,
		metalness: 0
	});
	const ground = new THREE.Mesh(groundGeo, groundMat);
	ground.rotation.x = -Math.PI / 2;
	ground.position.y = -0.5;
	ground.receiveShadow = true;
	scene.add(ground);

	const disposables: Array<{ dispose: () => void }> = [];
	disposables.push(groundGeo, groundMat, paperTex);

	// ---- 盤（板面座標のまま、傾けて置く） ---------------------------------
	const boardGroup = new THREE.Group();
	boardGroup.name = 'stage-board';
	boardGroup.rotation.x = slope;
	// 傾けたときに板の手前が机に近づくので、少し浮かせる。
	boardGroup.position.y = 0.42;
	scene.add(boardGroup);

	const { innerHalfX, backZ, frontZ, wallThickness, wallHeight } = stage.board;
	const outerHalfX = innerHalfX + wallThickness;
	const depth = frontZ - backZ;
	const centreZ = (frontZ + backZ) / 2;
	const outerDepth = depth + wallThickness * 2;
	const CHAMFER = 0.012;

	const addBoard = (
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
		boardGroup.add(mesh);
		return mesh;
	};

	// 底板。盤面の穴は「板に空いた開口」として切り抜く（穴の中を暗い筒で見せる）。
	const boardShape = new THREE.Shape();
	{
		const x0 = -outerHalfX;
		const x1 = outerHalfX;
		const z0 = backZ - wallThickness;
		const z1 = frontZ;
		// Shape は (x, z) 平面。押し出すと -y に板厚ぶん伸びる（下で回す）。
		boardShape.moveTo(x0, z0);
		boardShape.lineTo(x1, z0);
		boardShape.lineTo(x1, z1);
		boardShape.lineTo(x0, z1);
		boardShape.closePath();
		for (const hole of stage.holes) {
			const cut = new THREE.Path();
			cut.absarc(hole.x, hole.z, hole.radius, 0, Math.PI * 2, true);
			boardShape.holes.push(cut);
		}
	}
	const boardGeometry = new THREE.ExtrudeGeometry(boardShape, {
		depth: BOARD_THICKNESS,
		bevelEnabled: false,
		curveSegments: 40
	});
	boardGeometry.rotateX(Math.PI / 2);
	boardGeometry.translate(0, BOARD_THICKNESS, 0);
	const boardMaterial = createCraftWoodMaterial({
		offset: new THREE.Vector3(0.2, 0, 0.1),
		knot: true
	});
	disposables.push(boardGeometry, boardMaterial);
	const boardMesh = new THREE.Mesh(boardGeometry, boardMaterial);
	boardMesh.castShadow = true;
	boardMesh.receiveShadow = true;
	boardGroup.add(boardMesh);

	// 枠板。手前は下部ポケットの入口なので置かない。
	const wallY = BOARD_THICKNESS + wallHeight / 2;
	addBoard(outerHalfX * 2, wallHeight, wallThickness, 0, wallY, backZ - wallThickness / 2, [1.4, 0.3, 0.6]);
	addBoard(wallThickness, wallHeight, outerDepth, -innerHalfX - wallThickness / 2, wallY, centreZ, [0.7, 0.4, -1.2]);
	addBoard(wallThickness, wallHeight, outerDepth, innerHalfX + wallThickness / 2, wallY, centreZ, [-0.9, -0.3, 1.1]);

	// 下部ポケット。板の手前に張り出した浅い桶で、仕切りと数字が付く。
	const pocketTotal = stage.pockets.reduce((sum, pocket) => sum + pocket.width, 0);
	const pocketStart = -pocketTotal / 2;
	const pocketTroughZ = frontZ + 0.2;
	const pocketFloorY = BOARD_THICKNESS - 0.13;
	let cursor = pocketStart;
	for (let i = 0; i < stage.pockets.length; i++) {
		const pocket = stage.pockets[i];
		const centre = cursor + pocket.width / 2;

		// 数字（当たりは焼き色を濃く）。桶の底に焼き付ける。
		const numberTex = makeNumberTexture(pocket.payout, pocket.payout > 0);
		disposables.push(numberTex);
		const numberSize = Math.min(pocket.width * 0.62, 0.44);
		const numberGeo = new THREE.PlaneGeometry(numberSize, numberSize);
		const numberMat = new THREE.MeshBasicMaterial({
			map: numberTex,
			transparent: true,
			depthWrite: false,
			polygonOffset: true,
			polygonOffsetFactor: -2
		});
		disposables.push(numberGeo, numberMat);
		const number = new THREE.Mesh(numberGeo, numberMat);
		number.rotation.x = -Math.PI / 2;
		number.position.set(centre, pocketFloorY + 0.004, pocketTroughZ);
		boardGroup.add(number);

		// 仕切り板。最後のポケットの右には置かない。
		cursor += pocket.width;
		if (i < stage.pockets.length - 1) {
			addBoard(0.035, 0.26, 0.44, cursor, pocketFloorY + 0.13, pocketTroughZ, [i * 0.3, 0.1, i * 0.4]);
		}
	}

	// 桶の底、左右の壁、手前の縁。
	addBoard(pocketTotal + 0.07, 0.06, 0.5, 0, pocketFloorY - 0.03, pocketTroughZ, [0.4, 0.2, 1.5]);
	addBoard(0.06, 0.26, 0.5, pocketStart - 0.03, pocketFloorY + 0.13, pocketTroughZ, [0.8, 0.2, 0.5]);
	addBoard(0.06, 0.26, 0.5, pocketStart + pocketTotal + 0.03, pocketFloorY + 0.13, pocketTroughZ, [0.5, 0.3, 0.9]);
	addBoard(pocketTotal + 0.12, 0.14, 0.05, 0, pocketFloorY + 0.2, pocketTroughZ + 0.26, [1.1, 0.2, 0.3]);

	// ガイド木片。
	for (const guide of stage.guides) {
		const dx = guide.to.x - guide.from.x;
		const dz = guide.to.z - guide.from.z;
		const length = Math.hypot(dx, dz);
		if (length < 1e-6) continue;
		const thickness = guide.thickness ?? 0.06;
		const height = guide.height ?? 0.3;
		const geo = new RoundedBoxGeometry(length, height, thickness, 3, CHAMFER * 0.6);
		const mat = createCraftWoodMaterial({ offset: new THREE.Vector3(0.3, 0.6, 1.2), knot: false });
		disposables.push(geo, mat);
		const mesh = new THREE.Mesh(geo, mat);
		mesh.position.set(
			(guide.from.x + guide.to.x) / 2,
			BOARD_THICKNESS + height / 2,
			(guide.from.z + guide.to.z) / 2
		);
		mesh.rotation.y = -Math.atan2(dz, dx);
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		boardGroup.add(mesh);
	}

	// ---- 盤面途中の穴 ------------------------------------------------------
	/**
	 * 穴の筒。板には本当に開口を切り抜いてあり、その下に暗い内壁と底を置く。
	 * 玉は板の面に中心を置いて止まるので、上半分が板の上に出る。
	 */
	const holeGroup = new THREE.Group();
	boardGroup.add(holeGroup);
	const recessMat = new THREE.MeshStandardMaterial({
		color: '#2a1d13',
		roughness: 0.95,
		metalness: 0
	});
	const lipMat = new THREE.MeshStandardMaterial({
		color: '#c2a87e',
		roughness: 0.55,
		metalness: 0.05
	});
	disposables.push(recessMat, lipMat);
	for (const hole of stage.holes) {
		const depth = 0.26;
		const bottomGeo = new THREE.CircleGeometry(hole.radius * 0.99, 40);
		bottomGeo.rotateX(-Math.PI / 2);
		const bottom = new THREE.Mesh(bottomGeo, recessMat);
		bottom.position.set(hole.x, BOARD_THICKNESS - depth, hole.z);
		holeGroup.add(bottom);
		disposables.push(bottomGeo);

		const wallGeo = new THREE.CylinderGeometry(hole.radius * 0.99, hole.radius * 0.99, depth, 40, 1, true);
		const wall = new THREE.Mesh(wallGeo, recessMat);
		wall.position.set(hole.x, BOARD_THICKNESS - depth / 2, hole.z);
		wall.scale.x = -1;
		holeGroup.add(wall);
		disposables.push(wallGeo);

		// 面取りした縁（板の切り口の明るい面）。
		const lipGeo = new THREE.RingGeometry(hole.radius * 0.99, hole.radius * 1.1, 40);
		lipGeo.rotateX(-Math.PI / 2);
		const lip = new THREE.Mesh(lipGeo, lipMat);
		lip.position.set(hole.x, BOARD_THICKNESS + 0.0008, hole.z);
		holeGroup.add(lip);
		disposables.push(lipGeo);
	}

	// ---- 立ち真鍮釘 ---------------------------------------------------------
	if (stage.nails.length > 0) {
		const pins = stage.nails.map((nail, index) => {
			const seed = (index * 2.399963) % (Math.PI * 2);
			return {
				x: nail.x,
				z: nail.z,
				radius: 0.0165 + ((index * 37) % 11) * 0.00008,
				stand: 0.2 + (((index * 53) % 13) - 6) * 0.0013,
				lean: 0.008 + ((index * 29) % 17) * 0.0011,
				leanDir: seed,
				spin: seed * 1.7,
				tone: ((index * 71) % 97) / 97
			};
		});
		const field = createPinField(pins);
		field.mesh.position.y = BOARD_THICKNESS;
		boardGroup.add(field.mesh);
		disposables.push(field);
	}

	// ---- 輪ゴムバンパー -----------------------------------------------------
	if (stage.bumpers.length > 0) {
		const definitions: BumperDefinition[] = stage.bumpers.map((bumper) => ({
			id: bumper.id,
			label: bumper.label,
			tint: bumper.tint,
			pins: bumper.points.map((_, index) => index),
			points: bumper.points.map((point) => ({ x: point.x, z: point.z }))
		}));
		const bumpers = createBumperField(
			definitions,
			key.position.clone().sub(key.target.position).normalize()
		);
		bumpers.group.position.y = BOARD_THICKNESS;
		boardGroup.add(bumpers.group);
		disposables.push(bumpers);
	}

	// ---- いいね！枠（画面左） ---------------------------------------------
	const trayX = -(innerHalfX + 1.05);
	const trayZ = centreZ + 0.15;
	const trayHalfX = 0.62;
	const trayHalfZ = 0.78;
	const tray = new THREE.Group();
	tray.position.set(trayX, 0.42, trayZ);
	tray.rotation.x = slope * 0.55;
	scene.add(tray);

	const trayFloor = addBoardTo(
		tray,
		trayHalfX * 2,
		0.1,
		trayHalfZ * 2,
		0,
		0.05,
		0,
		[2.2, 0.4, 0.9]
	);
	const trayHeight = 0.22;
	const rail = (w: number, d: number, x: number, z: number) =>
		addBoardTo(tray, w, trayHeight, d, x, 0.1 + trayHeight / 2, z, [1.6, 0.2, 2.0]);
	rail(trayHalfX * 2 + 0.06, 0.06, 0, -trayHalfZ);
	rail(trayHalfX * 2 + 0.06, 0.06, 0, trayHalfZ);
	rail(0.06, trayHalfZ * 2, -trayHalfX, 0);
	rail(0.06, trayHalfZ * 2, trayHalfX, 0);
	void trayFloor;

	// 枠に溜まった玉（カウントして消さず、そのまま見せる）。
	const savedGroup = new THREE.Group();
	savedGroup.position.y = 0.12;
	tray.add(savedGroup);

	function addBoardTo(
		parent: THREE.Group,
		w: number,
		h: number,
		d: number,
		x: number,
		y: number,
		z: number,
		offset: [number, number, number]
	) {
		const geo = new RoundedBoxGeometry(w, h, d, 3, CHAMFER);
		const mat = createCraftWoodMaterial({
			offset: new THREE.Vector3(offset[0], offset[1], offset[2]),
			knot: false
		});
		disposables.push(geo, mat);
		const mesh = new THREE.Mesh(geo, mat);
		mesh.position.set(x, y, z);
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		parent.add(mesh);
		return mesh;
	}

	const trayCenter = new THREE.Vector3(trayX, 0.42 + 0.3, trayZ);

	// ---- カメラ（盤といいね！枠が両方入るように寄せる） ---------------------
	const framePoints: THREE.Vector3[] = [];
	const tip = new THREE.Matrix4().makeRotationX(slope);
	const boardLift = new THREE.Matrix4().makeTranslation(0, 0.42, 0);
	const pushCorner = (x: number, y: number, z: number) => {
		framePoints.push(new THREE.Vector3(x, y, z).applyMatrix4(tip).applyMatrix4(boardLift));
	};
	const top = BOARD_THICKNESS + wallHeight;
	for (const y of [BOARD_THICKNESS, top]) {
		for (const x of [-outerHalfX, outerHalfX]) {
			for (const z of [backZ - wallThickness, frontZ + 0.5]) pushCorner(x, y, z);
		}
	}
	const trayCorners = [
		new THREE.Vector3(trayX - trayHalfX, 0.35, trayZ - trayHalfZ),
		new THREE.Vector3(trayX + trayHalfX, 0.35, trayZ - trayHalfZ),
		new THREE.Vector3(trayX - trayHalfX, 0.35, trayZ + trayHalfZ),
		new THREE.Vector3(trayX + trayHalfX, 0.35, trayZ + trayHalfZ)
	];
	framePoints.push(...trayCorners);

	const centre = framePoints
		.reduce((acc, p) => acc.add(p), new THREE.Vector3())
		.divideScalar(framePoints.length);
	const VIEW_DIR = new THREE.Vector3(0.06, 1.18, 0.52).normalize();

	const fitCamera = (aspect: number) => {
		camera.aspect = aspect;
		camera.updateProjectionMatrix();
		let distance = 6;
		for (let i = 0; i < 50; i++) {
			camera.position.copy(centre).addScaledVector(VIEW_DIR, distance);
			camera.lookAt(centre);
			camera.updateMatrixWorld();
			camera.updateProjectionMatrix();
			let extent = 0;
			for (const p of framePoints) {
				const q = p.clone().project(camera);
				extent = Math.max(extent, Math.abs(q.x), Math.abs(q.y));
			}
			if (extent > 0.9) distance *= 1 + (extent - 0.9) * 1.6;
			else if (extent < 0.82) distance *= 0.985;
			else break;
		}
		camera.position.copy(centre).addScaledVector(VIEW_DIR, distance);
		camera.lookAt(centre);
	};
	fitCamera(viewport.width / viewport.height);

	// ---- ビー玉 -------------------------------------------------------------
	const kit = new MarbleKit();
	disposables.push(kit);
	const causticTex = makeCausticTexture();
	disposables.push(causticTex);
	const causticDir = new THREE.Vector3().copy(key.position).normalize();
	const causticGroup = new THREE.Group();
	causticGroup.position.y = 0.0015;
	boardGroup.add(causticGroup);

	const ballMeshes = new Map<number, { marble: ClearMarble; caustic: THREE.Mesh }>();
	const causticGeometry = new THREE.PlaneGeometry(BALL_RADIUS * 2.6, BALL_RADIUS * 2.6);
	disposables.push(causticGeometry);

	function addBallMesh(id: number, skin: number) {
		const marble = kit.create(skin % MARBLE_SKINS.length);
		boardGroup.add(marble.group);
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
		causticGroup.add(caustic);
		const entry = { marble, caustic };
		ballMeshes.set(id, entry);
		return entry;
	}

	function removeBallMesh(id: number) {
		const entry = ballMeshes.get(id);
		if (!entry) return;
		boardGroup.remove(entry.marble.group);
		causticGroup.remove(entry.caustic);
		// ジオメトリは MarbleKit が持つので、ここではグループを外すだけ。
		entry.caustic.geometry = causticGeometry;
		ballMeshes.delete(id);
	}

	function sync(balls: StageBall[]) {
		const alive = new Set<number>();
		for (const ball of balls) {
			alive.add(ball.id);
			let entry = ballMeshes.get(ball.id);
			if (!entry) entry = addBallMesh(ball.id, ball.skin);
			const y = ball.stuck ? STUCK_CENTER_Y : ball.y;
			entry.marble.group.position.set(ball.x, y, ball.z);
			entry.caustic.position.set(
				ball.x - causticDir.x * BALL_RADIUS * 0.45,
				BOARD_THICKNESS + 0.0015,
				ball.z - causticDir.z * BALL_RADIUS * 0.45
			);
			entry.caustic.visible = !ball.stuck;
		}
		for (const id of [...ballMeshes.keys()]) {
			if (!alive.has(id)) removeBallMesh(id);
		}
	}

	// ---- 全埋めの演出（裏へ落ちて、いいね！枠へ飛ぶ） -----------------------
	const flying: Flying[] = [];
	/** 枠に溜まった玉（上限を超えたら古い順に見えなくする）。 */
	const saved: ClearMarble[] = [];
	const SAVED_LIMIT = 24;
	let celebrateDone: (() => void) | null = null;

	function celebrate(holePositions: Array<{ x: number; z: number }>, done?: () => void) {
		celebrateDone = done ?? null;
		holePositions.forEach((from, index) => {
			const marble = kit.create(index % MARBLE_SKINS.length);
			boardGroup.add(marble.group);
			marble.group.position.set(from.x, STUCK_CENTER_Y, from.z);
			flying.push({
				marble,
				from: new THREE.Vector3(from.x, STUCK_CENTER_Y, from.z),
				to: trayCenter.clone(),
				t: 0,
				delay: 0.05 + index * 0.045,
				arc: 0.5 + (index % 3) * 0.06
			});
		});
	}

	function reset() {
		for (const item of flying) {
			boardGroup.remove(item.marble.group);
		}
		flying.length = 0;
		savedGroup.clear();
		saved.length = 0;
		celebrateDone = null;
		for (const id of [...ballMeshes.keys()]) removeBallMesh(id);
	}

	function stepFlying(dt: number) {
		for (let i = flying.length - 1; i >= 0; i--) {
			const item = flying[i];
			if (item.delay > 0) {
				item.delay -= dt;
				continue;
			}
			item.t = Math.min(1, item.t + dt / CLEAR_FLIGHT);
			const ease = item.t * item.t * (3 - 2 * item.t);
			const p = item.from.clone().lerp(item.to, ease);
			p.y += Math.sin(ease * Math.PI) * item.arc;
			// 盤の傾きと持ち上げを外して、画面（世界）座標で飛ばす。
			p.applyMatrix4(tip).applyMatrix4(boardLift);
			scene.add(item.marble.group);
			item.marble.group.position.copy(p);
			item.marble.group.rotation.z += dt * 6;
			if (item.t >= 1) {
				// 枠に着いた玉は、カウントしても消さずに溜めて見せる。
				scene.remove(item.marble.group);
				if (saved.length < SAVED_LIMIT) {
					savedGroup.add(item.marble.group);
					const slot = saved.length;
					const cols = 4;
					item.marble.group.position.set(
						((slot % cols) - (cols - 1) / 2) * (BALL_RADIUS * 2.3),
						0.02 + Math.floor(slot / cols) * (BALL_RADIUS * 1.5),
						(Math.floor(slot / cols) % 2 === 0 ? -1 : 1) * BALL_RADIUS
					);
					item.marble.group.rotation.set(0, slot * 0.7, 0);
					saved.push(item.marble);
				}
				flying.splice(i, 1);
			}
		}
		if (flying.length === 0 && celebrateDone) {
			const done = celebrateDone;
			celebrateDone = null;
			done();
		}
	}

	return {
		resize(next: Viewport) {
			renderer.setSize(next.width, next.height, false);
			fitCamera(Math.max(0.1, next.width / Math.max(1, next.height)));
		},
		sync,
		celebrate,
		reset,
		render(dt: number) {
			stepFlying(dt);
			renderer.render(scene, camera);
		},
		dispose() {
			for (const item of flying) scene.remove(item.marble.group);
			flying.length = 0;
			ballMeshes.clear();
			for (const d of disposables) d.dispose();
			env.dispose();
			renderer.dispose();
		},
		__debug: { trayCenter, framePoints, camera, boardGroup }
	};
}
