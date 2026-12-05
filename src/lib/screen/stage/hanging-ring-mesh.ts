import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
	BOARD_THICKNESS,
	NAIL_RADIUS,
	type HangingRingMaterial,
	type HangingRingSpec
} from '../stages/types';
import {
	RING_BOARD_CLEARANCE,
	RING_STRING_RADIUS,
	hangingRingInitialPose,
	hangingRingLayout,
	type HangingRingLayout,
	type HangingRingState
} from './hanging-ring';

const TAU = Math.PI * 2;
const RING_RADIAL_SEGMENTS = 56;
const FILLET_STEPS = 5;
const STRING_LENGTH_SEGMENTS = 14;
const STRING_RADIAL_SEGMENTS = 8;

/** 3 本撚りのタコ糸・麻紐テクスチャ（色と凹凸を 1 組で生成）。 */
function createTwineTextures(): {
	color: THREE.DataTexture;
	bump: THREE.DataTexture;
	dispose: () => void;
} {
	const size = 64;
	const colorPixels = new Uint8Array(size * size * 4);
	const bumpPixels = new Uint8Array(size * size * 4);
	let seed = 20261253;
	const nextRand = () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return (seed >>> 24) / 255;
	};

	for (let y = 0; y < size; y++) {
		const v = y / size;
		for (let x = 0; x < size; x++) {
			const u = x / size;
			// 3 本撚りの螺旋筋と細かな繊維ノイズ。
			const ply = 0.5 + 0.5 * Math.sin((u * 3 + v * 6) * TAU);
			const subFiber = 0.5 + 0.5 * Math.sin((u * 18 + v * 36) * TAU);
			const grain = nextRand();
			const shade = 0.72 + ply * 0.22 + subFiber * 0.04 + (grain - 0.5) * 0.06;

			// 無漂白の木綿タコ糸の色味（温かみのある生成り）。
			const r = Math.min(255, Math.max(0, Math.round(238 * shade)));
			const g = Math.min(255, Math.max(0, Math.round(226 * shade)));
			const b = Math.min(255, Math.max(0, Math.round(202 * shade)));
			const i = (y * size + x) * 4;
			colorPixels.set([r, g, b, 255], i);

			const height = Math.min(
				255,
				Math.max(0, Math.round((0.25 + ply * 0.62 + subFiber * 0.1 + grain * 0.05) * 255))
			);
			bumpPixels.set([height, height, height, 255], i);
		}
	}

	const color = new THREE.DataTexture(colorPixels, size, size);
	color.colorSpace = THREE.SRGBColorSpace;
	color.wrapS = THREE.RepeatWrapping;
	color.wrapT = THREE.RepeatWrapping;
	color.magFilter = THREE.LinearFilter;
	color.minFilter = THREE.LinearMipmapLinearFilter;
	color.generateMipmaps = true;
	color.needsUpdate = true;

	const bump = new THREE.DataTexture(bumpPixels, size, size);
	bump.wrapS = THREE.RepeatWrapping;
	bump.wrapT = THREE.RepeatWrapping;
	bump.magFilter = THREE.LinearFilter;
	bump.minFilter = THREE.LinearMipmapLinearFilter;
	bump.generateMipmaps = true;
	bump.needsUpdate = true;

	return {
		color,
		bump,
		dispose() {
			color.dispose();
			bump.dispose();
		}
	};
}

