/**
 * The /lab/sound study: a small top-down Corinth board that lets you hear the two
 * contact sounds in context.
 *
 * The board is animation only, not physics: a marble falls down the field, ticks off
 * the pins it passes and lands on the board at the bottom. Each of those moments calls
 * CorinthAudio, so what you hear is exactly what the game will ask for — one hit at a
 * time, with speed and ball size driving the variation.
 *
 * It deliberately does not import the marble-on-marble study: the comparison there is
 * a separate button in the page that plays the shipped `MarbleAudio` as it is.
 */

import { CorinthAudio, type HitCategory } from './audio';

export type ViewMode = 'single' | 'row' | 'wood' | 'dynamic' | 'compare';

export interface SoundStudy {
	playSingle: (strength: number) => void;
	playRow: () => void;
	playWood: (strength: number) => void;
	playDynamic: () => void;
	setStrength: (value: number) => void;
	getStrength: () => number;
	setMuted: (muted: boolean) => void;
	isMuted: () => boolean;
	/** Level meter 0..1 for the current hit, so the page can show that it is sounding. */
	readonly level: () => number;
	dispose: () => void;
	/** Read-only handles for automated checks. */
	__debug: {
		audio: CorinthAudio;
		canvas: HTMLCanvasElement;
		play: (category: HitCategory, energy: number) => void;
	};
}

const PIN_ROWS = 5;
const PIN_COLS = 8;

interface Ripple {
	x: number;
	y: number;
	age: number;
	category: HitCategory;
}

