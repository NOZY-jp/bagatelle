import * as THREE from 'three';
import { createRibbonGeometry } from '../marble/marble';
import { MARBLE_RADIUS } from './layout';
import { MARBLE_VARIANTS, type MarbleKind } from '../../screen/marble-variants';

/**
 * The marble of the corinth board: clear glass around a vivid ribbon.
 *
 * `/lab/tray` at 0.3–0.45 radius is the reference; this board's ball is 0.08,
 * a quarter of that, and the first attempts at "clearer" glass each failed in a
 * different way. The measurements are worth keeping because two of the three
 * failures look right on paper.
 *
 * 1. **Too clear = a hollow bubble.** `FrontSide`, `thickness 0.45 radii`,
 *    `attenuationDistance 6 radii`, `envMapIntensity 2.6`: the vane stayed
 *    razor sharp and the ball was almost colourless. The user's words were
 *    「ビー玉が透明になってしまっている」 — colourless, with a speck of colour
 *    in the middle. A single refraction is sharp but shows a sliver of the vane,
 *    not the body of a cat's-eye.
 * 2. **Too tinted = a solid colour ball.** `attenuationColor` at 30% white and
 *    `attenuationDistance 1.8 radii` with a doubled environment: the whole ball
 *    became plastic, and the vane disappeared into the tint.
 * 3. **One vane is not enough.** Whatever the glass, one copy of the ribbon only
 *    covers the middle third of the silhouette at this size, which is the
 *    "bubble with a speck" read again. Three copies 120° apart read as the
 *    lobes of a real cat's-eye — that was the single biggest fix.
 *
 * The settled recipe:
 *
 * - `DoubleSide` + `thickness 1.1 radii`: the back-hemisphere pass refracts the
 *   ribbon a second time, and that second, tinted copy is the saturated body.
 * - `attenuationColor` = the skin tint pulled just **5%** to white with
 *   `attenuationDistance 1.3 radii`: the glass itself carries the colour, so the
 *   ball reads red/green/blue even where no vane shows.
 * - `envMapIntensity 1.35`, `clearcoat 0.95` / `clearcoatRoughness 0.6`. The
 *   environment is what turns the ball milky under a bright pine board — a small
 *   sphere is mostly silhouette, and a doubled studio fills it with white — so
 *   it stays low and slightly rough, letting the tint and the vane supply the
 *   colour while the highlight stays a soft sheen instead of a mirror.
 * - Vane at `toneMapped: false`: ACES desaturates and darkens the vane's
 *   brightest faces, and at this size the vane is the only saturated thing in
 *   the frame.
 * - `roughness 0`, no base `normalMap`: three picks the refraction mip from
 *   roughness, and a base normal bends the refraction ray per pixel.
 */

export interface MarbleSkin {
	/** 質感の種類（Issue #42 の 6 カテゴリ）。 */
	kind: MarbleKind;
	ribbonA: string;
	ribbonB: string;
	/** The tint the glass thickens toward — kept very faint. */
	attenuation: string;
	seed: number;
	/** マットな白に乗せる外模様の色（`patterned` のみ）。 */
	patternColor?: string;
}

/**
 * 36 colours: the glass base 6 (Issue #42) × the ribbon 6. A long session
 * cycles through every combination once before repeating.
 */
export const MARBLE_SKINS: MarbleSkin[] = MARBLE_VARIANTS.map((variant) => ({
	kind: variant.kind,
	ribbonA: variant.ribbonA,
	ribbonB: variant.ribbonB,
	attenuation: variant.body,
	seed: variant.seed,
	patternColor: variant.patternColor
}));

export interface ClearMarble {
	group: THREE.Group;
	glass: THREE.Mesh;
	/** マット系は中模様を持たない。 */
	ribbon: THREE.Mesh | undefined;
}

const WHITE = new THREE.Color(0xffffff);

/** 外模様のテクスチャ（色ごとに 1 枚だけ作って共有する）。 */
const patternTextures = new Map<string, THREE.CanvasTexture>();

