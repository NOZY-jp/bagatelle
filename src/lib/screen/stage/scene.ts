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
import { buildStripGeometry, createBentWoodMaterial } from '../../lab/corinth/bendwood';
import { createPinField } from '../../lab/corinth/pins';
import { makeCausticTexture, makePaperTexture } from '../../lab/marble/textures';
import { createCraftWoodMaterial } from '../../lab/wood/material';
import { type StageBall } from './physics';
import { returnRoute } from './layout';
import { archLayout, archPath } from './arch';
import { BALL_RADIUS, BOARD_THICKNESS, type StageDefinition } from '../stages/types';

export type Viewport = { width: number; height: number };

export type StageScene = {
	resize(viewport: Viewport): void;
	/** 画面のクリック位置を板面座標にする（Raycaster。板の傾きも込み）。 */
	boardPointAt(clientX: number, clientY: number): { x: number; z: number } | null;
	/** 物理の玉を描く。 */
	sync(balls: StageBall[]): void;
	/** 発射の溜め（0..1）。レーンの中の玉のあたりが光る。 */
	setCharge(value: number): void;
	/** 切り替え時のリセット（描いている玉を消す）。 */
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
		/** 板の面（穴の開口）そのもの。クリックの拾い上げに使う。 */
		boardMesh: THREE.Mesh;
		/** いま描いているビー玉の板面座標（検証用）。 */
		ballPositions(): Array<{ id: number; x: number; y: number; z: number; stuck: boolean }>;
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

/**
 * 当たりポケットの焼き印。ハズレ（payout 0）は木のまま何も刷らない。
 *
 * 全部のポケットに数字があると「0 も当たりの一種」に見えて、当たりが
 * 目立たない。数字があるのは当たりだけ、が工作盤の読み方。
 */
function makeNumberTexture(payout: number): THREE.CanvasTexture {
	const size = 256;
	const canvas = document.createElement('canvas');
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Could not create pocket number texture');

	ctx.clearRect(0, 0, size, size);
	// 焼き印の円。木に焼いた丸。
	ctx.fillStyle = 'rgba(176, 106, 42, 0.9)';
	ctx.beginPath();
	ctx.arc(size / 2, size / 2, size * 0.42, 0, Math.PI * 2);
	ctx.fill();

	ctx.fillStyle = '#fff6e6';
	ctx.font = `700 ${Math.round(size * 0.46)}px ui-rounded, "Hiragino Maru Gothic ProN", system-ui, sans-serif`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(String(payout), size / 2, size / 2 + size * 0.03);

	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.anisotropy = 4;
	return tex;
}

/**
 * 溜めの光（柔らかい楕円）。蓋の板の上に加算で重ねる。
 *
 * 四角い面を光らせると「板が白く塗られた」に見える。中央が明るく
 * 縁が transparent に落ちるテクスチャを敷くと、下から光が漏れている
 * ように読める。
 */
function makeChargeGlowTexture(size = 128): THREE.CanvasTexture {
	const canvas = document.createElement('canvas');
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Could not create charge glow texture');
	const half = size / 2;
	const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
	grad.addColorStop(0, 'rgba(255,255,255,0.7)');
	grad.addColorStop(0.45, 'rgba(255,255,255,0.32)');
	grad.addColorStop(0.82, 'rgba(255,255,255,0.08)');
	grad.addColorStop(1, 'rgba(255,255,255,0)');
	ctx.fillStyle = grad;
	ctx.fillRect(0, 0, size, size);
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

/**
 * 玉の真下に落とす柔らかい接地影。
 *
 * ガラス玉は `transmission` を使うので不透明パスの影を落とさず（影のパスが
 * 玉のコアを透かせない）、転がっていても板から浮いて見える。コリント盤の
 * 小径玉は「板に接している」ことが読みの要なので、板の目を濃くしすぎない
 * 淡い陰を 1 枚、玉と同じ位置に敷く。caustic（明るい輪）はその外側に置く。
 */
function makeContactShadowTexture(size = 128): THREE.CanvasTexture {
	const canvas = document.createElement('canvas');
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Could not create contact shadow texture');
	const half = size / 2;
	const gradient = ctx.createRadialGradient(half, half, 0, half, half, half);
	gradient.addColorStop(0, 'rgba(34,22,12,0.5)');
	gradient.addColorStop(0.45, 'rgba(34,22,12,0.34)');
	gradient.addColorStop(0.75, 'rgba(40,28,16,0.12)');
	gradient.addColorStop(1, 'rgba(40,28,16,0)');
	ctx.fillStyle = gradient;
	ctx.fillRect(0, 0, size, size);
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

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

	/** 板面座標のまま、指定した親に木の板を足す。 */
	function addBoardTo(
		parent: THREE.Object3D,
		w: number,
		h: number,
		d: number,
		x: number,
		y: number,
		z: number,
		offset: [number, number, number],
		knot = false
	) {
		const geo = new RoundedBoxGeometry(w, h, d, 3, CHAMFER);
		const mat = createCraftWoodMaterial({
			offset: new THREE.Vector3(offset[0], offset[1], offset[2]),
			knot
		});
		disposables.push(geo, mat);
		const mesh = new THREE.Mesh(geo, mat);
		mesh.position.set(x, y, z);
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		parent.add(mesh);
		return mesh;
	}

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
	// ポケットの列は `board.pocketSpan` の範囲に並ぶ（右のレーンを避ける）。
	const pocketStart = stage.board.pocketSpan?.from ?? -pocketTotal / 2;
	const pocketTroughZ = frontZ + 0.2;
	const pocketFloorY = BOARD_THICKNESS - 0.13;
	let cursor = pocketStart;
	for (let i = 0; i < stage.pockets.length; i++) {
		const pocket = stage.pockets[i];
		const centre = cursor + pocket.width / 2;

		// 数字。当たりのポケットだけ、屋根の手前の木に焼き付ける。
		if (pocket.payout > 0) {
			const numberTex = makeNumberTexture(pocket.payout);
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
		}

		// 仕切り板。最後のポケットの右には置かない。
		cursor += pocket.width;
		if (i < stage.pockets.length - 1) {
			addBoard(0.035, 0.26, 0.44, cursor, pocketFloorY + 0.13, pocketTroughZ, [i * 0.3, 0.1, i * 0.4]);
		}
	}

	// 桶の底、左右の壁、手前の縁。桶は `pocketSpan` の範囲に置く。
	const pocketCentre = pocketStart + pocketTotal / 2;
	addBoard(
		pocketTotal + 0.07,
		0.06,
		0.5,
		pocketCentre,
		pocketFloorY - 0.03,
		pocketTroughZ,
		[0.4, 0.2, 1.5]
	);
	addBoard(0.06, 0.26, 0.5, pocketStart - 0.03, pocketFloorY + 0.13, pocketTroughZ, [0.8, 0.2, 0.5]);
	addBoard(
		0.06,
		0.26,
		0.5,
		pocketStart + pocketTotal + 0.03,
		pocketFloorY + 0.13,
		pocketTroughZ,
		[0.5, 0.3, 0.9]
	);
	addBoard(
		pocketTotal + 0.12,
		0.14,
		0.05,
		pocketCentre,
		pocketFloorY + 0.2,
		pocketTroughZ + 0.26,
		[1.1, 0.2, 0.3]
	);

	// 屋根の見える面（板の上から見える、木の被せ板）。
	// 桶に入った玉はこの下へ転がり込んで隠れる。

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
		// 開口の内側を一段暗い土台（ライナー）で縁取る。板の切り口の木口は
		// 明るい面として残し、その下が暗いので「本当に開いている」と読める。
		// 見える穴の深さ。玉の下半分（0.08）がちょうど収まる深さにして、
		// 底の暗い円盤が玉の真下に来るようにする。ここを深くすると、
		// 板の裏を通る樋が見えてしまう。
		const depth = 0.08;
		const bottomGeo = new THREE.CircleGeometry(hole.radius * 0.96, 40);
		bottomGeo.rotateX(-Math.PI / 2);
		const bottom = new THREE.Mesh(bottomGeo, recessMat);
		bottom.position.set(hole.x, BOARD_THICKNESS - depth, hole.z);
		holeGroup.add(bottom);
		disposables.push(bottomGeo);

		const wallGeo = new THREE.CylinderGeometry(
			hole.radius * 0.98,
			hole.radius * 0.9,
			depth,
			40,
			1,
			true
		);
		const wall = new THREE.Mesh(wallGeo, recessMat);
		wall.position.set(hole.x, BOARD_THICKNESS - depth / 2, hole.z);
		wall.scale.x = -1;
		holeGroup.add(wall);
		disposables.push(wallGeo);

		// 面取りした縁（板の切り口の明るい面）。
		const lipGeo = new THREE.RingGeometry(hole.radius * 0.98, hole.radius * 1.12, 40);
		lipGeo.rotateX(-Math.PI / 2);
		const lip = new THREE.Mesh(lipGeo, lipMat);
		lip.position.set(hole.x, BOARD_THICKNESS + 0.0012, hole.z);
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

	// ---- 右のレーンと曲げ木アーチ ------------------------------------------
	const archSpec = archLayout(stage.board);
	const arch = archSpec.arch;
	const lane = archSpec.lane;

	// 曲げ木。`/lab/corinth` と同じ帯を、この盤の座標で張る。
	{
		const path = archPath(archSpec);
		const strip = buildStripGeometry(path, {
			height: arch.height,
			thickness: arch.thickness
		});
		const stripMat = createBentWoodMaterial({ seed: 2.4, tone: 1.0, strip: true });
		disposables.push(strip.geometry, stripMat);
		const stripMesh = new THREE.Mesh(strip.geometry, stripMat);
		stripMesh.name = 'bent-arch';
		stripMesh.position.y = BOARD_THICKNESS;
		stripMesh.castShadow = true;
		stripMesh.receiveShadow = true;
		boardGroup.add(stripMesh);
	}

	// レーンの仕切り。玉が当たる面をレーンの内側に合わせる。
	{
		const laneLength = Math.abs(lane.z1 - lane.z0);
		if (laneLength > 0.05) {
			addBoardTo(
				boardGroup,
				lane.thickness,
				lane.height,
				laneLength,
				lane.wallX - lane.thickness / 2,
				BOARD_THICKNESS + lane.height / 2,
				(lane.z0 + lane.z1) / 2,
				[0.6, 1.1, 0.4],
				true
			);
		}
	}

	// ---- レーンの蓋（上から被せて隠す） ------------------------------------
	//
	// 右のレーンは盤の下から玉が上がってくる通り道で、上から工作木材の
	// 板を乗せて隠す。見えるのは「板の下に玉が入って、上から出てくる」
	// ところだけ。蓋は仕切りの上端に載せ、レーンの幅（仕切り〜右の枠板）
	// いっぱいに張る。手前の端は桟で塞ぎ、奥はアーチの入口で切る。
	{
		const coverLength = Math.abs(lane.z1 - lane.coverZ0);
		if (coverLength > 0.05) {
			// 仕切りの左の面から右の枠板の内側まで。
			const coverLeft = lane.wallX - lane.coverOverhang;
			const coverRight = stage.board.innerHalfX + 0.02;
			const coverWidth = coverRight - coverLeft;
			addBoardTo(
				boardGroup,
				coverWidth,
				lane.coverThickness,
				coverLength,
				(coverLeft + coverRight) / 2,
				BOARD_THICKNESS + lane.coverY + lane.coverThickness / 2,
				(lane.coverZ0 + lane.z1) / 2,
				[2.6, 1.4, 0.6],
				true
			);
		}
	}

	// 溜めの見え方。玉は蓋の下に隠れているので、押しているあいだ
	// **蓋の板の上がほんのり明るく**なる（下で玉が弾んで光が漏れる、と
	// いう読み方）。プランジャーは無いので、これが溜めの唯一の合図。
	// 面の光（加算）で描く。点光源では白い木の上で見えなかった。
	const glowWidth = stage.board.innerHalfX - lane.wallX + 0.1;
	const glowGeo = new THREE.PlaneGeometry(
		glowWidth,
		glowWidth * 1.5
	);
	glowGeo.rotateX(-Math.PI / 2);
	const glowMat = new THREE.MeshBasicMaterial({
		map: makeChargeGlowTexture(),
		color: '#ffb85c',
		transparent: true,
		opacity: 0,
		depthWrite: false,
		blending: THREE.AdditiveBlending
	});
	disposables.push(glowGeo, glowMat);
	const chargeGlow = new THREE.Mesh(glowGeo, glowMat);
	chargeGlow.position.set(
		(lane.wallX + stage.board.innerHalfX) / 2,
		BOARD_THICKNESS + lane.coverY + lane.coverThickness + 0.002,
		(lane.coverZ0 + lane.z1) / 2
	);
	boardGroup.add(chargeGlow);
	let chargeTarget = 0;
	let chargeLevel = 0;

	// ---- いいね！枠（画面左） ---------------------------------------------
	//
	// 枠は板の面座標のまま、板の左の外側に置く。物理も同じ寸法で床と壁を
	// 持っているので、玉は樋からこの枠へ転がり込んで、そのまま溜まる。
	const route = returnRoute(stage);
	const { tray: traySpec } = route;
	const trayX = traySpec.x;
	const trayZ = traySpec.z;
	const trayHalfX = traySpec.halfX;
	const trayHalfZ = traySpec.halfZ;
	const trayFloorY = traySpec.floorY;
	const trayWallHeight = traySpec.wallHeight;
	const trayWallThickness = traySpec.wallThickness;

	const tray = new THREE.Group();
	boardGroup.add(tray);

	// 床板。上面が trayFloorY。
	addBoardTo(
		tray,
		trayHalfX * 2,
		0.1,
		trayHalfZ * 2,
		trayX,
		trayFloorY - 0.05,
		trayZ,
		[2.2, 0.4, 0.9]
	);
	const railY = trayFloorY + trayWallHeight / 2;
	const rail = (w: number, d: number, x: number, z: number, offset: [number, number, number]) =>
		addBoardTo(tray, w, trayWallHeight, d, x, railY, z, offset);
	// 左・奥・手前。
	rail(
		trayWallThickness,
		trayHalfZ * 2,
		trayX - trayHalfX + trayWallThickness / 2,
		trayZ,
		[1.6, 0.2, 2.0]
	);
	rail(
		trayHalfX * 2,
		trayWallThickness,
		trayX,
		trayZ - trayHalfZ + trayWallThickness / 2,
		[1.4, 0.3, 1.7]
	);
	rail(
		trayHalfX * 2,
		trayWallThickness,
		trayX,
		trayZ + trayHalfZ - trayWallThickness / 2,
		[1.9, 0.2, 1.5]
	);

	// 右壁（盤面側）は樋が入る開口を残して 3 枚に割る。
	const rightX = trayX + trayHalfX - trayWallThickness / 2;
	const mouth0 = traySpec.mouthZ0;
	const mouth1 = traySpec.mouthZ1;
	const backSpan = mouth0 - (trayZ - trayHalfZ);
	if (backSpan > 0.02) {
		rail(trayWallThickness, backSpan, rightX, trayZ - trayHalfZ + backSpan / 2, [1.2, 0.4, 1.1]);
	}
	const frontSpan = trayZ + trayHalfZ - mouth1;
	if (frontSpan > 0.02) {
		rail(trayWallThickness, frontSpan, rightX, mouth1 + frontSpan / 2, [1.5, 0.2, 1.9]);
	}
	// 開口より上（玉が飛び出さないための桟）。
	const aboveHeight = Math.max(
		0.04,
		trayFloorY + trayWallHeight * 2 - traySpec.mouthTopY
	);
	addBoardTo(
		tray,
		trayWallThickness,
		aboveHeight,
		mouth1 - mouth0,
		rightX,
		traySpec.mouthTopY + aboveHeight / 2,
		(mouth0 + mouth1) / 2,
		[0.9, 0.5, 1.3]
	);

	// 樋（板の裏の帰り道）。板のすぐ下を左へ下る浅い溝で、枠の開口へ入る。
	const { chute } = route;
	const chuteLength = chute.x1 - chute.x0;
	const chuteGeo = new RoundedBoxGeometry(
		chuteLength,
		chute.thickness,
		chute.z1 - chute.z0,
		2,
		CHAMFER * 0.5
	);
	const chuteMat = createCraftWoodMaterial({
		offset: new THREE.Vector3(3.1, 0.7, 1.4),
		knot: false
	});
	disposables.push(chuteGeo, chuteMat);
	const chuteMesh = new THREE.Mesh(chuteGeo, chuteMat);
	chuteMesh.position.set(chute.centreX, chute.centreTopY - chute.thickness / 2, (chute.z0 + chute.z1) / 2);
	chuteMesh.rotation.z = chute.tilt;
	chuteMesh.receiveShadow = true;
	chuteMesh.castShadow = true;
	boardGroup.add(chuteMesh);
	// 樋の側板（描画）。玉が落ちないことを見せる。
	for (const z of [chute.z0, chute.z1]) {
		const outward = z === chute.z0 ? -1 : 1;
		const skirtGeo = new RoundedBoxGeometry(chuteLength, 0.1, 0.03, 2, CHAMFER * 0.4);
		const skirtMat = createCraftWoodMaterial({
			offset: new THREE.Vector3(2.4, 0.6, 0.8),
			knot: false
		});
		disposables.push(skirtGeo, skirtMat);
		const skirt = new THREE.Mesh(skirtGeo, skirtMat);
		skirt.position.set(
			chute.centreX,
			chute.centreTopY + 0.05,
			(chute.z0 + chute.z1) / 2 + outward * ((chute.z1 - chute.z0) / 2 + 0.015)
		);
		skirt.rotation.z = chute.tilt;
		boardGroup.add(skirt);
	}

	// ---- 下部ポケットの屋根 ------------------------------------------------
	// 桶に入った玉はこの木の下へ転がり込み、隠れてから回収される。
	// 数字は屋根の手前に焼き付けて、当たりのポケットだけ見せる。
	{
		const pocket = route.pocket;
		const roofWidth = stage.pockets.reduce((sum, p) => sum + p.width, 0);
		addBoardTo(
			boardGroup,
			roofWidth + 0.14,
			pocket.roofThickness,
			pocket.roofZ1 - pocket.roofZ0,
			pocketStart + roofWidth / 2,
			pocket.roofY + pocket.roofThickness / 2,
			(pocket.roofZ0 + pocket.roofZ1) / 2,
			[1.3, 0.8, 2.1]
		);
	}

	const trayCenter = new THREE.Vector3(trayX, trayFloorY + 0.12, trayZ);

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
	for (const x of [trayX - trayHalfX, trayX + trayHalfX]) {
		for (const z of [trayZ - trayHalfZ, trayZ + trayHalfZ]) {
			framePoints.push(
				new THREE.Vector3(x, trayFloorY, z).applyMatrix4(tip).applyMatrix4(boardLift)
			);
		}
	}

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

	// 接地陰は caustic より下（板の面のすぐ上）に敷く。
	const shadowTex = makeContactShadowTexture();
	disposables.push(shadowTex);
	const shadowGroup = new THREE.Group();
	shadowGroup.position.y = 0.0008;
	boardGroup.add(shadowGroup);

	const ballMeshes = new Map<
		number,
		{ marble: ClearMarble; caustic: THREE.Mesh; shadow: THREE.Mesh }
	>();
	/** 前フレームの位置（転がりを回転に変える）。 */
	const lastPositions = new Map<number, { x: number; z: number }>();
	const causticGeometry = new THREE.PlaneGeometry(BALL_RADIUS * 2.6, BALL_RADIUS * 2.6);
	disposables.push(causticGeometry);
	const shadowGeometry = new THREE.PlaneGeometry(BALL_RADIUS * 3.2, BALL_RADIUS * 3.2);
	disposables.push(shadowGeometry);
	const shadowMaterial = new THREE.MeshBasicMaterial({
		map: shadowTex,
		transparent: true,
		depthWrite: false,
		// 板の目を潰さない。影は陰影ではなく「接している」ことの合図。
		opacity: 0.8,
		polygonOffset: true,
		polygonOffsetFactor: -1
	});
	disposables.push(shadowMaterial);

	function addBallMesh(id: number, skin: number) {
		const marble = kit.create(skin % MARBLE_SKINS.length);
		// MarbleKit は「まだ使われていない」印に visible = false で返す。
		// `/lab/corinth` は毎フレーム true に戻すが、ここで戻し忘れると
		// 玉が物理で動いているのに 1 枚も描かれない（実機テストで発見）。
		marble.group.visible = true;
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
		const shadow = new THREE.Mesh(shadowGeometry, shadowMaterial);
		shadow.rotation.x = -Math.PI / 2;
		shadowGroup.add(shadow);
		const entry = { marble, caustic, shadow };
		ballMeshes.set(id, entry);
		return entry;
	}

	function removeBallMesh(id: number) {
		const entry = ballMeshes.get(id);
		if (!entry) return;
		boardGroup.remove(entry.marble.group);
		causticGroup.remove(entry.caustic);
		shadowGroup.remove(entry.shadow);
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
			entry.marble.group.visible = true;
			entry.marble.group.scale.setScalar(1);
			// 位置は物理がそのまま持っている。穴に座った玉も、裏の樋を
			// 転がっている玉も、枠に溜まった玉も、すべてここを通る。
			entry.marble.group.position.set(ball.x, ball.y, ball.z);
			// 転がりが見えるように、速度ではなく位置の差分で回す。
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

			// 接地の陰と caustic は板の面の上にいる間だけ。
			const onBoard =
				!ball.returning && ball.y > BOARD_THICKNESS - 0.02 && ball.y < BOARD_THICKNESS + 0.4;
			entry.caustic.visible = onBoard && !ball.stuck;
			entry.shadow.visible = onBoard;
			entry.caustic.position.set(
				ball.x - causticDir.x * BALL_RADIUS * 0.45,
				BOARD_THICKNESS + 0.0015,
				ball.z - causticDir.z * BALL_RADIUS * 0.45
			);
			entry.shadow.position.set(ball.x, BOARD_THICKNESS + 0.0006, ball.z);
		}
		for (const id of [...ballMeshes.keys()]) {
			if (!alive.has(id)) removeBallMesh(id);
		}
		for (const id of [...lastPositions.keys()]) {
			if (!alive.has(id)) lastPositions.delete(id);
		}
	}

	/** 切り替え時のリセット。 */
	function reset() {
		for (const id of [...ballMeshes.keys()]) removeBallMesh(id);
		lastPositions.clear();
	}

	// ---- 画面座標 → 板面座標 -------------------------------------------------
	/**
	 * クリック位置から板の面（y = BOARD_THICKNESS）への交点を求める。
	 * カメラは透視投影で、板は傾けて置かれているので、画面の高さを z に
	 * 比例させる近似ではどうやってもずれる（実機テストで発見）。
	 * レイを板グループのローカル座標へ移してから面と交わらせる。
	 */
	const raycaster = new THREE.Raycaster();
	const ndc = new THREE.Vector2();
	const pickPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BOARD_THICKNESS);
	const pickMatrix = new THREE.Matrix4();
	const pickHit = new THREE.Vector3();
	function boardPointAt(clientX: number, clientY: number): { x: number; z: number } | null {
		const rect = renderer.domElement.getBoundingClientRect();
		if (rect.width < 1 || rect.height < 1) return null;
		ndc.set(
			((clientX - rect.left) / rect.width) * 2 - 1,
			-((clientY - rect.top) / rect.height) * 2 + 1
		);
		boardGroup.updateMatrixWorld(true);
		camera.updateMatrixWorld();
		raycaster.setFromCamera(ndc, camera);
		pickMatrix.copy(boardGroup.matrixWorld).invert();
		const local = raycaster.ray.clone().applyMatrix4(pickMatrix);
		const hit = local.intersectPlane(pickPlane, pickHit);
		if (!hit) return null;
		if (Math.abs(hit.x) > outerHalfX || hit.z < backZ - wallThickness || hit.z > frontZ + 0.5) {
			return null;
		}
		return { x: hit.x, z: hit.z };
	}

	return {
		resize(next: Viewport) {
			renderer.setSize(next.width, next.height, false);
			fitCamera(Math.max(0.1, next.width / Math.max(1, next.height)));
		},
		sync,
		boardPointAt,
		reset,
		render(dt: number) {
			// 溜めの光は、引きに合わせて滑らかに明るくなる。
			chargeLevel += (chargeTarget - chargeLevel) * Math.min(1, dt * 14);
			glowMat.opacity = chargeLevel * 0.42;
			renderer.render(scene, camera);
		},
		setCharge(value: number) {
			chargeTarget = Math.min(1, Math.max(0, value));
		},
		dispose() {
			ballMeshes.clear();
			for (const d of disposables) d.dispose();
			env.dispose();
			renderer.dispose();
		},
		__debug: {
			trayCenter,
			framePoints,
			camera,
			boardGroup,
			boardMesh,
			ballPositions: () =>
				[...ballMeshes.entries()].map(([id, entry]) => ({
					id,
					x: entry.marble.group.position.x,
					y: entry.marble.group.position.y,
					z: entry.marble.group.position.z,
					stuck: entry.marble.group.position.y < 0.2
				}))
		}
	};
}
