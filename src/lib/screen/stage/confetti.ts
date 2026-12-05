import * as THREE from 'three';

const PIECES_PER_BURST = 420;
const MAX_PIECES = PIECES_PER_BURST * 3;
const LIFETIME = 4;
const FALL_TIME_SCALE = 1 / 1.5;
const COLORS = ['#ff537d', '#ffc83d', '#39c7ef', '#6bdfac', '#a47aff', '#ff873e'];

type Piece = {
	x: number;
	y: number;
	vx: number;
	vy: number;
	rotation: number;
	spin: number;
	flutter: number;
	size: number;
	width: number;
	age: number;
	color: THREE.Color;
};

/** 盤のカメラから独立した、画面の左右下から打ち上げる紙吹雪。 */
export function createConfetti(viewport: { width: number; height: number }) {
	const scene = new THREE.Scene();
	const camera = new THREE.OrthographicCamera(-1, 1, 0.5, -0.5, 0.1, 10);
	camera.position.z = 2;
	const geometry = new THREE.PlaneGeometry(1, 1);
	const material = new THREE.MeshBasicMaterial({
		side: THREE.DoubleSide,
		depthTest: false,
		depthWrite: false,
		toneMapped: false
	});
	const mesh = new THREE.InstancedMesh(geometry, material, MAX_PIECES);
	mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
	mesh.frustumCulled = false;
	mesh.count = 0;
	scene.add(mesh);
	const transform = new THREE.Object3D();
	const shade = new THREE.Color();
	const pieces: Piece[] = [];
	let aspect = 1;

	function resize(next: { width: number; height: number }) {
		aspect = next.width / Math.max(1, next.height);
		camera.left = -aspect / 2;
		camera.right = aspect / 2;
		camera.updateProjectionMatrix();
	}
	resize(viewport);

	function burst() {
		// 連打しても個数と GPU メモリは上限内に保つ。
		pieces.splice(0, Math.max(0, pieces.length + PIECES_PER_BURST - MAX_PIECES));
		for (let i = 0; i < PIECES_PER_BURST; i++) {
			const side = i % 2 === 0 ? -1 : 1;
			pieces.push({
				x: side * aspect * (0.46 + Math.random() * 0.025),
				y: -0.53,
				vx: -side * aspect * (0.24 + Math.random() * 0.58),
				vy: 1.35 + Math.random() * 0.85,
				rotation: Math.random() * Math.PI * 2,
				spin: (Math.random() - 0.5) * 14,
				flutter: Math.random() * Math.PI * 2,
				size: 0.009 + Math.random() * 0.011,
				width: 0.35 + Math.random() * 0.45,
				age: -Math.random() * 0.12,
				color: new THREE.Color(COLORS[i % COLORS.length])
			});
		}
	}

	function render(renderer: THREE.WebGLRenderer, dt: number) {
		if (pieces.length === 0) return;
		let count = 0;
		for (let i = pieces.length - 1; i >= 0; i--) {
			const piece = pieces[i];
			// 打ち上げの勢いは保ち、下降中だけ時間を約 1.5 倍に伸ばす。
			const falling = piece.vy < 0;
			const motionDt = dt * (falling ? FALL_TIME_SCALE : 1);
			piece.age += motionDt;
			if (piece.age >= LIFETIME || piece.y < -0.6) {
				pieces.splice(i, 1);
				continue;
			}
			if (piece.age < 0) continue;
			piece.vx *= Math.exp(-motionDt * 0.8);
			piece.vy -= motionDt * 1.65;
			const flutter = Math.sin(piece.age * 6 + piece.flutter) * (falling ? 0.11 : 0.035);
			piece.x += (piece.vx + flutter) * motionDt;
			piece.y += piece.vy * motionDt;
			piece.rotation += piece.spin * motionDt;
			const tumble = piece.age * 10 + piece.flutter;
			const fade = Math.min(1, (LIFETIME - piece.age) / 0.5);
			transform.position.set(piece.x, piece.y, 0);
			transform.rotation.set(tumble, tumble * 0.7, piece.rotation);
			transform.scale.set(piece.size * piece.width * fade, piece.size * fade, 1);
			transform.updateMatrix();
			mesh.setMatrixAt(count, transform.matrix);
			shade.copy(piece.color).multiplyScalar(0.72 + Math.abs(Math.cos(tumble)) * 0.28);
			mesh.setColorAt(count, shade);
			count++;
		}
		mesh.count = count;
		if (count === 0) return;
		mesh.instanceMatrix.needsUpdate = true;
		if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
		const autoClear = renderer.autoClear;
		renderer.autoClear = false;
		renderer.render(scene, camera);
		renderer.autoClear = autoClear;
	}

	return {
		burst,
		resize,
		render,
		reset() {
			pieces.length = 0;
			mesh.count = 0;
		},
		dispose() {
			pieces.length = 0;
			mesh.dispose();
			geometry.dispose();
			material.dispose();
		}
	};
}
