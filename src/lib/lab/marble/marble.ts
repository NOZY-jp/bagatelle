import * as THREE from 'three';

export interface MarbleSpec {
	radius: number;
	/** Position on the table plane. Y is resolved from the radius and table height. */
	x: number;
	z: number;
	/** Two colours of the ribbon suspended inside the glass. */
	ribbonA: string;
	ribbonB: string;
	/** Colour the glass thickens toward. */
	attenuation: string;
	seed: number;
	/** Extra random tilt of the ribbon, in radians. */
	tilt?: number;
}

export interface Marble {
	group: THREE.Group;
	radius: number;
	/** World-space centre, refreshed by the study when placed. */
	center: THREE.Vector3;
	ribbon: THREE.Mesh;
	glass: THREE.Mesh;
}

export interface GlassWear {
	polishNormalMap: THREE.Texture;
	scratchNormalMap: THREE.Texture;
	clearcoatRoughnessMap: THREE.Texture;
	scratchGlowMap: THREE.Texture;
}

const RIBBON_SEGMENTS = 240;

/**
 * A solid ribbon twisted through the sphere. Opaque on purpose: three's
 * transmission pass only contains opaque geometry, so an opaque core is what
 * actually shows up refracted inside the glass.
 */
export function createRibbonGeometry(
	seed: number,
	marbleRadius: number,
	colorA: THREE.Color,
	colorB: THREE.Color
): THREE.BufferGeometry {
	const scale = marbleRadius * 0.58;
	const halfWidth = marbleRadius * 0.085;
	// A flat band, not a tube: a real cat's-eye vane is a ribbon of coloured
	// glass, and its edge-on moments are what make the interior read.
	const halfThickness = marbleRadius * 0.018;
	const turns = seed % 2 === 0 ? 4 : 5;

	const point = (t: number, target: THREE.Vector3): THREE.Vector3 => {
		const a = t * Math.PI * 2;
		const sway = 1 + Math.sin(a * 2 + seed) * 0.12;
		return target.set(
			Math.sin(a + seed * 0.7) * 0.86 * sway,
			Math.sin(a * 2 + seed * 1.3) * 0.4,
			Math.cos(a) * 0.86 * sway + Math.sin(a * 3 + seed * 0.4) * 0.1
		).multiplyScalar(scale);
	};

	// A flattened elliptical tube: a ribbon of solid glass, not a paper band.
	// Rounded cross-section normals give it a highlight down its length even
	// though its shading is baked rather than lit.
	const RIBBON_SIDES = 10;

	const positions: number[] = [];
	const normals: number[] = [];
	const colors: number[] = [];

	const mixedColor = new THREE.Color();
	const current = new THREE.Vector3();
	const previousPoint = new THREE.Vector3();
	const nextPoint = new THREE.Vector3();
	const tangent = new THREE.Vector3();
	const normal = new THREE.Vector3();
	const previousNormal = new THREE.Vector3();
	const bitangent = new THREE.Vector3();
	const twistedNormal = new THREE.Vector3();
	const twistedBitangent = new THREE.Vector3();

	// A ring of frames, so each segment's corners are computed once.
	const frames: {
		normal: THREE.Vector3;
		bitangent: THREE.Vector3;
		center: THREE.Vector3;
		color: THREE.Color;
	}[] = [];
	for (let i = 0; i < RIBBON_SEGMENTS; i++) {
		const t = i / RIBBON_SEGMENTS;
		point(t, current);
		point((i - 1 + RIBBON_SEGMENTS) / RIBBON_SEGMENTS, previousPoint);
		point((i + 1) / RIBBON_SEGMENTS, nextPoint);
		tangent.subVectors(nextPoint, previousPoint).normalize();

		if (i === 0) {
			normal.set(0, 1, 0).cross(tangent);
			if (normal.lengthSq() < 1e-5) normal.set(1, 0, 0).cross(tangent);
			normal.normalize();
		} else {
			// Roughly rotation-minimising frame: carry the previous normal
			// forward, then project it back onto the plane perpendicular to T.
			normal.copy(previousNormal).addScaledVector(tangent, -previousNormal.dot(tangent));
			if (normal.lengthSq() < 1e-5) {
				normal.set(0, 1, 0).cross(tangent);
				if (normal.lengthSq() < 1e-5) normal.set(1, 0, 0).cross(tangent);
			}
			normal.normalize();
		}
		previousNormal.copy(normal);
		bitangent.crossVectors(tangent, normal).normalize();

		const twist = t * Math.PI * 2 * turns + seed;
		const cos = Math.cos(twist);
		const sin = Math.sin(twist);
		twistedNormal.copy(normal).multiplyScalar(cos).addScaledVector(bitangent, sin);
		twistedBitangent.copy(normal).multiplyScalar(-sin).addScaledVector(bitangent, cos);

		// The ribbon alternates between its two colours along its length.
		mixedColor
			.copy(colorA)
			.lerp(colorB, 0.5 - 0.5 * Math.cos(t * Math.PI * 2))
			.multiplyScalar((0.92 + 0.08 * Math.sin(t * Math.PI * 2)) * 1.08);

		frames.push({
			normal: twistedNormal.clone(),
			bitangent: twistedBitangent.clone(),
			center: current.clone(),
			color: mixedColor.clone()
		});
	}

	const ringPoint = (index: number, side: number, target: THREE.Vector3): THREE.Vector3 => {
		const frame = frames[(index + RIBBON_SEGMENTS) % RIBBON_SEGMENTS];
		const angle = (side / RIBBON_SIDES) * Math.PI * 2;
		return target
			.copy(frame.center)
			.addScaledVector(frame.normal, Math.cos(angle) * halfWidth)
			.addScaledVector(frame.bitangent, Math.sin(angle) * halfThickness);
	};

	const ringNormal = (index: number, side: number, target: THREE.Vector3): THREE.Vector3 => {
		const frame = frames[(index + RIBBON_SEGMENTS) % RIBBON_SEGMENTS];
		const angle = (side / RIBBON_SIDES) * Math.PI * 2;
		target
			.copy(frame.normal)
			.multiplyScalar(Math.cos(angle) / halfWidth)
			.addScaledVector(frame.bitangent, Math.sin(angle) / halfThickness);
		return target.normalize();
	};

	const KEY = new THREE.Vector3(-0.25, 0.82, 0.51).normalize();
	const FILL = new THREE.Vector3(0.63, 0.45, 0.31).normalize();
	const RIM = new THREE.Vector3(0.17, 0.54, -0.82).normalize();
	const GLINT = KEY.clone().add(new THREE.Vector3(0, 0.9, 0.5)).normalize();
	const SPARK = new THREE.Color(1, 0.96, 0.9);
	const baked = new THREE.Color();
	const vertexColor = new THREE.Color();
	const glintColor = new THREE.Color();

	const v00 = new THREE.Vector3();
	const v10 = new THREE.Vector3();
	const v01 = new THREE.Vector3();
	const v11 = new THREE.Vector3();
	const n00 = new THREE.Vector3();
	const n10 = new THREE.Vector3();
	const n01 = new THREE.Vector3();
	const n11 = new THREE.Vector3();
	const base0 = new THREE.Color();
	const base1 = new THREE.Color();

	for (let i = 0; i < RIBBON_SEGMENTS; i++) {
		base0.copy(frames[i].color);
		base1.copy(frames[(i + 1) % RIBBON_SEGMENTS].color);
		for (let side = 0; side < RIBBON_SIDES; side++) {
			const next = (side + 1) % RIBBON_SIDES;
			ringPoint(i, side, v00);
			ringPoint(i, next, v10);
			ringPoint(i + 1, side, v01);
			ringPoint(i + 1, next, v11);
			ringNormal(i, side, n00);
			ringNormal(i, next, n10);
			ringNormal(i + 1, side, n01);
			ringNormal(i + 1, next, n11);

			const edgeHere = Math.abs(Math.cos((side / RIBBON_SIDES) * Math.PI * 2));
			const edgeNext = Math.abs(Math.cos((next / RIBBON_SIDES) * Math.PI * 2));
			const corners: [THREE.Vector3, THREE.Vector3, THREE.Color, number][] = [
				[v00, n00, base0, edgeHere],
				[v01, n01, base1, edgeHere],
				[v10, n10, base0, edgeNext],
				[v10, n10, base0, edgeNext],
				[v01, n01, base1, edgeHere],
				[v11, n11, base1, edgeNext]
			];
			for (const [vertex, surfaceNormal, base, edge] of corners) {
				const shade =
					0.42 +
					0.6 * Math.max(0, surfaceNormal.dot(KEY)) +
					0.2 * Math.max(0, surfaceNormal.dot(FILL)) +
					0.12 * Math.max(0, surfaceNormal.dot(RIM));
				const glint = 0.24 * Math.pow(Math.max(0, surfaceNormal.dot(GLINT)), 48);
				vertexColor.copy(base).multiplyScalar(shade);
				glintColor.copy(SPARK).multiplyScalar(glint + 0.2 * Math.pow(edge, 5));
				baked.copy(vertexColor).add(glintColor);
				positions.push(vertex.x, vertex.y, vertex.z);
				normals.push(surfaceNormal.x, surfaceNormal.y, surfaceNormal.z);
				colors.push(baked.r, baked.g, baked.b);
			}
		}
	}

	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
	geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
	geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
	return geometry;
}

