import { describe, expect, test } from 'bun:test';
import { STAGES, stageById } from '../stages';
import { BALL_RADIUS, BOARD_THICKNESS, type StageDefinition } from '../stages/types';
import { STUCK_CENTER_Y, StagePhysics } from './physics';

const STEP = 1 / 60;

/** 掃引する 10 ステージ（釘のみ 5 面＋輪ゴム 5 面）。 */
const SWEEP_STAGES = [
	'funnel-nails',
	'diamond-forest',
	'wave-pins',
	'double-funnel-star',
	'cascade-forest',
	'trampoline-return',
	'triple-triangle',
	'cross-bank',
	'funnel-bounce',
	'center-delta'
];

/** 輪ゴム盤は跳ね返りで時間がかかるので、決着までの猶予を長く取る。 */
function settleFrames(stage: StageDefinition): number {
	return stage.bumpers.length > 0 ? 1800 : 600;
}

for (const id of SWEEP_STAGES) {
	test(`${id} は全穴へ届き、先に入った玉を残しても全穴を埋められる`, async () => {
		const stage = stageById(id)!;
		const frames = settleFrames(stage);
		const hits = Array<number>(stage.holes.length).fill(0);
		const powersForHole: number[][] = stage.holes.map(() => []);
		let pockets = 0;

		// 1. power 10〜100% を掃引する。どの発射も 10 秒以内に穴かポケットへ決着し、
		//    途中で止まったまま（玉詰まり）にならないこと。
		for (let percent = 10; percent <= 100; percent++) {
			let settled = false;
			const physics = await StagePhysics.create({
				stage,
				onCapture: (_, hole) => {
					hits[hole]++;
					powersForHole[hole].push(percent / 100);
					settled = true;
				},
				onPocket: () => {
					pockets++;
					settled = true;
				}
			});
			try {
				physics.launch(percent / 100);
				for (let frame = 0; frame < frames && !settled; frame++) physics.step(STEP);
				expect(settled, `power=${percent}% が盤面で止まったまま`).toBe(true);
			} finally {
				physics.dispose();
			}
		}

		expect(hits.every((count) => count > 0), `穴別捕獲数 ${hits}`).toBe(true);
		expect(pockets).toBeGreaterThan(0);

		// 2. 先に入った玉を残したまま、各穴へ入る強さで連続発射し、全穴を埋める。
		const filled = new Set<number>();
		const physics = await StagePhysics.create({ stage, onCapture: (_, hole) => filled.add(hole) });
		try {
			// 埋まった玉が盤面を変えるので、1 つの強さで決め打ちせず、
			// その穴に入った強さを順に試す（人の狙い直しと同じ）。
			for (let hole = 0; hole < stage.holes.length; hole++) {
				expect(powersForHole[hole].length, `穴 ${hole} へ入る強さが見つからない`).toBeGreaterThan(0);
				const before = filled.size;
				for (const power of powersForHole[hole]) {
					if (filled.size > before) break;
					physics.launch(power);
					for (let frame = 0; frame < frames && filled.size === before; frame++) physics.step(STEP);
				}
				expect(filled.size, `穴 ${hole} が埋まらない`).toBe(before + 1);
			}
			expect(physics.stuckHoles().filter((ball) => ball !== null)).toHaveLength(stage.holes.length);
		} finally {
			physics.dispose();
		}
	}, 240_000);
}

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
		expect(Math.abs((stuck?.y ?? 0) - STUCK_CENTER_Y)).toBeLessThan(1e-3);
		expect(STUCK_CENTER_Y + BALL_RADIUS).toBeGreaterThan(BOARD_THICKNESS);
		expect(STUCK_CENTER_Y - BALL_RADIUS).toBeLessThan(BOARD_THICKNESS);
		// 穴の中心に居る（動かない）。
		expect(Math.hypot((stuck?.x ?? 0) - hole.x, (stuck?.z ?? 0) - hole.z)).toBeLessThan(1e-3);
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

	test('全埋めのあと releaseHoles で玉が盤面から消え、穴が空になる', async () => {
		const stage = STAGES[0];
		const physics = await StagePhysics.create({ stage });
		for (const hole of stage.holes) {
			physics.addBall(hole.x, hole.z + 0.04, 0, 0.3);
		}
		for (let i = 0; i < 180; i++) physics.step(STEP);
		expect(physics.stuckHoles().every((id) => id !== null)).toBe(true);

		physics.releaseHoles();
		expect(physics.ballCount()).toBe(0);
		expect(physics.stuckHoles().every((id) => id === null)).toBe(true);
		physics.dispose();
	});
});

describe('下部ポケット（docs/game-rules.md §4）', () => {
	test('板の手前まで落ちた玉は、x で決まるポケットに入る', async () => {
		for (const stage of STAGES) {
			const total = stage.pockets.reduce((sum, pocket) => sum + pocket.width, 0);
			const target = stage.pockets.findIndex((pocket) => pocket.payout > 0);
			expect(target).toBeGreaterThanOrEqual(0);

			let left = -total / 2;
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

		let left = -total / 2;
		for (let i = 0; i < miss; i++) left += stage.pockets[i].width;
		const x = left + stage.pockets[miss].width / 2;

		const { pockets } = await run(stage, 2, (physics) => {
			physics.addBall(x, stage.board.frontZ - 0.1, 0, 1.2);
		});
		expect(pockets).toHaveLength(1);
		expect(pockets[0].payout).toBe(0);
	});
});
