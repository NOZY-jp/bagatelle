import { command } from '$app/server';
import { publishThrow } from '../../lib/server/throws';
import { participants } from '../../lib/server/participants';

const MAX_ANGLE = Math.PI / 2;
// Keep retries of a phone's already accepted throw from creating another marble.
const accepted = new Map<string, { id: number; at: number }>();

/**
 * `/phone` から投球を受け付ける。値はここで範囲に丸めてから中継する。
 * randomness は省略可（従来のクライアントは 0 として扱う）。
 */
export const fire = command(
	'unchecked',
	async (input: {
		angle: number;
		power: number;
		randomness?: number;
		requestId?: string;
		sessionId?: string;
		variant?: number;
	}) => {
		const angle = Number(input?.angle);
		const power = Number(input?.power);
		const randomness = Number(input?.randomness ?? 0);

		if (!Number.isFinite(angle) || !Number.isFinite(power)) {
			throw new Error('角度と強さが不正です');
		}

		const requestId =
			typeof input.requestId === 'string' ? input.requestId.slice(0, 128) : '';
		if (requestId && accepted.has(requestId)) return accepted.get(requestId)!;

		const identity = input.sessionId ? participants.assignment(input.sessionId) : undefined;
		if (input.sessionId && (!identity || identity.variant !== input.variant)) {
			throw new Error('発射台に再接続しています');
		}
		const event = publishThrow({
			...identity,
			angle: Math.min(Math.max(angle, 0), MAX_ANGLE),
			power: Math.min(Math.max(power, 0), 1),
			randomness: Number.isFinite(randomness)
				? Math.min(Math.max(randomness, 0), 1)
				: 0
		});

		if (identity) participants.track(event.id, identity.sessionId);
		const result = { id: event.id, at: event.at };
		if (requestId) {
			accepted.set(requestId, result);
			if (accepted.size > 512) accepted.delete(accepted.keys().next().value!);
		}
		return result;
	}
);
