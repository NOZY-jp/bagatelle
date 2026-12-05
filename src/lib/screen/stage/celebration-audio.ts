import { asset } from '$app/paths';

/** ユーザー提供の全埋め効果音。原音の 24%（約 -12 dB）で再生する。 */
export class CelebrationAudio {
	private ctx: AudioContext | null = null;
	private buffer: Promise<AudioBuffer | null> | null = null;
	private source: AudioBufferSourceNode | null = null;
	private master: GainNode | null = null;
	private muted = false;
	private disposed = false;
	private request = 0;
	private abort = new AbortController();
	private data = fetch(asset('audio/celebration.mp3'), {
		signal: this.abort.signal
	})
		.then((response) => (response.ok ? response.arrayBuffer() : null))
		.catch(() => null);

	/** 発射操作や Space のユーザー操作中に呼ぶ。 */
	unlock(): void {
		if (this.disposed) return;
		if (!this.ctx) {
			try {
				this.ctx = new AudioContext({ latencyHint: 'interactive' });
				this.master = this.ctx.createGain();
				this.master.gain.value = this.muted ? 0 : 0.24;
				this.master.connect(this.ctx.destination);
				const ctx = this.ctx;
				this.buffer = this.data
					.then((data) => (data ? ctx.decodeAudioData(data) : null))
					.catch(() => null);
			} catch {
				return;
			}
		}
		if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
	}

	play(): void {
		this.unlock();
		this.stop();
		const request = this.request;
		if (this.muted) return;
		void this.ctx?.resume().then(() => this.buffer).then((buffer) => {
			const ctx = this.ctx;
			if (
				!buffer || !ctx || !this.master || ctx.state !== 'running' ||
				this.disposed || this.muted || request !== this.request
			) return;
			const source = ctx.createBufferSource();
			const envelope = ctx.createGain();
			const now = ctx.currentTime;
			source.buffer = buffer;
			envelope.gain.setValueAtTime(0, now);
			envelope.gain.linearRampToValueAtTime(1, now + 0.025);
			envelope.gain.setValueAtTime(1, now + Math.max(0.025, buffer.duration - 0.45));
			envelope.gain.linearRampToValueAtTime(0, now + buffer.duration);
			source.connect(envelope);
			envelope.connect(this.master);
			source.onended = () => {
				source.disconnect();
				envelope.disconnect();
				if (this.source === source) this.source = null;
			};
			this.source = source;
			source.start();
		}).catch(() => {});
	}

	setMuted(muted: boolean): void {
		this.muted = muted;
		if (this.master && this.ctx) {
			this.master.gain.setTargetAtTime(muted ? 0 : 0.24, this.ctx.currentTime, 0.01);
		}
	}

	stop(): void {
		this.request++;
		this.source?.stop();
		this.source = null;
	}

	dispose(): void {
		this.disposed = true;
		this.abort.abort();
		this.stop();
		if (this.ctx) void this.ctx.close().catch(() => {});
	}
}