/** 挽き物リング用の表面テクスチャ（木目・ヘアライン・微粒樹脂）。 */
function createRingSurfaceTexture(material: HangingRingMaterial): THREE.DataTexture {
	const width = 128;
	const height = 64;
	const pixels = new Uint8Array(width * height * 4);
	let seed = material === 'wood' ? 20260531 : material === 'brass' ? 20260532 : 20260533;
	const nextRand = () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return (seed >>> 24) / 255;
	};

	for (let y = 0; y < height; y++) {
		const v = y / height;
		for (let x = 0; x < width; x++) {
			const u = x / width;
			const noise = nextRand();
			let value: number;
			if (material === 'wood') {
				// 挽き物広葉樹の緩やかな年輪と細かな導管。
				const ring =
					0.5 +
					0.5 * Math.sin((u * 2 + Math.sin(v * TAU) * 0.14) * TAU * 3.0) *
						Math.cos(v * TAU * 1.5);
				const lathe = 0.5 + 0.5 * Math.sin(v * TAU * 22);
				value = Math.round(172 + ring * 52 + lathe * 14 + (noise - 0.5) * 18);
			} else if (material === 'brass') {
				// 旋盤挽きの細かい円周ヘアラインと緩い経年むら。
				const brush = 0.5 + 0.5 * Math.sin(v * TAU * 28 + noise * 0.4);
				const patina = 0.5 + 0.5 * Math.sin(u * TAU * 2 + v * TAU);
				value = Math.round(84 + brush * 34 + patina * 24 + (noise - 0.5) * 12);
			} else {
				// 風車と揃えた成形樹脂の微粒と擦れ。
				const scuff = Math.pow(Math.max(0, Math.sin(x * 0.72 + y * 0.06)), 12);
				value = Math.round(110 + noise * 28 + scuff * 24);
			}
			const clamped = Math.min(255, Math.max(0, value));
			const i = (y * width + x) * 4;
			pixels.set([clamped, clamped, clamped, 255], i);
		}
	}

	const texture = new THREE.DataTexture(pixels, width, height);
	texture.wrapS = THREE.RepeatWrapping;
	texture.wrapT = THREE.RepeatWrapping;
	texture.magFilter = THREE.LinearFilter;
	texture.minFilter = THREE.LinearMipmapLinearFilter;
	texture.generateMipmaps = true;
	texture.needsUpdate = true;
	return texture;
}

/** 4 辺すべてに丸面取りを入れた厚みのある中空リング（LatheGeometry）。 */
function createRingGeometry(layout: HangingRingLayout): THREE.BufferGeometry {
	const { outerRadius, innerRadius, thickness, bevel } = layout;
	const halfT = thickness / 2;
	const b = Math.min(bevel, (outerRadius - innerRadius) * 0.42, halfT * 0.42);

	const profile: THREE.Vector2[] = [];
	const pushArc = (cr: number, cy: number, a0: number, a1: number) => {
		for (let i = 0; i <= FILLET_STEPS; i++) {
			const a = a0 + (a1 - a0) * (i / FILLET_STEPS);
			profile.push(new THREE.Vector2(cr + Math.cos(a) * b, cy + Math.sin(a) * b));
		}
	};

	// 反時計回り（外向き法線）: 底 → 外下丸め → 外壁 → 外上丸め → 上面 → 内上丸め → 内壁 → 内下丸め
	pushArc(outerRadius - b, -halfT + b, -Math.PI / 2, 0);
	pushArc(outerRadius - b, halfT - b, 0, Math.PI / 2);
	pushArc(innerRadius + b, halfT - b, Math.PI / 2, Math.PI);
	pushArc(innerRadius + b, -halfT + b, Math.PI, Math.PI * 1.5);
	// 底面を閉じる
	profile.push(profile[0].clone());

	// LatheGeometry コンストラクタが phi = 0 / 2π の継ぎ目法線を平均化済みなので再計算しない。
	const geometry = new THREE.LatheGeometry(profile, RING_RADIAL_SEGMENTS);

	// 内壁と底縁にわずかな陰影を入れて、俯瞰カメラでも輪の厚みと空洞がくっきり読めるようにする。
	const positions = geometry.getAttribute('position') as THREE.BufferAttribute;
	const colors = new Float32Array(positions.count * 3);
	const spanR = Math.max(1e-4, outerRadius - innerRadius);
	for (let i = 0; i < positions.count; i++) {
		const r = Math.hypot(positions.getX(i), positions.getZ(i));
		const y = positions.getY(i);
		const radialT = Math.min(1, Math.max(0, (r - innerRadius) / spanR));
		const heightT = Math.min(1, Math.max(0, (y + halfT) / thickness));
		const shade = 0.8 + 0.1 * radialT + 0.1 * heightT;
		colors[i * 3] = shade;
		colors[i * 3 + 1] = shade;
		colors[i * 3 + 2] = shade;
	}
	geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
	return geometry;
}

