import * as THREE from 'three';

/**
 * 3D volumetric craft-wood material (unvarnished Japanese hinoki / pine block).
 *
 * Evaluates growth rings, cathedral arches, longitudinal fibers, medullary rays,
 * a subtle natural knot, end-grain porosity and fine hand-saw kerf marks in
 * object-space 3D coordinates so every face, chamfer and corner connects as one
 * genuine cut piece of lumber.
 */
export interface CraftWoodOptions {
	/** Shifts the 3D grain sample so separate boards never repeat the same pattern. */
	offset?: THREE.Vector3;
	/** Include a small natural knot on this piece (default true). */
	knot?: boolean;
}

export function createCraftWoodMaterial(
	options: CraftWoodOptions = {}
): THREE.MeshPhysicalMaterial {
	const grainOffset = options.offset ? options.offset.clone() : new THREE.Vector3(0, 0, 0);
	const hasKnot = options.knot ?? true;

	const material = new THREE.MeshPhysicalMaterial({
		color: 0xffffff,
		roughness: 0.78,
		metalness: 0.0,
		sheen: 0.14,
		sheenRoughness: 0.82,
		sheenColor: new THREE.Color('#f4e6cf'),
		envMapIntensity: 0.65
	});

	material.onBeforeCompile = (shader) => {
		shader.uniforms.uWoodOffset = { value: grainOffset };
		shader.uniforms.uWoodHasKnot = { value: hasKnot ? 1.0 : 0.0 };

		shader.vertexShader = shader.vertexShader
			.replace(
				'#include <common>',
				`#include <common>
				varying vec3 vWoodPos;
				varying vec3 vWoodNormal;`
			)
			.replace(
				'#include <begin_vertex>',
				`#include <begin_vertex>
				vWoodPos = position;
				vWoodNormal = normalize(normal);`
			);

		shader.fragmentShader = shader.fragmentShader
			.replace(
				'#include <common>',
				`#include <common>
				uniform vec3 uWoodOffset;
				uniform float uWoodHasKnot;
				varying vec3 vWoodPos;
				varying vec3 vWoodNormal;

				float woodHash31(vec3 p) {
					p = fract(p * vec3(0.1031, 0.1030, 0.0973));
					p += dot(p, p.yxz + 33.33);
					return fract((p.x + p.y) * p.z);
				}

				float woodNoise3(vec3 p) {
					vec3 i = floor(p);
					vec3 f = fract(p);
					f = f * f * (3.0 - 2.0 * f);

					float n000 = woodHash31(i + vec3(0.0, 0.0, 0.0));
					float n100 = woodHash31(i + vec3(1.0, 0.0, 0.0));
					float n010 = woodHash31(i + vec3(0.0, 1.0, 0.0));
					float n110 = woodHash31(i + vec3(1.0, 1.0, 0.0));
					float n001 = woodHash31(i + vec3(0.0, 0.0, 1.0));
					float n101 = woodHash31(i + vec3(1.0, 0.0, 1.0));
					float n011 = woodHash31(i + vec3(0.0, 1.0, 1.0));
					float n111 = woodHash31(i + vec3(1.0, 1.0, 1.0));

					float nx00 = mix(n000, n100, f.x);
					float nx10 = mix(n010, n110, f.x);
					float nx01 = mix(n001, n101, f.x);
					float nx11 = mix(n011, n111, f.x);
					float nxy0 = mix(nx00, nx10, f.y);
					float nxy1 = mix(nx01, nx11, f.y);
					return mix(nxy0, nxy1, f.z);
				}

				float woodFbm3(vec3 p) {
					float sum = 0.0;
					float amp = 0.5;
					for (int i = 0; i < 4; i++) {
						sum += amp * woodNoise3(p);
						p = p * 2.04 + vec3(13.7, 7.3, 19.1);
						amp *= 0.5;
					}
					return sum;
				}

				struct WoodSample {
					vec3 albedo;
					float roughness;
					float height;
				};

				WoodSample evalCraftWood(vec3 pRaw, vec3 nObj) {
					vec3 p = pRaw + uWoodOffset;
					vec3 an = abs(nObj);
					float endMask = smoothstep(0.48, 0.86, an.x);
					float maxAxis = max(max(an.x, an.y), an.z);
					float bevelMask = smoothstep(0.97, 0.72, maxAxis);

					// Trunk pith runs along X, offset below & slightly tilted so top face
					// slices authentic cathedral arches (板目) and ends show curved rings (木口).
					vec2 pith = vec2(-0.56 + p.x * 0.052 + sin(p.x * 0.85) * 0.025, 0.24 - p.x * 0.018);
					vec2 rel = vec2(p.y - pith.x, p.z - pith.y);

					// Subtle small natural pine knot tucked off-center
					vec3 knotPos = vec3(0.46, 0.06, -0.22);
					vec3 dk = p - knotPos;
					// Branch emerges diagonally through Y/Z
					float knotDist = length(vec2(dk.x * 1.45, dk.z * 1.35 + dk.y * 0.35));
					float knotInfluence = exp(-knotDist * knotDist * 28.0) * uWoodHasKnot;
					float knotCore = smoothstep(0.088, 0.022, knotDist) * uWoodHasKnot;

					// Organic growth-ring warp stretched along the grain axis X
					float warpLow = (woodFbm3(vec3(p.x * 0.65, p.y * 2.4, p.z * 2.4)) - 0.5) * 0.14;
					float warpFine = (woodNoise3(vec3(p.x * 2.2, p.y * 9.5, p.z * 9.5)) - 0.5) * 0.024;
					float r = length(rel) + warpLow + warpFine - knotInfluence * 0.075;

					// Slight variation in ring spacing (tighter & looser growth years)
					float ringFreq = 20.5;
					float ringCoord = r * ringFreq + (woodNoise3(vec3(0.0, r * 4.5, 1.7)) - 0.5) * 0.65;
					float fRing = fract(ringCoord);

					// Asymmetric springwood -> latewood profile: gradual ramp then crisp latewood band
					float lateWood = smoothstep(0.58, 0.91, fRing) * (1.0 - smoothstep(0.91, 1.0, fRing));
					float lateSharp = smoothstep(0.76, 0.93, fRing) * (1.0 - smoothstep(0.93, 1.0, fRing));
					float ringBand = clamp(lateWood * 0.68 + lateSharp * 0.58, 0.0, 1.0);

					// Knot concentric rings
					float knotRings = 0.5 + 0.5 * sin(knotDist * 190.0 + warpFine * 25.0);

					// Longitudinal fibers & fine pores along X (visible on top & sides)
					float fiberCoarse = woodFbm3(vec3(p.x * 3.8, p.y * 58.0, p.z * 58.0));
					float fiberFine = woodNoise3(vec3(p.x * 11.0, p.y * 150.0, p.z * 150.0));
					float pores = smoothstep(0.76, 0.92, woodNoise3(vec3(p.x * 16.0, p.y * 210.0, p.z * 210.0)));

					// Medullary rays (放射組織) radiating from pith, strongest on end-grain
					float angle = atan(rel.y, rel.x);
					float rays = smoothstep(0.72, 0.95, woodNoise3(vec3(p.x * 6.0, angle * 38.0, r * 3.0)));

					// End-grain micro-cellular porosity & hand-saw kerf marks (ノコギリ挽き目)
					float endPores = woodFbm3(vec3(p.x * 14.0, p.y * 165.0, p.z * 165.0));
					float endMicro = woodNoise3(p * 320.0);
					float sawCoord = (p.y * 0.84 + p.z * 0.54) * 128.0 + (woodNoise3(p * 18.0) - 0.5) * 2.2;
					float sawMarks = sin(sawCoord) * 0.5 + 0.5;
					float sawGroove = pow(sawMarks, 2.2) * 0.65 + (woodNoise3(vec3(p.x * 20.0, sawCoord * 0.35, 3.1)) - 0.5) * 0.35;

					// Subtle longitudinal planer / sanding micro-marks on face & side
					float sandLines = (woodNoise3(vec3(p.x * 2.5, p.y * 260.0, p.z * 260.0)) - 0.5);

					// Natural craft-wood palette (linear RGB, warm pale hinoki / Japanese pine)
					vec3 earlyColor = vec3(0.76, 0.57, 0.35);
					vec3 lateColor  = vec3(0.44, 0.25, 0.11);
					vec3 poreColor  = vec3(0.32, 0.19, 0.09);
					vec3 knotColor  = vec3(0.24, 0.11, 0.045);

					// Gentle natural heartwood / sapwood variation across the board
					float boardTone = woodFbm3(p * vec3(0.9, 1.8, 1.4));
					earlyColor *= mix(0.92, 1.07, boardTone);
					lateColor *= mix(0.90, 1.08, boardTone);

					vec3 col = mix(earlyColor, lateColor, ringBand);

					// Add fibrous tonal richness on face & side grain
					col *= mix(0.94, 1.05, fiberCoarse) * mix(0.97, 1.03, fiberFine);
					col = mix(col, poreColor, pores * 0.28 * (1.0 - endMask));

					// Subtle pale medullary ray fleck
					col = mix(col, earlyColor * 1.12, rays * mix(0.08, 0.22, endMask));

					// Blend subtle natural knot
					col = mix(col, mix(knotColor, lateColor * 0.85, knotRings * 0.45), knotCore * 0.88);

					// End-grain (木口): slightly darker, warmer, porous, with delicate saw kerf
					vec3 endCol = col * vec3(0.84, 0.77, 0.68);
					endCol *= mix(0.86, 1.08, endPores);
					endCol *= mix(0.91, 1.05, sawGroove);
					// Crisp contrast on end-grain growth rings
					endCol = mix(endCol, lateColor * 0.72, lateSharp * 0.32);
					col = mix(col, endCol, endMask);

					// Light #240 sandpaper edge lightening on chamfered arris
					col = mix(col, col * 1.07 + vec3(0.025, 0.02, 0.012), bevelMask * 0.55);

					// Unvarnished matte craft-wood roughness (no plastic sheen!)
					float faceRough = mix(0.80, 0.66, ringBand) + (fiberFine - 0.5) * 0.06 + pores * 0.12;
					float endRough = 0.90 + (endMicro - 0.5) * 0.07 + (1.0 - sawMarks) * 0.04;
					float rough = mix(faceRough, endRough, endMask);
					rough = mix(rough, 0.68, bevelMask * 0.45);
					rough = clamp(rough, 0.58, 0.97);

					// Heightfield for crisp analytic bump mapping
					float faceHeight = -ringBand * 0.22 + (fiberCoarse - 0.5) * 0.18 + (fiberFine - 0.5) * 0.12 - pores * 0.38 + sandLines * 0.06;
					float endHeight = -lateSharp * 0.28 + (endPores - 0.5) * 0.42 + (endMicro - 0.5) * 0.25 + (sawGroove - 0.5) * 0.55;
					float height = mix(faceHeight, endHeight, endMask);

					WoodSample res;
					res.albedo = col;
					res.roughness = rough;
					res.height = height;
					return res;
				}`
			)
			.replace(
				'#include <color_fragment>',
				`#include <color_fragment>
				WoodSample wood = evalCraftWood(vWoodPos, normalize(vWoodNormal));
				diffuseColor.rgb *= wood.albedo;`
			)
			.replace(
				'#include <roughnessmap_fragment>',
				`#include <roughnessmap_fragment>
				roughnessFactor = wood.roughness;`
			)
			.replace(
				'#include <normal_fragment_maps>',
				`#include <normal_fragment_maps>
				{
					// Screen-space derivative bump mapping: UV-free and sharp at any zoom.
					float bumpScale = mix(0.0014, 0.0032, smoothstep(0.48, 0.86, abs(normalize(vWoodNormal).x)));
					vec3 dPosX = dFdx(vViewPosition);
					vec3 dPosY = dFdy(vViewPosition);
					float dHx = dFdx(wood.height);
					float dHy = dFdy(wood.height);
					vec3 r1 = cross(dPosY, normal);
					vec3 r2 = cross(normal, dPosX);
					float det = dot(dPosX, r1);
					if (abs(det) > 1e-10) {
						vec3 surfGrad = sign(det) * (dHx * r1 + dHy * r2);
						normal = normalize(abs(det) * normal - bumpScale * surfGrad);
					}
				}`
			);
	};

	material.customProgramCacheKey = () => 'craft-wood-v1';
	return material;
}
