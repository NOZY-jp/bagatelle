/**
 * 電話（`/phone`）の 3D 発射台（docs/game-design.md §8.1・§5.4）。
 *
 * 縦の真鍮チュート、上端に次のガラス玉、中央にスプリングとプランジャー、下端に引くハンドル、
 * 左に木のトレイ。スマホの枠は描かない。画像素材を使わず、木目・真鍮・ガラス・金属・ラバーを
 * すべて手続き生成のテクスチャで作る。
 *
 * 操作は 1 軸のパワーだけ。`update(power)` でスプリングが縮み、ハンドルが下がる。
 * `launch()` は 300ms の「発射」アニメ（玉が上へ抜けて消える）。音は鳴らさない（§13）。
 */
import * as THREE from 'three';

export type Launcher = {
	/** 引いた量（0..1）を反映する。スプリングが縮み、ハンドルが下がる。 */
	update(power: number): void;
	/** 300ms の発射アニメ。玉がチュートの上端へ抜けて消え、次の玉が出る。 */
	launch(power: number): void;
	/** 待機中（クールダウン）の表示。リングは DOM 側が描くので、ここでは玉を少し暗くする。 */
	setIdle(idle: boolean): void;
	resize(): void;
	destroy(): void;
};

/** ハンドルを最大まで引く距離（px、画面の CSS px ではない）。 */
export const PULL_RANGE = 1;

/** 発射アニメの長さ（ms、§5.4 の 300ms）。 */
export const LAUNCH_ANIM_MS = 300;

/**
 * 3D の配置（単位はシーン座標。y は上向き）。
 * 縦長の画面（375×844 など）で全体が入るように、上端の玉からハンドルまでを ±3.3 に収める。
 */
const CHUTE_X = 0.42;
const RAIL_X = 0.52;
const CHUTE_TOP = 2.15;
const NEXT_BALL_Y = 1.68;
const SEAT_Y = -1.75;
/** スプリングの下の座金（固定）。 */
const SPRING_BASE = -2.2;
/** スプリングの自然長。 */
const SPRING_REST = 0.85;
/** 引く量の最大（シーン単位）。 */
const MAX_PULL = 0.45;
/** ハンドルの位置（引いていないとき）。 */
const HANDLE_REST = -2.55;
/** 玉の半径。 */
const BALL_RADIUS_3D = 0.34;
/** 玉がプランジャーの頭に乗る高さ。 */
const HEAD_BALL_OFFSET = 0.42;

function makeTexture(
	size: number,
	draw: (ctx: CanvasRenderingContext2D, size: number) => void,
	repeat: [number, number] = [1, 1]
): THREE.CanvasTexture {
	const canvas = document.createElement('canvas');
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (ctx) draw(ctx, size);
	const texture = new THREE.CanvasTexture(canvas);
	texture.wrapS = THREE.RepeatWrapping;
	texture.wrapT = THREE.RepeatWrapping;
	texture.repeat.set(repeat[0], repeat[1]);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.anisotropy = 4;
	return texture;
}

/** 木目（トレイと背板）。 */
function woodTexture(): THREE.CanvasTexture {
	return makeTexture(256, (ctx, size) => {
		ctx.fillStyle = '#6b4423';
		ctx.fillRect(0, 0, size, size);
		for (let i = 0; i < 220; i++) {
			const y = Math.random() * size;
			const width = 1 + Math.random() * 2.5;
			ctx.strokeStyle = `rgba(${40 + Math.random() * 60}, ${20 + Math.random() * 30}, ${8 + Math.random() * 16}, ${
				0.12 + Math.random() * 0.35
			})`;
			ctx.lineWidth = width;
			ctx.beginPath();
			ctx.moveTo(0, y);
			for (let x = 0; x <= size; x += 16) {
				ctx.lineTo(x, y + Math.sin((x / size) * 6 + i) * 2.5);
			}
			ctx.stroke();
		}
		for (let i = 0; i < 6; i++) {
			const x = Math.random() * size;
			ctx.strokeStyle = 'rgba(30, 14, 4, 0.18)';
			ctx.lineWidth = 6;
			ctx.beginPath();
			ctx.moveTo(x, 0);
			ctx.bezierCurveTo(x + 20, size * 0.33, x - 20, size * 0.66, x + 6, size);
			ctx.stroke();
		}
	}, [2, 3]);
}