/** 釘の軸に 2.5 周巻いた結び目（+z 側へ糸が出る）。 */
function createNailKnotGeometry(): THREE.BufferGeometry {
	const shank = NAIL_RADIUS * 0.66;
	const r = RING_STRING_RADIUS * 0.94;
	const wrapR = shank + r * 0.88;
	const parts: THREE.BufferGeometry[] = [];

	// 軸にきつく巻いた 2.5 周の螺旋コイル。
	const turns = 2.5;
	const coilPoints: THREE.Vector3[] = [];
	const steps = 36;
	for (let i = 0; i <= steps; i++) {
		const t = i / steps;
		const angle = -Math.PI * 0.5 + t * turns * TAU;
		const y = (t - 0.5) * r * 2.5;
		coilPoints.push(new THREE.Vector3(Math.sin(angle) * wrapR, y, Math.cos(angle) * wrapR));
	}
	const coil = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coilPoints), 36, r, 7, false);
	parts.push(coil);

	// 糸の出口（+z 側）の結びコブ。
	const knotBump = new THREE.SphereGeometry(r * 1.48, 10, 8);
	knotBump.scale(1.15, 0.92, 1.05);
	knotBump.translate(0, 0, wrapR + r * 0.28);
	parts.push(knotBump);

	// 裏側（-z 側）に短く出た端糸。
	const tailCurve = new THREE.CatmullRomCurve3([
		new THREE.Vector3(wrapR * 0.45, -r * 0.6, -wrapR * 0.9),
		new THREE.Vector3(wrapR * 0.85, -r * 1.0, -wrapR * 1.45),
		new THREE.Vector3(wrapR * 1.05, -r * 1.5, -wrapR * 1.95)
	]);
	const tail = new THREE.TubeGeometry(tailCurve, 6, r * 0.78, 6, false);
	parts.push(tail);

	const merged = mergeGeometries(parts, false);
	for (const part of parts) part.dispose();
	if (!merged) throw new Error('釘側の結び目ジオメトリを作れませんでした');
	return merged;
}

/** リングの輪（z = -midRadius）をぐるりと巻く結び目。 */
export function createRingKnotGeometry(layout: HangingRingLayout): THREE.BufferGeometry {
	const { outerRadius, innerRadius, thickness, bevel } = layout;
	const halfT = thickness / 2;
	const r = RING_STRING_RADIUS * 0.96;
	// チューブ半径 r を含めても板上面（-(halfT + RING_BOARD_CLEARANCE)）へめり込まない下限。
	const minLocalY = -(halfT + RING_BOARD_CLEARANCE - 0.0005);
	const zOuter = -(outerRadius + r * 0.72);
	const zInner = -(innerRadius - r * 0.72);
	const yTop = halfT + r * 0.68;
	const yBottom = minLocalY + r;
	const parts: THREE.BufferGeometry[] = [];

	// 輪の断面を 2 本並べて巻くループ。
	for (const xOffset of [-r * 0.95, r * 0.95]) {
		const loopPts = [
			new THREE.Vector3(xOffset, yTop * 0.65, zOuter),
			new THREE.Vector3(xOffset, yTop, zOuter + bevel * 0.5),
			new THREE.Vector3(xOffset, yTop, (zOuter + zInner) / 2),
			new THREE.Vector3(xOffset, yTop, zInner - bevel * 0.5),
			new THREE.Vector3(xOffset, yTop * 0.65, zInner),
			new THREE.Vector3(xOffset, yBottom + r * 0.35, zInner),
			new THREE.Vector3(xOffset, yBottom, (zOuter + zInner) / 2),
			new THREE.Vector3(xOffset, yBottom + r * 0.35, zOuter)
		];
		const loop = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(loopPts, true), 28, r, 7, true);
		parts.push(loop);
	}

	// 外縁上端に座る止め結びコブ（糸の接続先）。
	const crownY = halfT - Math.min(bevel * 0.45, 0.005);
	const knotCrown = new THREE.SphereGeometry(r * 1.6, 10, 8);
	knotCrown.scale(1.3, 0.95, 1.05);
	knotCrown.translate(0, crownY, -(outerRadius + r * 0.55));
	parts.push(knotCrown);

	// 結び目から横へ少し覗く端糸。
	const tailCurve = new THREE.CatmullRomCurve3([
		new THREE.Vector3(r * 0.9, crownY, -(outerRadius + r * 0.6)),
		new THREE.Vector3(r * 2.2, crownY + r * 0.4, -(outerRadius + r * 0.9)),
		new THREE.Vector3(r * 3.1, crownY - r * 0.3, -(outerRadius + r * 0.5))
	]);
	const tail = new THREE.TubeGeometry(tailCurve, 6, r * 0.72, 6, false);
	parts.push(tail);

	const merged = mergeGeometries(parts, false);
	for (const part of parts) part.dispose();
	if (!merged) throw new Error('リング側の結び目ジオメトリを作れませんでした');

	// スプラインのオーバーシュートでも板面へ食い込まないよう下限で保護する。
	const pos = merged.getAttribute('position') as THREE.BufferAttribute;
	for (let i = 0; i < pos.count; i++) {
		if (pos.getY(i) < minLocalY) pos.setY(i, minLocalY);
	}
	pos.needsUpdate = true;
	return merged;
}

