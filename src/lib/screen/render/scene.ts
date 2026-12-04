/**
 * 盤面の描画。ワールド座標（px、原点は中央、y は上向き）をそのまま正射影で写す。
 */
import * as THREE from 'three';
import { BALL_RADIUS, PEG_RADIUS, type Guide, type Vec2 } from '../config';
import type { BallState } from '../physics/world';

export type Viewport = { width: number; height: number };

export type BoardScene = {
	resize(viewport: Viewport): void;
	sync(balls: BallState[]): void;
	render(): void;
	destroy(): void;
};

const BACKGROUND = 0x0b0e14;
const PEG_COLOR = 0xd8dde8;
const BALL_COLOR = 0x4cc9f0;
const CURVE_COLOR = 0xc9d1e0;
const RAIL_COLOR = 0xe8873a;
const LAUNCHER_COLOR = 0x51607a;

export function createBoardScene(
	canvas: HTMLCanvasElement,
	pegs: Vec2[],
	guides: Guide,
	viewport: Viewport
): BoardScene {
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
	renderer.setSize(viewport.width, viewport.height, false);

	const scene = new THREE.Scene();
	scene.background = new THREE.Color(BACKGROUND);

	const camera = new THREE.OrthographicCamera(
		-viewport.width / 2,
		viewport.width / 2,
		viewport.height / 2,
		-viewport.height / 2,
		0.1,
		100
	);
	camera.position.z = 10;

	const pegGeometry = new THREE.CircleGeometry(PEG_RADIUS, 24);
	const pegMaterial = new THREE.MeshBasicMaterial({ color: PEG_COLOR });
	const pegMesh = new THREE.InstancedMesh(pegGeometry, pegMaterial, pegs.length);
	pegMesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);

	const matrix = new THREE.Matrix4();
	pegs.forEach((peg, index) => {
		matrix.makeTranslation(peg.x, peg.y, 0);
		pegMesh.setMatrixAt(index, matrix);
	});
	pegMesh.instanceMatrix.needsUpdate = true;
	scene.add(pegMesh);

	// カーブとレールを線で描く
	const guideGroup = new THREE.Group();
	const lineMaterials: THREE.LineBasicMaterial[] = [];
	const lineGeometries: THREE.BufferGeometry[] = [];

	function addLine(points: Vec2[], color: number) {
		if (points.length < 2) return;
		const positions = new Float32Array(points.length * 3);
		points.forEach((point, index) => {
			positions[index * 3] = point.x;
			positions[index * 3 + 1] = point.y;
			positions[index * 3 + 2] = 0.4;
		});

		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
		const material = new THREE.LineBasicMaterial({ color });
		lineGeometries.push(geometry);
		lineMaterials.push(material);
		guideGroup.add(new THREE.Line(geometry, material));
	}

	for (const curve of guides.curves) addLine(curve, CURVE_COLOR);
	for (const rail of guides.rails) addLine(rail, RAIL_COLOR);
	scene.add(guideGroup);

	// 発射位置の目印
	const launcherGeometry = new THREE.RingGeometry(PEG_RADIUS + 6, PEG_RADIUS + 12, 28);
	const launcherMaterial = new THREE.MeshBasicMaterial({ color: LAUNCHER_COLOR });
	const launcherMesh = new THREE.Mesh(launcherGeometry, launcherMaterial);
	launcherMesh.position.set(
		guides.track.start.x,
		guides.track.start.y + BALL_RADIUS * 1.5,
		0
	);
	scene.add(launcherMesh);

	const ballGeometry = new THREE.CircleGeometry(BALL_RADIUS, 20);
	const ballMaterial = new THREE.MeshBasicMaterial({ color: BALL_COLOR });
	const ballMeshes = new Map<number, THREE.Mesh>();

	function resize(next: Viewport) {
		renderer.setSize(next.width, next.height, false);
		camera.left = -next.width / 2;
		camera.right = next.width / 2;
		camera.top = next.height / 2;
		camera.bottom = -next.height / 2;
		camera.updateProjectionMatrix();
	}

	function sync(balls: BallState[]) {
		const alive = new Set<number>();

		for (const ball of balls) {
			alive.add(ball.id);
			let mesh = ballMeshes.get(ball.id);
			if (!mesh) {
				mesh = new THREE.Mesh(ballGeometry, ballMaterial);
				mesh.position.z = 1;
				scene.add(mesh);
				ballMeshes.set(ball.id, mesh);
			}
			mesh.position.set(ball.x, ball.y, 1);
		}

		for (const [id, mesh] of ballMeshes) {
			if (alive.has(id)) continue;
			scene.remove(mesh);
			ballMeshes.delete(id);
		}
	}

	return {
		resize,
		sync,
		render: () => renderer.render(scene, camera),
		destroy: () => {
			ballMeshes.clear();
			pegMesh.dispose();
			pegGeometry.dispose();
			pegMaterial.dispose();
			for (const geometry of lineGeometries) geometry.dispose();
			for (const material of lineMaterials) material.dispose();
			launcherGeometry.dispose();
			launcherMaterial.dispose();
			ballGeometry.dispose();
			ballMaterial.dispose();
			renderer.dispose();
		}
	};
}
