/**
 * Marble-on-marble sound.
 *
 * Six real single impacts are cut from a CC0 recording (see impacts.ts) and
 * embedded as raw PCM, so the page ships no fetched audio and no synthesis.
 * A synthesiser got the measured spectrum roughly right but still read as a
 * pitched "kon": a real clack is mostly a sub-millisecond broadband crack plus
 * a handful of inharmonic modes that die within a few milliseconds, and the
 * irregular detail of a recorded contact is what the ear uses to tell glass
 * from a tone generator.
 *
 * The recording is played back slightly slower than recorded (the source
 * marbles ring around 5-6 kHz, the reference ASMR video around 3.5-5 kHz), then
 * each hit is shifted by ball size, brightened a little by impact energy and
 * given a small random detune so repeated hits never sound like one sample
 * triggered again.
 *
 * above it. They are mixed here at a level that leaves the pins and the wood
 * audible through a busy field, and a high shelf tames the 5-9 kHz band where
 * the glass modes sit right on top of the pin's click.
 *
 * Only glass-on-glass contacts make a sound: the study ignores the floor, rim
 * and pegs, and there is no rolling bed. The context is created on the first
 * pointer or key press (browsers refuse to start one earlier).
 */

import {
	IMPACT_SAMPLES,
	IMPACT_SAMPLE_RATE,
	IMPACT_SAMPLE_SAMPLES
} from './impacts';

const clamp = (value: number, min: number, max: number): number =>
	Math.min(max, Math.max(min, value));

export class MarbleAudio {
	private ctx: AudioContext | null = null;
	private master: GainNode | null = null;
	private buffers: AudioBuffer[] = [];
	private muted = false;
	private lastImpactAt = new Map<string, number>();
	private lastSample = -1;