/** 毎フレーム頂点を書き換える動的チューブ（釘とリングを結ぶタコ糸）。 */
class DynamicTwineMesh {
	readonly mesh: THREE.Mesh;
	private readonly geometry: THREE.BufferGeometry;
	private readonly positions: Float32Array;
	private readonly normals: Float32Array;
	private readonly uvs: Float32Array;
	private readonly spine: THREE.Vector3[];
	private readonly p0 = new THREE.Vector3();
	private readonly p1 = new THREE.Vector3();
	private readonly ctrl = new THREE.Vector3();
	private readonly tangent = new THREE.Vector3();
	private readonly side = new THREE.Vector3();
	private readonly up = new THREE.Vector3();
	private readonly refUp = new THREE.Vector3(0, 1, 0);
	private readonly altUp = new THREE.Vector3(1, 0, 0);

	constructor(material: THREE.Material) {
		const rings = STRING_LENGTH_SEGMENTS + 1;
		const cols = STRING_RADIAL_SEGMENTS + 1;
		const vertCount = rings * cols;
		this.positions = new Float32Array(vertCount * 3);
		this.normals = new Float32Array(vertCount * 3);
		this.uvs = new Float32Array(vertCount * 2);
		this.spine = Array.from({ length: rings }, () => new THREE.Vector3());

		const indices: number[] = [];
		for (let i = 0; i < STRING_LENGTH_SEGMENTS; i++) {
			for (let j = 0; j < STRING_RADIAL_SEGMENTS; j++) {
				const a = i * cols + j;
				const b = a + 1;
				const c = a + cols;
				const d = c + 1;
				// (side, up, tangent) の右手系で外向き法線に一致する CCW 巻き順。
				indices.push(a, b, c, b, d, c);
			}
		}

		for (let i = 0; i < rings; i++) {
			for (let j = 0; j < cols; j++) {
				const k = i * cols + j;
				this.uvs[k * 2] = j / STRING_RADIAL_SEGMENTS;
				this.uvs[k * 2 + 1] = i / STRING_LENGTH_SEGMENTS;
			}
		}

		this.geometry = new THREE.BufferGeometry();
		this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
		this.geometry.setAttribute('normal', new THREE.BufferAttribute(this.normals, 3));
		this.geometry.setAttribute('uv', new THREE.BufferAttribute(this.uvs, 2));
		this.geometry.setIndex(indices);

		this.mesh = new THREE.Mesh(this.geometry, material);
		this.mesh.castShadow = true;
		this.mesh.receiveShadow = true;
		this.mesh.frustumCulled = false;
	}

