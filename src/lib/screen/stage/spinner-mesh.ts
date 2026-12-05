import * as THREE from 'three';
import { NAIL_RADIUS, type SpinnerSpec } from '../stages/types';
import { SPINNER_HUB_BOTTOM, SPINNER_HUB_TOP, SPINNER_Y, spinnerLayout } from './spinner';

/** 真鍮釘と同じように粗さに細かな変化を入れ、成形面の粒と擦り傷を作る。 */
function createPlasticSurface(): THREE.DataTexture {
	const size = 64;
	const pixels = new Uint8Array(size * size * 4);
	let seed = 20261206;
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			const grain = (seed >>> 24) / 255;
			const scuff = Math.pow(Math.max(0, Math.sin(x * 0.88 + y * 0.045)), 14);
			const value = Math.round(103 + grain * 31 + scuff * 22);
			const i = (y * size + x) * 4;
			pixels.set([value, value, value, 255], i);
		}
	}
	const texture = new THREE.DataTexture(pixels, size, size);
	texture.magFilter = THREE.LinearFilter;
	texture.minFilter = THREE.LinearMipmapLinearFilter;
	texture.generateMipmaps = true;
	texture.needsUpdate = true;
	return texture;
}

/** 軸に通した丸いカラー。 */
function createHubGeometry(radius: number): THREE.LatheGeometry {
	const bore = Math.min(NAIL_RADIUS * 0.8, radius * 0.42);
	const round = Math.min(0.009, (radius - bore) * 0.25);
	const low = SPINNER_HUB_BOTTOM;
	const high = SPINNER_HUB_TOP;
	const profile = [
		[bore, low],
		[radius - round, low],
		[radius - round * 0.3, low + round * 0.3],
		[radius, low + round],
		[radius, high - round],
		[radius - round * 0.3, high - round * 0.3],
		[radius - round, high],
		[bore + round * 0.5, high],
		[bore, high - round * 0.5],
		[bore, low]
	].map(([r, y]) => new THREE.Vector2(r, y));
	return new THREE.LatheGeometry(profile, 36);
}

function createRotorGeometry(layout: ReturnType<typeof spinnerLayout>): THREE.ExtrudeGeometry {
	const { outline, bladeThickness, bladeBevel } = layout;
	const shape = new THREE.Shape(outline.map(({ x, z }) => new THREE.Vector2(x, z)));
	const depth = bladeThickness - 2 * bladeBevel;
	const geometry = new THREE.ExtrudeGeometry(shape, {
		depth,
		bevelSize: bladeBevel,
		bevelThickness: bladeBevel,
		bevelSegments: 3
	});
	geometry.translate(0, 0, -depth / 2);
	geometry.rotateX(Math.PI / 2);
	return geometry;
}

export function createSpinnerField(specs: readonly SpinnerSpec[]) {
	const group = new THREE.Group();
	const rotations: THREE.Group[] = [];
	const geometries: THREE.BufferGeometry[] = [];
	const materials = new Map<string, THREE.MeshPhysicalMaterial>();
	const surface = specs.length > 0 ? createPlasticSurface() : null;

	for (const spec of specs) {
		let material = materials.get(spec.tint);
		if (!material) {
			material = new THREE.MeshPhysicalMaterial({
				color: spec.tint,
				metalness: 0,
				roughness: 0.84,
				roughnessMap: surface,
				bumpMap: surface,
				bumpScale: 0.0006,
				clearcoat: 0.22,
				clearcoatRoughness: 0.32,
				envMapIntensity: 0.85
			});
			materials.set(spec.tint, material);
		}
		const layout = spinnerLayout(spec);
		const geometry = createRotorGeometry(layout);
		geometries.push(geometry);

		const rotor = new THREE.Group();
		rotor.name = spec.id;
		rotor.position.set(spec.x, SPINNER_Y, spec.z);
		rotor.rotation.y = spec.angle ?? 0;
		for (const angle of layout.bladeAngles) {
			const mesh = new THREE.Mesh(geometry, material);
			mesh.rotation.y = angle;
			rotor.add(mesh);
		}
		const hub = createHubGeometry(layout.hubRadius);
		geometries.push(hub);
		rotor.add(new THREE.Mesh(hub, material));
		for (const mesh of rotor.children) {
			mesh.castShadow = true;
			mesh.receiveShadow = true;
		}
		group.add(rotor);
		rotations.push(rotor);
	}

	return {
		group,
		sync(angles: readonly number[]) {
			angles.forEach((angle, index) => {
				rotations[index].rotation.y = angle;
			});
		},
		dispose() {
			surface?.dispose();
			for (const geometry of geometries) geometry.dispose();
			for (const material of materials.values()) material.dispose();
		}
	};
}
