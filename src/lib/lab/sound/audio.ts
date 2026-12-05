/**
 * The Corinth board's voice: nail heads, the wooden board and plastic spinner blades.
 *
 * Nail and wood hits come from recordings (samples.ts). The plastic strike is baked
 * into short clips on unlock (plastic-hit.ts). All use the same variable playback:
 *
 *  - a hit is chosen from its category, avoiding the previous one;
 *  - playback rate is nudged by ±2.5% and, for nails, by ball size;
 *  - loudness follows impact speed;
 *  - simultaneous hits are summed, and a gentle limiter keeps the sum from clipping.
 *
 * Contact with the board's rim and the roll of the marble are silent on purpose: in
 * the reference the board is quiet between hits, and a continuous rolling bed made
 * the whole thing sound like a toy.
 */

import { HIT_SAMPLES, SAMPLE_RATE, type HitCategory, type HitSample } from './samples';
import { PLASTIC_HITS, renderPlasticHit } from './plastic-hit';

export type { HitCategory, HitSample };

const PLAYBACK_SAMPLES: Record<HitCategory, readonly Pick<HitSample, 'name' | 'rate' | 'energy'>[]> = {
	nail: HIT_SAMPLES.filter((sample) => sample.category === 'nail'),
	wood: HIT_SAMPLES.filter((sample) => sample.category === 'wood'),
	plastic: PLASTIC_HITS
};

const clamp = (value: number, min: number, max: number): number =>
	Math.min(max, Math.max(min, value));

export interface SoundEngineOptions {
	/** 0..1 overall level. */
	volume?: number;
}

export class CorinthAudio {
	private ctx: AudioContext | null = null;
	private master: GainNode | null = null;
	private buffers = new Map<string, AudioBuffer>();
	private lastPicked: Record<HitCategory, string | null> = { nail: null, wood: null, plastic: null };
	private muted = false;
	private lastAt = new Map<string, number>();
	private volume: number;

	constructor(options: SoundEngineOptions = {}) {
		this.volume = clamp(options.volume ?? 0.85, 0, 1);
	}

	/** Allocate samples during loading without attempting to resume playback. */
	prepare(): void {
		if (!this.ctx) {
			const Ctor =
				window.AudioContext ??
				(window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
			if (!Ctor) return;
			try {
				const ctx = new Ctor({ latencyHint: 'interactive' });
				const master = ctx.createGain();
				master.gain.value = this.muted ? 0 : this.volume;

				// Two or three hits can land inside one millisecond on a dense board.
				// A limiter with a slow-ish release only touches those sums.
				const limiter = ctx.createDynamicsCompressor();
				limiter.threshold.value = -9;
				limiter.knee.value = 6;
				limiter.ratio.value = 8;
				limiter.attack.value = 0.0015;
				limiter.release.value = 0.12;
				master.connect(limiter);
				limiter.connect(ctx.destination);

				this.ctx = ctx;
				this.master = master;
				for (const sample of HIT_SAMPLES) {
					const buffer = this.decode(ctx, sample.pcm);
					if (buffer) this.buffers.set(sample.name, buffer);
				}
				for (const sample of PLASTIC_HITS) {
					const waveform = renderPlasticHit(sample);
					const buffer = ctx.createBuffer(1, waveform.length, SAMPLE_RATE);
					buffer.getChannelData(0).set(waveform);
					this.buffers.set(sample.name, buffer);
				}
			} catch {
				this.ctx = null;
				this.master = null;
				return;
			}
		}
	}

	/** Resume playback from a user gesture after the samples have been prepared. */
	unlock(): void {
		this.prepare();
		if (this.ctx?.state === 'suspended') void this.ctx.resume();
	}

	/** Turn one embedded 16-bit PCM clip into an AudioBuffer. */
	private decode(ctx: AudioContext, base64: string): AudioBuffer | null {
		try {
			const binary = atob(base64);
			const bytes = new Uint8Array(binary.length);
			for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
			const count = bytes.length >> 1;
			const view = new DataView(bytes.buffer);
			const buffer = ctx.createBuffer(1, count, SAMPLE_RATE);
			const channel = buffer.getChannelData(0);
			for (let i = 0; i < count; i++) channel[i] = view.getInt16(i * 2, true) / 32768;
			return buffer;
		} catch {
			return null;
		}
	}

	get state(): AudioContextState | 'closed' {
		return this.ctx?.state ?? 'closed';
	}

	isReady(): boolean {
		return this.ctx !== null && this.ctx.state === 'running' && this.buffers.size > 0;
	}

	setMuted(muted: boolean): void {
		this.muted = muted;
		if (this.master && this.ctx) {
			this.master.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx.currentTime, 0.01);
		}
	}

