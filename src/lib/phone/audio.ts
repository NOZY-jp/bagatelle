import { CorinthAudio } from '../lab/sound/audio';

/** Sampled wood/brass contacts plus a quiet, friction-driven rubber voice. */
export class PhoneAudio {
	private hits = new CorinthAudio({ volume: 0.7 });
	private context: AudioContext | null = null;
	private output: GainNode | null = null;
	private drag: GainNode | null = null;
	private noise: AudioBufferSourceNode | null = null;
	private muted = false;
	unlock() {
		this.hits.unlock();
		if (!this.context) {
			try {
				const ctx = new AudioContext({ latencyHint: 'interactive' });
				this.context = ctx;
				const output = ctx.createGain();
				output.gain.value = this.muted ? 0 : 0.35;
				output.connect(ctx.destination);
				this.output = output;
				const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
				const samples = noise.getChannelData(0);
				for (let i = 0; i < samples.length; i++)
					samples[i] = Math.random() * 2 - 1;
				const source = ctx.createBufferSource();
				source.buffer = noise;
				source.loop = true;
				const filter = ctx.createBiquadFilter();
				filter.type = 'bandpass';
				filter.frequency.value = 460;
				filter.Q.value = 0.65;
				const drag = ctx.createGain();
				drag.gain.value = 0;
				source.connect(filter);
				filter.connect(drag);
				drag.connect(output);
				source.start();
				this.drag = drag;
				this.noise = source;
			} catch {
				this.context = null;
			}
		}
		if (this.context?.state === 'suspended') void this.context.resume();
	}
	friction(speed: number, stretch: number) {
		if (!this.context || !this.drag) return;
		this.drag.gain.setTargetAtTime(
			Math.min(0.055, Math.abs(speed) * 0.012) * (0.3 + stretch),
			this.context.currentTime,
			0.025
		);
	}
	snap(stretch: number) {
		const ctx = this.context;
		if (!ctx || !this.output || stretch < 0.1) return;
		const tone = ctx.createOscillator();
		tone.type = 'triangle';
		tone.frequency.setValueAtTime(95 + stretch * 35, ctx.currentTime);
		tone.frequency.exponentialRampToValueAtTime(46, ctx.currentTime + 0.085);
		const gain = ctx.createGain();
		gain.gain.setValueAtTime(0.045 * stretch, ctx.currentTime);
		gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.12);
		tone.connect(gain);
		gain.connect(this.output);
		tone.start();
		tone.stop(ctx.currentTime + 0.13);
		tone.onended = () => {
			tone.disconnect();
			gain.disconnect();
		};
	}
	hit(kind: 'wood' | 'nail', speed: number) {
		this.hits.hit(kind, speed, `phone-${kind}`, 0.2);
	}
	setMuted(muted: boolean) {
		this.muted = muted;
		this.hits.setMuted(muted);
		if (this.context && this.output)
			this.output.gain.setTargetAtTime(
				muted ? 0 : 0.35,
				this.context.currentTime,
				0.01
			);
	}
	dispose() {
		this.hits.dispose();
		this.noise?.stop();
		void this.context?.close();
	}
}
