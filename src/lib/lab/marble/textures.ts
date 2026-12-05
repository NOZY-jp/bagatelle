import * as THREE from 'three';

/**
 * Procedural textures for the marble study.
 *
 * No image assets on purpose: the reference look (honey wood, walnut frame,
 * cream paper) is reproduced with generated canvases, so the prototype stays
 * licence-free and the repository stays asset-free.
 */

function hash2(x: number, y: number): number {
	let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h ^= h >>> 16;
	return (h >>> 0) / 4294967296;
}

function smooth(t: number): number {
	return t * t * (3 - 2 * t);
}

function valueNoise(x: number, y: number): number {
	const xi = Math.floor(x);
	const yi = Math.floor(y);
	const xf = x - xi;
	const yf = y - yi;
	const u = smooth(xf);
	const v = smooth(yf);
	const a = hash2(xi, yi);
	const b = hash2(xi + 1, yi);
	const c = hash2(xi, yi + 1);
	const d = hash2(xi + 1, yi + 1);
	return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

function fbm(x: number, y: number, octaves: number): number {
	let sum = 0;
	let amplitude = 0.5;
	let frequency = 1;
	let norm = 0;
	for (let i = 0; i < octaves; i++) {
		sum += valueNoise(x * frequency, y * frequency) * amplitude;
		norm += amplitude;
		frequency *= 2.03;
		amplitude *= 0.5;
	}
	return sum / norm;
}

function clamp01(value: number): number {
	return value < 0 ? 0 : value > 1 ? 1 : value;
}

function mix(a: number, b: number, t: number): number {
	return a + (b - a) * t;
}

function makeCanvas(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
	const canvas = document.createElement('canvas');
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('2D canvas is not available');
	return { canvas, ctx };
}

function toTexture(canvas: HTMLCanvasElement, colorSpace: THREE.ColorSpace): THREE.CanvasTexture {
	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = colorSpace;
	texture.wrapS = THREE.ClampToEdgeWrapping;
	texture.wrapT = THREE.ClampToEdgeWrapping;
	texture.minFilter = THREE.LinearMipmapLinearFilter;
	texture.magFilter = THREE.LinearFilter;
	texture.anisotropy = 8;
	texture.needsUpdate = true;
	return texture;
}

export interface WoodTextures {
	map: THREE.CanvasTexture;
	roughnessMap: THREE.CanvasTexture;
	bumpMap: THREE.CanvasTexture;
}

/**
 * Honey wood, grain running along U (so it crosses the round table left to
 * right). A darker walnut frame reuses the same maps with a dark tint.
 */
export function makeWoodTextures(size = 1024): WoodTextures {
	const albedo = makeCanvas(size);
	const rough = makeCanvas(size);
	const bump = makeCanvas(size);
	const colorData = albedo.ctx.createImageData(size, size);
	const roughData = rough.ctx.createImageData(size, size);
	const bumpData = bump.ctx.createImageData(size, size);

	const dark = [0.43, 0.32, 0.19];
	const light = [0.82, 0.69, 0.5];

	for (let y = 0; y < size; y++) {
		const v = y / size;
		for (let x = 0; x < size; x++) {
			const u = x / size;
			const broad = fbm(u * 2.2 + 3.7, v * 3.2 + 1.1, 3);
			const warp = (fbm(u * 1.3 + 8.2, v * 1.6 + 5.4, 2) - 0.5) * 1.0;
			const ringFine = 0.5 + 0.5 * Math.sin((v * 118 + warp * 18) * Math.PI * 2);
			const ringWide = 0.5 + 0.5 * Math.sin((v * 17 + warp * 4) * Math.PI * 2);
			const streak = fbm(u * 58 + 4.1, v * 34 + 9.7, 2);
			const pore = fbm(u * 190 + 1.7, v * 80 + 3.2, 2);

			let shade =
				0.55 +
				(broad - 0.5) * 0.14 +
				(ringWide - 0.5) * 0.028 +
				(ringFine - 0.5) * 0.01 +
				(streak - 0.5) * 0.045 +
				(pore - 0.5) * 0.03;
			shade = clamp01(shade);
			// Fine late-wood lines, not ridges.
			shade -= Math.pow(1 - ringFine, 8) * 0.008;
			shade -= Math.pow(1 - ringWide, 6) * 0.006;

			const i = (y * size + x) * 4;
			const grain = 4;
			colorData.data[i] = Math.round(mix(dark[0], light[0], shade) * 255 + (pore - 0.5) * grain);
			colorData.data[i + 1] = Math.round(mix(dark[1], light[1], shade) * 255 + (pore - 0.5) * grain);
			colorData.data[i + 2] = Math.round(mix(dark[2], light[2], shade) * 255 + (pore - 0.5) * grain);
			colorData.data[i + 3] = 255;

			// Darker grain reads slightly rougher and recessed.
			const r = Math.round(clamp01(0.54 + 0.06 * (1 - ringFine) + 0.04 * (1 - shade)) * 255);
			roughData.data[i] = r;
			roughData.data[i + 1] = r;
			roughData.data[i + 2] = r;
			roughData.data[i + 3] = 255;

			const b = Math.round(clamp01(0.5 + 0.08 * ringFine + 0.07 * ringWide + 0.04 * streak) * 255);
			bumpData.data[i] = b;
			bumpData.data[i + 1] = b;
			bumpData.data[i + 2] = b;
			bumpData.data[i + 3] = 255;
		}
	}

	albedo.ctx.putImageData(colorData, 0, 0);
	rough.ctx.putImageData(roughData, 0, 0);
	bump.ctx.putImageData(bumpData, 0, 0);

	const map = toTexture(albedo.canvas, THREE.SRGBColorSpace);
	const roughnessMap = toTexture(rough.canvas, THREE.NoColorSpace);
	const bumpMap = toTexture(bump.canvas, THREE.NoColorSpace);
	map.anisotropy = 8;
	roughnessMap.anisotropy = 8;
	bumpMap.anisotropy = 8;

	return { map, roughnessMap, bumpMap };
}

/** Nearly white studio paper, with just enough tooth to avoid flat banding. */
export function makePaperTexture(size = 512): THREE.CanvasTexture {
	const { canvas, ctx } = makeCanvas(size);
	const data = ctx.createImageData(size, size);
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const u = x / size;
			const v = y / size;
			const n = fbm(u * 90 + 2.3, v * 90 + 7.1, 3) - 0.5;
			const m = fbm(u * 320 + 5.5, v * 320 + 1.9, 2) - 0.5;
			const value = 246 + n * 5 + m * 3;
			const i = (y * size + x) * 4;
			data.data[i] = value;
			data.data[i + 1] = value - 0.6;
			data.data[i + 2] = value - 1.8;
			data.data[i + 3] = 255;
		}
	}
	ctx.putImageData(data, 0, 0);
	const texture = toTexture(canvas, THREE.SRGBColorSpace);
	texture.wrapS = THREE.RepeatWrapping;
	texture.wrapT = THREE.RepeatWrapping;
	texture.repeat.set(6, 6);
	return texture;
}