	update(
		ax: number,
		ay: number,
		az: number,
		bx: number,
		by: number,
		bz: number,
		tautness: number,
		stringLength: number
	): void {
		this.p0.set(ax, ay, az);
		this.p1.set(bx, by, bz);

		// たわみ（糸がわずかに緩んだときだけ +z 傾斜側・やや下方向へ自然にたわむ）。
		const slack = Math.max(0, 1 - tautness);
		const sagAmount = slack > 0.004 ? Math.min(stringLength * 0.24, Math.sqrt(slack) * stringLength * 0.35) : 0;
		this.ctrl.lerpVectors(this.p0, this.p1, 0.5);
		this.ctrl.z += sagAmount * 0.72;
		this.ctrl.y = Math.max(BOARD_THICKNESS + 0.014, this.ctrl.y - sagAmount * 0.45);

		const rings = STRING_LENGTH_SEGMENTS + 1;
		const cols = STRING_RADIAL_SEGMENTS + 1;
		let totalLength = 0;

		for (let i = 0; i < rings; i++) {
			const t = i / STRING_LENGTH_SEGMENTS;
			const s = 1 - t;
			const pt = this.spine[i];
			pt.set(
				s * s * this.p0.x + 2 * s * t * this.ctrl.x + t * t * this.p1.x,
				s * s * this.p0.y + 2 * s * t * this.ctrl.y + t * t * this.p1.y,
				s * s * this.p0.z + 2 * s * t * this.ctrl.z + t * t * this.p1.z
			);
			if (i > 0) totalLength += pt.distanceTo(this.spine[i - 1]);
		}

		const uvScale = Math.max(1, totalLength / (RING_STRING_RADIUS * 6));
		for (let i = 0; i < rings; i++) {
			const prev = this.spine[Math.max(0, i - 1)];
			const next = this.spine[Math.min(rings - 1, i + 1)];
			this.tangent.subVectors(next, prev);
			if (this.tangent.lengthSq() < 1e-10) this.tangent.set(0, 0, 1);
			else this.tangent.normalize();

			const ref = Math.abs(this.tangent.dot(this.refUp)) > 0.94 ? this.altUp : this.refUp;
			this.side.crossVectors(ref, this.tangent).normalize();
			this.up.crossVectors(this.tangent, this.side).normalize();

			const center = this.spine[i];
			const vCoord = (i / STRING_LENGTH_SEGMENTS) * uvScale;
			for (let j = 0; j < cols; j++) {
				const a = (j / STRING_RADIAL_SEGMENTS) * TAU;
				const ca = Math.cos(a);
				const sa = Math.sin(a);
				const nx = this.side.x * ca + this.up.x * sa;
				const ny = this.side.y * ca + this.up.y * sa;
				const nz = this.side.z * ca + this.up.z * sa;
				const k = i * cols + j;
				this.positions[k * 3] = center.x + nx * RING_STRING_RADIUS;
				this.positions[k * 3 + 1] = center.y + ny * RING_STRING_RADIUS;
				this.positions[k * 3 + 2] = center.z + nz * RING_STRING_RADIUS;
				this.normals[k * 3] = nx;
				this.normals[k * 3 + 1] = ny;
				this.normals[k * 3 + 2] = nz;
				this.uvs[k * 2 + 1] = vCoord;
			}
		}

		(this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
		(this.geometry.getAttribute('normal') as THREE.BufferAttribute).needsUpdate = true;
		(this.geometry.getAttribute('uv') as THREE.BufferAttribute).needsUpdate = true;
		this.geometry.computeBoundingSphere();
	}

	dispose(): void {
		this.geometry.dispose();
	}
}

type RingVisual = {
	layout: HangingRingLayout;
	ringGroup: THREE.Group;
	nailKnot: THREE.Mesh;
	twine: DynamicTwineMesh;
};

export type HangingRingField = {
	group: THREE.Group;
	sync(states: readonly HangingRingState[]): void;
	reset(): void;
	dispose(): void;
};

export function createHangingRingField(specs: readonly HangingRingSpec[]): HangingRingField {
	const group = new THREE.Group();
	group.name = 'hanging-rings';

	const visuals: RingVisual[] = [];
	const geometries: THREE.BufferGeometry[] = [];
	const materials = new Map<string, THREE.MeshPhysicalMaterial>();
	const surfaceTextures = new Map<HangingRingMaterial, THREE.DataTexture>();
	const twineTextures = specs.length > 0 ? createTwineTextures() : null;
	const twineMaterial = twineTextures
		? new THREE.MeshPhysicalMaterial({
				map: twineTextures.color,
				bumpMap: twineTextures.bump,
				bumpScale: 0.0026,
				roughness: 0.92,
				metalness: 0,
				sheen: 0.34,
				sheenRoughness: 0.9,
				sheenColor: new THREE.Color('#f7efe0'),
				envMapIntensity: 0.55
			})
		: null;
	const sharedNailKnotGeo = specs.length > 0 ? createNailKnotGeometry() : null;
	if (sharedNailKnotGeo) geometries.push(sharedNailKnotGeo);

	const getRingMaterial = (kind: HangingRingMaterial, tint: string): THREE.MeshPhysicalMaterial => {
		const key = `${kind}:${tint}`;
		const cached = materials.get(key);
		if (cached) return cached;

		let surface = surfaceTextures.get(kind);
		if (!surface) {
			surface = createRingSurfaceTexture(kind);
			surfaceTextures.set(kind, surface);
		}

		let mat: THREE.MeshPhysicalMaterial;
		if (kind === 'brass') {
			mat = new THREE.MeshPhysicalMaterial({
				color: tint,
				vertexColors: true,
				metalness: 0.88,
				roughness: 0.34,
				roughnessMap: surface,
				bumpMap: surface,
				bumpScale: 0.0005,
				envMapIntensity: 1.45
			});
		} else if (kind === 'resin') {
			mat = new THREE.MeshPhysicalMaterial({
				color: tint,
				vertexColors: true,
				metalness: 0,
				roughness: 0.78,
				roughnessMap: surface,
				bumpMap: surface,
				bumpScale: 0.0006,
				clearcoat: 0.24,
				clearcoatRoughness: 0.3,
				envMapIntensity: 0.85
			});
		} else {
			mat = new THREE.MeshPhysicalMaterial({
				color: tint,
				vertexColors: true,
				metalness: 0,
				roughness: 0.62,
				map: surface,
				bumpMap: surface,
				bumpScale: 0.0012,
				sheen: 0.16,
				sheenRoughness: 0.8,
				sheenColor: new THREE.Color('#f5e5ce'),
				clearcoat: 0.12,
				clearcoatRoughness: 0.48,
				envMapIntensity: 0.72
			});
		}
		materials.set(key, mat);
		return mat;
	};

	const initialStates: HangingRingState[] = [];
	for (const spec of specs) {
		const layout = hangingRingLayout(spec);
		const initial = hangingRingInitialPose(spec);
		initialStates.push(initial);

		const ringMaterial = getRingMaterial(layout.material, layout.tint);
		const ringGeo = createRingGeometry(layout);
		const ringKnotGeo = createRingKnotGeometry(layout);
		geometries.push(ringGeo, ringKnotGeo);

		const ringGroup = new THREE.Group();
		ringGroup.name = spec.id;

		const ringMesh = new THREE.Mesh(ringGeo, ringMaterial);
		ringMesh.castShadow = true;
		ringMesh.receiveShadow = true;
		ringGroup.add(ringMesh);

		if (twineMaterial && sharedNailKnotGeo) {
			const ringKnotMesh = new THREE.Mesh(ringKnotGeo, twineMaterial);
			ringKnotMesh.castShadow = true;
			ringKnotMesh.receiveShadow = true;
			ringGroup.add(ringKnotMesh);

			const nailKnot = new THREE.Mesh(sharedNailKnotGeo, twineMaterial);
			nailKnot.position.set(layout.anchor.x, layout.nailTieY, layout.anchor.z);
			nailKnot.castShadow = true;
			nailKnot.receiveShadow = true;
			group.add(nailKnot);

			const twine = new DynamicTwineMesh(twineMaterial);
			group.add(twine.mesh);

			group.add(ringGroup);
			visuals.push({ layout, ringGroup, nailKnot, twine });
		}
	}

	const sync = (states: readonly HangingRingState[]) => {
		const nailExitOffset = NAIL_RADIUS * 0.66 + RING_STRING_RADIUS * 0.95;
		for (let i = 0; i < visuals.length; i++) {
			const visual = visuals[i];
			const state = states[i];
			if (!state) continue;

			const { layout, ringGroup, nailKnot, twine } = visual;
			ringGroup.position.set(state.x, state.y, state.z);
			ringGroup.rotation.y = state.angle;

			// 結び目からリング結び目への方向へ釘側の結びを向け、糸の付け根を滑らかに繋ぐ。
			const dx = state.knotX - layout.anchor.x;
			const dz = state.knotZ - layout.anchor.z;
			const dirAngle = Math.hypot(dx, dz) > 1e-4 ? Math.atan2(dx, dz) : state.swingAngle;
			nailKnot.rotation.y = dirAngle;

			const ax = layout.anchor.x + Math.sin(dirAngle) * nailExitOffset;
			const az = layout.anchor.z + Math.cos(dirAngle) * nailExitOffset;
			const ringExitDist = layout.outerRadius + RING_STRING_RADIUS * 0.45;
			const bx = state.x - Math.sin(state.angle) * ringExitDist;
			const bz = state.z - Math.cos(state.angle) * ringExitDist;

			twine.update(
				ax,
				layout.nailTieY,
				az,
				bx,
				layout.ringTieY,
				bz,
				state.tautness,
				layout.stringLength
			);
		}
	};

	// 初回レンダリング前から正しい初期姿勢で並べる。
	sync(initialStates);

	return {
		group,
		sync,
		reset() {
			sync(initialStates);
		},
		dispose() {
			twineTextures?.dispose();
			twineMaterial?.dispose();
			for (const tex of surfaceTextures.values()) tex.dispose();
			for (const mat of materials.values()) mat.dispose();
			for (const geo of geometries) geo.dispose();
			for (const visual of visuals) visual.twine.dispose();
		}
	};
}
