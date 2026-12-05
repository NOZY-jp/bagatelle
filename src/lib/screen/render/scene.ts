/**
 * 盤面の描画。ワールド座標（px、原点は中央、y は上向き）をそのまま正射影で写す。
 * 色は Figma の指定（外周・アーチ・レール #C28838、釘 #D9D9D9、背景 白）に合わせている。
 */
import * as THREE from 'three';
import { wallEdges, type BoardLayout, type Vec2 } from '../config';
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

	function addWall(points: Vec2[], thickness: number, color: number, z: number) {
		const { left, right } = wallEdges(points, thickness);
		const vertices: number[] = [];
		const indices: number[] = [];
		for (let i = 0; i < points.length; i++) {
			vertices.push(left[i].x, left[i].y, z, right[i].x, right[i].y, z);
			if (i === 0) continue;
			const a = (i - 1) * 2;
			indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
		}

		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
		geometry.setIndex(indices);
		const material = new THREE.MeshBasicMaterial({ color });
		geometries.push(geometry);
		materials.push(material);
		scene.add(new THREE.Mesh(geometry, material));

		// 両端を半幅の円で丸める（当たり面の球と同じ形）
		const capGeometry = new THREE.CircleGeometry(thickness / 2, 16);
		geometries.push(capGeometry);
		for (const point of [points[0], points[points.length - 1]]) {
			const cap = new THREE.Mesh(capGeometry, material);
			cap.position.set(point.x, point.y, z);
			scene.add(cap);
		}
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
	// 左右の通路それぞれに、発射位置の目印を置く
	for (const side of ['left', 'right'] as const) {
		const track = layout.tracks[side];
		const launcherMesh = new THREE.Mesh(launcherGeometry, launcherMaterial);
		launcherMesh.position.set(track.x, track.y, 0.2);
		scene.add(launcherMesh);
	}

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
