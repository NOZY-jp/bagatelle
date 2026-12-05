import * as THREE from 'three';

/**
 * The amber rubber band of a Japanese stationery drawer.
 *
 * What makes a real one look like rubber and not like orange clay is that light
 * *gets into it*. The strip is a millimetre or two of translucent natural-rubber
 * sheet, so the far side, the edges and the inside of a bend glow: hold a band up
 * to a window and the edge lights up like amber glass.
 *
 * Three terms produce that here:
 *
 *  - `transmission`, kept low and paired with a tiny `thickness`, so grazing
 *    angles genuinely refract and tint what is behind the band;
 *  - a **wrap-diffuse** backlight: the key light wraps past the far face and
 *    lights the near one, strongest where the strip is thinnest;
 *  - a view-dependent silhouette rim in warm amber.
 *
 * The additive terms are written into `totalEmissiveRadiance`, not into
 * `indirectDiffuse`. That detail matters: three's output shader computes
 * `totalDiffuse = mix(indirect+direct, transmission.rgb, transmission)`, so
 * anything added to indirect is *replaced* by the transmission sample wherever
 * the band is transmissive — the glow silently disappears. Emissive is added
 * after that mix, so it always shows.
 *
 * The dirt of earlier passes is deliberately gone: blotchy brown mottling read
 * as mud and made the band look opaque.
 */

export interface AmberRubberOptions {
	/** Base caramel, sRGB hex. */
	color?: string;
	/** Overall strength of the light that comes through the rubber, 0..1. */
	translucency?: number;
	/**
	 * World-space direction *toward* the key light. The back-light translucency
	 * needs it: a sheet glows where the camera is looking roughly along the
	 * light, i.e. the light is behind the rubber.
	 */
	lightDirection?: THREE.Vector3;
	seed?: number;
}

