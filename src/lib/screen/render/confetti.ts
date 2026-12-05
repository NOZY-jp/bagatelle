/**
 * 大当たりの紙吹雪（#17）。純粋・canvas 非依存。
 *
 * - チューリップに入った瞬間に約 100 個をまく（設計書 §3.4）。2 秒で消える。
 * - 位置は設計座標（1920×1080）。描画側はそのまま写す。
 * - 乱数はシードで決まる（同じシードなら同じ舞い方。テストが形を確認する）。
 * - 盤面の玉（24 球以上でも）とは無関係に、配列 1 本だけで動く。
 */

export type ConfettiParticle = {
	x: number;
	y: number;
	vx: number;
	vy: number;
	/** 回転角（rad）。 */
	angle: number;
	/** 回転の速さ（rad/s）。 */
	spin: number;
	/** 紙片の長辺（px）。 */
	size: number;
	/** 色（`CONFETTI_COLORS` の添字）。 */
	color: number;
};

export type ConfettiState = {
	particles: ConfettiParticle[];
	/** 最後の紙吹雪からの経過秒。 */
	age: number;
};

/** 1 回にまく紙片の数（設計書 §3.4 の「100 個程度」）。 */
export const CONFETTI_COUNT = 100;
/** 紙片が消えるまでの秒数。 */
export const CONFETTI_SECONDS = 2;
/** 紙片の色（設計書 4.5 の盤面の色から）。 */
export const CONFETTI_COLORS = ['#ffd35c', '#f7f1e6', '#7f9f52', '#c28838', '#e2604a', '#5b9bd5'];

/** 重力（設計 px/s²）。紙吹雪は玉より軽いので弱め。 */
const GRAVITY = 900;
/** 空気抵抗（1/s）。 */
const DRAG = 1.4;

export function createConfetti(): ConfettiState {
	return { particles: [], age: CONFETTI_SECONDS };
}

/** 再現性のある乱数（mulberry32。sweep.ts と同じ形）。 */
function createRandom(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * 紙吹雪をまく（前の紙吹雪は捨てる。同時に 2 つの大当たりで数が倍にならない）。
 * `at` はまき始めの位置（設計座標）。上向きに広がって落ちてくる。
 */
export function burstConfetti(state: ConfettiState, at: { x: number; y: number }, seed = 1): ConfettiState {
	const random = createRandom(seed);
	const particles: ConfettiParticle[] = [];
	for (let i = 0; i < CONFETTI_COUNT; i++) {
		const angle = (-160 + random() * 140) * (Math.PI / 180);
		const speed = 260 + random() * 520;
		particles.push({
			x: at.x + (random() * 2 - 1) * 26,
			y: at.y + (random() * 2 - 1) * 18,
			vx: Math.cos(angle) * speed,
			vy: Math.sin(angle) * speed,
			angle: random() * Math.PI * 2,
			spin: (random() * 2 - 1) * 9,
			size: 12 + random() * 10,
			color: Math.floor(random() * CONFETTI_COLORS.length) % CONFETTI_COLORS.length
		});
	}
	return { particles, age: 0 };
}

/** 1 フレーム進める。2 秒たったら空にする。 */
export function tickConfetti(state: ConfettiState, dt: number): ConfettiState {
	if (state.particles.length === 0) return state;
	const step = Math.min(Math.max(dt, 0), 0.1);
	const age = state.age + step;
	if (age >= CONFETTI_SECONDS) return { particles: [], age: CONFETTI_SECONDS };

	const damping = Math.max(0, 1 - DRAG * step);
	const particles = state.particles.map((particle) => ({
		...particle,
		x: particle.x + particle.vx * step,
		y: particle.y + particle.vy * step,
		vx: particle.vx * damping,
		vy: particle.vy * damping + GRAVITY * step,
		angle: particle.angle + particle.spin * step
	}));
	return { particles, age };
}

/** 見える紙片の不透明度（0..1）。終わりぎわに薄くする。 */
export function confettiAlpha(state: ConfettiState): number {
	if (state.age >= CONFETTI_SECONDS) return 0;
	const fade = CONFETTI_SECONDS - 0.5;
	if (state.age <= fade) return 1;
	return Math.max(0, (CONFETTI_SECONDS - state.age) / 0.5);
}

/** 紙吹雪が生きているか。 */
export function confettiActive(state: ConfettiState): boolean {
	return state.particles.length > 0;
}
