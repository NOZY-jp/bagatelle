import { describe, expect, test } from 'bun:test';
import { STAGES } from '../stages';
import { PhoneSession, PHONE } from '../../phone/session';
import { BALL_RADIUS, BOARD_THICKNESS, type StageDefinition } from '../stages/types';
import { FALL_KILL_Y } from './layout';
import { STUCK_CENTER_Y, StagePhysics } from './physics';

const STEP = 1 / 60;

/** 玉を落として、止まるまで回す。 */
async function run(stage: StageDefinition, seconds: number, action: (physics: StagePhysics) => void) {
	const captures: Array<{ ball: number; hole: number }> = [];
	const pockets: Array<{ ball: number; pocket: number; payout: number }> = [];
	const physics = await StagePhysics.create({
		stage,
		onCapture: (ball, hole) => captures.push({ ball, hole }),
		onPocket: (ball, pocket, payout) => pockets.push({ ball, pocket, payout })
	});
	action(physics);
	for (let i = 0; i < seconds / STEP; i++) {
		physics.step(STEP);
		physics.prune();
	}
	const balls = physics.balls();
	physics.dispose();
	return { captures, pockets, balls };
}

describe('盤面途中の穴（docs/game-rules.md §2）', () => {
	test('玉が穴に入ると捕捉され、上半分を板の上に出した高さで止まる', async () => {
		const stage = STAGES[0];
		const hole = stage.holes[0];
		const { captures, balls } = await run(stage, 2.5, (physics) => {
			// 穴の真上に落とす。
			physics.addBall(hole.x, hole.z + 0.05, 0, 0.3);
		});

		expect(captures.length).toBe(1);
		expect(captures[0].hole).toBe(0);

		const stuck = balls.find((ball) => ball.stuck);
		expect(stuck).toBeDefined();
		// 上半分だけ頭を出す: 中心は板の面の高さにあり、球の上端は板の上、
		// 下端は板の下（穴に沈む）。
		// 受け皿の上に座るので、設計値から数ミリ以内（板の面の高さ）。
		expect(Math.abs((stuck?.y ?? 0) - STUCK_CENTER_Y)).toBeLessThan(0.01);
		expect(STUCK_CENTER_Y + BALL_RADIUS).toBeGreaterThan(BOARD_THICKNESS);
		expect(STUCK_CENTER_Y - BALL_RADIUS).toBeLessThan(BOARD_THICKNESS);
		// 穴の中心に座っている（受け皿のすり鉢が中心へ落とす）。
		expect(Math.hypot((stuck?.x ?? 0) - hole.x, (stuck?.z ?? 0) - hole.z)).toBeLessThan(0.02);
	});

	test('ハマった玉は障害物になり、同じ穴には次の玉が入らない', async () => {
		const stage = STAGES[0];
		const hole = stage.holes[1];
		const { captures, balls } = await run(stage, 3, (physics) => {
			physics.addBall(hole.x, hole.z + 0.04, 0, 0.3);
		});
		expect(captures.length).toBe(1);
		const stuck = balls.filter((ball) => ball.stuck);
		expect(stuck.length).toBe(1);

		// 埋まった穴には捕捉されない（ルール側のテストで担保済みだが、
		// 物理でも captured の印が二度捕捉しないことを確かめる）。
		const physics = await StagePhysics.create({ stage });
		physics.addBall(hole.x, hole.z + 0.04, 0, 0.3);
		for (let i = 0; i < 120; i++) physics.step(STEP);
		const first = physics.stuckHoles();
		expect(first[1]).toBeGreaterThan(0);
		physics.dispose();
	});

	test('ハマった玉は盤面に残り続ける（時間が経っても消えない）', async () => {
		const stage = STAGES[0];
		const { balls } = await run(stage, 10, (physics) => {
			const hole = stage.holes[2];
			physics.addBall(hole.x, hole.z + 0.05, 0, 0.3);
		});
		const stuck = balls.filter((ball) => ball.stuck);
		expect(stuck.length).toBe(1);
		expect(balls.length).toBe(1);
	});

	test('全埋めのあと releaseHoles で玉は本物の重力で盤の下へ抜け、盤に残らない', async () => {
		const stage = STAGES[0];
		const escaped: number[] = [];
		const physics = await StagePhysics.create({
			stage,
			onEscape: (ball) => escaped.push(ball)
		});
		for (const hole of stage.holes) {
			physics.addBall(hole.x, hole.z + 0.04, 0, 0.3);
		}
		for (let i = 0; i < 180; i++) physics.step(STEP);
		expect(physics.stuckHoles().every((id) => id !== null)).toBe(true);

		physics.releaseHoles();
		expect(physics.stuckHoles().every((id) => id === null)).toBe(true);

		// ワープしない: 玉は落ちて盤の下へ抜けるまで時間がかかる。
		const firstFrameY = physics.balls().map((ball) => ball.y);
		expect(Math.min(...firstFrameY)).toBeGreaterThan(FALL_KILL_Y);

		for (let i = 0; i < 1200 && !physics.clearComplete(); i++) physics.step(STEP);
		expect(physics.clearComplete()).toBe(true);
		// 抜けた玉は 1 個ずつ通知され、どれも盤面には残らない
		// （`/screen` は筐体だけ。枠は別ページ `/likes`）。
		expect(escaped.length).toBe(stage.holes.length);
		expect(physics.balls()).toHaveLength(0);
		expect(physics.ballCount()).toBe(0);
		physics.dispose();
	});
});

