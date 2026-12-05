/**
 * ステージの描画。完成済みの工作素材（`/lab`）を組み合わせる。
 *
 * - 板と枠・仕切り: `createCraftWoodMaterial`（無垢材の板目・木口・挽き目）
 * - 立ち真鍮釘: `/lab/corinth` の `createPinField`（レンズ型の丸頭・軸・根元）
 * - 輪ゴム: `/lab/corinth` の `createBumperField`（平帯断面・接線で張る・弾性）
 * - ビー玉: `/lab/corinth` の `MarbleKit`（クリア小径ガラス＋3枚リボン）
 *
 * この画面は**筐体だけ**を見せる。いいね！枠は別ページ `/likes` にあり、
 * 全埋めで穴から抜けた玉は板の裏へ落ちて、盤の下で消える。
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
import { hangingRingLayout, type HangingRingState } from './hanging-ring';
import { createHangingRingField } from './hanging-ring-mesh';
import { HOLE_LINER_INSET, HOLE_SEGMENTS, stageLayout } from './layout';
import { SPINNER_AXLE_STAND } from './spinner';
import { createSpinnerField } from './spinner-mesh';
import { archLayout, archPath } from './arch';
import { createConfetti } from './confetti';
import { BALL_RADIUS, BOARD_THICKNESS, NAIL_RADIUS, type StageDefinition } from '../stages/types';

export type Viewport = { width: number; height: number };

export type StageScene = {
	/** Resources used to compose the cabinets into one rendered world. */
	readonly view: {
		framePoints: THREE.Vector3[];
		camera: THREE.OrthographicCamera;
		world: THREE.Scene;
		renderer: THREE.WebGLRenderer;
		boardGroup: THREE.Group;
	};
	/** Compile and upload all participant skins before accepting a shot. */
	prepare(): Promise<void>;
	resize(viewport: Viewport): void;
	/** 画面のクリック位置を板面座標にする（Raycaster。板の傾きも込み）。 */
	boardPointAt(clientX: number, clientY: number): { x: number; z: number } | null;
	/** 物理の玉・風車・吊りリングを描く。 */
	sync(
		balls: StageBall[],
		spinnerAngles: readonly number[],
		hangingRings?: readonly HangingRingState[]
	): void;
	/** 発射の溜め（0..1）。レーンの中の玉のあたりが光る。 */
	setCharge(value: number): void;
	/** 鹿威しの羽根を物理の角度に合わせる（rad、逆 T 字が 0）。 */
	setShishiAngles(states: Array<{ id: string; angle: number }>): void;
	/** 穴の暗い底の表示を物理の受け皿状態と同期する（全埋め解除中は非表示）。 */
	setHoleBottomsVisible(visible: boolean): void;
	/** 全埋めのお祝い（デバッグ時も同じ演出）。 */
	celebrate(): void;
	/** 切り替え時のリセット（描いている玉を消す）。 */
	reset(): void;
	render(dt: number, draw?: boolean): void;
	dispose(): void;
	/** テストと目視のためのフック。 */
	__debug: {
		/** カメラが収めている点（スクリーンショットの検証用）。 */
		framePoints: THREE.Vector3[];
		camera: THREE.OrthographicCamera;
		boardGroup: THREE.Group;
		/** 板の面（穴の開口）そのもの。クリックの拾い上げに使う。 */
		boardMesh: THREE.Mesh;
		pocketNumbers(): Array<{ payout: number; visible: boolean }>;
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
	let glowTex: THREE.CanvasTexture | null = null;

	try {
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
		glowTex = new THREE.CanvasTexture(glowCanvas);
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
		return { texture: rt.texture, dispose: () => rt.dispose() };
	} finally {
		glowTex?.dispose();
		for (const g of geometries) g.dispose();
		for (const m of materials) m.dispose();
		pmrem.dispose();
	}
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
	viewport: Viewport,
	sharedRenderer?: THREE.WebGLRenderer
): StageScene {
	const renderer = sharedRenderer ?? new THREE.WebGLRenderer({ canvas, antialias: true });
	const disposables: Array<{ dispose: () => void }> = [];
	let env: { texture: THREE.Texture; dispose: () => void } | null = null;
	try {
	const confetti = createConfetti(viewport);
	disposables.push(confetti);
	renderer.setPixelRatio(drawingPixelRatio(viewport.width, viewport.height));
	renderer.setSize(viewport.width, viewport.height, false);
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.05;
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFShadowMap;

	const scene = new THREE.Scene();
	scene.background = new THREE.Color('#e6dfd3');
	env = createStudioEnvironment(renderer);
	scene.environment = env.texture;

	const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.05, 90);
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

	const route = stageLayout(stage);

	// 底板。盤面の穴は「板に空いた開口」として切り抜く（穴の中を暗い筒で見せる）。
	// 物理と同じ `route.holes` の有効半径を使い、見た目と当たりを完全に一致させる。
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
		for (const hole of route.holes) {
			const cut = new THREE.Path();
			cut.absarc(hole.x, hole.z, hole.radius, 0, Math.PI * 2, true);
			boardShape.holes.push(cut);
		}
	}
	const boardGeometry = new THREE.ExtrudeGeometry(boardShape, {
		depth: BOARD_THICKNESS,
		bevelEnabled: false,
		// 円弧は Three.js が curveSegments の 2 倍で分割するため、物理の HOLE_SEGMENTS と揃える。
		curveSegments: HOLE_SEGMENTS / 2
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
	const pocketNumbers: Array<{ payout: number; mesh: THREE.Mesh }> = [];
	for (let i = 0; i < stage.pockets.length; i++) {
		const pocket = stage.pockets[i];
		const centre = cursor + pocket.width / 2;

		// Burn the payout onto the roof's top. The trough floor is occluded by
		// the roof/near rim even with a shallow camera angle.
		if (pocket.payout > 0) {
			const numberTex = makeNumberTexture(pocket.payout);
			disposables.push(numberTex);
			const roof = route.pocket;
			const numberSize = Math.min(pocket.width * 0.62, (roof.roofZ1 - roof.roofZ0) * 0.88, 0.44);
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
			number.name = `pocket-number-${i}-${pocket.payout}`;
			number.position.set(
				centre,
				roof.roofY + roof.roofThickness + 0.004,
				(roof.roofZ0 + roof.roofZ1) / 2
			);
			boardGroup.add(number);
			pocketNumbers.push({ payout: pocket.payout, mesh: number });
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
		metalness: 0,
		side: THREE.DoubleSide
	});
	const lipMat = new THREE.MeshStandardMaterial({
		color: '#c2a87e',
		roughness: 0.55,
		metalness: 0.05
	});
	disposables.push(recessMat, lipMat);
	const holeBottoms: THREE.Mesh[] = [];
	for (const hole of route.holes) {
		// 開口の内側を一段暗い土台（ライナー）で縁取る。板の切り口の木口は
		// 明るい面として残し、その下が暗いので「本当に開いている」と読める。
		// 見える穴の深さは玉の下半分＋わずかな余白にし、底の暗い円盤が玉にめり込まないようにする。
		const depth = BALL_RADIUS + 0.004;
		const linerRadius = hole.radius - HOLE_LINER_INSET;
		const bottomGeo = new THREE.CircleGeometry(linerRadius, HOLE_SEGMENTS);
		bottomGeo.rotateX(-Math.PI / 2);
		const bottom = new THREE.Mesh(bottomGeo, recessMat);
		bottom.position.set(hole.x, BOARD_THICKNESS - depth, hole.z);
		holeGroup.add(bottom);
		holeBottoms.push(bottom);
		disposables.push(bottomGeo);

		// 内壁は垂直円筒にして、全埋め落下時に下端で狭まって干渉しないようにする。
		const wallGeo = new THREE.CylinderGeometry(
			linerRadius,
			linerRadius,
			depth,
			HOLE_SEGMENTS,
			1,
			true
		);
		const wall = new THREE.Mesh(wallGeo, recessMat);
		wall.position.set(hole.x, BOARD_THICKNESS - depth / 2, hole.z);
		holeGroup.add(wall);
		disposables.push(wallGeo);

		// 面取りした縁（開口の外側に置き、開口内へ張り出させない）。
		const lipGeo = new THREE.RingGeometry(hole.radius, hole.radius + 0.009, HOLE_SEGMENTS);
		lipGeo.rotateX(-Math.PI / 2);
		const lip = new THREE.Mesh(lipGeo, lipMat);
		lip.position.set(hole.x, BOARD_THICKNESS + 0.0012, hole.z);
		holeGroup.add(lip);
		disposables.push(lipGeo);
	}

	// ---- 立ち真鍮釘 ---------------------------------------------------------
	const spinners = stage.spinners ?? [];
	const hangingRings = stage.hangingRings ?? [];
	if (stage.nails.length > 0 || spinners.length > 0 || hangingRings.length > 0) {
		const pins = stage.nails.map((nail, index) => {
			const seed = (index * 2.399963) % (Math.PI * 2);
			return {
				x: nail.x,
				z: nail.z,
				radius: NAIL_RADIUS + ((index * 37) % 11) * 0.00008,
				stand: 0.2 + (((index * 53) % 13) - 6) * 0.0013,
				lean: 0.008 + ((index * 29) % 17) * 0.0011,
				leanDir: seed,
				spin: seed * 1.7,
				tone: ((index * 71) % 97) / 97
			};
		});
		for (const spinner of spinners) {
			// 真鍮釘は既存と同じ。軸がぶれないよう垂直に打つ。
			pins.push({
				x: spinner.x,
				z: spinner.z,
				radius: NAIL_RADIUS,
				stand: SPINNER_AXLE_STAND,
				lean: 0,
				leanDir: 0,
				spin: 0,
				tone: 0.5
			});
		}
		for (const ring of hangingRings) {
			const layout = hangingRingLayout(ring);
			// 吊りリングの支点釘。糸を丸頭の下に巻けるよう垂直に打つ。
			pins.push({
				x: ring.x,
				z: ring.z,
				radius: NAIL_RADIUS,
				stand: layout.nailStand,
				lean: 0,
				leanDir: 0,
				spin: 0,
				tone: 0.55
			});
		}
		const field = createPinField(pins);
		field.mesh.position.y = BOARD_THICKNESS;
		boardGroup.add(field.mesh);
		disposables.push(field);
	}

	const spinnerField = createSpinnerField(spinners);
	boardGroup.add(spinnerField.group);
	disposables.push(spinnerField);

	const hangingRingField = createHangingRingField(hangingRings);
	boardGroup.add(hangingRingField.group);
	disposables.push(hangingRingField);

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

	// ---- 鹿威し -------------------------------------------------------------
	//
	// パステルカラーのプラスチック。上から見て逆 T 字で、板の上に釘と同じ
	// 高さで立つ。根元の真鍮釘が y 軸まわりの回転軸。物理は
	// `stage/physics.ts` の回転ジョイントが持ち、ここは `setShishiAngles`
	// で角度を写すだけ（動力は無い）。
	const shishiViews = new Map<string, { group: THREE.Group; pivot: THREE.Group }>();
	for (const part of stage.shishi ?? []) {
		const body = new THREE.Group();
		body.position.set(part.x, BOARD_THICKNESS, part.z);
		const pivot = new THREE.Group();
		body.add(pivot);

		const tint = new THREE.Color(part.tint);
		const plasticMat = new THREE.MeshPhysicalMaterial({
			color: tint,
			roughness: 0.34,
			metalness: 0,
			clearcoat: 0.65,
			clearcoatRoughness: 0.28,
			sheen: 0.25,
			sheenColor: tint.clone().lerp(new THREE.Color('#ffffff'), 0.6)
		});
		disposables.push(plasticMat);

		// 横棒（一直線）。
		const barGeo = new RoundedBoxGeometry(part.width, part.height, part.thickness, 3, 0.012);
		const bar = new THREE.Mesh(barGeo, plasticMat);
		bar.position.y = part.height / 2;
		bar.castShadow = true;
		bar.receiveShadow = true;
		pivot.add(bar);
		disposables.push(barGeo);

		// 縦棒（0° のとき上向き -z）。横棒とで V 字ポケットを作る。
		const stemGeo = new RoundedBoxGeometry(part.thickness, part.height, part.stem, 3, 0.012);
		const stem = new THREE.Mesh(stemGeo, plasticMat);
		stem.position.set(0, part.height / 2, -part.stem / 2);
		stem.castShadow = true;
		pivot.add(stem);
		disposables.push(stemGeo);

		// 根元に刺さった真鍮釘（回転軸）。
		const axleMat = new THREE.MeshStandardMaterial({
			color: '#c8a24a',
			roughness: 0.36,
			metalness: 0.85
		});
		disposables.push(axleMat);
		const axleGeo = new THREE.CylinderGeometry(0.02, 0.02, part.height + 0.02, 16);
		const axle = new THREE.Mesh(axleGeo, axleMat);
		axle.position.y = (part.height + 0.02) / 2;
		axle.castShadow = true;
		body.add(axle);
		disposables.push(axleGeo);
		const headGeo = new THREE.SphereGeometry(0.032, 18, 12);
		const head = new THREE.Mesh(headGeo, axleMat);
		head.position.y = part.height + 0.03;
		head.castShadow = true;
		body.add(head);
		disposables.push(headGeo);

		boardGroup.add(body);
		shishiViews.set(part.id, { group: body, pivot });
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

	// ---- 下部ポケットの屋根 ------------------------------------------------
	// 桶に入った玉はこの木の下へ転がり込み、隠れてから回収される。
	// 数字は屋根の上面に焼き付けて、当たりのポケットだけ見せる。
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

	// ---- カメラ（盤が画面いっぱいに入るように寄せる） -----------------------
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

	const centre = framePoints
		.reduce((acc, p) => acc.add(p), new THREE.Vector3())
		.divideScalar(framePoints.length);
	// Keep the numbered pocket floors visible above the near rim. /phone's
	// 35-degree view hides them, so use an 18-degree tilt from the board normal.
	const VIEW_DIR = new THREE.Vector3(0, 1, Math.tan(18 * Math.PI / 180))
		.normalize().applyMatrix4(tip);

	const fitCamera = (aspect: number) => {
		camera.position.copy(centre).addScaledVector(VIEW_DIR, 20);
		camera.lookAt(centre);
		camera.updateMatrixWorld();
		const points = framePoints.map(p => p.clone().applyMatrix4(camera.matrixWorldInverse));
		const minY = Math.min(...points.map(p => p.y));
		const maxY = Math.max(...points.map(p => p.y));
		const width = 2 * Math.max(...points.map(p => Math.abs(p.x)));
		const height = Math.max((maxY - minY) / 0.97, width / (0.84 * aspect));
		camera.left = -height * aspect / 2;
		camera.right = height * aspect / 2;
		camera.top = (minY + maxY + height) / 2;
		camera.bottom = (minY + maxY - height) / 2;
		camera.updateProjectionMatrix();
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

	async function prepare() {
		// The first visible transmissive marble otherwise compiles programs and
		// uploads geometry during play (measured 100–667 ms RAF gaps). Compile all
		// skin/material combinations while loading, then exercise the real render
		// passes offscreen so transmission/shadow targets are allocated too.
		for (let skin = 0; skin < MARBLE_SKINS.length; skin++) {
			const entry = addBallMesh(-skin - 1, skin);
			entry.marble.group.position.set(0, BOARD_THICKNESS + BALL_RADIUS, 0);
		}
		const target = new THREE.WebGLRenderTarget(64, 64);
		try {
			await renderer.compileAsync(scene, camera);
			renderer.setRenderTarget(target);
			renderer.render(scene, camera);
		} finally {
			renderer.setRenderTarget(null);
			target.dispose();
			for (let skin = 0; skin < MARBLE_SKINS.length; skin++) removeBallMesh(-skin - 1);
		}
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

	function sync(
		balls: StageBall[],
		spinnerAngles: readonly number[],
		hangingRings: readonly HangingRingState[] = []
	) {
		spinnerField.sync(spinnerAngles);
		if (hangingRings.length > 0) hangingRingField.sync(hangingRings);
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
		hangingRingField.reset();
		spinnerField.sync(stage.spinners?.map(spinner => spinner.angle ?? 0) ?? []);
		for (const view of shishiViews.values()) view.pivot.rotation.y = 0;
		for (const bottom of holeBottoms) bottom.visible = true;
		chargeLevel = 0;
		chargeTarget = 0;
		glowMat.opacity = 0;
		confetti.reset();
	}

	// ---- 画面座標 → 板面座標 -------------------------------------------------
	/**
	 * クリック位置から板の面（y = BOARD_THICKNESS）への交点を求める。
	 * 板は傾けて置かれているので、画面の高さを z に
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
		view: { framePoints, camera, world: scene, renderer, boardGroup },
		prepare,
		resize(next: Viewport) {
			renderer.setSize(next.width, next.height, false);
			confetti.resize(next);
			fitCamera(Math.max(0.1, next.width / Math.max(1, next.height)));
		},
		sync,
		boardPointAt,
		reset,
		celebrate: () => confetti.burst(),
		render(dt: number, draw = true) {
			// 溜めの光は、引きに合わせて滑らかに明るくなる。
			chargeLevel += (chargeTarget - chargeLevel) * Math.min(1, dt * 14);
			glowMat.opacity = chargeLevel * 0.42;
			if (draw) {
				renderer.render(scene, camera);
				confetti.render(renderer, dt);
			}
		},
		setCharge(value: number) {
			chargeTarget = Math.min(1, Math.max(0, value));
		},
		setShishiAngles(states) {
			for (const state of states) {
				const view = shishiViews.get(state.id);
				if (view) view.pivot.rotation.y = state.angle;
			}
		},
		setHoleBottomsVisible(visible: boolean) {
			for (const bottom of holeBottoms) bottom.visible = visible;
		},
		dispose() {
			ballMeshes.clear();
			for (const d of disposables) d.dispose();
			env?.dispose();
			if (!sharedRenderer) renderer.dispose();
		},
		__debug: {
			framePoints,
			camera,
			boardGroup,
			boardMesh,
			pocketNumbers() {
				boardGroup.updateMatrixWorld(true);
				camera.updateMatrixWorld();
				return pocketNumbers.map(({ payout, mesh }) => {
					const geometry = mesh.geometry as THREE.PlaneGeometry;
					const half = geometry.parameters.width * 0.45;
					const samples = [[0, 0], [-half, -half], [half, -half], [-half, half], [half, half]];
					const visible = samples.every(([x, y]) => {
						const point = mesh.localToWorld(new THREE.Vector3(x, y, 0));
						const projected = point.clone().project(camera);
						if (Math.abs(projected.x) >= 1 || Math.abs(projected.y) >= 1) return false;
						raycaster.setFromCamera(new THREE.Vector2(projected.x, projected.y), camera);
						return raycaster.intersectObject(boardGroup, true)[0]?.object === mesh;
					});
					return { payout, visible };
				});
			},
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
	} catch (error) {
		for (const d of disposables) d.dispose();
		env?.dispose();
		if (!sharedRenderer) renderer.dispose();
		throw error;
	}
}
