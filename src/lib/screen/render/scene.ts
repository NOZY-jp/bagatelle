/**
 * 盤面の描画。ワールド座標（px、原点は中央、y は上向き）をそのまま正射影で写す。
 */
import * as THREE from 'three';
import {
	BALL_RADIUS,
	LAUNCH_INSET_X,
	LAUNCH_INSET_Y,
	PEG_RADIUS,
	type Vec2
} from '../config';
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
const CEILING_COLOR = 0x1b2436;
const LAUNCHER_COLOR = 0x51607a;

export function createBoardScene(
	canvas: HTMLCanvasElement,
	pegs: Vec2[],
	ceiling: Vec2[],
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

	// 丸まった天井。円弧の点列を、画面上端まで埋めた面として描く。
	let ceilingGeometry: THREE.ShapeGeometry | null = null;
	let ceilingMaterial: THREE.MeshBasicMaterial | null = null;
	let ceilingMesh: THREE.Mesh | null = null;

	if (ceiling.length >= 2) {
		const topY = viewport.height / 2 + 400;
		const shape = new THREE.Shape();
		shape.moveTo(ceiling[0].x, topY);
		for (const point of ceiling) shape.lineTo(point.x, point.y);
		shape.lineTo(ceiling[ceiling.length - 1].x, topY);
		shape.closePath();

		ceilingGeometry = new THREE.ShapeGeometry(shape);
		ceilingMaterial = new THREE.MeshBasicMaterial({ color: CEILING_COLOR });
		ceilingMesh = new THREE.Mesh(ceilingGeometry, ceilingMaterial);
		scene.add(ceilingMesh);
	}

	// 発射位置の目印
	const launcherGeometry = new THREE.RingGeometry(PEG_RADIUS + 6, PEG_RADIUS + 12, 28);
	const launcherMaterial = new THREE.MeshBasicMaterial({ color: LAUNCHER_COLOR });
	const launcherMesh = new THREE.Mesh(launcherGeometry, launcherMaterial);
	launcherMesh.position.set(
		viewport.width / 2 - LAUNCH_INSET_X,
		-viewport.height / 2 + LAUNCH_INSET_Y,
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
			ceilingMesh?.removeFromParent();
			ceilingGeometry?.dispose();
			ceilingMaterial?.dispose();
			launcherGeometry.dispose();
			launcherMaterial.dispose();
			ballGeometry.dispose();
			ballMaterial.dispose();
			renderer.dispose();
		}
	};
}