	isMuted(): boolean {
		return this.muted;
	}

	setVolume(volume: number): void {
		this.volume = clamp(volume, 0, 1);
		if (this.master && this.ctx && !this.muted) {
			this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
		}
	}

	/**
	 * Play one hit.
	 *
	 * @param category surface the marble struck.
	 * @param speed    impact speed in m/s; loudness and brightness follow it.
	 * @param key      identifies what collided, so a rattling pair is rate-limited.
	 * @param radius   marble radius in metres (optional; small balls ring higher).
	 */
	hit(category: HitCategory, speed: number, key = '', radius = 0.29): void {
		const ctx = this.ctx;
		if (!ctx || !this.master || this.muted || ctx.state !== 'running') return;
		if (this.buffers.size === 0) return;
		if (speed < 0.45) return;

		const now = performance.now();
		if (now - (this.lastAt.get(key) ?? -Infinity) < 40) return;
		this.lastAt.set(key, now);

		const energy = clamp((speed - 0.45) / 5.0, 0, 1);
		this.play(category, energy, radius, ctx.currentTime);
	}

	private play(category: HitCategory, energy: number, radius: number, when: number): void {
		const ctx = this.ctx;
		if (!ctx || !this.master) return;
		const pool = PLAYBACK_SAMPLES[category];
		if (pool.length === 0) return;

		let index = Math.floor(Math.random() * pool.length);
		if (pool.length > 1 && pool[index].name === this.lastPicked[category]) {
			index = (index + 1 + Math.floor(Math.random() * (pool.length - 1))) % pool.length;
		}
		const sample = pool[index];
		this.lastPicked[category] = sample.name;
		const buffer = this.buffers.get(sample.name);
		if (!buffer) return;

		const source = ctx.createBufferSource();
		source.buffer = buffer;

		// Size spreads the board's pitch: a small marble rings slightly higher on a pin.
		const size = category === 'nail' ? clamp(0.30 / radius, 0.92, 1.22) : 1;
		const brightness = 1 + 0.04 * energy;
		source.playbackRate.value = clamp(
			sample.rate * size * brightness * (0.975 + Math.random() * 0.05),
			0.55,
			1.6
		);

		// The clips already hold the measured spectrum; the filter only takes the very
		// top off a weak hit so a grazing contact does not hiss.
		const tone = ctx.createBiquadFilter();
		tone.type = 'lowpass';
		tone.frequency.value =
			category === 'nail'
				? 13000 + 5000 * energy
				: category === 'plastic'
					? 7200 + 3200 * energy
					: 9000 + 4000 * energy;
		tone.Q.value = 0.3;

		const level = sample.energy * (0.10 + 0.52 * Math.pow(energy, 0.8));
		const gain = ctx.createGain();
		gain.gain.value = level * (0.94 + Math.random() * 0.12);

		source.connect(tone);
		tone.connect(gain);
		gain.connect(this.master);

		const duration = buffer.duration / source.playbackRate.value;
		source.start(when);
		// The clips end at exact zero, so this stop is only a safety net.
		source.stop(when + duration + 0.15);
		source.onended = () => {
			source.disconnect();
			tone.disconnect();
			gain.disconnect();
		};
	}

	/**
	 * A short burst of pin hits, as a marble crossing a row of nails. Used by the demo
	 * page; the game will call `hit` from its physics contacts instead. Hits are
	 * scheduled ahead on the audio clock, so the rhythm is exact and not tied to frames.
	 */
	patter(
		count: number,
		spacingMs: number,
		options: { jitterMs?: number; speed?: number; radius?: number } = {}
	): void {
		const ctx = this.ctx;
		if (!ctx || !this.master || this.muted || ctx.state !== 'running') return;
		const jitter = options.jitterMs ?? spacingMs * 0.16;
		const speed = options.speed ?? 3.4;
		const radius = options.radius ?? 0.3;
		for (let i = 0; i < count; i++) {
			const offsetMs = i * spacingMs + (Math.random() - 0.5) * 2 * jitter;
			const energy = clamp((speed - 0.45) / 5.0, 0, 1) * (0.72 + Math.random() * 0.4);
			this.play('nail', clamp(energy, 0, 1), radius, ctx.currentTime + Math.max(0, offsetMs) / 1000);
		}
	}

	dispose(): void {
		if (this.ctx) {
			void this.ctx.close();
			this.ctx = null;
			this.master = null;
			this.buffers.clear();
		}
	}
}