const WHITE = new THREE.Color(0xffffff);

/** The glass colour, pulled most of the way back to clear. */
function faintTint(hex: string): THREE.Color {
	return new THREE.Color(hex).lerp(WHITE, 0.3);
}

/**
 * A glass marble: a transmissive sphere with an opaque coloured ribbon inside,
 * a few air bubbles, ash specks, and fine surface wear.
 *
 * The wear textures are shared by every marble. They are split because the
 * transmission sample is blurred by both the material roughness and the
 * geometry normal: the base stays optically clear (roughness 0, no roughness
 * map) and the scratches live on the clearcoat, so the ribbon inside reads as
 * sharp as it does in a real marble.
 */
export function createMarble(spec: MarbleSpec, tableTop: number, wear: GlassWear): Marble {
	const group = new THREE.Group();
	group.position.set(spec.x, tableTop + spec.radius, spec.z);

	const glassGeometry = new THREE.SphereGeometry(spec.radius, 64, 48);
	const glassMaterial = new THREE.MeshPhysicalMaterial({
		color: 0xffffff,
		metalness: 0,
		// Zero, and deliberately no roughness map: three picks the refraction
		// mip as log2(samplerWidth) * roughness * (ior*2 - 2), so even 0.02
		// blends in a quarter mip of blur at 3K wide. Clear glass needs 0.
		roughness: 0,
		// Only the broad polish undulation is in the geometry normal. Scratch
		// height here would bend every refraction ray differently and smear the
		// ribbon behind it, which is exactly what looked out of focus.
		normalMap: wear.polishNormalMap,
		normalScale: new THREE.Vector2(0.035, 0.035),
		transmission: 1,
		// A real marble is a ball of glass, not a thin shell. 1.4 radii keeps
		// the deep, refracted table bands of the richer look; going down to
		// 0.7 sharpens the ribbon a little more but flattens the glass.
		thickness: spec.radius * 1.4,
		ior: 1.52,
		// Colour is carried by the ribbon, but the glass is deliberately tinted:
		// with the tint pulled too far back the balls read as clear plastic and
		// lose the deep, saturated body of the reference. 1.8 radii and a 30%
		// white mix is the rich look; it does not blur the ribbon, it only
		// lowers its contrast in the longest paths.
		attenuationColor: faintTint(spec.attenuation),
		attenuationDistance: spec.radius * 1.8,
		clearcoat: 0.95,
		clearcoatRoughness: 1,
		clearcoatRoughnessMap: wear.clearcoatRoughnessMap,
		clearcoatNormalMap: wear.scratchNormalMap,
		clearcoatNormalScale: new THREE.Vector2(1.35, 1.35),
		// Fine scratches scatter a little light even where no highlight falls,
		// which is what makes the wear readable across the whole ball instead of
		// only in the reflection. Kept warm and faint so it reads as abrasion.
		emissive: new THREE.Color(0x6b5440),
		emissiveMap: wear.scratchGlowMap,
		emissiveIntensity: 0.16,
		envMapIntensity: 1.2,
		specularIntensity: 1,
		// DoubleSide is what gives the ball its dark, saturated interior: three
		// draws the back hemisphere into the refraction buffer with the glass
		// material, and that tinted back layer is the depth the richer look has.
		// It also costs clarity, because that pass samples the ribbon and writes
		// a second, refracted copy back into the buffer before the front face
		// samples it (measured: 6-10 px of extra softness). FrontSide removes
		// the feedback and sharpens the ribbon, but the glass then reads thin and
		// pale, so the depth wins and the thickness is trimmed to keep the
		// double refraction from smearing too much.
		side: THREE.DoubleSide
	});
	// The rim of studio light and the darkening at the silhouette are added to
	// the glass shader itself rather than to a shell mesh. A shell is a second
	// sphere a fraction outside the first; its facets fight the glass's own
	// silhouette and both aliasing and z-fighting show up as a stippled,
	// grainy outline. Inside the shader the rim follows the real surface and is
	// anti-aliased with it.
	glassMaterial.onBeforeCompile = (shader) => {
		shader.uniforms.rimColor = { value: new THREE.Color(0xfff3df) };
		shader.uniforms.rimStrength = { value: 0.3 };
		shader.uniforms.rimPower = { value: 5.0 };
		shader.uniforms.shadeColor = { value: new THREE.Color(0x1a110a) };
		shader.uniforms.shadeStrength = { value: 0.5 };
		shader.fragmentShader = shader.fragmentShader
			.replace(
				'#include <common>',
				`#include <common>
				uniform vec3 rimColor;
				uniform float rimStrength;
				uniform float rimPower;
				uniform vec3 shadeColor;
				uniform float shadeStrength;`
			)
			.replace(
				'#include <opaque_fragment>',
				`float glassFacing = clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0);
				float glassRim = pow(1.0 - glassFacing, rimPower) * (gl_FrontFacing ? 1.0 : 0.0);
				outgoingLight = mix(outgoingLight, outgoingLight * shadeColor, glassRim * shadeStrength);
				outgoingLight += rimColor * glassRim * rimStrength;
				#include <opaque_fragment>`
			);
	};
	const glass = new THREE.Mesh(glassGeometry, glassMaterial);
	glass.castShadow = true;
	glass.receiveShadow = false;
	// Transmissive objects are composited after the opaque pass.
	glass.renderOrder = 2;
	group.add(glass);

	const colorA = new THREE.Color(spec.ribbonA);
	const colorB = new THREE.Color(spec.ribbonB);
	const ribbonGeometry = createRibbonGeometry(spec.seed, spec.radius, colorA, colorB);
	// The vane is lit by a small baked studio rather than by the scene: it sits
	// inside the glass's own shadow, where a lit material turns into a dark ring.
	// A bright edge term and a travelling glint keep it reading as a glass rod.
	const ribbonMaterial = new THREE.MeshBasicMaterial({
		vertexColors: true,
		side: THREE.DoubleSide,
		toneMapped: true
	});
	const ribbon = new THREE.Mesh(ribbonGeometry, ribbonMaterial);
	ribbon.rotation.set(
		Math.sin(spec.seed) * 1.1 + 0.5,
		spec.tilt ?? spec.seed * 0.9,
		Math.cos(spec.seed * 1.7) * 1.0
	);
	ribbon.castShadow = false;
	ribbon.receiveShadow = false;
	group.add(ribbon);

	// Air bubbles: opaque, so the glass actually refracts them. They are the
	// clearest proof that the ball is solid and not a droplet.
	const bubbleMaterial = new THREE.MeshStandardMaterial({
		color: 0xe8e0d0,
		roughness: 0.42,
		metalness: 0,
		envMapIntensity: 0.2
	});
	let noise = Math.max(1, Math.round(spec.seed * 10));
	const next = (): number => {
		noise = (Math.imul(noise, 1664525) + 1013904223) | 0;
		return ((noise >>> 8) & 0xffffff) / 0x1000000;
	};
	const bubbles = 3 + Math.floor(next() * 3);
	for (let i = 0; i < bubbles; i++) {
		const radius = spec.radius * (0.01 + next() * 0.022);
		const bubble = new THREE.Mesh(new THREE.SphereGeometry(radius, 14, 10), bubbleMaterial);
		const up = next() * 2 - 1;
		const around = next() * Math.PI * 2;
		const distance = spec.radius * (0.2 + next() * 0.4);
		const ring = Math.sqrt(1 - up * up) * distance;
		bubble.position.set(Math.cos(around) * ring, up * distance, Math.sin(around) * ring);
		group.add(bubble);
	}

	// A couple of ash specks, darker than the glass and easy to miss.
	const speckMaterial = new THREE.MeshStandardMaterial({
		color: 0x5a4633,
		roughness: 0.62,
		metalness: 0,
		envMapIntensity: 0.5
	});
	const specks = next() > 0.45 ? 2 : 1;
	for (let i = 0; i < specks; i++) {
		const radius = spec.radius * (0.006 + next() * 0.009);
		const speck = new THREE.Mesh(new THREE.SphereGeometry(radius, 10, 8), speckMaterial);
		const up = next() * 2 - 1;
		const around = next() * Math.PI * 2;
		const distance = spec.radius * (0.15 + next() * 0.3);
		const ring = Math.sqrt(1 - up * up) * distance;
		speck.position.set(Math.cos(around) * ring, up * distance, Math.sin(around) * ring);
		group.add(speck);
	}

	const center = new THREE.Vector3(spec.x, tableTop + spec.radius, spec.z);
	return { group, radius: spec.radius, center, ribbon, glass };
}
