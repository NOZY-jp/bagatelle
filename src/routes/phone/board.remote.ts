import { command } from '$app/server';
import { publishThrow } from '../../lib/server/throws';

/** 電話が生成する投球 ID の形（UUID v4 相当。長さと文字だけを見る）。 */
const THROW_ID = /^[a-zA-Z0-9-]{8,64}$/;

/**
 * `/phone` から投球を受け付ける。
 *
 * `throwId` は電話が 1 投ごとに生成する UUID。同じ ID の再送は新しい玉を出さない（§5.5）。
 * 強さは 0..1 に丸める。角度は廃止した（パワー 1 軸。§5.3）。
 */
export const fire = command(
	'unchecked',
	async (input: { throwId: string; power: number }) => {
		const throwId = String(input?.throwId ?? '').trim();
		const power = Number(input?.power);

		if (!THROW_ID.test(throwId)) {
			throw new Error('投球 ID が不正です');
		}
		if (!Number.isFinite(power)) {
			throw new Error('強さが不正です');
		}

		const { event, duplicate } = publishThrow({
			id: throwId,
			power: Math.min(Math.max(power, 0), 1)
		});

		return { id: event.id, owner: event.owner, duplicate };
	}
);