/** 真鍮（ブラシ仕上げ）。 */
function brassTexture(): THREE.CanvasTexture {
	return makeTexture(256, (ctx, size) => {
		const gradient = ctx.createLinearGradient(0, 0, size, 0);
		gradient.addColorStop(0, '#8a6320');
		gradient.addColorStop(0.35, '#d9a94e');
		gradient.addColorStop(0.5, '#f2cd83');
		gradient.addColorStop(0.65, '#c99436');
		gradient.addColorStop(1, '#7d5719');
		ctx.fillStyle = gradient;
		ctx.fillRect(0, 0, size, size);
		for (let i = 0; i < 900; i++) {
			const x = Math.random() * size;
			ctx.strokeStyle = `rgba(255, 240, 200, ${0.02 + Math.random() * 0.08})`;
			ctx.lineWidth = 0.6 + Math.random();
			ctx.beginPath();
			ctx.moveTo(x, 0);
			ctx.lineTo(x + (Math.random() - 0.5) * 3, size);
			ctx.stroke();
		}
	}, [1, 2]);
}

/** ラバー（ハンドル）。 */
function rubberTexture(): THREE.CanvasTexture {
	return makeTexture(128, (ctx, size) => {
		ctx.fillStyle = '#241f1c';
		ctx.fillRect(0, 0, size, size);
		for (let i = 0; i < 2600; i++) {
			const value = 20 + Math.random() * 50;
			ctx.fillStyle = `rgba(${value}, ${value - 4}, ${value - 8}, 0.5)`;
			ctx.fillRect(Math.random() * size, Math.random() * size, 2, 2);
		}
	}, [2, 2]);
}

/** 文字の板（弱/中/強）。 */
function labelTexture(text: string, color: string): THREE.CanvasTexture {
	return makeTexture(128, (ctx, size) => {
		ctx.fillStyle = 'rgba(18, 12, 8, 0.92)';
		ctx.fillRect(0, 0, size, size);
		ctx.strokeStyle = color;
		ctx.lineWidth = 8;
		ctx.strokeRect(4, 4, size - 8, size - 8);
		ctx.fillStyle = color;
		ctx.font = `700 ${Math.round(size * 0.52)}px "Yu Gothic UI", "Hiragino Sans", "Noto Sans JP", sans-serif`;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillText(text, size / 2, size / 2 + size * 0.02);
	});
}

/** 背景（やわらかい暖色のグラデーション）。環境マップにも使う。 */
function backdropTexture(): THREE.CanvasTexture {
	return makeTexture(256, (ctx, size) => {
		const gradient = ctx.createLinearGradient(0, 0, 0, size);
		gradient.addColorStop(0, '#3b2a1c');
		gradient.addColorStop(0.45, '#22170f');
		gradient.addColorStop(1, '#0d0906');
		ctx.fillStyle = gradient;
		ctx.fillRect(0, 0, size, size);
		const glow = ctx.createRadialGradient(size * 0.5, size * 0.18, 4, size * 0.5, size * 0.2, size * 0.6);
		glow.addColorStop(0, 'rgba(255, 214, 150, 0.55)');
		glow.addColorStop(1, 'rgba(255, 200, 130, 0)');
		ctx.fillStyle = glow;
		ctx.fillRect(0, 0, size, size);
	});
}

/** バネの螺旋（y 0..1 の範囲。y 方向にスケールして縮める）。 */
function springGeometry(): THREE.TubeGeometry {
	const points: THREE.Vector3[] = [];
	const turns = 7;
	const segments = turns * 22;
	for (let i = 0; i <= segments; i++) {
		const t = i / segments;
		const angle = t * Math.PI * 2 * turns;
		points.push(new THREE.Vector3(Math.cos(angle) * 0.36, t, Math.sin(angle) * 0.36));
	}
	const curve = new THREE.CatmullRomCurve3(points);
	return new THREE.TubeGeometry(curve, segments, 0.035, 8, false);
}