export interface GlassWearTextures {
	/** Broad undulation of the polish only: the glass normal map. */
	polishNormalMap: THREE.CanvasTexture;
	/** Scratches and scuffs only: the clearcoat normal map. */
	scratchNormalMap: THREE.CanvasTexture;
	/** Clearcoat roughness (base polish plus scratches). */
	clearcoatRoughnessMap: THREE.CanvasTexture;
	/** Scratches only, used as a faint emissive so wear is visible off-light. */
	scratchGlowMap: THREE.CanvasTexture;
}

/**
 * Surface wear for a glass marble that has been handled for years: fine
 * polish arcs, short random scratches and a few scuffed patches, plus a barely
 * perceptible undulation of the polish itself.
 *
 * The wear is split in three because the transmission path is unforgiving:
 * three samples the refraction buffer at a mip chosen by the surface roughness
 * (`lod = log2(samplerWidth) * roughness * (ior * 2 - 2)`), and the refraction
 * direction comes from the *geometry* normal, i.e. from `normalMap`.
 *
 * - Any base roughness above zero pulls the refraction toward a blurred mip,
 *   so the glass material's `roughness` must be 0 and must not carry a
 *   roughness map: 0.02 is already a quarter mip of blur at 3K wide.
 * - Scratch-height detail in `normalMap` bends each refraction ray differently
 *   per pixel, which smears the ribbon behind the scratch. That is what made
 *   the core look out of focus, so the geometry normal carries only the broad
 *   polish undulation and the scratches move to the clearcoat, whose normal
 *   and roughness only touch the reflected highlight.
 *
 * Drawn once and shared by every marble; the wear is subtle enough that the
 * same pattern on seven balls never reads as repetition.
 */