export function createSoundStudy(host: HTMLElement): SoundStudy {
	const canvas = document.createElement('canvas');
	canvas.style.width = '100%';
	canvas.style.height = '100%';
	canvas.style.display = 'block';
	host.appendChild(canvas);
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('2D canvas is unavailable');

	const audio = new CorinthAudio({ volume: 0.85 });
	let strength = 0.6;
	let dpr = 1;
	let width = 0;
	let height = 0;
	let raf = 0;
	let disposed = false;

	let marble = { x: 0.5, y: -0.1, vy: 0.0, lane: 0.5, wobble: 0 };
	let falling = true;
	const ripples: Ripple[] = [];
	const passedPins = new Set<string>();
	let levelLift = 0;

	const resize = (): void => {
		const rect = host.getBoundingClientRect();
		dpr = Math.min(window.devicePixelRatio || 1, 2);
		width = Math.max(1, rect.width);
		height = Math.max(1, rect.height);
		canvas.width = Math.round(width * dpr);
		canvas.height = Math.round(height * dpr);
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	};

	// The pin field sits in the middle band of the stage so the page's own type
	// (header above, controls below) never has to sit on top of the board.
	const boardRect = (): { x: number; y: number; w: number; h: number } => {
		const padX = Math.min(width * 0.18, 260);
		const top = height * 0.27;
		const bottom = height * 0.74;
		return { x: padX, y: top, w: Math.max(120, width - padX * 2), h: Math.max(120, bottom - top) };
	};

	const pinAt = (row: number, col: number): { x: number; y: number } => {
		const b = boardRect();
		const insetX = b.w * 0.1;
		const insetY = b.h * 0.16;
		const stepX = (b.w - insetX * 2) / (PIN_COLS - 1);
		const stepY = (b.h - insetY * 2) / (PIN_ROWS - 1);
		return { x: b.x + insetX + col * stepX, y: b.y + insetY + row * stepY };
	};

	const spawn = (): void => {
		marble = { x: 0.5, y: -0.06, vy: 0, lane: 0.22 + Math.random() * 0.56, wobble: Math.random() * 6 };
		passedPins.clear();
		falling = true;
	};

	const trigger = (category: HitCategory, energy: number, at: { x: number; y: number }): void => {
		const speed = 0.6 + energy * 4.6;
		audio.hit(category, speed, `${category}:${Math.round(at.x)}:${Math.round(at.y)}`);
		ripples.push({ x: at.x, y: at.y, age: 0, category });
		levelLift = Math.max(levelLift, 0.35 + energy * 0.65);
	};

	const draw = (dt: number): void => {
		const b = boardRect();

		// board
		ctx.clearRect(0, 0, width, height);
		const grad = ctx.createLinearGradient(b.x, b.y, b.x + b.w, b.y + b.h);
		grad.addColorStop(0, '#efe4d2');
		grad.addColorStop(1, '#e2d3ba');
		ctx.fillStyle = grad;
		ctx.fillRect(b.x, b.y, b.w, b.h);
		ctx.strokeStyle = 'rgba(60,44,28,0.22)';
		ctx.lineWidth = 1.5;
		ctx.strokeRect(b.x + 0.75, b.y + 0.75, b.w - 1.5, b.h - 1.5);

		// pins
		for (let row = 0; row < PIN_ROWS; row++) {
			for (let col = 0; col < PIN_COLS; col++) {
				const p = pinAt(row, col);
				ctx.beginPath();
				ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2);
				ctx.fillStyle = 'rgba(150,116,58,0.85)';
				ctx.fill();
				ctx.beginPath();
				ctx.arc(p.x - 0.6, p.y - 0.8, 1.1, 0, Math.PI * 2);
				ctx.fillStyle = 'rgba(255,238,196,0.9)';
				ctx.fill();
			}
		}

		// the marble's fall
		if (falling) {
			marble.y += dt * 0.42;
			marble.wobble += dt * 5.4;
			const wobble = Math.sin(marble.wobble) * 0.035;
			const laneTarget = marble.lane + wobble;
			marble.x += (laneTarget - marble.x) * Math.min(1, dt * 3.4);

			for (let row = 0; row < PIN_ROWS; row++) {
				for (let col = 0; col < PIN_COLS; col++) {
					const p = pinAt(row, col);
					const key = `${row}:${col}`;
					if (passedPins.has(key)) continue;
					const nx = (p.x - b.x) / b.w;
					const ny = (p.y - b.y) / b.h;
					if (Math.abs(nx - marble.x) < 0.035 && Math.abs(ny - marble.y) < 0.028) {
						passedPins.add(key);
						const energy = 0.35 + strength * 0.5 + Math.random() * 0.15;
						trigger('nail', Math.min(1, energy), p);
					}
				}
			}

			if (marble.y > 1.02) {
				falling = false;
				trigger('wood', 0.4 + strength * 0.45, {
					x: b.x + b.w * Math.min(0.94, Math.max(0.06, marble.x)),
					y: b.y + b.h - 2
				});
				window.setTimeout(() => {
					if (!disposed) spawn();
				}, 420);
			}
		}

		// the marble
		const mx = b.x + b.w * Math.min(1, Math.max(0, marble.x));
		const my = b.y + b.h * Math.min(1.02, marble.y);
		if (marble.y > -0.05) {
			const g = ctx.createRadialGradient(mx - 3, my - 4, 0.5, mx, my, 9);
			g.addColorStop(0, 'rgba(255,255,255,0.95)');
			g.addColorStop(0.45, 'rgba(140,190,205,0.85)');
			g.addColorStop(1, 'rgba(70,110,125,0.9)');
			ctx.beginPath();
			ctx.arc(mx, my, 8.5, 0, Math.PI * 2);
			ctx.fillStyle = g;
			ctx.fill();
		}

		// ripples
		for (let i = ripples.length - 1; i >= 0; i--) {
			const r = ripples[i];
			r.age += dt;
			const t = r.age / 0.42;
			if (r.age < 0) {
				// scheduled ripple (the row: each hit appears at its own time)
				continue;
			}
			if (t >= 1) {
				ripples.splice(i, 1);
				continue;
			}
			const radius = 3 + Math.max(0, t) * 22;
			if (radius <= 0 || !Number.isFinite(radius)) continue;
			ctx.beginPath();
			ctx.arc(r.x, r.y, radius, 0, Math.PI * 2);
			ctx.strokeStyle =
				r.category === 'nail'
					? `rgba(196,120,60,${0.55 * (1 - t)})`
					: `rgba(120,96,64,${0.4 * (1 - t)})`;
			ctx.lineWidth = 1.4;
			ctx.stroke();
		}

		levelLift = Math.max(0, levelLift - dt * 2.2);
	};

	let last = 0;
	const loop = (now: number): void => {
		if (disposed) return;
		const dt = last === 0 ? 1 / 60 : Math.min(0.05, (now - last) / 1000);
		last = now;
		draw(dt);
		raf = requestAnimationFrame(loop);
	};

	const onResize = (): void => {
		resize();
	};
	const observer = new ResizeObserver(onResize);
	observer.observe(host);

	resize();
	spawn();
	raf = requestAnimationFrame(loop);

	return {
		playSingle: (value: number) => {
			audio.unlock();
			strength = value;
			const energy = 0.25 + value * 0.7;
			audio.hit('nail', 0.6 + energy * 4.6, `single:${Math.random()}`, 0.25 + (1 - value) * 0.12);
			const b = boardRect();
			ripples.push({
				x: b.x + b.w * (0.3 + Math.random() * 0.4),
				y: b.y + b.h * (0.3 + Math.random() * 0.4),
				age: 0,
				category: 'nail'
			});
			levelLift = 0.4 + energy * 0.6;
		},
		playRow: () => {
			audio.unlock();
			const spacing = 62 - strength * 26;
			audio.patter(7, spacing, { speed: 1.4 + strength * 4.2, radius: 0.32 - strength * 0.05 });
			const b = boardRect();
			for (let i = 0; i < 7; i++) {
				ripples.push({
					x: b.x + b.w * (0.16 + i * 0.115),
					y: b.y + b.h * 0.5,
					age: -i * (spacing / 1000),
					category: 'nail'
				});
			}
		},
		playWood: (value: number) => {
			audio.unlock();
			strength = value;
			const energy = 0.25 + value * 0.7;
			audio.hit('wood', 0.6 + energy * 4.6, `wood:${Math.random()}`);
			const b = boardRect();
			ripples.push({
				x: b.x + b.w * (0.3 + Math.random() * 0.4),
				y: b.y + b.h * 0.9,
				age: 0,
				category: 'wood'
			});
			levelLift = 0.4 + energy * 0.6;
		},
		playDynamic: () => {
			audio.unlock();
			const pattern = [0.12, 0.22, 0.35, 0.55, 0.8, 1.0, 0.75, 0.5, 0.32, 0.2];
			pattern.forEach((value, index) => {
				window.setTimeout(() => {
					if (disposed) return;
					audio.hit('nail', 0.6 + value * 4.6, `dyn:${index}`, 0.35 - value * 0.06);
					levelLift = Math.max(levelLift, 0.3 + value * 0.6);
				}, index * 150);
			});
		},
		setStrength: (value: number) => {
			strength = Math.min(1, Math.max(0, value));
		},
		getStrength: () => strength,
		setMuted: (muted: boolean) => audio.setMuted(muted),
		isMuted: () => audio.isMuted(),
		level: () => levelLift,
		dispose: () => {
			disposed = true;
			cancelAnimationFrame(raf);
			observer.disconnect();
			audio.dispose();
			canvas.remove();
		},
		__debug: {
			audio,
			canvas,
			play: (category: HitCategory, energy: number) =>
				audio.hit(category, 0.6 + energy * 4.6, `debug:${Math.random()}`)
		}
	};
}