export function createLauncher(canvas: HTMLCanvasElement): Launcher {
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFShadowMap;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.15;

	const scene = new THREE.Scene();
	scene.background = new THREE.Color('#140d08');

	const camera = new THREE.PerspectiveCamera(42, 0.5, 0.1, 100);
	camera.position.set(0, 0.1, 8.4);
	camera.lookAt(0, 0.05, 0);

	// 環境マップ（真鍮とガラスの映り込み）。手続き生成の 1 枚から焼く。
	const pmrem = new THREE.PMREMGenerator(renderer);
	const envSource = backdropTexture();
	envSource.mapping = THREE.EquirectangularReflectionMapping;
	const envTarget = pmrem.fromEquirectangular(envSource);
	scene.environment = envTarget.texture;
	envSource.dispose();
	pmrem.dispose();

	// 背景は板 1 枚（影を受けない）。
	const backdrop = new THREE.Mesh(
		new THREE.PlaneGeometry(9, 12),
		new THREE.MeshBasicMaterial({ map: backdropTexture(), depthWrite: false })
	);
	backdrop.position.set(0, 0, -2.4);
	scene.add(backdrop);

	const wood = woodTexture();
	const brassMap = brassTexture();

	const brass = new THREE.MeshStandardMaterial({
		map: brassMap,
		metalness: 0.9,
		roughness: 0.24,
		color: '#f6d59a',
		envMapIntensity: 1.6
	});
	const darkBrass = new THREE.MeshStandardMaterial({
		map: brassMap,
		metalness: 0.88,
		roughness: 0.42,
		color: '#d3a458',
		envMapIntensity: 1.4
	});
	const woodMaterial = new THREE.MeshStandardMaterial({
		map: wood,
		metalness: 0.05,
		roughness: 0.68,
		color: '#e6b98a'
	});
	const rubber = new THREE.MeshStandardMaterial({
		map: rubberTexture(),
		metalness: 0.15,
		roughness: 0.85,
		color: '#ded6cf'
	});
	const steel = new THREE.MeshStandardMaterial({
		color: '#cfd6dc',
		metalness: 0.95,
		roughness: 0.22
	});
	const glass = new THREE.MeshPhysicalMaterial({
		color: '#f2fbff',
		metalness: 0,
		roughness: 0.02,
		transmission: 1,
		thickness: 0.35,
		ior: 1.62,
		clearcoat: 1,
		clearcoatRoughness: 0.02,
		attenuationColor: '#cfe7ff',
		attenuationDistance: 1.2,
		specularIntensity: 1,
		envMapIntensity: 2.2,
		transparent: true,
		opacity: 1
	});

	// 木の背板（チュートの奥）。
	const backPlate = new THREE.Mesh(new THREE.BoxGeometry(2.8, 6.2, 0.22), woodMaterial);
	backPlate.position.set(0.05, 0, -0.52);
	backPlate.receiveShadow = true;
	scene.add(backPlate);

	// チュートの 2 本のレール（真鍮）。上端で少し外へ開く。
	const chuteGroup = new THREE.Group();
	chuteGroup.position.set(CHUTE_X, 0, 0);
	const railGeometry = new THREE.CylinderGeometry(
		0.075,
		0.085,
		CHUTE_TOP - (SEAT_Y - 0.1),
		14
	);
	for (const side of [-1, 1]) {
		const rail = new THREE.Mesh(railGeometry, brass);
		rail.position.set(side * RAIL_X, (CHUTE_TOP + SEAT_Y - 0.1) / 2, 0.02);
		rail.castShadow = true;
		chuteGroup.add(rail);

		const lip = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.42, 12), darkBrass);
		lip.position.set(side * (RAIL_X + 0.16), CHUTE_TOP + 0.16, 0.02);
		lip.rotation.z = side * 0.55;
		chuteGroup.add(lip);
	}
	// チュートの底（玉を受ける座）。
	const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.42, 0.16, 20), darkBrass);
	seat.position.set(0, SEAT_Y, 0.02);
	chuteGroup.add(seat);
	scene.add(chuteGroup);

	// 次のガラス玉（チュートの上端）。
	const nextBall = new THREE.Mesh(new THREE.SphereGeometry(BALL_RADIUS_3D, 32, 24), glass);
	nextBall.position.set(CHUTE_X, NEXT_BALL_Y, 0.04);
	nextBall.castShadow = true;
	scene.add(nextBall);

	// 飛ぶ玉（リフトの玉。発射アニメで上へ抜ける）。
	const flyingBall = new THREE.Mesh(new THREE.SphereGeometry(BALL_RADIUS_3D, 32, 24), glass);
	flyingBall.position.set(CHUTE_X, SPRING_BASE + SPRING_REST + HEAD_BALL_OFFSET, 0.04);
	flyingBall.castShadow = true;
	flyingBall.visible = false;
	scene.add(flyingBall);

	// スプリング（固定の座金からプランジャーの頭まで）。
	const spring = new THREE.Mesh(springGeometry(), steel);
	spring.castShadow = true;
	scene.add(spring);

	// スプリングの下の座金（固定）。
	const bracket = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.14, 20), darkBrass);
	bracket.position.set(CHUTE_X, SPRING_BASE, 0.02);
	bracket.castShadow = true;
	scene.add(bracket);

	// プランジャーの頭（スプリングを受ける座金。引くと下がる）。
	const plungerHead = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 0.14, 20), darkBrass);
	plungerHead.position.set(CHUTE_X, SPRING_BASE + SPRING_REST, 0.02);
	plungerHead.castShadow = true;
	scene.add(plungerHead);

	// プランジャーの軸（頭からハンドルまで）。
	const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 1, 12), steel);
	rod.position.set(CHUTE_X, (SPRING_BASE + SPRING_REST + HANDLE_REST) / 2, 0.02);
	scene.add(rod);

	// 引くハンドル（ラバー）。座金の下、フレームの外へ通す。
	const handle = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.34, 0.48), rubber);
	handle.position.set(CHUTE_X, HANDLE_REST, 0.04);
	handle.castShadow = true;
	scene.add(handle);
	const handleRing = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.055, 10, 26), brass);
	handleRing.position.set(CHUTE_X, HANDLE_REST, 0.3);
	scene.add(handleRing);

	// 弱/中/強の 3 目盛り（チュートの左）。
	// 下へ引くほど強い。目盛りも上から弱・中・強の順に置く。
	const BANDS = [
		{ text: '弱', color: '#63c07a', y: 0.66 },
		{ text: '中', color: '#e2b13c', y: 0.0 },
		{ text: '強', color: '#e0553f', y: -0.66 }
	] as const;
	const bandMeshes: THREE.Mesh[] = [];
	for (const band of BANDS) {
		const material = new THREE.MeshStandardMaterial({
			map: labelTexture(band.text, band.color),
			emissive: new THREE.Color(band.color),
			emissiveIntensity: 0,
			metalness: 0.2,
			roughness: 0.6
		});
		const plate = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.26, 0.06), material);
		plate.position.set(-0.42, band.y, 0.16);
		scene.add(plate);
		bandMeshes.push(plate);
	}
	// 目盛りの支柱。
	const gaugeRail = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.7, 0.05), darkBrass);
	gaugeRail.position.set(-0.42, 0, 0.05);
	scene.add(gaugeRail);

	// 木のトレイ（左）。残りの玉を置く（玉数は #15 で実装。今は置いてあるだけ）。
	const tray = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.42, 0.95), woodMaterial);
	tray.position.set(-1.12, -1.62, 0.25);
	tray.rotation.z = 0.06;
	tray.receiveShadow = true;
	scene.add(tray);
	for (let i = 0; i < 3; i++) {
		const ball = new THREE.Mesh(new THREE.SphereGeometry(0.24, 24, 18), glass);
		ball.position.set(-1.32 + i * 0.3, -1.3 + (i % 2) * 0.1, 0.35);
		ball.castShadow = true;
		scene.add(ball);
	}

	// 「引っ張れ!!」の赤い矢印と文字（引けるときだけ脈打つ）。
	const arrow = new THREE.Group();
	const shaft = new THREE.Mesh(
		new THREE.BoxGeometry(0.16, 0.55, 0.06),
		new THREE.MeshStandardMaterial({ color: '#e5322a', emissive: '#e5322a', emissiveIntensity: 0.7 })
	);
	shaft.position.y = 0.25;
	const head = new THREE.Mesh(
		new THREE.ConeGeometry(0.22, 0.32, 4),
		new THREE.MeshStandardMaterial({ color: '#e5322a', emissive: '#e5322a', emissiveIntensity: 0.7 })
	);
	head.rotation.z = Math.PI;
	head.position.y = -0.2;
	arrow.add(shaft, head);
	arrow.position.set(CHUTE_X, -2.02, 0.46);
	scene.add(arrow);

	// ライト（影は 1 灯）。
	const key = new THREE.DirectionalLight('#fff0d8', 3.4);
	key.position.set(-3.2, 4.6, 4.2);
	key.castShadow = true;
	key.shadow.mapSize.set(1024, 1024);
	key.shadow.camera.near = 0.5;
	key.shadow.camera.far = 22;
	key.shadow.camera.left = -4;
	key.shadow.camera.right = 4;
	key.shadow.camera.top = 6;
	key.shadow.camera.bottom = -6;
	key.shadow.bias = -0.0012;
	scene.add(key);

	const rim = new THREE.PointLight('#ffc78a', 30, 14, 2);
	rim.position.set(2.4, 2.2, 2.2);
	scene.add(rim);

	const fill = new THREE.HemisphereLight('#ffe7c6', '#3a2618', 1.15);
	scene.add(fill);

	let power = 0;
	let idle = false;
	let frame = 0;
	let lastTime = 0;
	let animating = false;
	let launchedAt = 0;
	let launchPower = 0;
	const clockStart = performance.now();

	/** 引いた量をスプリング・プランジャー・ハンドルへ反映する。 */
	function applyPower(): void {
		const pull = MAX_PULL * power;
		const springLength = Math.max(SPRING_REST - pull, 0.18);
		spring.position.set(CHUTE_X, SPRING_BASE, 0.02);
		spring.scale.set(1, springLength, 1);

		plungerHead.position.y = SPRING_BASE + springLength;
		rod.position.y = (plungerHead.position.y + handle.position.y) / 2;
		handle.position.y = HANDLE_REST - pull;
		handleRing.position.y = handle.position.y;
		rod.scale.y = Math.max(plungerHead.position.y - handle.position.y, 0.05);
		arrow.position.y = -2.02 - pull * 0.3;

		// 3 目盛り: 今の帯だけ光らせる。
		const band = power < 1 / 3 ? 0 : power < 2 / 3 ? 1 : 2;
		bandMeshes.forEach((mesh, index) => {
			const material = mesh.material as THREE.MeshStandardMaterial;
			material.emissiveIntensity = index === band && power > 0.02 ? 0.85 : 0;
		});

		// 玉はプランジャーの頭に乗っている。引くと頭と一緒に下がる。
		flyingBall.position.y = plungerHead.position.y + HEAD_BALL_OFFSET;
		flyingBall.visible = !idle && !animating;
	}

	function render() {
		renderer.render(scene, camera);
	}

	function tick(now: number) {
		const dt = Math.min((now - lastTime) / 1000, 0.05);
		lastTime = now;
		const t = (now - clockStart) / 1000;

		// 矢印は、引けるときだけ脈打つ（§8.1）。
		const pulse = idle ? 0.15 : 0.55 + 0.45 * Math.sin(t * 4);
		((arrow.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).emissiveIntensity = pulse;
		((arrow.children[1] as THREE.Mesh).material as THREE.MeshStandardMaterial).emissiveIntensity = pulse;

		if (animating) {
			const progress = Math.min((now - launchedAt) / LAUNCH_ANIM_MS, 1);
			const ease = 1 - (1 - progress) * (1 - progress);
			flyingBall.visible = true;
			const from = SPRING_BASE + SPRING_REST + HEAD_BALL_OFFSET - launchPower * 0.12;
			flyingBall.position.y = from + ease * (2.9 - from);
			flyingBall.position.x = CHUTE_X + ease * 0.06;
			const scale = Math.max(1 - ease * 0.75, 0.15);
			flyingBall.scale.setScalar(scale);
			(flyingBall.material as THREE.MeshPhysicalMaterial).opacity = Math.max(1 - ease, 0.05);
			if (progress >= 1) {
				animating = false;
				flyingBall.scale.setScalar(1);
				(flyingBall.material as THREE.MeshPhysicalMaterial).opacity = 1;
				applyPower();
			}
		}

		// 影の位置を毎フレーム変えないので、軽い回転だけ与えて金属の映り込みを動かす。
		if (!idle) nextBall.rotation.y += dt * 0.15;

		render();
		frame = requestAnimationFrame(tick);
	}

	function resize() {
		const width = canvas.clientWidth || window.innerWidth;
		const height = canvas.clientHeight || window.innerHeight;
		renderer.setSize(width, height, false);
		camera.aspect = width / Math.max(height, 1);
		// 縦長の画面でチュートが切れないように、縦の画角を広げる。
		camera.fov = camera.aspect < 0.7 ? 46 : 38;
		camera.updateProjectionMatrix();
		render();
	}

	applyPower();
	resize();
	frame = requestAnimationFrame(tick);

	return {
		update: (next: number) => {
			power = Math.min(Math.max(Number.isFinite(next) ? next : 0, 0), 1);
			applyPower();
		},
		launch: (next: number) => {
			launchPower = Math.min(Math.max(next, 0), 1);
			launchedAt = performance.now();
			animating = true;
		},
		setIdle: (next: boolean) => {
			idle = next;
			applyPower();
		},
		resize,
		destroy: () => {
			cancelAnimationFrame(frame);
			scene.traverse((object) => {
				const mesh = object as THREE.Mesh;
				if (mesh.geometry) mesh.geometry.dispose();
				const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
				if (Array.isArray(material)) material.forEach((item) => item.dispose());
				else material?.dispose();
			});
			envTarget.texture.dispose();
			renderer.dispose();
		}
	};
}