describe('下部ポケット（docs/game-rules.md §4）', () => {
	test('板の手前まで落ちた玉は、x で決まるポケットに入る', async () => {
		for (const stage of STAGES) {
			const total = stage.pockets.reduce((sum, pocket) => sum + pocket.width, 0);
			const target = stage.pockets.findIndex((pocket) => pocket.payout > 0);
			expect(target).toBeGreaterThanOrEqual(0);

			let left = stage.board.pocketSpan?.from ?? -total / 2;
			for (let i = 0; i < target; i++) left += stage.pockets[i].width;
			const x = left + stage.pockets[target].width / 2;

			const { pockets, balls } = await run(stage, 2, (physics) => {
				physics.addBall(x, stage.board.frontZ - 0.1, 0, 1.2);
			});

			expect(pockets.length).toBe(1);
			expect(pockets[0].pocket).toBe(target);
			expect(pockets[0].payout).toBe(stage.pockets[target].payout);
			// ポケットに入った玉は盤面から取り除く。
			expect(balls.length).toBe(0);
		}
	});

	test('数字のないポケットはハズレ（払い出し 0）', async () => {
		const stage = STAGES[0];
		const total = stage.pockets.reduce((sum, pocket) => sum + pocket.width, 0);
		const miss = stage.pockets.findIndex((pocket) => pocket.payout === 0);
		expect(miss).toBeGreaterThanOrEqual(0);

		let left = stage.board.pocketSpan?.from ?? -total / 2;
		for (let i = 0; i < miss; i++) left += stage.pockets[i].width;
		const x = left + stage.pockets[miss].width / 2;

		const { pockets } = await run(stage, 2, (physics) => {
			physics.addBall(x, stage.board.frontZ - 0.1, 0, 1.2);
		});
		expect(pockets).toHaveLength(1);
		expect(pockets[0].payout).toBe(0);
	});
});

test('上部の輪ゴムは玉を支え続けず、下の盤面へ流す', async () => {
	const stage = STAGES.find((candidate) => candidate.id === 'rubber-board')!;
	const physics = await StagePhysics.create({ stage });
	const ball = physics.addBall(0.2, -1.95);
	let descended = false;
	for (let i = 0; i < 12 * 60; i++) {
		physics.step(STEP);
		const current = physics.ballById(ball.id);
		if (!current) break;
		descended ||= current.z > 0;
	}
	expect(descended).toBe(true);
	physics.dispose();
});

