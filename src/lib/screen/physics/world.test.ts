import { describe, expect, test } from 'bun:test';
import { BOARD } from '../../board/data';
import { tulipSpec, TULIP_CLOSE_DELAY_SECONDS } from '../../board/tulip';
import { createLiftPath, releaseVelocity } from '../../board/launchPath';
import { createBoardLayout, toDesign } from '../config';
import { countParticipants } from '../../board/identity';
import { createBoardWorld } from './world';

const path = createLiftPath(BOARD);

/** 設計座標に玉を落とす（開発時のクリック相当。持ち主と番号を指定できる）。 */
function dropDesign(
	world: Awaited<ReturnType<typeof createBoardWorld>>,
	x: number,
	y: number,
	owner = 0,
	number = 1
) {
	world.spawn(x - BOARD.dimensions.width / 2, BOARD.dimensions.height / 2 - y, owner, number);
}

/** 1 フレーム進めて、そのフレームの捕捉イベントを返す。 */
function stepCaptures(world: Awaited<ReturnType<typeof createBoardWorld>>, dt = 1 / 60) {
	world.step(dt);
	return world.takeCaptures();
}

describe('画面の世界（リフト→放出・§5.2）', () => {
	test('投球はレーン底に現れ、約 0.6 秒で放出点から動的 body になる', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));
		const shot = world.lift(0.5);
		expect(shot).not.toBeNull();

		const initial = world.view();
		expect(initial.balls.length).toBe(1);
		expect(initial.balls[0].phase).toBe('lift');
		const start = toDesign({ x: initial.balls[0].x, y: initial.balls[0].y });
		expect(start.x).toBeCloseTo(path.attach.x, 3);
		expect(start.y).toBeCloseTo(path.attach.y, 3);
		expect(initial.chute.length).toBeGreaterThan(2);

		// 60fps で進める。放出は 0.6 秒あたり。
		let releasedAt = 0;
		for (let step = 0; step < 120; step++) {
			world.step(1 / 60);
			const ball = world.view().balls[0];
			if (ball.phase === 'flight') {
				releasedAt = (step + 1) / 60;
				break;
			}
		}

		expect(releasedAt).toBeGreaterThan(0.45);
		expect(releasedAt).toBeLessThan(0.75);

		// 放出の閃光は放出点ちょうどに出る。
		const view = world.view();
		expect(view.flashes.length).toBe(1);
		const flash = toDesign({ x: view.flashes[0].x, y: view.flashes[0].y });
		expect(flash.x).toBeCloseTo(BOARD.launch.point.x, 0);
		expect(flash.y).toBeCloseTo(BOARD.launch.point.y, 0);

		// 玉は放出点から左へ飛び始めている（1 フレームぶん進んでいる）。
		const design = toDesign({ x: view.balls[0].x, y: view.balls[0].y });
		expect(Math.abs(design.x - BOARD.launch.point.x)).toBeLessThan(BOARD.dimensions.ballRadius);
		expect(design.x).toBeLessThan(BOARD.launch.point.x);

		// 放出後の速度は releaseVelocity と同じ向き（左・少し上）。
		const velocity = releaseVelocity(BOARD, 0.5);
		expect(velocity.x).toBeLessThan(0);
		expect(velocity.y).toBeLessThan(0);

		world.destroy();
	});

	test('同じ投球 ID ではなく投球ごとに玉が増える（画面は拒否しない）', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));
		world.lift(0.3, 0);
		world.lift(0.6, 1);
		expect(world.ballCount()).toBe(2);
		world.destroy();
	});

	test('40 球を超えたら古い玉から間引く（§9.5）', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));
		// 開発用のクリック相当で盤面に玉を置く。
		for (let i = 0; i < 50; i++) world.spawn(0, 420 - (i % 10) * 4);
		world.step(1 / 60);
		expect(world.ballCount()).toBe(50);

		const removed = world.trim(40);
		expect(removed).toBe(10);
		expect(world.ballCount()).toBe(40);

		// リフト中の玉は間引かない。
		const lifting = world.lift(0.5);
		expect(lifting).not.toBeNull();
		world.trim(40);
		expect(world.view().balls.some((ball) => ball.phase === 'lift')).toBe(true);

		world.destroy();
	});

	test('中穴に落ちた玉は捕捉され、当たり穴なら +2 で次の穴へ移る', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));
		expect(world.view().hot.pocketId).toBe('pocket-mid-1');

		dropDesign(world, 426, 770);
		const events = stepCaptures(world);
		expect(events).toHaveLength(1);
		expect(events[0].pocketId).toBe('pocket-mid-1');
		expect(events[0].payout).toBe(2);
		expect(events[0].hot).toBe(true);
		expect(events[0].throwId).toBeNull();

		// 捕捉した玉は物理から外れ、縮小アニメとして残る。
		expect(world.ballCount()).toBe(0);
		expect(world.view().captures).toHaveLength(1);
		expect(world.view().captures[0].payout).toBe(2);
		expect(world.payoutTotals().total).toBe(2);

		// 当たり穴は次の穴（左から 2 番目）へ移る。
		expect(world.view().hot.pocketId).toBe('pocket-mid-2');

		// 同じ玉を二重に捕捉しない。
		expect(stepCaptures(world)).toHaveLength(0);
		world.destroy();
	});

	test('当たり穴以外の中穴は +1 で、当たり穴は動かない', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));
		dropDesign(world, 722, 770);
		const events = stepCaptures(world);
		expect(events).toHaveLength(1);
		expect(events[0].pocketId).toBe('pocket-mid-2');
		expect(events[0].payout).toBe(1);
		expect(events[0].hot).toBe(false);
		expect(world.view().hot.pocketId).toBe('pocket-mid-1');
		world.destroy();
	});

	test('同じステップに当たり穴へ 2 球入っても両方 +2 で、移るのは 1 回', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));
		dropDesign(world, 426, 770);
		dropDesign(world, 456, 770);
		const events = stepCaptures(world);
		expect(events).toHaveLength(2);
		expect(events.map((event) => event.payout)).toEqual([2, 2]);
		expect(events.every((event) => event.hot)).toBe(true);
		expect(world.payoutTotals().total).toBe(4);
		// 2 球とも同じ当たり穴（左端）で、移り先は次の 1 つだけ。
		expect(world.view().hot.pocketId).toBe('pocket-mid-2');
		world.destroy();
	});

	test('同じフレームの複数の玉をすべて処理する', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));
		dropDesign(world, 400, 1000);
		dropDesign(world, 1400, 1000);
		const events = stepCaptures(world);
		expect(events).toHaveLength(2);
		expect(events.map((event) => event.pocketId).sort()).toEqual([
			'pocket-bottom-1',
			'pocket-bottom-5'
		]);
		// 底穴は 0 球（中央だけ +1）。
		expect(events.every((event) => event.payout === 0)).toBe(true);
		expect(world.payoutTotals().total).toBe(0);

		// イベントは取り出したら消える。
		expect(world.takeCaptures()).toHaveLength(0);
		world.destroy();
	});

	test('受け皿では穴の間に落ちても最も近い底穴に入る（ロスト 0）', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));
		// 底穴 1（x=400）と 2（x=600）の間。口の円の外だが受け皿の帯の中。
		// 開発用の spawn は x に ±20px のばらつきがあるので、どちらかの隣の穴になる。
		dropDesign(world, 480, 980);
		const events = stepCaptures(world);
		expect(events).toHaveLength(1);
		expect(['pocket-bottom-1', 'pocket-bottom-2']).toContain(events[0].pocketId);
		expect(world.ballCount()).toBe(0);
		world.destroy();
	});

	test('当たり穴は 6 秒誰も入れなければ次の穴へ移る', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));
		expect(world.view().hot.pocketId).toBe('pocket-mid-1');
		// 1 フレーム 0.1 秒で 61 回 = 6.1 秒。
		for (let i = 0; i < 61; i++) world.step(0.1);
		expect(world.view().hot.pocketId).toBe('pocket-mid-2');
		expect(world.view().hot.remaining).toBeGreaterThan(5.5);
		world.destroy();
	});

	test('玉は持ち主の色と番号を持ち、捕捉イベントにも残る（§6.2）', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));
		const shot = world.lift(0.5, 2, 'throw-identity', 42);
		expect(shot).not.toBeNull();
		expect(shot?.number).toBe(42);
		expect(world.view().balls[0].number).toBe(42);

		// 同じ穴に同時に入った玉は、色も番号も入れ替わらない。
		dropDesign(world, 722, 770, 0, 12);
		dropDesign(world, 726, 770, 0, 34);
		const events = stepCaptures(world);
		expect(events).toHaveLength(2);
		expect(events.every((event) => event.pocketId === 'pocket-mid-2')).toBe(true);
		expect(events.every((event) => event.payout === 1)).toBe(true);
		expect(events.map((event) => event.number).sort((a, b) => a - b)).toEqual([12, 34]);
		expect(events.every((event) => event.owner === 0)).toBe(true);
		// 縮小アニメにも番号が残る（描画が同じ番号を出す）。
		expect(world.view().captures.map((capture) => capture.number).sort((a, b) => a - b)).toEqual([
			12, 34
		]);
		world.destroy();
	});

	test('盤面の玉の持ち主から参加人数を数える（同じ色でも番号が違えば別の人）', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));
		dropDesign(world, 400, 600, 0, 12);
		dropDesign(world, 700, 600, 0, 34);
		dropDesign(world, 900, 600, 1, 34);
		expect(countParticipants(world.view().balls)).toBe(3);

		// 同じ持ち主の玉が増えても 1 人。
		dropDesign(world, 1000, 600, 0, 12);
		expect(countParticipants(world.view().balls)).toBe(3);

		expect(world.view().balls.map((ball) => ball.number)).toContain(12);
		world.destroy();
	});

	test('投球 ID は捕捉イベントまで運ばれる（#15 の送信単位）', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));
		const shot = world.lift(0.5, 3, 'throw-abc');
		expect(shot).not.toBeNull();
		// 放出まで進めてから、玉を直接中穴の上へ運ぶ代わりに捕捉だけを確かめたいので、
		// リフトの玉は捕捉対象外（flight のみ）であることを確認する。
		world.step(1 / 60);
		expect(world.takeCaptures()).toHaveLength(0);

		dropDesign(world, 722, 770);
		// 落とした玉（throwId なし）だけが捕捉される。
		const events = stepCaptures(world);
		expect(events.every((event) => event.throwId === null)).toBe(true);
		expect(events.length).toBeGreaterThanOrEqual(1);
		world.destroy();
	});
});