	/** Allocate/decode while loading; playback still waits for unlock's gesture. */
	prepare(): void {
		if (!this.ctx) {
			const Ctor =
				window.AudioContext ??
				(window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
			if (!Ctor) return;
			try {
				const ctx = new Ctor({ latencyHint: 'interactive' });
				const master = ctx.createGain();
				// Glass sits above the pin (4.5-6 kHz click) and the wood
				// (1-2 kHz body), so at equal loudness it reads as the loudest voice
				// of the three. Trimmed from 0.82 so a clack no longer covers them.
				master.gain.value = 0.7;
				// Catch the rare frame where two hard hits land together; the
				// threshold is high enough that single clacks stay untouched.
				const limiter = ctx.createDynamicsCompressor();
				limiter.threshold.value = -10;
				limiter.knee.value = 8;
				limiter.ratio.value = 10;
				limiter.attack.value = 0.002;
				limiter.release.value = 0.14;
				master.connect(limiter);
				limiter.connect(ctx.destination);

				this.ctx = ctx;
				this.master = master;
				this.buffers = IMPACT_SAMPLES.map((sample) => this.decode(ctx, sample.pcm));
			} catch {
				this.ctx = null;
				this.master = null;
				this.buffers = [];
				return;
			}
		}
	}

	/** Resume from a user gesture; the expensive setup can be prepared earlier. */
	unlock(): void {
		this.prepare();
		if (this.ctx?.state === 'suspended') void this.ctx.resume();
	}

	/** Turn one embedded 16-bit PCM clip into an AudioBuffer. */
	private decode(ctx: AudioContext, base64: string): AudioBuffer {
		const binary = atob(base64);
		const bytes = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
		const view = new DataView(bytes.buffer);
		const count = Math.min(IMPACT_SAMPLE_SAMPLES, bytes.length >> 1);
		const buffer = ctx.createBuffer(1, count, IMPACT_SAMPLE_RATE);
		const channel = buffer.getChannelData(0);
		for (let i = 0; i < count; i++) channel[i] = view.getInt16(i * 2, true) / 32768;
		return buffer;
	}

	setMuted(muted: boolean): void {
		this.muted = muted;
	}

	isMuted(): boolean {
		return this.muted;
	}

	/**
	 * A marble hitting another marble. `key` identifies the pair, so a pair
	 * rattling together is rate-limited as one event.
	 */
	impact(speed: number, radius: number, key: string): void {
		const ctx = this.ctx;
		if (!ctx || !this.master || !this.buffers.length || ctx.state !== 'running' || this.muted)
			return;
		if (speed < 0.5) return;

		const now = performance.now();
		if (now - (this.lastImpactAt.get(key) ?? -Infinity) < 50) return;
		this.lastImpactAt.set(key, now);

		// Impact speed saturates quickly: a hard throw and a very hard throw
		// should not differ by another factor of three in loudness. Faster
		// contact also brightens the hit, as the Hertzian pulse shortens.
		const energy = clamp((speed - 0.5) / 5.2, 0, 1);
		this.play(ctx, radius, energy);
	}

	private play(ctx: AudioContext, radius: number, energy: number): void {
		// Pick a different recording than the previous hit where possible, so a
		// run of contacts does not repeat the same transient.
		let index = Math.floor(Math.random() * this.buffers.length);
		if (this.buffers.length > 1 && index === this.lastSample) {
			index = (index + 1 + Math.floor(Math.random() * (this.buffers.length - 1))) % this.buffers.length;
		}
		this.lastSample = index;
		const sample = IMPACT_SAMPLES[index];

		const source = ctx.createBufferSource();
		source.buffer = this.buffers[index];

		// Small balls ring higher; the source clips sit at 5-6 kHz, so the
		// baseline rate brings them into the reference's 3.5-5 kHz range and the
		// size factor spreads the seven balls around it. Jitter keeps repeated
		// hits from sounding like one sample re-triggered.
		const size = clamp(0.42 / radius, 0.86, 1.36);
		const brightness = 1 + 0.05 * energy;
		source.playbackRate.value = clamp(
			sample.rate * size * brightness * (0.97 + Math.random() * 0.06),
			0.55,
			1.1
		);

		// Keep the direct attack open, but pull the ceiling down a step: the
		// recording's crack is sub-millisecond and mostly below 10 kHz, so
		// closing it further costs the near, glassy read of the contact.
		const tone = ctx.createBiquadFilter();
		tone.type = 'lowpass';
		tone.frequency.value = 7500 + 10500 * Math.pow(energy, 0.5);
		tone.Q.value = 0.4;

		// The recording's inharmonic modes bunch up between 5 and 9 kHz, and
		// inside a tray that band is what made the clack pierce through the
		// pins and the wood. A high shelf (not a steep lowpass) tilts it down
		// while keeping the sub-millisecond attack broadband, so the contact
		// still reads as glass. Harder hits lean slightly less on the shelf
		// because their playback rate has already moved the modes up.
		const shelf = ctx.createBiquadFilter();
		shelf.type = 'highshelf';
		shelf.frequency.value = 6000;
		shelf.gain.value = -4 + 1.2 * energy;

		// Cap the energy-driven growth a little lower too: a hard throw used to
		// be nearly 5x a glancing touch, which made the loud clacks dominate.
		const level = (0.072 + 0.355 * Math.pow(energy, 0.85)) * (0.9 + Math.random() * 0.2);
		const gain = ctx.createGain();
		gain.gain.value = level;

		source.connect(tone);
		tone.connect(shelf);
		shelf.connect(gain);
		gain.connect(this.master as GainNode);

		const duration = (source.buffer?.duration ?? 0.13) / source.playbackRate.value;
		// The clip is faded to exact zero, so this stop is only a safety net:
		// leave room past the buffer's end instead of cutting the filter's ring.
		source.start();
		source.stop(ctx.currentTime + duration + 0.2);
		source.onended = () => {
			source.disconnect();
			tone.disconnect();
			shelf.disconnect();
			gain.disconnect();
		};
	}

	dispose(): void {
		if (this.ctx) {
			void this.ctx.close();
			this.ctx = null;
			this.master = null;
			this.buffers = [];
		}
	}
}