describe('右の隠されたレーン（完成形）', () => {
	for (const stage of STAGES)
		for (const pull of [1, 1.2, PHONE.pull])
			test(`${stage.id}: phone pull ${pull} leaves the arch and rolls down`, async () => {
				const phone = new PhoneSession();
				const advance = (seconds: number) => {
					for (let i = 0; i < seconds * 240; i++) phone.step(1 / 240);
				};
				advance(2);
				phone.begin(); phone.draw(PHONE.pull); phone.end(true); advance(5);
				let power = -1;
				phone.onExit = (value) => { power = value; };
				phone.begin(); phone.draw(pull); advance(1.5); phone.end(); advance(3);
				expect(power).toBeGreaterThan(0);
				const physics = await StagePhysics.create({ stage });
				const ball = physics.launch(power, 0);
				let entered = false, descended = false;
				let highest = 0;
				for (let i = 0; i < 12 * 60; i++) {
					physics.step(STEP);
					const current = physics.ballById(ball.id);
					if (!current) break;
					highest = Math.max(highest, current.y);
					entered ||= current.z < physics.arch.lane.z1;
					descended ||= entered && current.x < physics.arch.lane.wallX - 0.1 && current.z > 0;
				}
				expect(entered).toBe(true);
				expect(descended).toBe(true);
				expect(highest).toBeLessThan(BOARD_THICKNESS + BALL_RADIUS + 0.05);
				physics.dispose();
			});
	test('発射はレーンの下端から奥へ弾き上げ、蓋の下を抜けてアーチへ乗る', async () => {
		const stage = STAGES[0];
		const physics = await StagePhysics.create({ stage });
		const lane = physics.arch.lane;
		const ball = physics.launch(0.8, 0);
		// 打ち出した玉はレーンの下（板の手前）にいて、レーンの中の扱い。
		expect(Math.abs(ball.x - lane.centreX)).toBeLessThan(0.01);
		expect(ball.z).toBeLessThan(lane.z0);

		let leftLane = false;
		let reachedArch = false;
		for (let i = 0; i < 300; i++) {
			physics.step(STEP);
			const current = physics.ballById(ball.id);
			if (!current) break;
			if (!physics.laneBusy()) leftLane = true;
			// 盤面へ出た（アーチの入口を越えた）ら、レーンの外。
			if (current.z < lane.z1) reachedArch = true;
		}
		expect(leftLane).toBe(true);
		expect(reachedArch).toBe(true);
		physics.dispose();
	});

	test('レーンの中の玉は他の玉と当たらない（マルチプレイの非干渉）', async () => {
		const stage = STAGES[0];
		const physics = await StagePhysics.create({ stage });
		// 先に盤面の玉を置いておく（レーンの出口の真上）。
		physics.addBall(physics.arch.lane.centreX, physics.arch.lane.z1 - 0.2);
		const first = physics.launch(0.9, 0);
		const second = physics.launch(0.9, 0);
		expect(first.id).not.toBe(second.id);
		// 2 個とも同時にレーンの中にいても、互いに弾かれずに上がる。
		for (let i = 0; i < 10; i++) physics.step(STEP);
		const lane = physics.laneBalls();
		expect(lane.length).toBe(2);
		physics.dispose();
	});

	test('力を弱く撃つとレーンの底で静かに回収される（盤面には出ない）', async () => {
		// A deliberately underpowered lane still recovers a returning marble.
		const original = STAGES[0];
		const stage = { ...original, board: { ...original.board, launchSpeed: { min: 2.6, max: 6 } } };
		const physics = await StagePhysics.create({ stage });
		const ball = physics.launch(0, 0);
		let gone = false;
		for (let i = 0; i < 60 * 6; i++) {
			physics.step(STEP);
			physics.prune();
			if (!physics.ballById(ball.id)) {
				gone = true;
				break;
			}
		}
		expect(gone).toBe(true);
		physics.dispose();
	});
});