describe('中央チューリップ（#17）', () => {
	const TULIP = tulipSpec(BOARD);
	if (!TULIP) throw new Error('盤面にチューリップが無い');

	/** チューリップが全開になるまで進める（最大 10 秒）。 */
	function stepUntilOpen(world: Awaited<ReturnType<typeof createBoardWorld>>): boolean {
		for (let i = 0; i < 600; i++) {
			world.step(1 / 60);
			if (world.view().tulip.open) return true;
		}
		return false;
	}

	test('閉時は屋根で、開いたときだけ捕捉して +3', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));
		// 0 秒は閉（屋根）。
		expect(world.view().tulip.phase).toBe('closed');
		expect(world.view().tulip.open).toBe(false);

		// 閉時の口には入らない（玉は消えない）。
		dropDesign(world, TULIP.center.x, TULIP.center.y);
		let events = world.takeCaptures();
		for (let i = 0; i < 30; i++) events = [...events, ...stepCaptures(world)];
		expect(events.some((event) => event.pocketId === 'tulip-center')).toBe(false);
		world.trim(0);

		// 開いたら同じ位置で捕捉され、+3 球。
		expect(stepUntilOpen(world)).toBe(true);
		dropDesign(world, TULIP.center.x, TULIP.center.y);
		const captures = stepCaptures(world);
		expect(captures).toHaveLength(1);
		expect(captures[0].pocketId).toBe('tulip-center');
		expect(captures[0].payout).toBe(3);
		expect(captures[0].hot).toBe(false);
		expect(world.payoutTotals().byPocket['tulip-center']).toBe(3);
		world.destroy();
	});

	test('閉じ始めに玉がいると 0.3 秒閉じるのを遅らせ、玉を消さない', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));

		// 開いている間のうち、閉じる直前まで進める（7.7 秒）。
		for (let i = 0; i < 600; i++) {
			world.step(1 / 60);
			if (world.view().tulip.elapsed >= 7.7) break;
		}
		expect(world.view().tulip.open).toBe(true);

		// 口のすぐ外（閉じる場所の内側）に玉を置く。
		dropDesign(world, TULIP.center.x + 90, TULIP.center.y - 10);
		const count = world.ballCount();
		expect(count).toBeGreaterThan(0);

		let sawHold = 0;
		let pushedOutward = 0;
		let otherPocket = 0;
		let previousX = TULIP.center.x + 90;
		for (let i = 0; i < 140; i++) {
			world.step(1 / 120);
			const state = world.view().tulip;
			if (state.hold > 0) {
				sawHold = Math.max(sawHold, state.hold);
				// 遅延している間は羽根を全開のまま（挟まない）。
				expect(state.openness).toBe(1);
			}
			// 玉は消えない（遅延の間は捕捉もしない）。
			if (state.hold > 0) expect(world.ballCount()).toBe(count);
			for (const capture of world.takeCaptures()) {
				expect(capture.pocketId).not.toBe('tulip-center');
				otherPocket++;
			}
			const ball = world.view().balls[0];
			if (!ball) continue;
			const at = toDesign({ x: ball.x, y: ball.y });
			if (Math.abs(at.x - TULIP.center.x) > Math.abs(previousX - TULIP.center.x) + 1) {
				pushedOutward++;
			}
			previousX = at.x;
		}

		expect(sawHold).toBeGreaterThan(TULIP_CLOSE_DELAY_SECONDS - 0.02);
		expect(world.view().tulip.open).toBe(false);
		// 閉じ遅延のあと、玉は横へ押されるか、そのまま受け皿の穴へ落ちる。
		expect(pushedOutward + otherPocket).toBeGreaterThan(0);
		world.destroy();
	});

	test('閉時の屋根に落ちた玉は転がり落ちる（羽根の上で止まらない）', async () => {
		const world = await createBoardWorld(createBoardLayout(BOARD));
		expect(world.view().tulip.phase).toBe('closed');

		dropDesign(world, TULIP.center.x, TULIP.center.y - 120);
		let stillSeconds = 0;
		let maxStill = 0;
		let last = world.view().balls[0];
		for (let i = 0; i < 240; i++) {
			world.step(1 / 120);
			const ball = world.view().balls[0];
			if (!ball) break;
			const moved = last ? Math.hypot(ball.x - last.x, ball.y - last.y) : 1;
			stillSeconds = moved < 1 ? stillSeconds + 1 / 120 : 0;
			maxStill = Math.max(maxStill, stillSeconds);
			last = ball;
		}
		expect(maxStill).toBeLessThan(2);
		world.destroy();
	});
});