export function createAmberRubberMaterial(
	options: AmberRubberOptions = {}
): THREE.MeshPhysicalMaterial {
	const color = new THREE.Color(options.color ?? '#c07a2a');
	const translucency = options.translucency ?? 1;
	const lightDirection = (options.lightDirection ?? new THREE.Vector3(-0.5, 0.7, 0.6))
		.clone()
		.normalize();

	const material = new THREE.MeshPhysicalMaterial({
		color,
		vertexColors: true,
		// A clean band is semi-matte: it holds a soft sheen but no mirror. The
		// glow comes from transmission and backlight, not from gloss.
		roughness: 0.4,
		metalness: 0.0,
		sheen: 0.5,
		sheenRoughness: 0.78,
		sheenColor: new THREE.Color('#ffd3a0'),
		clearcoat: 0.05,
		clearcoatRoughness: 0.75,
		envMapIntensity: 0.7,
		specularIntensity: 0.55,
		// Thick-sheet *looking* transmission on a thin sheet. Measured: at
		// transmission 0.5 / thickness 3.5 mm the band still read opaque, because
		// three's `applyIorToRoughness` blurs the transmission sample mip by
		// `roughness * ior²`, and a 0.4-roughness band at that thickness just
		// smears the background to its own colour. With transmission 0.78 and
		// thickness ~1 mm the board's grain is genuinely visible *through* the
		// rubber, which is the whole point. Amber is in `attenuationColor`.
		transmission: 0.78,
		thickness: 0.0012,
		attenuationColor: new THREE.Color('#ffb15a'),
		attenuationDistance: 0.02,
		ior: 1.45,
		side: THREE.FrontSide
	});

	material.onBeforeCompile = (shader) => {
		shader.uniforms.uRubberTranslucency = { value: translucency };
		shader.uniforms.uRubberLightDir = { value: lightDirection };

		shader.vertexShader = shader.vertexShader
			.replace(
				'#include <common>',
				`#include <common>
				attribute vec2 aBand;
				varying vec2 vBandCoord;
				varying vec3 vRubberObj;
				varying vec3 vViewDirW;
				varying vec3 vNormalW;`
			)
			.replace(
				'#include <begin_vertex>',
				`#include <begin_vertex>
				vBandCoord = aBand;
				vRubberObj = position;
				vNormalW = normalize(mat3(modelMatrix) * normal);
				vViewDirW = normalize((modelMatrix * vec4(position, 1.0)).xyz - cameraPosition);`
			);

		shader.fragmentShader = shader.fragmentShader
			.replace(
				'#include <common>',
				`#include <common>
				uniform float uRubberTranslucency;
				uniform vec3 uRubberLightDir;
				varying vec2 vBandCoord;
				varying vec3 vRubberObj;
				varying vec3 vViewDirW;
				varying vec3 vNormalW;

				float rubberHash(vec3 p) {
					p = fract(p * vec3(0.1031, 0.1030, 0.0973));
					p += dot(p, p.yxz + 33.33);
					return fract((p.x + p.y) * p.z);
				}

				float rubberNoise(vec3 p) {
					vec3 i = floor(p);
					vec3 f = fract(p);
					f = f * f * (3.0 - 2.0 * f);
					float n000 = rubberHash(i);
					float n100 = rubberHash(i + vec3(1.0, 0.0, 0.0));
					float n010 = rubberHash(i + vec3(0.0, 1.0, 0.0));
					float n110 = rubberHash(i + vec3(1.0, 1.0, 0.0));
					float n001 = rubberHash(i + vec3(0.0, 0.0, 1.0));
					float n101 = rubberHash(i + vec3(1.0, 0.0, 1.0));
					float n011 = rubberHash(i + vec3(0.0, 1.0, 1.0));
					float n111 = rubberHash(i + vec3(1.0, 1.0, 1.0));
					float a = mix(n000, n100, f.x);
					float b = mix(n010, n110, f.x);
					float c = mix(n001, n101, f.x);
					float d = mix(n011, n111, f.x);
					return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
				}

				// The stretch of the section: 0 in the flat middle of a face,
				// 1 at the rounded corners, where the gauge is thinnest and the
				// most light comes through.
				float bandEdge(vec2 band) {
					float face = abs(cos(band.x * 3.14159265));
					float top = smoothstep(0.62, 1.0, band.y);
					return clamp(1.0 - face * 0.55 + top * 0.45, 0.0, 1.0);
				}`
			)
			// Clean bright caramel with the faintest extrusion texture.
			.replace(
				'#include <color_fragment>',
				`#include <color_fragment>
				{
					// Faint circumferential die lines, three cycles round the
					// section: low frequency only, because the ring is 16 points
					// around and anything faster aliases into dotted fringing.
					float lines = sin(vBandCoord.x * 18.8495559 + vRubberObj.y * 18.0);
					lines = pow(0.5 + 0.5 * lines, 4.0);
					diffuseColor.rgb *= 1.0 - lines * 0.045;

					// A very soft tonal drift, like the sheet's own grain.
					float drift = rubberNoise(vRubberObj * 110.0 + 7.7);
					diffuseColor.rgb *= 0.97 + drift * 0.06;

					// The face against the board sits a shade deeper, which is
					// what reads as the band having thickness.
					float boardSide = 1.0 - smoothstep(0.0, 0.35, vBandCoord.y);
					diffuseColor.rgb *= mix(1.0, 0.92, boardSide);
				}`
			)
			.replace(
				'#include <roughnessmap_fragment>',
				`#include <roughnessmap_fragment>
				{
					float chalk = rubberNoise(vRubberObj * 240.0 + 3.3);
					roughnessFactor = clamp(roughnessFactor + (chalk - 0.5) * 0.18, 0.0, 1.0);
				}`
			)
			// Translucency. Three terms, all into emissive (see the note above
			// about the transmission mix in the output shader):
			//
			//  1. back-light: the sheet glows where the camera looks along the
			//     light, which is the "hold it up to the window" effect and the
			//     single most rubber-looking thing about a real band;
			//  2. the thin rounded edges acting as light pipes;
			//  3. a warm silhouette rim.
			.replace(
				'#include <emissivemap_fragment>',
				`#include <emissivemap_fragment>
				{
					vec3 viewDir = normalize(-vViewDirW);
					vec3 nrm = normalize(vNormalW);
					float facing = clamp(dot(nrm, viewDir), 0.0, 1.0);
					float edge = bandEdge(vBandCoord);

					// Light arriving from the far side, judged from the camera:
					// 1 when we are looking straight down the light's travel.
					float alongLight = clamp(dot(viewDir, -uRubberLightDir), 0.0, 1.0);
					float back = pow(alongLight, 3.0) * (0.45 + edge * 0.55);
					totalEmissiveRadiance +=
						vec3(1.0, 0.42, 0.12) * back * uRubberTranslucency * 0.22;

					// A sheet is thin everywhere: a little always creeps through,
					// most at grazing angles.
					float through = pow(1.0 - facing, 2.0) * (0.3 + edge * 0.7);
					totalEmissiveRadiance +=
						diffuseColor.rgb * vec3(1.7, 0.95, 0.42) *
						through * uRubberTranslucency * 0.16;

					// Thin edges as light pipes.
					float pipe = edge * pow(1.0 - facing, 1.1);
					totalEmissiveRadiance +=
						vec3(0.62, 0.27, 0.07) * pipe * uRubberTranslucency * 0.22;

					// Warm rim on the silhouette.
					float rim = pow(1.0 - facing, 5.0);
					totalEmissiveRadiance +=
						vec3(0.30, 0.11, 0.02) * rim * uRubberTranslucency * 0.7;
				}`
			);
	};

	material.customProgramCacheKey = () => 'bagatelle-amber-rubber-v3';

	return material;
}
