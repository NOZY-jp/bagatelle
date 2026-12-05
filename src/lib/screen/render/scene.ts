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

	/**
	 * 折れ線を指定の太さの帯にする。
	 *
	 * 辺ごとに独立した四角形を並べると、折れの外側に楔形の隙間ができ、曲線の継ぎ目が
	 * 途切れて見える。ここでは頂点ごとの法線を隣り合う辺の平均（miter）にして連続した帯を
	 * 1 枚で作り、折れの内側・外側のどちらにも隙間が出ないようにする。さらに折れの頂点に
	 * 丸い接合部を重ねて、鋭い折れでも外側の角が欠けないようにする。
	 */
	function addWall(points: Vec2[], thickness: number, color: number, z: number) {
		if (points.length < 2) return;

		const half = thickness / 2;
		const vertices: number[] = [];

		// 端は半幅ぶん伸ばして、別の折れ線（縦の壁とアーチなど）との角の隙間を埋める
		const extend = (from: Vec2, toward: Vec2): Vec2 => {
			const dx = from.x - toward.x;
			const dy = from.y - toward.y;
			const length = Math.hypot(dx, dy) || 1;
			return { x: from.x + (dx / length) * half, y: from.y + (dy / length) * half };
		};
		const line: Vec2[] = [
			extend(points[0], points[1]),
			...points,
			extend(points[points.length - 1], points[points.length - 2])
		];

		const segmentNormals: Vec2[] = [];
		for (let i = 0; i < line.length - 1; i++) {
			const dx = line[i + 1].x - line[i].x;
			const dy = line[i + 1].y - line[i].y;
			const length = Math.hypot(dx, dy) || 1;
			segmentNormals.push({ x: -dy / length, y: dx / length });
		}

		/** 頂点の外向きオフセット（miter）。折れが鋭いときは伸びを 4 倍までに抑える。 */
		const offsets: Vec2[] = line.map((_, i) => {
			const prev = segmentNormals[Math.max(i - 1, 0)];
			const next = segmentNormals[Math.min(i, segmentNormals.length - 1)];
			const mx = prev.x + next.x;
			const my = prev.y + next.y;
			const length = Math.hypot(mx, my);
			if (length < 1e-6) return { x: next.x * half, y: next.y * half };
			const cos = Math.max((mx / length) * next.x + (my / length) * next.y, 0.25);
			const scale = Math.min(half / cos, half * 4);
			return { x: (mx / length) * scale, y: (my / length) * scale };
		});

		for (let i = 0; i < line.length - 1; i++) {
			const a = line[i];
			const b = line[i + 1];
			const oa = offsets[i];
			const ob = offsets[i + 1];

			// 反時計回り（カメラ側が表）に並べる
			vertices.push(
				a.x + oa.x, a.y + oa.y, z,
				a.x - oa.x, a.y - oa.y, z,
				b.x - ob.x, b.y - ob.y, z,
				a.x + oa.x, a.y + oa.y, z,
				b.x - ob.x, b.y - ob.y, z,
				b.x + ob.x, b.y + ob.y, z
			);
		}

		// 折れの頂点の丸い接合部（帯と同じ色なので、重なっても見えない）
		const JOIN_SEGMENTS = 8;
		for (let i = 1; i < line.length - 1; i++) {
			const p = line[i];
			for (let s = 0; s < JOIN_SEGMENTS; s++) {
				const a0 = (s / JOIN_SEGMENTS) * Math.PI * 2;
				const a1 = ((s + 1) / JOIN_SEGMENTS) * Math.PI * 2;
				vertices.push(
					p.x, p.y, z,
					p.x + Math.cos(a0) * half, p.y + Math.sin(a0) * half, z,
					p.x + Math.cos(a1) * half, p.y + Math.sin(a1) * half, z
				);
			}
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
