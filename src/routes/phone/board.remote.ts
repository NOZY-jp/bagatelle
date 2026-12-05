import { command } from '$app/server';
import { publishThrow } from '../../lib/server/throws';

const MAX_ANGLE = Math.PI / 2;

/**
 * `/phone` から投球を受け付ける。値はここで範囲に丸めてから中継する。
 * randomness と side は省略可（従来のクライアントは 0 と右として扱う）。
 */
export const fire = command(
	'unchecked',
	async (input: { angle: number; power: number; randomness?: number; side?: 'left' | 'right' }) => {
		const angle = Number(input?.angle);
		const power = Number(input?.power);
		const randomness = Number(input?.randomness ?? 0);
		const side = input?.side === 'left' ? 'left' : 'right';

		if (!Number.isFinite(angle) || !Number.isFinite(power)) {
			throw new Error('角度と強さが不正です');
		}

		const event = publishThrow({
			angle: Math.min(Math.max(angle, 0), MAX_ANGLE),
			power: Math.min(Math.max(power, 0.05), 1),
			randomness: Number.isFinite(randomness) ? Math.min(Math.max(randomness, 0), 1) : 0,
			side
		});

		return { id: event.id, at: event.at };
	}
);
