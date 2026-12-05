import { SAMPLE_RATE } from './samples';

export const PLASTIC_HITS = [
	{ name: 'plastic-light', rate: 1, energy: 0.56, tuning: 1.12, seed: 1789 },
	{ name: 'plastic-flat', rate: 1, energy: 0.57, tuning: 1, seed: 8237 },
	{ name: 'plastic-tip', rate: 1, energy: 0.54, tuning: 0.91, seed: 14341 }
] as const;

type PlasticHit = (typeof PLASTIC_HITS)[number];

// Thickness and the way the blade is held at the center give it a few short,
// inharmonic resonances. The broadband strike stays louder than the ring.
const MODES = [
	{ frequency: 1540, decay: 0.0062, level: 0.25 },
	{ frequency: 2460, decay: 0.004, level: 0.19 },
	{ frequency: 3670, decay: 0.0028, level: 0.13 },
	{ frequency: 5210, decay: 0.0013, level: 0.08 }
];

/** Bake one dry strike for the same AudioBuffer playback used by wood and nails. */
export function renderPlasticHit({ tuning, seed }: PlasticHit): Float32Array {
	const duration = 0.045;
	const waveform = new Float32Array(Math.round(SAMPLE_RATE * duration));
	const low = 1 - Math.exp(-2 * Math.PI * 820 / SAMPLE_RATE);
	const high = 1 - Math.exp(-2 * Math.PI * 6700 / SAMPLE_RATE);
	let lowNoise = 0;
	let highNoise = 0;
	let peak = 0;
	for (let index = 0; index < waveform.length; index++) {
		const time = index / SAMPLE_RATE;
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		const noise = seed / 0x80000000 - 1;
		lowNoise += low * (noise - lowNoise);
		highNoise += high * (noise - highNoise);
		const click = (highNoise - lowNoise) * (0.92 * Math.exp(-time / 0.00085) + 0.22 * Math.exp(-time / 0.003));
		let ring = 0;
		for (const { frequency, decay, level } of MODES) {
			ring += level * Math.sin(2 * Math.PI * frequency * tuning * time) * Math.exp(-time / decay);
		}
		const envelope = Math.min(1, time / 0.00022, (waveform.length - 1 - index) / (0.004 * SAMPLE_RATE));
		const value = (click + ring) * envelope;
		waveform[index] = value;
		peak = Math.max(peak, Math.abs(value));
	}
	const gain = 0.76 / peak;
	return waveform.map((value) => value * gain);
}