export function makeGlassWearTextures(size = 1024): GlassWearTextures {
	const { canvas: heightCanvas, ctx } = makeCanvas(size);
	ctx.fillStyle = '#000';
	ctx.fillRect(0, 0, size, size);
	ctx.lineCap = 'round';

	// Small deterministic generator: the wear should be the same each reload.
	let state = 0x9e3779b9;
	const random = (): number => {
		state = (state ^ (state << 13)) >>> 0;
		state = (state ^ (state >>> 17)) >>> 0;
		state = (state ^ (state << 5)) >>> 0;
		return state / 4294967296;
	};

	/** Draw a stroke, repeated across the seams so the texture tiles cleanly. */
	const stroke = (draw: (context: CanvasRenderingContext2D) => void): void => {
		for (let dy = -1; dy <= 1; dy++) {
			for (let dx = -1; dx <= 1; dx++) {
				ctx.save();
				ctx.translate(dx * size, dy * size);
				draw(ctx);
				ctx.restore();
			}
		}
	};

	// Widths below are given for the 1024 reference texture and scaled with the
	// canvas, so raising the resolution buys detail instead of thinner strokes
	// that mip away before they reach the screen.
	const scale = size / 1024;
	const mark = (alpha: number, width: number): void => {
		ctx.strokeStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
		ctx.lineWidth = width * scale;
	};

	// Long, soft arcs: the glass was wiped and slid across the table.
	for (let i = 0; i < 3; i++) {
		const cx = (random() * 1.8 - 0.4) * size;
		const cy = (random() * 1.4 - 0.2) * size;
		const radius = size * (0.22 + random() * 0.7);
		const start = random() * Math.PI * 2;
		const span = 0.12 + random() * 0.5;
		mark(0.07 + random() * 0.1, 1.1 + random() * 1.2);
		stroke((context) => {
			context.beginPath();
			context.arc(cx, cy, radius, start, start + span);
			context.stroke();
		});
	}

	// Short scratches, most of them a few pixels long, a few long and bright.
	for (let i = 0; i < 40; i++) {
		const x = random() * size;
		const y = random() * size;
		const length = (4 + Math.pow(random(), 1.7) * 165) * scale;
		const angle = random() * Math.PI * 2;
		const bow = (random() - 0.5) * length * 0.45;
		const ex = x + Math.cos(angle) * length;
		const ey = y + Math.sin(angle) * length;
		const mx = (x + ex) / 2 - Math.sin(angle) * bow;
		const my = (y + ey) / 2 + Math.cos(angle) * bow;
		mark(0.12 + Math.pow(random(), 1.4) * 0.34, 0.9 + Math.pow(random(), 3) * 1.1);
		stroke((context) => {
			context.beginPath();
			context.moveTo(x, y);
			context.quadraticCurveTo(mx, my, ex, ey);
			context.stroke();
		});
		// A brighter point where the scratch caught and dug in.
		if (length > 90 && random() > 0.85) {
			mark(0.14 + random() * 0.2, 0.9 + random() * 0.8);
			stroke((context) => {
				context.beginPath();
				context.moveTo(x, y);
				context.lineTo(x + Math.cos(angle) * length * 0.25, y + Math.sin(angle) * length * 0.25);
				context.stroke();
			});
		}
	}

	// Scuffed patches: clusters of short parallel marks, as from a bag.
	for (let patch = 0; patch < 1; patch++) {
		const cx = random() * size;
		const cy = random() * size;
		const spread = size * (0.012 + random() * 0.03);
		const angle = random() * Math.PI;
		const count = 3 + Math.floor(random() * 4);
		for (let i = 0; i < count; i++) {
			const x = cx + (random() - 0.5) * spread * 2;
			const y = cy + (random() - 0.5) * spread * 2;
			const length = spread * (0.4 + random() * 1.3);
			const drift = angle + (random() - 0.5) * 0.5;
			mark(0.06 + random() * 0.14, 0.9 + random() * 0.9);
			stroke((context) => {
				context.beginPath();
				context.moveTo(x, y);
				context.lineTo(x + Math.cos(drift) * length, y + Math.sin(drift) * length);
				context.stroke();
			});
		}
	}

	// Two height fields from the same drawing: the scratches, and the broad
	// undulation of the polish with no scratch in it.
	const drawn = ctx.getImageData(0, 0, size, size).data;
	const scratchHeight = new Float32Array(size * size);
	const polishHeight = new Float32Array(size * size);
	for (let y = 0; y < size; y++) {
		const v = y / size;
		for (let x = 0; x < size; x++) {
			const u = x / size;
			const i = y * size + x;
			scratchHeight[i] = drawn[i * 4] / 255;
			polishHeight[i] =
				(fbm(u * 3.4 + 2.7, v * 3.4 + 8.3, 3) - 0.5) * 0.022 +
				(fbm(u * 18 + 1.3, v * 18 + 4.9, 2) - 0.5) * 0.004;
		}
	}

	const mask = size - 1;
	/** Turn a height field into a tangent-space normal map. */
	const normalFrom = (height: Float32Array, slope: number): THREE.CanvasTexture => {
		const { canvas, ctx: normalCtx } = makeCanvas(size);
		const data = normalCtx.createImageData(size, size);
		const at = (x: number, y: number): number => height[(y & mask) * size + (x & mask)];
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++) {
				const dx = at(x + 1, y) - at(x - 1, y);
				const dy = at(x, y + 1) - at(x, y - 1);
				const nx = -dx * slope;
				const ny = dy * slope;
				const nz = Math.max(0.2, Math.sqrt(Math.max(0.04, 1 - Math.min(1, nx * nx + ny * ny))));
				const inverse = 1 / Math.hypot(nx, ny, nz);
				const i = (y * size + x) * 4;
				data.data[i] = Math.round((nx * inverse * 0.5 + 0.5) * 255);
				data.data[i + 1] = Math.round((ny * inverse * 0.5 + 0.5) * 255);
				data.data[i + 2] = Math.round((nz * inverse * 0.5 + 0.5) * 255);
				data.data[i + 3] = 255;
			}
		}
		normalCtx.putImageData(data, 0, 0);
		const texture = toTexture(canvas, THREE.NoColorSpace);
		texture.wrapS = THREE.RepeatWrapping;
		texture.wrapT = THREE.RepeatWrapping;
		texture.repeat.set(2, 1);
		return texture;
	};

	// The polished surface itself is optically clear; only the broad undulation
	// is allowed to bend the transmitted image, and gently.
	const polishNormalMap = normalFrom(polishHeight, 1.1);
	// Scratches are steep, so the clearcoat normal gets a much stronger slope.
	const scratchNormalMap = normalFrom(scratchHeight, 2.2);

	// Clearcoat roughness: the untouched polish is near mirror, a scratch
	// scatters the clearcoat highlight. This map never reaches the transmission
	// sample, which reads the base material's roughness (kept at 0).
	const roughnessCanvas = makeCanvas(size);
	const roughnessData = roughnessCanvas.ctx.createImageData(size, size);
	for (let y = 0; y < size; y++) {
		const v = y / size;
		for (let x = 0; x < size; x++) {
			const i = (y * size + x) * 4;
			const scratch = scratchHeight[y * size + x];
			const haze = (fbm(x / size * 3.1 + 6.2, v * 3.1 + 0.7, 2) - 0.5) * 0.04;
			const roughness = clamp01(0.03 + haze + scratch * 0.8);
			const value = Math.round(roughness * 255);
			roughnessData.data[i] = value;
			roughnessData.data[i + 1] = value;
			roughnessData.data[i + 2] = value;
			roughnessData.data[i + 3] = 255;
		}
	}
	roughnessCanvas.ctx.putImageData(roughnessData, 0, 0);
	const clearcoatRoughnessMap = toTexture(roughnessCanvas.canvas, THREE.NoColorSpace);
	clearcoatRoughnessMap.wrapS = THREE.RepeatWrapping;
	clearcoatRoughnessMap.wrapT = THREE.RepeatWrapping;
	clearcoatRoughnessMap.repeat.set(2, 1);

	// A scratch scatters light even where no studio highlight falls on it. The
	// clearcoat maps alone make the wear disappear in the shaded half of the
	// ball, so a faint warm emissive carries the same scratch mask across the
	// whole surface. It is deliberately low: this is scattered light, not paint.
	const glowCanvas = makeCanvas(size);
	const glowData = glowCanvas.ctx.createImageData(size, size);
	for (let i = 0; i < size * size; i++) {
		const value = Math.round(Math.min(1, Math.pow(scratchHeight[i], 0.75) * 1.5) * 255);
		glowData.data[i * 4] = value;
		glowData.data[i * 4 + 1] = value;
		glowData.data[i * 4 + 2] = value;
		glowData.data[i * 4 + 3] = 255;
	}
	glowCanvas.ctx.putImageData(glowData, 0, 0);
	const scratchGlowMap = toTexture(glowCanvas.canvas, THREE.NoColorSpace);
	scratchGlowMap.wrapS = THREE.RepeatWrapping;
	scratchGlowMap.wrapT = THREE.RepeatWrapping;
	scratchGlowMap.repeat.set(2, 1);
	return { polishNormalMap, scratchNormalMap, clearcoatRoughnessMap, scratchGlowMap };
}