function patternTexture(color: string): THREE.CanvasTexture {
	let texture = patternTextures.get(color);
	if (!texture) {
		const size = 256;
		const canvas = document.createElement('canvas');
		canvas.width = size;
		canvas.height = size;
		const ctx = canvas.getContext('2d');
		if (ctx) {
			ctx.fillStyle = '#efe9dd';
			ctx.fillRect(0, 0, size, size);
			ctx.strokeStyle = color;
			ctx.lineWidth = 14;
			ctx.lineCap = 'round';
			// 太い帯と細い帯を交互に巻く（ボールに巻いた紐のような外模様）。
			for (let i = -size; i < size * 2; i += 46) {
				ctx.beginPath();
				ctx.moveTo(i, -10);
				ctx.bezierCurveTo(i + 60, size * 0.35, i - 40, size * 0.7, i + 20, size + 10);
				ctx.stroke();
			}
			ctx.globalAlpha = 0.55;
			ctx.lineWidth = 6;
			for (let i = -size; i < size * 2; i += 46) {
				ctx.beginPath();
				ctx.moveTo(i + 23, -10);
				ctx.bezierCurveTo(i + 83, size * 0.35, i - 17, size * 0.7, i + 43, size + 10);
				ctx.stroke();
			}
			ctx.globalAlpha = 1;
		}
		texture = new THREE.CanvasTexture(canvas);
		texture.colorSpace = THREE.SRGBColorSpace;
		texture.wrapS = THREE.RepeatWrapping;
		patternTextures.set(color, texture);
	}
	return texture;
}

function createClearGlass(skin: MarbleSkin): THREE.MeshPhysicalMaterial {
	if (skin.kind === 'matte' || skin.kind === 'matte-white' || skin.kind === 'patterned') {
		return createMatte(skin);
	}
	if (skin.kind === 'dark') {
		return createDark(skin);
	}
	return createTransparent(skin);
}

/** マット（陶器・すりガラス）の質感。外模様つきはテクスチャを貼る。 */
function createMatte(skin: MarbleSkin): THREE.MeshPhysicalMaterial {
	const material = new THREE.MeshPhysicalMaterial({
		color: new THREE.Color(skin.attenuation),
		roughness: 0.62,
		metalness: 0,
		// 陶器の柔らかい照り。sheen は 1 枚ぶんのコストで、輪郭がぼんやり光る。
		sheen: 0.7,
		sheenRoughness: 0.55,
		sheenColor: new THREE.Color(skin.attenuation).lerp(WHITE, 0.55),
		clearcoat: 0.12,
		clearcoatRoughness: 0.7,
		envMapIntensity: 0.55
	});
	if (skin.kind === 'patterned' && skin.patternColor) {
		material.map = patternTexture(skin.patternColor);
		material.roughness = 0.68;
		material.sheen = 0.45;
	}
	return material;
}

/** 暗いガラス（黒曜石のような深い艶）。 */
function createDark(skin: MarbleSkin): THREE.MeshPhysicalMaterial {
	const deep = new THREE.Color(skin.attenuation).multiplyScalar(0.18);
	return new THREE.MeshPhysicalMaterial({
		color: deep,
		roughness: 0.06,
		metalness: 0.25,
		clearcoat: 1,
		clearcoatRoughness: 0.04,
		envMapIntensity: 2.0,
		// ほんのり内部の色が残るように、ごく薄い発光を足す（重くならない 1 項）。
		emissive: new THREE.Color(skin.attenuation).multiplyScalar(0.08),
		emissiveIntensity: 1
	});
}

