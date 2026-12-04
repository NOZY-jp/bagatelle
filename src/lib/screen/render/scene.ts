/**
 * 盤面の描画。ワールド座標（px、原点は中央、y は上向き）をそのまま正射影で写す。
 * 色は Figma の指定（外周・アーチ・レール #C28838、釘 #D9D9D9、背景 白）に合わせている。
 */
import * as THREE from 'three';
import type { BoardLayout, Vec2 } from '../config';
import type { BallState } from '../physics/world';

export type Viewport = { width: number; height: number };

export type BoardScene = {
	resize(viewport: Viewport): void;
	sync(balls: BallState[]): void;
	render(): void;
	destroy(): void;
};

const BACKGROUND = 0xffffff;
const PEG_COLOR = 0xd9d9d9;
const BALL_COLOR = 0x2f6fb5;
const WALL_COLOR = 0xc28838;
const TRACK_COLOR = 0xb9c6d6;

export function createBoardScene(
	canvas: HTMLCanvasElement,
	layout: BoardLayout,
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

	const geometries: THREE.BufferGeometry[] = [];
	const materials: THREE.Material[] = [];

	/** 折れ線を指定の太さの帯にする。 */
	function addWall(points: Vec2[], thickness: number, color: number, z: number) {
		if (points.length < 2) return;

		const half = thickness / 2;
		const vertices: number[] = [];

		for (let i = 0; i < points.length - 1; i++) {
			const a = points[i];
			const b = points[i + 1];
			const dx = b.x - a.x;
			const dy = b.y - a.y;
			const length = Math.hypot(dx, dy) || 1;
			const nx = (-dy / length) * half;
			const ny = (dx / length) * half;

			// 反時計回り（カメラ側が表）に並べる
			vertices.push(
				a.x + nx, a.y + ny, z,
				a.x - nx, a.y - ny, z,
				b.x - nx, b.y - ny, z,
				a.x + nx, a.y + ny, z,
				b.x - nx, b.y - ny, z,
				b.x + nx, b.y + ny, z
			);
		}

		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
		const material = new THREE.MeshBasicMaterial({ color });
		geometries.push(geometry);
		materials.push(material);
		scene.add(new THREE.Mesh(geometry, material));
	}

	for (const wall of layout.walls) addWall(wall, layout.wallThickness, WALL_COLOR, 0.4);

	// 釘
	const pegGeometry = new THREE.CircleGeometry(layout.pegRadius, 24);
	const pegMaterial = new THREE.MeshBasicMaterial({ color: PEG_COLOR });
	geometries.push(pegGeometry);
	materials.push(pegMaterial);
	const pegMesh = new THREE.InstancedMesh(pegGeometry, pegMaterial, layout.pegs.length);
	pegMesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);

	const matrix = new THREE.Matrix4();
	layout.pegs.forEach((peg, index) => {
		matrix.makeTranslation(peg.x, peg.y, 0.3);
		pegMesh.setMatrixAt(index, matrix);
	});
	pegMesh.instanceMatrix.needsUpdate = true;
	scene.add(pegMesh);

	// 発射位置の目印
	const launcherGeometry = new THREE.RingGeometry(
		layout.ballRadius + layout.wallThickness * 0.3,
		layout.ballRadius + layout.wallThickness * 0.9,
		28
	);
	const launcherMaterial = new THREE.MeshBasicMaterial({ color: TRACK_COLOR });
	geometries.push(launcherGeometry);
	materials.push(launcherMaterial);
	const launcherMesh = new THREE.Mesh(launcherGeometry, launcherMaterial);
	launcherMesh.position.set(layout.track.start.x, layout.track.start.y, 0.2);
	scene.add(launcherMesh);

	const ballGeometry = new THREE.CircleGeometry(layout.ballRadius, 28);
	const ballMaterial = new THREE.MeshBasicMaterial({ color: BALL_COLOR });
	geometries.push(ballGeometry);
	materials.push(ballMaterial);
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
			for (const geometry of geometries) geometry.dispose();
			for (const material of materials) material.dispose();
			renderer.dispose();
		}
	};
}