/** Soft round falloff used for contact shadows (black alpha over the wood). */
export function makeSoftDiscTexture(size = 256, hardness = 0.35): THREE.CanvasTexture {
	const { canvas, ctx } = makeCanvas(size);
	const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
	gradient.addColorStop(0, 'rgba(0,0,0,0.72)');
	gradient.addColorStop(hardness, 'rgba(0,0,0,0.46)');
	gradient.addColorStop(0.68, 'rgba(0,0,0,0.15)');
	gradient.addColorStop(1, 'rgba(0,0,0,0)');
	ctx.fillStyle = gradient;
	ctx.fillRect(0, 0, size, size);
	const texture = toTexture(canvas, THREE.NoColorSpace);
	return texture;
}

/** A focused ring of light for the caustic a glass ball throws on the table. */
export function makeCausticTexture(size = 256): THREE.CanvasTexture {
	const { canvas, ctx } = makeCanvas(size);
	const half = size / 2;
	const gradient = ctx.createRadialGradient(half, half, 0, half, half, half);
	gradient.addColorStop(0, 'rgba(255,246,224,0)');
	gradient.addColorStop(0.42, 'rgba(255,246,224,0.1)');
	gradient.addColorStop(0.6, 'rgba(255,250,236,0.85)');
	gradient.addColorStop(0.78, 'rgba(255,240,210,0.28)');
	gradient.addColorStop(1, 'rgba(255,238,205,0)');
	ctx.fillStyle = gradient;
	ctx.fillRect(0, 0, size, size);
	const texture = toTexture(canvas, THREE.SRGBColorSpace);
	return texture;
}