/** クリアガラス（中と外が同じ色・無色透明＋中模様の両方）。 */
function createTransparent(skin: MarbleSkin): THREE.MeshPhysicalMaterial {
	const material = new THREE.MeshPhysicalMaterial({
		color: 0xffffff,
		metalness: 0,
		// Zero, and deliberately no roughness map: three picks the refraction mip
		// as log2(width) * roughness * (ior*2 - 2), so even 0.02 visibly softens.
		roughness: 0,
		transmission: 1,
		// Thin glass. A real marble is solid, but at this size the *depth* that
		// double refraction buys is exactly the milkiness: one clean refraction
		// of the vane is what reads as clear glass.
		thickness: MARBLE_RADIUS * 1.1,
		ior: 1.5,
		attenuationColor: new THREE.Color(skin.attenuation).lerp(WHITE, 0.05),
		attenuationDistance: MARBLE_RADIUS * 1.3,
		// Front side: one pass, no back-face feedback, sharp vane.
		side: THREE.DoubleSide,
		clearcoat: 0.95,
		// A broadly rough clearcoat spreads the studio into a soft sheen instead
		// of a hard mirror ball, which is what lets the vane read through the
		// highlights.
		clearcoatRoughness: 0.6,
		// No wear textures at all: `/lab/marble`'s abrasion is authored for a ball
		// five times this size, and at 0.08 its scratches land a couple of pixels
		// wide and turn into a uniform haze over the vane. Skipping them also
		// saves generating four 1024² canvases at load.
		// The studio environment, doubled down: this is what makes a small ball
		// glitter instead of showing one dull softbox.
		envMapIntensity: 2.6,
		specularIntensity: 1
	});

	material.onBeforeCompile = (shader) => {
		// The rim and the silhouette shade are added to the glass shader itself
		// rather than to a shell sphere, so they anti-alias with the real
		// outline. Lighter than `/lab/marble`'s: at this size a heavy rim reads
		// as a grey skin over the clears.
		shader.uniforms.rimColor = { value: new THREE.Color(0xfff6e6) };
		shader.uniforms.rimStrength = { value: 0.4 };
		shader.uniforms.rimPower = { value: 3.4 };
		shader.uniforms.shadeColor = { value: new THREE.Color(0x2a1c12) };
		shader.uniforms.shadeStrength = { value: 0.3 };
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
	material.customProgramCacheKey = () => 'corinth-clear-glass';
	return material;
}

/**
 * One set of resources shared by all marbles: a sphere, one vane geometry and
 * one glass material per skin. Marbles are pooled, so nothing is built during
 * play.
 */
export class MarbleKit {
	private readonly sphere = new THREE.SphereGeometry(MARBLE_RADIUS, 40, 30);
	private readonly bubbleGeometry = new THREE.SphereGeometry(1, 12, 9);
	private readonly ribbonGeometries = new Map<string, THREE.BufferGeometry>();
	private readonly glassMaterials = new Map<string, THREE.MeshPhysicalMaterial>();
	private readonly ribbonMaterial: THREE.MeshBasicMaterial;
	private readonly bubbleMaterial: THREE.MeshStandardMaterial;

	constructor() {
		// The vane is baked: it sits inside the glass's own shadow, where a lit
		// material goes dark. A bright edge term keeps it reading as a glass rod.
		// `toneMapped: false` matters: ACES desaturates and darkens the vane's
		// brightest faces, and at this size the vane is the only saturated thing
		// in the frame.
		this.ribbonMaterial = new THREE.MeshBasicMaterial({
			vertexColors: true,
			side: THREE.DoubleSide,
			toneMapped: false
		});
		this.bubbleMaterial = new THREE.MeshStandardMaterial({
			color: 0xece4d6,
			roughness: 0.38,
			metalness: 0,
			envMapIntensity: 0.3
		});
	}

	/** リボンの形は色ごとに 1 つ。 */
	private ribbonFor(skin: number): THREE.BufferGeometry {
		const variant = MARBLE_VARIANTS[skin % MARBLE_VARIANTS.length];
		const key = variant.id;
		let geo = this.ribbonGeometries.get(key);
		if (!geo) {
			const spec = MARBLE_SKINS[skin % MARBLE_SKINS.length];
			// A shade under the ball's own proportion in `/lab/marble`: the vane
			// is drawn three times (see `create`), and three full-size vanes
			// overlap into a solid coloured core. Slightly smaller, they read as
			// lobes of one twisted ribbon, which is what a cat's-eye looks like.
			geo = createRibbonGeometry(
				spec.seed,
				MARBLE_RADIUS * 0.95,
				new THREE.Color(spec.ribbonA),
				new THREE.Color(spec.ribbonB)
			);
			this.ribbonGeometries.set(key, geo);
		}
		return geo;
	}

	/** ガラスの色は色ごとに 1 つ。 */
	private glassFor(skin: number): THREE.MeshPhysicalMaterial {
		const variant = MARBLE_VARIANTS[skin % MARBLE_VARIANTS.length];
		const key = variant.id;
		let material = this.glassMaterials.get(key);
		if (!material) {
			material = createClearGlass(MARBLE_SKINS[skin % MARBLE_SKINS.length]);
			this.glassMaterials.set(key, material);
		}
		return material;
	}

	/** Build one marble wearing `skin`. Geometry is shared; only groups differ. */
	create(skin: number): ClearMarble {
		const group = new THREE.Group();
		const spec = MARBLE_SKINS[skin % MARBLE_SKINS.length];
		const out: ClearMarble = { group, glass: undefined as never, ribbon: undefined as never };

		const glass = new THREE.Mesh(this.sphere, this.glassFor(skin));
		glass.castShadow = true;
		glass.receiveShadow = false;
		// Transmissive objects composite after the opaque pass.
		glass.renderOrder = 2;
		group.add(glass);

		// Three copies of the vane about the ball's axis, 120° apart. A real
		// cat's-eye is a ribbon that shows its face two or three times round the
		// sphere; one copy only ever covers the middle third of the silhouette at
		// this size, which is what read as 「無色透明の泡に小さな色」.
		// マット系は中の模様を持たない（外から見えない）。
		const hasRibbon = spec.kind === 'clear' || spec.kind === 'clear-inner' || spec.kind === 'dark';
		const ribbonGeometry = hasRibbon ? this.ribbonFor(skin) : undefined;
		const baseRotation = new THREE.Euler(
			Math.sin(spec.seed) * 1.1 + 0.5,
			spec.seed * 0.9,
			Math.cos(spec.seed * 1.7) * 1.0
		);
		if (ribbonGeometry) {
			const lobes = 3;
			for (let i = 0; i < lobes; i++) {
				const ribbon = new THREE.Mesh(ribbonGeometry, this.ribbonMaterial);
				ribbon.rotation.copy(baseRotation);
				if (i > 0) {
					ribbon.rotation.y += (Math.PI * 2 * i) / lobes;
					ribbon.rotation.z += (Math.PI * i) / lobes;
				}
				group.add(ribbon);
				if (i === 0) out.ribbon = ribbon;
			}
		}

		// A few air bubbles. They are opaque, so the glass really refracts them —
		// the clearest proof the ball is solid glass and not a droplet.
		let noise = Math.max(1, Math.round(spec.seed * 37));
		const next = (): number => {
			noise = (Math.imul(noise, 1664525) + 1013904223) | 0;
			return ((noise >>> 8) & 0xffffff) / 0x1000000;
		};
		for (let i = 0; i < 3; i++) {
			const bubble = new THREE.Mesh(this.bubbleGeometry, this.bubbleMaterial);
			bubble.scale.setScalar(MARBLE_RADIUS * (0.014 + next() * 0.02));
			const up = next() * 2 - 1;
			const around = next() * Math.PI * 2;
			const distance = MARBLE_RADIUS * (0.24 + next() * 0.34);
			const ring = Math.sqrt(1 - up * up) * distance;
			bubble.position.set(Math.cos(around) * ring, up * distance, Math.sin(around) * ring);
			group.add(bubble);
		}

		out.glass = glass;
		group.visible = false;
		return out;
	}

	dispose(): void {
		this.sphere.dispose();
		this.bubbleGeometry.dispose();
		for (const g of this.ribbonGeometries.values()) g.dispose();
		this.ribbonGeometries.clear();
		for (const m of this.glassMaterials.values()) m.dispose();
		this.glassMaterials.clear();
		this.ribbonMaterial.dispose();
		this.bubbleMaterial.dispose();
	}
}
