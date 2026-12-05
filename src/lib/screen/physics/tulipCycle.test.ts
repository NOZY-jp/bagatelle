import { describe, expect, test } from 'bun:test';
import { BOARD } from '../../board/data';
import { captureAt, pocketTargets } from '../../board/capture';
import { payoutFor } from '../../board/payout';
import { tulipSpec, TULIP_CLOSE_DELAY_SECONDS } from '../../board/tulip';
import { payoutForPocket } from '../../server/game';
import { createHeadlessBoard, initRapier } from './headless';

const TULIP = tulipSpec(BOARD);
if (!TULIP) throw new Error('盤面にチューリップが無い');
const BALL = BOARD.dimensions.ballRadius;
const DT = BOARD.dimensions.fixedDt;

/** ヘッドレスの盤面を `seconds` 秒ぶん進める。 */
function advance(physics: Awaited<ReturnType<typeof createHeadlessBoard>>, seconds: number) {
	const steps = Math.round(seconds / DT);
	for (let i = 0; i < steps; i++) physics.step();
}

describe('チューリップの捕捉（#17・#14 から変更）', () => {
	test('開いているときだけ捕捉でき、払い出しは +3（サーバーの計算と一致）', async () => {
		await initRapier();

		// 捕捉の対象はタイマーで決まる。
		const open = pocketTargets(BOARD, { tulipOpen: true });
		const closed = pocketTargets(BOARD, { tulipOpen: false });
		expect(open.some((pocket) => pocket.id === 'tulip-center')).toBe(true);
		expect(closed.some((pocket) => pocket.id === 'tulip-center')).toBe(false);

		const tulipTarget = open.find((pocket) => pocket.id === 'tulip-center');
		expect(tulipTarget).toBeDefined();
		if (!tulipTarget) return;

		// 画面の払い出しとサーバーの払い出しが同じ +3 になる。
		expect(payoutFor(tulipTarget, null)).toBe(3);
		expect(payoutFor(tulipTarget, 'pocket-mid-1')).toBe(3); // 当たり穴でも基礎額のまま
		expect(payoutForPocket('tulip-center', false)).toBe(3);
		expect(payoutForPocket('tulip-center', true)).toBe(3);

		// 玉の中心が口に入れば捕捉、口の外なら捕捉しない。
		expect(captureAt({ x: 960, y: 700 }, open)?.id).toBe('tulip-center');
		expect(captureAt({ x: 960, y: 700 }, closed)).toBeNull();
		expect(captureAt({ x: 960 + TULIP.radius + BALL, y: 700 }, open)).toBeNull();
	});

	test('ヘッドレスの盤面でも 8 秒周期で開閉する（タイマーは物理の刻みで進む）', async () => {
		const physics = await createHeadlessBoard(BOARD, { tulip: 'cycle' });
		expect(physics.tulip().phase).toBe('closed');
		expect(physics.tulip().open).toBe(false);

		advance(physics, 4.4);
		expect(physics.tulip().phase).toBe('closed');

		advance(physics, 0.2); // 4.6 秒（予告）
		expect(physics.tulip().phase).toBe('warning');

		advance(physics, 1.2); // 5.8 秒（開ききってから）
		expect(physics.tulip().phase).toBe('open');
		expect(physics.tulip().open).toBe(true);

		advance(physics, 2.5); // 8.1 秒（次の周期）
		expect(physics.tulip().phase).toBe('closed');
		expect(physics.tulip().open).toBe(false);

		physics.destroy();
	});

	test('開いている間は玉が口に入り、閉じると入らない', async () => {
		const open = await createHeadlessBoard(BOARD, { tulip: 'open' });
		const closed = await createHeadlessBoard(BOARD, { tulip: 'closed' });

		expect(open.pocketAt(TULIP.center)?.id).toBe('tulip-center');
		expect(closed.pocketAt(TULIP.center)).toBeNull();

		// 実際に落としても同じ（開: 口で捕捉、閉: 屋根に当たって外へ転がる）。
		for (const [physics, expectTulip] of [
			[open, true],
			[closed, false]
		] as const) {
			const handle = physics.dropBall({ x: 960, y: 600 });
			let hit: string | null = null;
			for (let step = 0; step < 480; step++) {
				physics.step();
				const pocket = physics.pocketAt(physics.position(handle));
				if (pocket) {
					hit = pocket.id;
					break;
				}
			}
			if (expectTulip) expect(hit).toBe('tulip-center');
			else expect(hit).not.toBe('tulip-center');
			physics.remove(handle);
		}

		open.destroy();
		closed.destroy();
	});
});

describe('閉じる瞬間に玉を挟まない（#17）', () => {
	test('閉じ始めに羽根の上に玉がいると 0.3 秒遅らせ、玉は消えない', async () => {
		const physics = await createHeadlessBoard(BOARD, { tulip: 'cycle' });

		// 閉じる直前（羽根は全開）まで進める。
		advance(physics, 7.86);
		expect(physics.tulip().open).toBe(true);

		// 閉じる場所（口の半径 + 玉の半径の内側）に玉を置く。
		const handle = physics.dropBall({ x: 960 + TULIP.radius + BALL - 8, y: 700 });

		let longestHold = 0;
		let delayed = false;
		for (let step = 0; step < Math.round(0.6 / DT); step++) {
			physics.step();
			const state = physics.tulip();
			if (state.hold > 0) {
				delayed = true;
				longestHold = Math.max(longestHold, state.hold);
				// 遅延している間は羽根を全開のままにする（挟まない）。
				expect(state.openness).toBe(1);
			}
			if (state.openness < 1) break;
		}

		expect(delayed).toBe(true);
		expect(longestHold).toBeGreaterThan(TULIP_CLOSE_DELAY_SECONDS - DT * 2);
		expect(longestHold).toBeLessThanOrEqual(TULIP_CLOSE_DELAY_SECONDS);

		// 玉は消えていない（物理に残っている）。
		const point = physics.position(handle);
		expect(Number.isFinite(point.x)).toBe(true);
		expect(Number.isFinite(point.y)).toBe(true);

		physics.remove(handle);
		physics.destroy();
	});
});
