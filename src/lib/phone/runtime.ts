import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createCraftWoodMaterial } from '../lab/wood/material';
import { createTrayNails } from '../lab/tray/nails';
import { MarbleKit } from '../lab/corinth/glass';
import { PhoneAudio } from './audio';
import {
	buildBandPath,
	createBandGeometry,
	updateBandGeometry
} from '../lab/rubber/geometry';
import { createAmberRubberMaterial } from '../lab/rubber/material';
import { PhoneSession, PHONE } from './session';

export function createPhoneRuntime(options: {
	canvas: HTMLCanvasElement;
	host: HTMLElement;
	variant: number;
	onExit: (power: number) => void;
	onState: (state: {
		phase: string;
		remaining: number;
		pull: number;
		loaded: boolean;
	}) => void;
	onReady: () => void;
}) {
	const { canvas, host } = options;
	const session = new PhoneSession();
	const scene = new THREE.Scene();
	scene.background = new THREE.Color('#e6dfd3');
	const renderer = new THREE.WebGLRenderer({
		canvas,
		antialias: true,
		powerPreference: 'high-performance'
	});
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFSoftShadowMap;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1;
	const pmrem = new THREE.PMREMGenerator(renderer);
	const room = new RoomEnvironment();
	const environment = pmrem.fromScene(room, 0.04);
	scene.environment = environment.texture;
	room.dispose();
	pmrem.dispose();
	scene.environmentIntensity = 1;
	const camera = new THREE.OrthographicCamera();
	camera.position.set(3, 25, 6);
	camera.up.set(0, 0, -1);
	camera.lookAt(3, 0, 6);
	scene.add(new THREE.HemisphereLight('#fff4de', '#9a8065', 1.3));
	const light = new THREE.DirectionalLight('#fff4dc', 2.8);
	light.position.set(-5, 10, 3);
	light.target.position.set(3, 0, 7);
	light.castShadow = true;
	light.shadow.mapSize.set(1024, 1024);
	Object.assign(light.shadow.camera, {
		left: -8,
		right: 8,
		top: 10,
		bottom: -10,
		near: 1,
		far: 30
	});
	light.shadow.camera.updateProjectionMatrix();
	light.shadow.normalBias = 0.012;
	light.shadow.bias = -0.0002;
	light.shadow.intensity = 0.65;
	scene.add(light, light.target);
	const resources: { dispose(): void }[] = [];
	const wood = createCraftWoodMaterial({ knot: false });
	resources.push(wood);
	function timber(
		w: number,
		h: number,
		d: number,
		x: number,
		y: number,
		z: number,
		turn = 0
	) {
		const longwise = d > w;
		const geometry = new RoundedBoxGeometry(
			longwise ? d : w,
			h,
			longwise ? w : d,
			2,
			0.025
		);
		resources.push(geometry);
		const mesh = new THREE.Mesh(geometry, wood);
		mesh.position.set(x, y, z);
		mesh.rotation.y = turn + (longwise ? Math.PI / 2 : 0);
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		scene.add(mesh);
		return mesh;
	}
	// The board and covered lane continue upward beyond the viewport.
	const base = timber(6, 0.32, 19, 3, -0.16, 2.8);
	const baseWood = createCraftWoodMaterial({
		offset: new THREE.Vector3(0.4, 2.1, 4.5),
		knot: false
	});
	baseWood.color.set('#dbc29b');
	resources.push(baseWood);
	base.material = baseWood;
	const railWidth = 0.38, railHeight = 0.68;
	const dividerX = PHONE.laneLeft - railWidth / 2;
	const rightRailX = PHONE.laneRight + railWidth / 2;
	timber(railWidth, railHeight, 19, 0.35, railHeight / 2, 2.8);
	timber(railWidth, railHeight, 19, rightRailX, railHeight / 2, 2.8);
	// A thicker retaining board keeps its marble-facing plane in the same place.
	const slope = Math.atan(0.25);
	timber(3.82, 0.62, 0.32, 2.28, 0.31, 8.07 + 0.06 / Math.cos(slope), -slope);
	// Butt the bottom crosspiece into both rails. The lane stays open for the rod.
	const boardTop = -6.7, boardBottom = 12.3;
	timber(railWidth, railHeight, PHONE.mouthTop - boardTop,
		dividerX, railHeight / 2, (boardTop + PHONE.mouthTop) / 2);
	timber(railWidth, railHeight, boardBottom - PHONE.mouthBottom,
		dividerX, railHeight / 2, (PHONE.mouthBottom + boardBottom) / 2);
	timber(dividerX - 0.35, railHeight, railWidth,
		(dividerX + 0.35) / 2, railHeight / 2, boardBottom - railWidth / 2);
	// Bridge both rails with the same wood as /screen's hidden launch lane.
	// The underside clears the marble; the end grain makes the entrance visible.
	timber(PHONE.laneWidth + railWidth * 2, PHONE.coverThickness,
		PHONE.coverEdge - boardTop, PHONE.laneX,
		PHONE.coverClearance + PHONE.coverThickness / 2,
		(boardTop + PHONE.coverEdge) / 2);
	const rod = timber(
		PHONE.laneWidth - 0.04,
		0.6,
		PHONE.rodLength,
		PHONE.laneX,
		0.32,
		PHONE.face + PHONE.rodLength / 2
	);
	// A quiet end-grain thumb mark, engraved into the same square rod.
	const notchMat = new THREE.MeshStandardMaterial({
		color: '#9a774c',
		roughness: 0.9
	});
	resources.push(notchMat);
	const notchGeo = new THREE.BoxGeometry(0.34, 0.005, 0.018);
	resources.push(notchGeo);
	const marks = [0, 1, 2].map((i) => {
		const m = new THREE.Mesh(notchGeo, notchMat);
		m.position.set(PHONE.laneX, 0.624, 9.88 + i * 0.11);
		scene.add(m);
		return m;
	});
	const nails = createTrayNails(0);
	resources.push(nails);
	const nailTemplate = nails.group.children.find(
		(c) => c instanceof THREE.Mesh
	) as THREE.Mesh;
	function pin(x: number, z: number) {
		const m = nailTemplate.clone();
		m.position.set(x, 0.83, z);
		m.rotation.set(0.012, 0.3, 0.01);
		m.scale.setScalar(1.25);
		scene.add(m);
		return m;
	}
	pin(PHONE.pinLeft, PHONE.pinZ);
	pin(PHONE.pinRight, PHONE.pinZ);
	const carrier = pin(PHONE.laneX, PHONE.pinZ + 0.12);
	const rubber = createAmberRubberMaterial({
		color: '#c68c43',
		translucency: 0.7
	});
	resources.push(rubber);
	let band: THREE.Mesh | null = null;
	let bandPull = -1;
	function updateRubber(pull: number) {
		if (Math.abs(pull - bandPull) < 0.001) return;
		bandPull = pull;
		const path = buildBandPath(
			[
				{ center: new THREE.Vector2(PHONE.pinLeft, PHONE.pinZ), radius: 0.043 },
				{
					center: new THREE.Vector2(PHONE.pinRight, PHONE.pinZ),
					radius: 0.043
				},
				{
					center: new THREE.Vector2(PHONE.laneX, PHONE.pinZ + 0.12 + pull),
					radius: 0.043
				}
			],
			new THREE.Vector2(0, 1),
			0.023,
			{ arcSegments: 16, spanStep: 0.07 }
		);
		const section = {
			thickness: 0.023,
			width: 0.085 / Math.sqrt(1 + pull * 0.7),
			squareness: 5
		};
		const geometry = createBandGeometry(section, path.stations.length);
		updateBandGeometry(
			geometry,
			path,
			section,
			[],
			path.stations.map((s) => (s.span < 0 ? 0 : pull * 0.16)),
			null,
			1
		);
		if (band) {
			scene.remove(band);
			band.geometry.dispose();
		}
		band = new THREE.Mesh(geometry, rubber);
		band.position.y = 0.74;
		band.castShadow = true;
		scene.add(band);
	}
	const kit = new MarbleKit();
	resources.push(kit);
	let materialScaled = false;
	function createMarble() {
		const marble = kit.create(options.variant);
		marble.group.scale.setScalar(PHONE.radius / 0.08);
		marble.glass.castShadow = false;
		const glass = marble.glass.material as THREE.MeshPhysicalMaterial;
		// Transmission ray length already includes the group's scale; absorption distance does not.
		// Keep all 36 material definitions; only compensate absorption for scale.
		if (!materialScaled) {
			glass.attenuationDistance *= PHONE.radius / 0.08;
			materialScaled = true;
		}
		scene.add(marble.group);
		return marble.group;
	}
	const marbles: THREE.Group[] = [];
	const shadowCanvas = document.createElement('canvas');
	shadowCanvas.width = shadowCanvas.height = 64;
	const shadowContext = shadowCanvas.getContext('2d')!;
	const gradient = shadowContext.createRadialGradient(32, 32, 5, 32, 32, 32);
	gradient.addColorStop(0, 'rgba(58,34,14,.32)');
	gradient.addColorStop(0.5, 'rgba(58,34,14,.16)');
	gradient.addColorStop(1, 'rgba(58,34,14,0)');
	shadowContext.fillStyle = gradient;
	shadowContext.fillRect(0, 0, 64, 64);
	const shadowTexture = new THREE.CanvasTexture(shadowCanvas);
	resources.push(shadowTexture);
	const shadowMaterial = new THREE.MeshBasicMaterial({
		map: shadowTexture,
		transparent: true,
		depthWrite: false
	});
	resources.push(shadowMaterial);
	const shadowGeometry = new THREE.PlaneGeometry(
		PHONE.radius * 2.7,
		PHONE.radius * 2.7
	);
	resources.push(shadowGeometry);
	function createShadow() {
		const m = new THREE.Mesh(shadowGeometry, shadowMaterial);
		m.rotation.x = -Math.PI / 2;
		m.position.y = 0.006;
		scene.add(m);
		return m;
	}
	const shadows: THREE.Mesh[] = [];
	const audio = new PhoneAudio();
	session.onHit = (kind, speed) => audio.hit(kind, speed);
	session.onExit = options.onExit;
	let pointer: number | null = null,
		startZ = 0,
		startPull = 0;
	const raycaster = new THREE.Raycaster();
	const pointerXY = new THREE.Vector2();
	const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
	const point = new THREE.Vector3();
	function locate(event: PointerEvent) {
		const rect = canvas.getBoundingClientRect();
		pointerXY.set(
			((event.clientX - rect.left) / rect.width) * 2 - 1,
			1 - ((event.clientY - rect.top) / rect.height) * 2
		);
		raycaster.setFromCamera(pointerXY, camera);
		raycaster.ray.intersectPlane(plane, point);
		return point;
	}
	function down(event: PointerEvent) {
		if (!event.isPrimary || event.button !== 0 || pointer !== null) return;
		// Any first touch unlocks the default-on sound, including touches on the stock.
		audio.unlock();
		const p = locate(event);
		if (
			Math.abs(p.x - PHONE.laneX) > 0.72 ||
			p.z < PHONE.face + session.pull - 0.25 ||
			p.z > PHONE.face + session.pull + PHONE.rodLength + 0.6
		)
			return;
		if (!session.begin()) return;
		event.preventDefault();
		pointer = event.pointerId;
		startZ = p.z;
		startPull = session.pull;
		try {
			canvas.setPointerCapture(event.pointerId);
		} catch {
			/* Synthetic pointer has no active capture. */
		}
		canvas.style.cursor = 'grabbing';
	}
	function move(event: PointerEvent) {
		if (pointer !== event.pointerId) return;
		event.preventDefault();
		const dz = locate(event).z - startZ;
		// Direct tracking through the normal stroke, with a firm mechanical stop at the end.
		session.draw(startPull + dz);
	}
	function finish(event: PointerEvent) {
		if (pointer !== event.pointerId) return;
		pointer = null;
		if (event.type === 'pointerup') audio.snap(session.pull / PHONE.pull);
		session.end(event.type !== 'pointerup');
		canvas.style.cursor = 'grab';
	}
	let keyDrawing = false;
	const blur = () => {
		pointer = null;
		keyDrawing = false;
		session.end(true);
		canvas.style.cursor = 'grab';
	};
	const keydown = (e: KeyboardEvent) => {
		if (e.code !== 'Space' || e.target instanceof HTMLButtonElement) return;
		e.preventDefault();
		if (!e.repeat && session.begin()) {
			keyDrawing = true;
			audio.unlock();
			session.draw(PHONE.pull);
		}
	};
	const keyup = (e: KeyboardEvent) => {
		if (e.code === 'Space' && keyDrawing) {
			e.preventDefault();
			keyDrawing = false;
			audio.snap(session.pull / PHONE.pull);
			session.end();
		}
	};
	canvas.addEventListener('pointerdown', down);
	canvas.addEventListener('pointermove', move);
	canvas.addEventListener('pointerup', finish);
	canvas.addEventListener('pointercancel', finish);
	canvas.addEventListener('lostpointercapture', finish);
	window.addEventListener('blur', blur);
	window.addEventListener('keydown', keydown);
	window.addEventListener('keyup', keyup);
	let worldHeight = 13;
	function resize() {
		const w = Math.max(1, host.clientWidth),
			h = Math.max(1, host.clientHeight);
		worldHeight = Math.max(11.7, (6.4 * h) / w);
		const worldWidth = (worldHeight * w) / h;
		camera.left = -worldWidth / 2;
		camera.right = worldWidth / 2;
		camera.top = worldHeight / 2;
		camera.bottom = -worldHeight / 2;
		const centerZ = 12.8 - worldHeight / 2;
		// Look along the board from the near edge so the pin shafts show below their heads.
		camera.position.z = centerZ + 17.5;
		camera.lookAt(3, 0, centerZ);
		camera.updateProjectionMatrix();
		camera.updateMatrixWorld();
		renderer.setPixelRatio(
			Math.min(window.devicePixelRatio, 2, Math.sqrt(1_300_000 / (w * h)))
		);
		renderer.setSize(w, h, false);
	}
	const observer = new ResizeObserver(resize);
	observer.observe(host);
	resize();
	let frame = 0,
		last = performance.now(),
		stateKey = '',
		disposed = false,
		previousPull = 0;
	function tick(now: number) {
		if (disposed) return;
		const dt = Math.min((now - last) / 1000, 0.05);
		last = now;
		session.step(dt);
		audio.friction(
			pointer !== null
				? (session.pull - previousPull) / Math.max(dt, 0.001)
				: 0,
			session.pull / PHONE.pull
		);
		previousPull = session.pull;
		rod.position.z = PHONE.face + PHONE.rodLength / 2 + session.pull;
		carrier.position.z = PHONE.pinZ + 0.12 + session.pull;
		marks.forEach((m, i) => (m.position.z = 9.88 + i * 0.11 + session.pull));
		updateRubber(session.pull);
		marbles.forEach((m) => (m.visible = false));
		shadows.forEach((m) => (m.visible = false));
		let visible = 0;
		function show(_id: number, x: number, z: number) {
			const index = visible++;
			if (!marbles[index]) {
				marbles.push(createMarble());
				shadows.push(createShadow());
			}
			const m = marbles[index];
			m.visible = true;
			const dx = x - m.position.x,
				dz = z - m.position.z;
			if (Math.abs(dx) + Math.abs(dz) < 0.5) {
				m.rotation.x += dz / PHONE.radius;
				m.rotation.z -= dx / PHONE.radius;
			}
			m.position.set(x, PHONE.radius + 0.015, z);
			const shadow = shadows[index];
			shadow.visible = true;
			shadow.position.set(x + 0.04, 0.006, z + 0.025);
		}
		session.stock.forEach((b) => show(b.id, b.x, b.z));
		if (session.feed) show(session.feed.id, session.feed.x, session.feed.z);
		if (session.ball) show(session.ball.id, session.ball.x, session.ball.z);
		const state = {
			phase: session.phase,
			remaining: session.stock.length,
			pull: Math.round((session.pull / PHONE.pull) * 100),
			loaded: !!session.ball
		};
		const key = JSON.stringify(state);
		if (key !== stateKey) {
			stateKey = key;
			options.onState(state);
		}
		renderer.render(scene, camera);
		frame = requestAnimationFrame(tick);
	}
	updateRubber(0);
	renderer.render(scene, camera);
	options.onReady();
	frame = requestAnimationFrame(tick);
	return {
		session,
		refill: () => session.refill(),
		addStock: (count: number) => {
			// Start above the camera's top edge, also on short/wide viewports.
			raycaster.setFromCamera(new THREE.Vector2(0, 1), camera);
			const top = raycaster.ray.intersectPlane(plane, new THREE.Vector3());
			session.addStock(count, (top?.z ?? 0) - PHONE.radius * 2);
		},
		setMuted: (muted: boolean) => audio.setMuted(muted),
		dispose() {
			disposed = true;
			cancelAnimationFrame(frame);
			observer.disconnect();
			audio.dispose();
			canvas.removeEventListener('pointerdown', down);
			canvas.removeEventListener('pointermove', move);
			canvas.removeEventListener('pointerup', finish);
			canvas.removeEventListener('pointercancel', finish);
			canvas.removeEventListener('lostpointercapture', finish);
			window.removeEventListener('blur', blur);
			window.removeEventListener('keydown', keydown);
			window.removeEventListener('keyup', keyup);
			band?.geometry.dispose();
			resources.forEach((r) => r.dispose());
			environment.dispose();
			renderer.dispose();
		}
	};
}
export type PhoneRuntime = ReturnType<typeof createPhoneRuntime>;
