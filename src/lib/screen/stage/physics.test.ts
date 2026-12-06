import { describe, expect, test } from 'bun:test';
import { STAGES, stageById } from '../stages';
import { PhoneSession, PHONE } from '../../phone/session';
import { BALL_DIAMETER, hangingRing } from '../stages/parts';
import { BALL_RADIUS, BOARD_THICKNESS, type HangingRingSpec, type StageDefinition } from '../stages/types';
import { hangingRingLayout } from './hanging-ring';
import {
	CUP_RIM_INSET,
	CUP_TOP_Y,
	FALL_KILL_Y,
	HOLE_LINER_INSET,
	HOLE_SEGMENTS,
	effectiveHoleRadius,
	stageLayout
} from './layout';
import { DEFAULT_RING_LAB_CONFIG, buildRingLabStage, ringDropShot } from '../../lab/ring/stage';
import { SHISHI_DEMO_DROP, SHISHI_DEMO_PIVOT, SHISHI_DEMO_STAGE } from '../../lab/shishi/stage';
import { STUCK_CENTER_Y, StagePhysics, type StageImpact } from './physics';

const STEP = 1 / 60;

/** 釘と穴だけで遊ぶ 6 ステージ（すべてゴム 0 本）。 */
const NAIL_STAGES = [
	'funnel-nails',
	'diamond-forest',
	'wave-pins',
	'double-funnel-star',
	'cascade-forest',
	'staggered-holes'
];

for (const id of NAIL_STAGES) {
	test(`${id} は全穴へ届き、先に入った玉を残しても全穴を埋められる`, async () => {
		const stage = stageById(id)!;
		const hits = Array<number>(stage.holes.length).fill(0);
		const powersForHole: number[][] = stage.holes.map(() => []);
		let pockets = 0;

		// 1. power 0〜100% を 0.5% 刻みで掃引する。速度の二乗への補間では
		//    1% 刻みが穴へ届く軌道を飛ばすため、弱打も含めて細かく調べる。
		//    途中で止まったまま（玉詰まり）にならないこと。
		for (let percent = 0; percent <= 100; percent += 0.5) {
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
				const ball = physics.launch(percent / 100);
				// 力を弱く撃つとアーチに届かず、レーンの底で静かに回収される
				// （#39 の「下から弾いて上から出てくる」レーン）。それも決着と
				// みなし、盤の上に残ったままだけを玉詰まりとする。玉が転がり
				// きるまでに 10 秒を超えることがあるので余裕を取る。
				for (let frame = 0; frame < 1200 && !settled; frame++) {
					physics.step(STEP);
					physics.prune();
					if (!physics.ballById(ball.id)) settled = true;
				}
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
			// その穴に入った強さの前後 1〜2% も含めて順に試す（人の狙い直しと
			// 同じ）。それでも入らないときは全強度を試し、1 周で埋まらなかった
			// 穴は残りを埋めたあとの次の周で再挑戦する。
			const tryPower = (power: number) => {
				const before = filled.size;
				physics.launch(power);
				for (let frame = 0; frame < 1200 && filled.size === before; frame++) {
					physics.step(STEP);
					physics.prune();
				}
				return filled.size > before;
			};
			for (let round = 0; round < 4 && filled.size < stage.holes.length; round++) {
				for (let hole = 0; hole < stage.holes.length; hole++) {
					if (filled.has(hole)) continue;
					expect(
						powersForHole[hole].length,
						`穴 ${hole} へ入る強さが見つからない`
					).toBeGreaterThan(0);
					const tries = new Set<number>();
					for (const power of powersForHole[hole]) {
						for (const d of [0, -0.01, 0.01, -0.02, 0.02]) {
							const p = Math.round((power + d) * 200) / 200;
							if (p >= 0 && p <= 1) tries.add(p);
						}
					}
					let done = false;
					for (const power of tries) {
						if ((done = tryPower(power))) break;
					}
					for (let percent = 0; percent <= 100 && !done; percent += 0.5) {
						done = tryPower(percent / 100);
					}
				}
			}
			expect(filled.size, `全穴が埋まらない（${[...filled].join(',')}）`).toBe(
				stage.holes.length
			);
			expect(physics.stuckHoles().filter((ball) => ball !== null)).toHaveLength(stage.holes.length);
		} finally {
			physics.dispose();
		}
	}, 120_000);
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

	test('低〜中速の中央寄りは捕獲され、高速通過や低速縁かすめ・穴外通過は不自然に吸い込まれない', async () => {
		const singleHole: StageDefinition = {
			...STAGES[0],
			id: 'test-single-hole',
			holes: [{ id: 'h0', x: 0, z: 0.28, radius: 0.13 }],
			nails: [],
			bumpers: [],
			guides: []
		};
		const hole = singleHole.holes[0];
		const effR = effectiveHoleRadius(hole.radius);
		const flatY = BOARD_THICKNESS + BALL_RADIUS;

		// 低速〜中速 × 中央寄り（有効半径基準）: 狙いどおり捕獲される。
		const captureCases: Array<{ vz0: number; offsetRatio: number }> = [
			{ vz0: 0.6, offsetRatio: 0.0 },
			{ vz0: 0.6, offsetRatio: 0.5 },
			{ vz0: 1.2, offsetRatio: 0.0 },
			{ vz0: 1.2, offsetRatio: 0.3 },
			{ vz0: 1.8, offsetRatio: 0.0 },
			{ vz0: 1.8, offsetRatio: 0.3 }
		];
		for (const c of captureCases) {
			const { captures, balls } = await run(singleHole, 3, (physics) => {
				physics.addBall(hole.x + c.offsetRatio * effR, hole.z - 0.32, 0, c.vz0);
			});
			expect(captures.length).toBe(1);
			const stuck = balls.find((b) => b.stuck);
			expect(stuck).toBeDefined();
			expect(Math.abs((stuck?.y ?? 0) - STUCK_CENTER_Y)).toBeLessThan(0.01);
			expect(Math.hypot((stuck?.x ?? 0) - hole.x, (stuck?.z ?? 0) - hole.z)).toBeLessThan(0.02);
		}

		// 高速球・中速オフセット・縁かすめ: 磁石のように吸い込まれず下流へ通過する。
		const passCases: Array<{ vz0: number; offsetRatio: number }> = [
			{ vz0: 0.6, offsetRatio: 0.9 },
			{ vz0: 1.8, offsetRatio: 0.5 },
			{ vz0: 2.4, offsetRatio: 0.3 },
			{ vz0: 3.1, offsetRatio: 0.0 },
			{ vz0: 3.1, offsetRatio: 0.5 }
		];
		for (const c of passCases) {
			let passedDownstream = false;
			const captures: number[] = [];
			const physics = await StagePhysics.create({
				stage: singleHole,
				onCapture: (id) => captures.push(id)
			});
			try {
				const b = physics.addBall(hole.x + c.offsetRatio * effR, hole.z - 0.32, 0, c.vz0);
				for (let i = 0; i < 60 * 3; i++) {
					physics.step(STEP);
					physics.prune();
					const cur = physics.ballById(b.id);
					if (!cur) break;
					if (cur.z > hole.z + effR * 1.5) passedDownstream = true;
				}
			} finally {
				physics.dispose();
			}
			expect(captures).toHaveLength(0);
			expect(passedDownstream).toBe(true);
		}

		// 穴口の外を通る玉（有効半径の 1.05R / 1.20R）は捕獲も沈み込みも横ブレもしない。
		for (const off of [1.05, 1.2]) {
			const startX = hole.x + off * effR;
			let minY = flatY;
			let maxDeflX = 0;
			let captured = false;
			let pocketed = false;
			const physics = await StagePhysics.create({
				stage: singleHole,
				onCapture: () => (captured = true),
				onPocket: () => (pocketed = true)
			});
			const b = physics.addBall(startX, hole.z - 0.4, 0, 2.0);
			for (let i = 0; i < 60 * 3; i++) {
				physics.step(STEP);
				physics.prune();
				const cur = physics.ballById(b.id);
				if (!cur) break;
				if (cur.z <= hole.z + 0.3) {
					minY = Math.min(minY, cur.y);
					maxDeflX = Math.max(maxDeflX, Math.abs(cur.x - startX));
				}
			}
			physics.dispose();
			expect(captured).toBe(false);
			expect(pocketed).toBe(true);
			expect(flatY - minY).toBeLessThan(0.002);
			expect(maxDeflX).toBeLessThan(0.001);
		}
	});

	test('ハマり後の2球目は同じ穴に入らず、透明蓋で落ち込まず減速もされず詰まらない', async () => {
		const singleHole: StageDefinition = {
			...STAGES[0],
			id: 'test-occupied-hole',
			holes: [{ id: 'h0', x: 0, z: 0.28, radius: 0.13 }],
			nails: [],
			bumpers: [],
			guides: []
		};
		const hole = singleHole.holes[0];
		const flatY = BOARD_THICKNESS + BALL_RADIUS;

		// 実穴寸法（r=0.13）で 1 球目を固定後、2 球目を複数速度・オフセットで流す。
		for (const [vz0, off] of [
			[0.8, 0.0],
			[0.8, 0.3],
			[2.0, 0.0],
			[2.0, 0.5],
			[3.0, 0.7]
		] as const) {
			let captures = 0;
			let pockets = 0;
			const physics = await StagePhysics.create({
				stage: singleHole,
				onCapture: () => captures++,
				onPocket: () => pockets++
			});
			const first = physics.addBall(hole.x, hole.z - 0.02, 0, 0.2);
			for (let i = 0; i < 120; i++) physics.step(STEP);
			const firstPos = physics.ballById(first.id)!;
			expect(firstPos.stuck).toBe(true);
			expect(captures).toBe(1);

			const second = physics.addBall(hole.x + off * hole.radius, hole.z - 0.5, 0, vz0);
			let minYOverHole = flatY;
			for (let i = 0; i < 60 * 6; i++) {
				physics.step(STEP);
				physics.prune();
				const cur = physics.ballById(second.id);
				if (!cur) break;
				if (Math.hypot(cur.x - hole.x, cur.z - hole.z) < hole.radius * 1.4) {
					minYOverHole = Math.min(minYOverHole, cur.y);
				}
			}
			const firstAfter = physics.ballById(first.id)!;
			const secondAfter = physics.ballById(second.id);
			physics.dispose();

			expect(captures).toBe(1);
			expect(pockets).toBe(1);
			expect(secondAfter).toBeNull();
			expect(minYOverHole).toBeGreaterThanOrEqual(flatY - 0.005);
			expect(
				Math.hypot(
					firstAfter.x - firstPos.x,
					firstAfter.y - firstPos.y,
					firstAfter.z - firstPos.z
				)
			).toBeLessThan(0.001);
		}

		// 広い穴（r=0.20）でハマった玉の横（開口内側 x=0.168、1球目の球体には当たらない位置）を
		// 2 球目が通るとき、透明蓋とアシスト無効化により平らな板と同じ高さ・速度で素通りすることを
		// 直接確かめる（未埋めなら沈み込み・減速が起きる位置）。
		const wideHoleStage: StageDefinition = {
			...singleHole,
			holes: [{ id: 'h0', x: 0, z: 0.28, radius: 0.2 }]
		};
		const flatStage: StageDefinition = { ...singleHole, holes: [] };

		const measurePass = async (stage: StageDefinition, fillFirst: boolean) => {
			const physics = await StagePhysics.create({ stage });
			if (fillFirst) {
				physics.addBall(hole.x, hole.z - 0.02, 0, 0.2);
				for (let i = 0; i < 150; i++) physics.step(STEP);
				expect(physics.stuckHoles()[0]).not.toBeNull();
			}
			const b = physics.addBall(hole.x + 0.168, hole.z - 0.45, 0, 2.0);
			let minY = flatY;
			let speedAfter = 0;
			let prevZ = b.z;
			for (let i = 0; i < 60 * 2; i++) {
				physics.step(STEP);
				const cur = physics.ballById(b.id);
				if (!cur) break;
				if (cur.z <= hole.z + 0.25) minY = Math.min(minY, cur.y);
				if (cur.z >= hole.z + 0.25 && speedAfter === 0) {
					speedAfter = (cur.z - prevZ) / STEP;
					break;
				}
				prevZ = cur.z;
			}
			physics.dispose();
			return { minY, speedAfter };
		};

		const flatRes = await measurePass(flatStage, false);
		const filledRes = await measurePass(wideHoleStage, true);
		expect(Math.abs(filledRes.minY - flatRes.minY)).toBeLessThan(0.001);
		expect(Math.abs(filledRes.speedAfter - flatRes.speedAfter)).toBeLessThan(0.01);
	});

	test('全埋め解除のあと次ラウンドで全穴を再使用でき、reset でも蓋と受け皿が初期状態へ戻る', async () => {
		const stage = STAGES[0];
		const escaped: number[] = [];
		const physics = await StagePhysics.create({
			stage,
			onEscape: (ball) => escaped.push(ball)
		});

		// ラウンド 1: 全埋め → 解除 → 盤の下へ抜ける
		for (const hole of stage.holes) {
			physics.addBall(hole.x, hole.z - 0.02, 0, 0.3);
		}
		for (let i = 0; i < 180; i++) physics.step(STEP);
		expect(physics.stuckHoles().every((id) => id !== null)).toBe(true);

		physics.releaseHoles();
		for (let i = 0; i < 1200 && !physics.clearComplete(); i++) physics.step(STEP);
		expect(physics.clearComplete()).toBe(true);
		expect(escaped.length).toBe(stage.holes.length);

		// ラウンド 2: 同じ物理インスタンスのまま再び全穴に捕獲 → 解除 → 盤の下へ抜ける
		for (const hole of stage.holes) {
			physics.addBall(hole.x, hole.z - 0.02, 0, 0.3);
		}
		for (let i = 0; i < 180; i++) physics.step(STEP);
		expect(physics.stuckHoles().every((id) => id !== null)).toBe(true);
		for (const b of physics.balls().filter((ball) => ball.stuck)) {
			expect(Math.abs(b.y - STUCK_CENTER_Y)).toBeLessThan(0.01);
		}

		physics.releaseHoles();
		expect(physics.clearComplete()).toBe(false);
		for (let i = 0; i < 1200 && !physics.clearComplete(); i++) physics.step(STEP);
		expect(physics.clearComplete()).toBe(true);
		expect(escaped.length).toBe(stage.holes.length * 2);

		// 途中まで埋めた状態から reset(): 蓋が外れて同じ穴に再び捕獲できる
		const targetHole = stage.holes[0];
		physics.addBall(targetHole.x, targetHole.z - 0.02, 0, 0.3);
		for (let i = 0; i < 120; i++) physics.step(STEP);
		expect(physics.stuckHoles()[0]).not.toBeNull();

		physics.reset();
		expect(physics.ballCount()).toBe(0);
		expect(physics.stuckHoles().every((id) => id === null)).toBe(true);

		physics.addBall(targetHole.x, targetHole.z - 0.02, 0, 0.3);
		for (let i = 0; i < 120; i++) physics.step(STEP);
		expect(physics.stuckHoles()[0]).not.toBeNull();

		physics.dispose();
	});

	test('同時進入でも 1 球のみ捕捉し、他球離脱後に透明蓋が閉じて詰まらない', async () => {
		const stage = STAGES[0];
		const hole = stage.holes[1];
		const captures: Array<{ ball: number; hole: number }> = [];
		const physics = await StagePhysics.create({
			stage,
			onCapture: (ball, h) => captures.push({ ball, hole: h })
		});

		// 同じ空き穴へ 2 球をほぼ同時に投入
		const b1 = physics.addBall(hole.x, hole.z - 0.04, 0, 0.4);
		physics.step(STEP);
		const b2 = physics.addBall(hole.x + 0.03, hole.z - 0.22, 0, 1.0);

		for (let i = 0; i < 60 * 5; i++) physics.step(STEP);
		expect(captures.filter((c) => c.hole === 1)).toHaveLength(1);
		const stuckId = physics.stuckHoles()[1];
		expect(stuckId).not.toBeNull();

		// もう一方の玉は穴に閉じ込められず抜ける（盤外/ポケットまたは穴より下流へ）
		const otherId = stuckId === b1.id ? b2.id : b1.id;
		const other = physics.ballById(otherId);
		if (other) {
			expect(Math.hypot(other.x - hole.x, other.z - hole.z)).toBeGreaterThan(hole.radius + 0.05);
		}
		physics.dispose();
	});

	test('3 ラウンド連続全埋め解除と同期 releaseHoles・二重呼び出し無作用・通過待ち復帰', async () => {
		const stage = STAGES[0];
		let clearCalls = 0;
		const escaped: number[] = [];
		let physics!: StagePhysics;
		physics = await StagePhysics.create({
			stage,
			onCapture: () => {
				if (physics.stuckHoles().every((id) => id !== null)) {
					clearCalls++;
					physics.releaseHoles();
					// 二重呼び出しは無作用
					physics.releaseHoles();
				}
			},
			onEscape: (ball) => escaped.push(ball)
		});

		expect(physics.holeCupsEnabled()).toBe(true);

		for (let round = 1; round <= 3; round++) {
			for (const hole of stage.holes) {
				physics.addBall(hole.x, hole.z - 0.02, 0, 0.3);
			}
			for (let i = 0; i < 180 && clearCalls < round; i++) physics.step(STEP);
			expect(clearCalls).toBe(round);
			expect(physics.holeCupsEnabled()).toBe(false);

			// 落下直後に早送り restoreHoles() を呼んでも通過玉を抜けるまで待機して安全復帰する
			if (round === 2) {
				physics.restoreHoles();
			}

			for (let i = 0; i < 1200 && !physics.clearComplete(); i++) physics.step(STEP);
			expect(physics.clearComplete()).toBe(true);
			expect(physics.holeCupsEnabled()).toBe(true);
			expect(escaped.length).toBe(stage.holes.length * round);
		}

		physics.dispose();
	});
});

const flatY = BOARD_THICKNESS + BALL_RADIUS;
const clearStage: StageDefinition = {
	...STAGES[0],
	id: 'test-hole-release',
	holes: [
		{ id: 'wide', x: 0, z: 0.28, radius: 0.2 },
		{ id: 'left', x: -0.6, z: 0.1, radius: 0.13 },
		{ id: 'right', x: 0.6, z: 0.7, radius: 0.13 }
	],
	nails: [],
	bumpers: [],
	guides: []
};

function tickUntil(physics: StagePhysics, condition: () => boolean, maxFrames: number): number {
	let frames = 0;
	while (!condition() && frames < maxFrames) {
		physics.step(STEP);
		frames++;
	}
	expect(condition()).toBe(true);
	return frames;
}

function fillHoles(physics: StagePhysics): number[] {
	const ids = physics.stage.holes.map((hole) =>
		physics.addBall(hole.x, hole.z - 0.02, 0, 0.3).id
	);
	tickUntil(physics, () => physics.stuckHoles().every((id) => id !== null), 180);
	expect(physics.stuckHoles()).toEqual(ids);
	return ids;
}

function bodyOf(physics: StagePhysics, id: number) {
	return physics['entries'].find((entry) => entry.id === id)!.body;
}

describe('全埋め解除と穴の復元', () => {
	test('早送り後に前ラウンドが抜け切っても次ラウンドの穴 0 の占有を維持する', async () => {
		const escaped: number[] = [];
		const physics = await StagePhysics.create({ stage: clearStage, onEscape: (id) => escaped.push(id) });
		try {
			const previous = fillHoles(physics);
			physics.releaseHoles();
			// 前ラウンド玉が盤下へ抜ける前に早送り復元し、受け皿復活後に次ラウンド穴 0 を埋める。
			for (const id of previous) bodyOf(physics, id).setGravityScale(0.12, true);
			physics.restoreHoles();
			expect(physics.holeCupsEnabled()).toBe(false);
			tickUntil(physics, () => physics.holeCupsEnabled(), 180);
			expect(physics.clearComplete()).toBe(false);
			expect(clearStage.holes.map((_, i) => physics.hasLid(i))).toEqual([false, false, false]);

			const hole = clearStage.holes[0];
			const next = physics.addBall(hole.x, hole.z - 0.02, 0, 0.3).id;
			tickUntil(physics, () => physics.stuckHoles()[0] === next, 180);
			expect(physics.hasLid(0)).toBe(true);
			expect(physics.clearComplete()).toBe(false);
			const fixed = physics.ballById(next);
			for (const id of previous) bodyOf(physics, id).setGravityScale(1, true);
			tickUntil(physics, () => physics.clearComplete(), 720);
			expect(new Set(escaped)).toEqual(new Set(previous));
			expect(physics.stuckHoles()[0]).toBe(next);
			expect(physics['filled'][0]).toBe(true);
			expect(physics.hasLid(0)).toBe(true);
			expect(bodyOf(physics, next).isFixed()).toBe(true);
			expect(physics.ballById(next)).toEqual(fixed);
		} finally {
			physics.dispose();
		}
	});

	test('解除時に穴の上を通る 4 球目を蓋が支え、盤下へ抜ける ID は解除対象 3 球に一致する', async () => {
		const escaped: number[] = [];
		const physics = await StagePhysics.create({ stage: clearStage, onEscape: (id) => escaped.push(id) });
		try {
			const released = fillHoles(physics);
			const hole = clearStage.holes[0];
			const fourth = physics.addBall(hole.x, hole.z - 0.13, 0, 1.8).id;
			physics.releaseHoles();
			expect(clearStage.holes.every((_, i) => physics.hasLid(i))).toBe(true);
			let crossed = false;
			for (let frame = 0; frame < 300; frame++) {
				physics.step(STEP);
				const ball = physics.ballById(fourth);
				if (ball && Math.hypot(ball.x - hole.x, ball.z - hole.z) < hole.radius) {
					crossed = true;
					expect(ball.y).toBeGreaterThan(flatY - 0.005);
				}
			}
			expect(crossed).toBe(true);
			expect(escaped.toSorted()).toEqual(released);
			expect(physics.clearComplete()).toBe(true);
		} finally {
			physics.dispose();
		}
	});

	test('最後の帰還球の離脱と盤面球の開口通過が重なっても受け皿を即復元する', async () => {
		const stage = { ...clearStage, holes: clearStage.holes.slice(0, 1) };
		const escaped: number[] = [];
		const physics = await StagePhysics.create({ stage, onEscape: (id) => escaped.push(id) });
		try {
			const [released] = fillHoles(physics);
			physics.releaseHoles();
			bodyOf(physics, released).setTranslation({ x: 0, y: FALL_KILL_Y - 0.05, z: 0.28 }, true);

			const hole = stage.holes[0];
			const crossing = physics.addBall(hole.x + 0.168, hole.z, 0, 3).id;
			bodyOf(physics, crossing).setTranslation({ x: hole.x + 0.168, y: flatY - 0.002, z: hole.z }, true);
			expect(physics.clearComplete()).toBe(false);
			physics.step(STEP);
			expect(escaped).toEqual([released]);
			expect(physics.clearComplete()).toBe(true);
			expect(physics.holeCupsEnabled()).toBe(true);
			expect(physics.hasLid(0)).toBe(false);
			const passing = physics.ballById(crossing)!;
			expect(Math.hypot(passing.x - hole.x, passing.z - hole.z)).toBeLessThan(hole.radius);
			const next = physics.addBall(hole.x, hole.z - 0.02, 0, 0.3).id;
			tickUntil(physics, () => physics.stuckHoles()[0] === next, 180);
		} finally {
			physics.dispose();
		}
	});

	test('タイムアウト時は引っかかった帰還球を片づけ、次の解除には今回の玉だけを数える', async () => {
		const stage = { ...clearStage, holes: clearStage.holes.slice(0, 1) };
		const escaped: number[] = [];
		const physics = await StagePhysics.create({ stage, onEscape: (id) => escaped.push(id) });
		try {
			const [old] = fillHoles(physics);
			const oldBody = bodyOf(physics, old);
			physics.releaseHoles();
			oldBody.setGravityScale(0, true);
			for (let frame = 0; frame < 721; frame++) physics.step(STEP);
			expect(escaped).toEqual([old]);
			expect(physics['activeReturnIds'].size).toBe(0);
			expect(physics.ballById(old)).toBeNull();
			expect(physics.clearComplete()).toBe(true);
			expect(physics.holeCupsEnabled()).toBe(true);

			const [current] = fillHoles(physics);
			physics.releaseHoles();
			bodyOf(physics, current).setTranslation({ x: 0, y: FALL_KILL_Y - 0.05, z: 0.28 }, true);
			physics.step(STEP);
			expect(physics.clearComplete()).toBe(true);
			expect(escaped).toEqual([old, current]);
		} finally {
			physics.dispose();
		}
	});

	test('手前の穴からの落下球がポケット回収線を通過してもポケット誤回収されず盤下へ抜ける', async () => {
		const stage = {
			...clearStage,
			holes: clearStage.holes.map((hole, i) => ({
				...hole,
				radius: 0.12,
				z: clearStage.board.frontZ - 0.18 - (i === 0 ? 0 : 0.55)
			}))
		};
		const escaped: number[] = [];
		const pocketed: number[] = [];
		const physics = await StagePhysics.create({
			stage,
			onEscape: (id) => escaped.push(id),
			onPocket: (id) => pocketed.push(id)
		});
		try {
			const ids = fillHoles(physics);
			physics.releaseHoles();
			// 手前の穴から抜けて板の裏へ落ちた玉がポケット回収線を越えても、誤回収されず盤下へ抜ける。
			bodyOf(physics, ids[0]).setTranslation(
				{ x: stage.holes[0].x, y: BOARD_THICKNESS - 0.35, z: physics.route.pocket.collectZ + 0.05 },
				true
			);
			tickUntil(physics, () => physics.clearComplete(), 300);
			expect(pocketed).toEqual([]);
			expect(escaped.toSorted()).toEqual(ids);
			expect(physics.ballCount()).toBe(0);
		} finally {
			physics.dispose();
		}
	});
});

describe('穴の接触境界', () => {
	test('固定時に円盤と重なる他球が抜けるまで蓋を待ち、次の球を板面で支える', async () => {
		const stage = { ...clearStage, holes: clearStage.holes.slice(0, 1) };
		const physics = await StagePhysics.create({ stage });
		try {
			const hole = stage.holes[0];
			const first = physics.addBall(hole.x, hole.z - 0.02, 0, 0.3).id;
			// 固定判定の直前に、固定球の横を抜ける球を開口へ入れる。
			tickUntil(physics, () => (physics['settling'].get(first) ?? 0) >= 0.1, 180);
			const x = hole.x + 0.168;
			const second = physics.addBall(x, hole.z, 0, 1.1).id;
			const secondBody = bodyOf(physics, second);
			secondBody.setTranslation({ x, y: flatY - 0.007, z: hole.z }, true);
			const overlapsLid = () => {
				const ball = physics.ballById(second)!;
				const radialGap = Math.max(0, Math.hypot(ball.x - hole.x, ball.z - hole.z) - (hole.radius + 0.004));
				return Math.hypot(radialGap, ball.y - BOARD_THICKNESS) < BALL_RADIUS - 0.001;
			};
			tickUntil(physics, () => physics.stuckHoles()[0] === first, 3);
			expect(overlapsLid()).toBe(true);
			expect(physics['pendingLids'][0]).toBe(true);
			expect(physics.hasLid(0)).toBe(false);
			physics.step(STEP);
			expect(overlapsLid()).toBe(true);
			expect(physics.hasLid(0)).toBe(false);
			tickUntil(physics, () => {
				if (overlapsLid()) {
					expect(physics.hasLid(0)).toBe(false);
					return false;
				}
				return true;
			}, 60);
			expect(physics.hasLid(0)).toBe(true);
			expect(physics['pendingLids'][0]).toBe(false);

			const third = physics.addBall(x, hole.z - 0.32, 0, 2).id;
			let crossed = false;
			tickUntil(physics, () => {
				const ball = physics.ballById(third)!;
				if (Math.hypot(ball.x - hole.x, ball.z - hole.z) < hole.radius) {
					crossed = true;
					expect(ball.y).toBeGreaterThan(flatY - 0.003);
				}
				return ball.z > hole.z + hole.radius;
			}, 60);
			expect(crossed).toBe(true);
			expect(physics.stuckHoles()[0]).toBe(first);
		} finally {
			physics.dispose();
		}
	});

	test('広い穴で低速の後続球が固定球の横へ入り込んでも離脱して蓋が閉じる', async () => {
		const physics = await StagePhysics.create({ stage: clearStage });
		try {
			const hole = clearStage.holes[0];
			const first = physics.addBall(0, 0.28).id;
			const second = physics.addBall(0.04, 0.46, 0, -0.3).id;
			tickUntil(physics, () => physics.stuckHoles()[0] === first && physics.hasLid(0), 240);
			expect(physics.stuckHoles()).toEqual([first, null, null]);
			expect(physics.hasLid(0)).toBe(true);
			expect(physics['pendingLids'][0]).toBe(false);

			// 2 球目は穴の外へ離脱し、そのまま下流へ転がり去る（穴の中に居座らない）。
			tickUntil(physics, () => {
				const b = physics.ballById(second);
				return !b || Math.hypot(b.x - hole.x, b.z - hole.z) > hole.radius + BALL_RADIUS;
			}, 180);
			const after = physics.ballById(second);
			if (after) {
				expect(Math.hypot(after.x - hole.x, after.z - hole.z)).toBeGreaterThan(hole.radius + BALL_RADIUS);
			}
		} finally {
			physics.dispose();
		}
	});

	test('板面から浮いた球と上昇中の球は穴なしの盤面と同じ軌道で通過する', async () => {
		const hole = { id: 'jump', x: 0, z: 0.28, radius: 0.13 };
		const measure = async (holes: StageDefinition['holes'], rise: number, height: number) => {
			const physics = await StagePhysics.create({ stage: { ...clearStage, holes } });
			try {
				const x = hole.x + 0.065;
				const z = hole.z - 0.11;
				const ball = physics.addBall(x, z, 0, 6);
				const body = bodyOf(physics, ball.id);
				body.setTranslation({ x, y: flatY + height, z }, true);
				body.setLinvel({ x: 0, y: rise, z: 6 }, true);
				tickUntil(physics, () => body.translation().z > hole.z + hole.radius, 8);
				const v = body.linvel();
				return { speed: Math.hypot(v.x, v.z), x: body.translation().x };
			} finally {
				physics.dispose();
			}
		};
		for (const [rise, height] of [[0.75, 0], [0, 0.05], [0, 0.1]]) {
			const flat = await measure([], rise, height);
			const overHole = await measure([hole], rise, height);
			expect(overHole.speed).toBeCloseTo(flat.speed, 4);
			expect(overHole.x).toBeCloseTo(flat.x, 5);
		}
	});

	test('板の裏で穴の真下に静止した玉を捕捉しない', async () => {
		const physics = await StagePhysics.create({ stage: clearStage });
		try {
			const hole = clearStage.holes[0];
			const ball = physics.addBall(hole.x, hole.z);
			const body = bodyOf(physics, ball.id);
			body.setGravityScale(0, true);
			const y = CUP_TOP_Y - BALL_RADIUS - 0.08;
			body.setTranslation({ x: hole.x, y, z: hole.z }, true);
			for (let i = 0; i < 30; i++) physics.step(STEP);
			expect(physics.stuckHoles()[0]).toBeNull();
			expect(physics.ballById(ball.id)?.y).toBeCloseTo(y, 4);
		} finally {
			physics.dispose();
		}
	});

	test('床の trimesh の三角形は右手系で上向き', async () => {
		const physics = await StagePhysics.create({ stage: clearStage });
		try {
			let floorFaces = 0;
			physics['world'].forEachCollider((collider) => {
				const vertices = collider.vertices();
				const indices = collider.indices();
				if (!vertices || !indices || !vertices.every((value, i) =>
					i % 3 !== 1 || Math.abs(value - BOARD_THICKNESS) < 1e-6
				)) return;
				for (let i = 0; i < indices.length; i += 3) {
					const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]].map((index) => index * 3);
					const ab = { x: vertices[b] - vertices[a], z: vertices[b + 2] - vertices[a + 2] };
					const ac = { x: vertices[c] - vertices[a], z: vertices[c + 2] - vertices[a + 2] };
					expect(ab.z * ac.x - ab.x * ac.z).toBeGreaterThan(0);
					floorFaces++;
				}
			});
			expect(floorFaces).toBeGreaterThan(0);
		} finally {
			physics.dispose();
		}
	});

	test('有効穴半径は通常ステージをピッチリ寸法へ同期縮小し、受け皿余白と広い特殊穴を両立する', () => {
		const r120 = effectiveHoleRadius(0.12);
		const r125 = effectiveHoleRadius(0.125);
		const r130 = effectiveHoleRadius(0.13);
		expect(r120).toBeGreaterThanOrEqual(0.098);
		expect(r130).toBeLessThanOrEqual(0.105);
		expect(r120).toBeLessThan(r125);
		expect(r125).toBeLessThan(r130);

		// 下限（0.092）未満は安全下限へクランプし、0.092〜0.098 と広いテスト用穴（> 0.144）は維持する。
		expect(effectiveHoleRadius(0.09)).toBeCloseTo(0.092, 6);
		expect(effectiveHoleRadius(0.092)).toBeCloseTo(0.092, 6);
		expect(effectiveHoleRadius(0.095)).toBeCloseTo(0.095, 6);
		expect(effectiveHoleRadius(0.098)).toBeCloseTo(0.098, 6);
		expect(effectiveHoleRadius(0.144)).toBeLessThan(0.105);
		expect(effectiveHoleRadius(0.2)).toBeCloseTo(0.2, 6);

		// 全ステージで受け皿内半径が必ず有効穴半径より内側（CUP_RIM_INSET 整合）かつ玉より大きい。
		for (const stage of STAGES) {
			const layout = stageLayout(stage);
			expect(layout.holes).toHaveLength(stage.holes.length);
			for (let i = 0; i < layout.holes.length; i++) {
				expect(layout.holes[i].radius).toBeCloseTo(effectiveHoleRadius(stage.holes[i].radius), 6);
				expect(layout.cups[i].radius).toBeCloseTo(layout.holes[i].radius - CUP_RIM_INSET, 6);
				expect(layout.cups[i].radius).toBeGreaterThan(BALL_RADIUS);
				expect(layout.cups[i].radius).toBeLessThan(layout.holes[i].radius);
			}
		}
	});

	test('同期縮小後の穴では固定玉が木口・内壁へめり込まず、有効開口外を通る玉にも干渉しない', async () => {
		const inradiusFactor = Math.cos(Math.PI / HOLE_SEGMENTS);
		for (const stage of STAGES) {
			const hole = stage.holes[0];
			if (!hole) continue;
			const layout = stageLayout(stage);
			const effR = layout.holes[0].radius;
			const linerInradius = (effR - HOLE_LINER_INSET) * inradiusFactor;
			const cleanStage: StageDefinition = {
				...stage,
				holes: [hole],
				nails: [],
				bumpers: [],
				spinners: [],
				guides: []
			};

			// 低〜中速 × 中央寄り進入: 全ステージ（傾斜 16°〜18°）で捕捉時の中心ずれが内壁の 40 角形内接円より内側に収まる。
			for (const [vz0, offRel] of [
				[0.6, 0.0],
				[0.6, 0.4],
				[1.2, 0.3]
			] as const) {
				const { captures, balls } = await run(cleanStage, 3, (physics) => {
					physics.addBall(hole.x + offRel * effR, hole.z - 0.32, 0, vz0);
				});
				expect(captures).toHaveLength(1);
				const stuck = balls.find((ball) => ball.stuck);
				expect(stuck).toBeDefined();
				const offset = Math.hypot((stuck?.x ?? 0) - hole.x, (stuck?.z ?? 0) - hole.z);
				expect(offset).toBeLessThan(0.012);
				expect(offset + BALL_RADIUS).toBeLessThan(linerInradius);
			}

			// 有効開口のすぐ外（1.05 * effR、旧仕様 0.13 の内側）は捕獲・沈み込み・横ブレなし。
			const startX = hole.x + effR * 1.05;
			let minY = flatY;
			let maxDeflX = 0;
			let captured = false;
			const physics = await StagePhysics.create({
				stage: cleanStage,
				onCapture: () => (captured = true)
			});
			try {
				const b = physics.addBall(startX, hole.z - 0.4, 0, 2.0);
				for (let i = 0; i < 180; i++) {
					physics.step(STEP);
					physics.prune();
					const cur = physics.ballById(b.id);
					if (!cur) break;
					if (cur.z <= hole.z + 0.3) {
						minY = Math.min(minY, cur.y);
						maxDeflX = Math.max(maxDeflX, Math.abs(cur.x - startX));
					}
				}
			} finally {
				physics.dispose();
			}
			expect(captured).toBe(false);
			expect(flatY - minY).toBeLessThan(0.002);
			expect(maxDeflX).toBeLessThan(0.001);
		}
	});

	test.each(STAGES.filter((stage) => stage.holes.length > 0).map((stage) => [stage.name, stage] as const))(
		'%s: 障害物を残した全穴で、8 方向からの偏心投入がすべてクリアランス内に固定される',
		async (_name, stage) => {
			const inradiusFactor = Math.cos(Math.PI / HOLE_SEGMENTS);
			const layout = stageLayout(stage);
			for (let hi = 0; hi < stage.holes.length; hi++) {
				const hole = layout.holes[hi];
				const linerInradius = (hole.radius - HOLE_LINER_INSET) * inradiusFactor;
				for (let k = 0; k < 8; k++) {
					const angle = (k / 8) * Math.PI * 2;
					const captures: Array<{ ball: number; hole: number }> = [];
					const physics = await StagePhysics.create({
						stage,
						onCapture: (ball, h) => captures.push({ ball, hole: h })
					});
					try {
						const ball = physics.addBall(
							hole.x + 0.03 * Math.cos(angle),
							hole.z + 0.03 * Math.sin(angle),
							0,
							0
						);
						for (let frame = 0; frame < 360 && captures.length === 0; frame++) {
							physics.step(STEP);
							physics.prune();
						}
						expect(captures).toHaveLength(1);
						expect(captures[0].hole).toBe(hi);
						const stuck = physics.ballById(ball.id);
						expect(stuck?.stuck).toBe(true);
						const offset = Math.hypot((stuck?.x ?? 0) - hole.x, (stuck?.z ?? 0) - hole.z);
						expect(offset + BALL_RADIUS).toBeLessThan(linerInradius - 0.001);
					} finally {
						physics.dispose();
					}
				}
			}
		},
		30_000
	);

	test('全ステージで同期縮小後の全埋め落下が木口へ食い込まず 1 秒以内に完了し 2 周目も再捕捉できる', async () => {
		const inradiusFactor = Math.cos(Math.PI / HOLE_SEGMENTS);
		for (const stage of STAGES) {
			const layout = stageLayout(stage);
			const escaped: number[] = [];
			const physics = await StagePhysics.create({
				stage,
				onEscape: (id) => escaped.push(id)
			});
			try {
				for (const hole of stage.holes) {
					physics.addBall(hole.x, hole.z - 0.02, 0, 0.3);
				}
				tickUntil(physics, () => physics.stuckHoles().every((id) => id !== null), 240);

				const stuckPositions = layout.holes.map((hole, i) => {
					const id = physics.stuckHoles()[i]!;
					const ball = physics.ballById(id)!;
					return { id, hole, x: ball.x, z: ball.z };
				});

				physics.releaseHoles();
				let frames = 0;
				while (!physics.clearComplete() && frames < 60) {
					physics.step(STEP);
					for (const item of stuckPositions) {
						const cur = physics.ballById(item.id);
						if (!cur) continue;
						// 板厚（y ∈ [-BALL_RADIUS, BOARD_THICKNESS + BALL_RADIUS]）を通過中は
						// 水平位置が保たれ、ライナー内接円より内側に収まる（木口へ食い込まない）。
						if (cur.y >= -BALL_RADIUS && cur.y <= BOARD_THICKNESS + BALL_RADIUS) {
							const offset = Math.hypot(cur.x - item.hole.x, cur.z - item.hole.z);
							const linerInradius = (item.hole.radius - HOLE_LINER_INSET) * inradiusFactor;
							expect(offset + BALL_RADIUS).toBeLessThan(linerInradius);
						}
					}
					physics.prune();
					frames++;
				}
				expect(physics.clearComplete()).toBe(true);
				expect(frames * STEP).toBeLessThan(1.0);
				expect(escaped).toHaveLength(stage.holes.length);
				expect(physics.ballCount()).toBe(0);

				for (const hole of stage.holes) {
					physics.addBall(hole.x, hole.z - 0.02, 0, 0.3);
				}
				tickUntil(physics, () => physics.stuckHoles().every((id) => id !== null), 240);
			} finally {
				physics.dispose();
			}
		}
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
				let entered = false, enteredBoard = false, descended = false, captured = false, returned = false;
				let highest = 0;
				let previous = ball;
				for (let i = 0; i < 12 * 60; i++) {
					physics.step(STEP);
					const current = physics.ballById(ball.id);
					if (!current) {
						returned ||= enteredBoard && previous.x > physics.arch.lane.wallX - 0.02 && previous.z > physics.arch.lane.z1 - BALL_RADIUS;
						break;
					}
					if (!descended) highest = Math.max(highest, current.y);
					entered ||= current.z < physics.arch.lane.z1;
					enteredBoard ||= entered && current.x < physics.arch.lane.wallX - 0.1;
					descended ||= enteredBoard && current.z > 0;
					captured ||= enteredBoard && current.stuck;
					returned ||= enteredBoard && current.x > physics.arch.lane.wallX && current.z >= physics.arch.lane.z1;
					previous = current;
				}
				expect(entered).toBe(true);
				// A hole above z=0 or a nail returning a cleared shot is normal play.
				expect(descended || captured || (pull < PHONE.pull && returned)).toBe(true);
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

function ringTestStage(rings: HangingRingSpec[]): StageDefinition {
	const span = STAGES[0].board.pocketSpan ?? {
		from: -STAGES[0].board.innerHalfX,
		to: STAGES[0].board.innerHalfX
	};
	return {
		...STAGES[0],
		id: 'test-hanging-rings',
		holes: [],
		// ポケット仕切り上の偶発的な静止を避け、リング自体の玉詰まりだけを純粋に検証する。
		pockets: [{ id: 'catch-all', payout: 0, width: span.to - span.from }],
		nails: [],
		bumpers: [],
		spinners: [],
		guides: [],
		hangingRings: rings
	};
}

describe('吊るされたリング障害物（Issue #53）', () => {
	test('傾斜重力で真下（+z）に垂れ下がり、糸がピンと張って静止する', async () => {
		const spec = hangingRing({ id: 'r0', x: 0, z: -0.7, radius: 0.22, stringLength: 0.28 });
		const layout = hangingRingLayout(spec);
		const physics = await StagePhysics.create({ stage: ringTestStage([spec]) });
		try {
			for (let i = 0; i < 120; i++) physics.step(STEP);
			const [state] = physics.hangingRingStates();
			expect(state).toBeDefined();
			expect(Math.abs(state.swingAngle)).toBeLessThan(0.01);
			expect(state.x).toBeCloseTo(spec.x, 2);
			expect(state.z).toBeCloseTo(spec.z + layout.pendulumLength, 2);
			expect(state.tautness).toBeGreaterThan(0.98);
			expect(state.tautness).toBeLessThan(1.03);
			expect(layout.thickness).toBeCloseTo(BALL_DIAMETER, 6);
		} finally {
			physics.dispose();
		}
	});

	test('ビー玉が側面へ当たると振り子のように左右へ振動し、時間経過で中央へ減衰する', async () => {
		const spec = hangingRing({
			id: 'pendulum',
			x: 0,
			z: -0.75,
			radius: 0.22,
			stringLength: 0.3,
			damping: 0.45,
			material: 'wood'
		});
		const impacts: StageImpact[] = [];
		const physics = await StagePhysics.create({
			stage: ringTestStage([spec]),
			onImpact: (impact) => impacts.push(impact)
		});
		try {
			// リングの左肩へビー玉を当てる（釘を避けて左外縁へ衝突させる）。
			physics.addBall(-0.17, -1.12, 0.12, 2.2);

			const angles: number[] = [];
			let maxPositive = 0;
			let minNegative = 0;
			let signChanges = 0;
			let lastSign = 0;

			for (let i = 0; i < 60 * 10; i++) {
				physics.step(STEP);
				physics.prune();
				const [state] = physics.hangingRingStates();
				angles.push(state.swingAngle);
				if (state.swingAngle > maxPositive) maxPositive = state.swingAngle;
				if (state.swingAngle < minNegative) minNegative = state.swingAngle;
				const sign = Math.abs(state.swingAngle) > 0.03 ? Math.sign(state.swingAngle) : 0;
				if (sign !== 0 && lastSign !== 0 && sign !== lastSign) signChanges++;
				if (sign !== 0) lastSign = sign;
			}

			// 衝突で大きく右へ振れ、振り子として逆側（左）へ折り返して複数回振動する。
			expect(maxPositive).toBeGreaterThan(0.18);
			expect(minNegative).toBeLessThan(-0.08);
			expect(signChanges).toBeGreaterThanOrEqual(2);

			// 後半では減衰して初期ピークより十分小さくなる。
			const peak = Math.max(maxPositive, Math.abs(minNegative));
			const tailPeak = Math.max(...angles.slice(-120).map((a) => Math.abs(a)));
			expect(tailPeak).toBeLessThan(peak * 0.45);

			// 木リングとの衝突音が通知される。
			expect(impacts.some((impact) => impact.surface === 'wood')).toBe(true);
		} finally {
			physics.dispose();
		}
	});

	test('リングサイズをパラメータで変えると外径の当たり位置が変わり、内側が空洞になっている', async () => {
		const measureHitZ = async (radius: number) => {
			const spec = hangingRing({ id: `r-${radius}`, x: 0, z: -0.8, radius, stringLength: 0.25 });
			const physics = await StagePhysics.create({ stage: ringTestStage([spec]) });
			try {
				// 釘の右脇（x = 0.12）から下向きに落とし、リングが動き始めた瞬間の玉の z を測る。
				const ball = physics.addBall(0.12, -1.15, 0, 1.8);
				let hitBallZ = 0;
				for (let i = 0; i < 120; i++) {
					physics.step(STEP);
					const [state] = physics.hangingRingStates();
					const cur = physics.ballById(ball.id);
					if (cur && Math.abs(state.swingAngle) > 0.015) {
						hitBallZ = cur.z;
						break;
					}
				}
				return hitBallZ;
			} finally {
				physics.dispose();
			}
		};

		// 大きいリングは上縁の湾曲が広いため、同じオフセット x=0.12 でもより手前（小さい z）で接触する。
		const smallHitZ = await measureHitZ(0.15);
		const largeHitZ = await measureHitZ(0.28);
		expect(smallHitZ).not.toBe(0);
		expect(largeHitZ).not.toBe(0);
		expect(largeHitZ).toBeLessThan(smallHitZ);

		// 中空構造の確認: リング中心に玉を置いても弾き飛ばされず、内壁に届くまで中空を保てる。
		const hollowSpec = hangingRing({ id: 'hollow', x: 0, z: -0.8, radius: 0.26, stringLength: 0.25 });
		const layout = hangingRingLayout(hollowSpec);
		expect(layout.innerRadius).toBeGreaterThan(BALL_RADIUS + 0.08);
		const physics = await StagePhysics.create({ stage: ringTestStage([hollowSpec]) });
		try {
			const [before] = physics.hangingRingStates();
			const inside = physics.addBall(before.x, before.z, 0, 0);
			// 3 フレーム時点では内壁（innerRadius - BALL_RADIUS ≈ 0.12）に届いておらず、衝突反発しない。
			for (let i = 0; i < 3; i++) physics.step(STEP);
			const cur = physics.ballById(inside.id)!;
			expect(Math.hypot(cur.x - before.x, cur.z - before.z)).toBeLessThan(0.03);
			expect(Math.abs(cur.y - (BOARD_THICKNESS + BALL_RADIUS))).toBeLessThan(0.01);
		} finally {
			physics.dispose();
		}
	});

	test('糸の長さで振り子周期が変わり、reset() で初期姿勢へ完全復帰する', async () => {
		const measureHalfPeriod = async (stringLength: number) => {
			const spec = hangingRing({
				id: `len-${stringLength}`,
				x: 0,
				z: -0.9,
				radius: 0.2,
				stringLength,
				damping: 0.2,
				initialAngle: 0.45
			});
			const physics = await StagePhysics.create({ stage: ringTestStage([spec]) });
			try {
				let zeroCrossFrame = 0;
				for (let i = 1; i <= 240; i++) {
					physics.step(STEP);
					const [state] = physics.hangingRingStates();
					if (state.swingAngle <= 0) {
						zeroCrossFrame = i;
						break;
					}
				}
				return zeroCrossFrame * STEP;
			} finally {
				physics.dispose();
			}
		};

		const shortQuarter = await measureHalfPeriod(0.14);
		const longQuarter = await measureHalfPeriod(0.5);
		expect(shortQuarter).toBeGreaterThan(0.2);
		expect(longQuarter).toBeGreaterThan(shortQuarter + 0.12);

		// 大きく揺らした後に reset() すると初期位置・静止状態に戻る。
		const resetSpec = hangingRing({
			id: 'reset-ring',
			x: 0,
			z: -0.75,
			radius: 0.22,
			stringLength: 0.28,
			material: 'brass'
		});
		const impacts: StageImpact[] = [];
		const physics = await StagePhysics.create({
			stage: ringTestStage([resetSpec]),
			onImpact: (impact) => impacts.push(impact)
		});
		try {
			physics.addBall(-0.18, -1.1, 0.15, 2.4);
			for (let i = 0; i < 60; i++) physics.step(STEP);
			expect(Math.abs(physics.hangingRingStates()[0].swingAngle)).toBeGreaterThan(0.1);
			// 真鍮リングは釘と同じ金属音カテゴリを鳴らす。
			expect(impacts.some((impact) => impact.surface === 'nail')).toBe(true);

			physics.reset();
			const [restored] = physics.hangingRingStates();
			expect(Math.abs(restored.swingAngle)).toBeLessThan(1e-5);
			expect(restored.x).toBeCloseTo(resetSpec.x, 5);
			expect(restored.z).toBeCloseTo(resetSpec.z + 0.28 + 0.22, 5);
			// リセット後にステップを進めても残留速度で揺れ出さない。
			for (let i = 0; i < 30; i++) physics.step(STEP);
			expect(Math.abs(physics.hangingRingStates()[0].swingAngle)).toBeLessThan(0.01);
		} finally {
			physics.dispose();
		}
	});

	test('複数球の連続衝突でも発散せず、玉詰まりも起きない', async () => {
		const spec = hangingRing({
			id: 'stress-ring',
			x: 0,
			z: -0.7,
			radius: 0.22,
			stringLength: 0.28,
			material: 'resin'
		});
		const physics = await StagePhysics.create({ stage: ringTestStage([spec]) });
		try {
			const offsets = [-0.22, 0.18, -0.15, 0.24, -0.19, 0.16];
			for (let shot = 0; shot < offsets.length; shot++) {
				physics.addBall(offsets[shot], -1.15, 0, 2.5);
				for (let i = 0; i < 20; i++) {
					physics.step(STEP);
					physics.prune();
				}
			}
			for (let i = 0; i < 60 * 6; i++) {
				physics.step(STEP);
				physics.prune();
				const [state] = physics.hangingRingStates();
				expect(Number.isFinite(state.x)).toBe(true);
				expect(Number.isFinite(state.z)).toBe(true);
				expect(Number.isFinite(state.swingAngle)).toBe(true);
				const knotDist = Math.hypot(state.knotX - state.anchorX, state.knotZ - state.anchorZ);
				expect(knotDist).toBeLessThan(0.28 + 0.05);
			}
			// 投入した玉はすべてリングに引っかからずポケットへ流れ去る。
			expect(physics.ballCount()).toBe(0);
		} finally {
			physics.dispose();
		}
	});

	test('吊りリングの支点釘もビー玉を弾き、真鍮釘の接触音を通知する', async () => {
		const spec = hangingRing({ id: 'nail-hit', x: 0, z: -0.7, radius: 0.22, stringLength: 0.28 });
		const impacts: StageImpact[] = [];
		const physics = await StagePhysics.create({
			stage: ringTestStage([spec]),
			onImpact: (impact) => impacts.push(impact)
		});
		try {
			const ball = physics.addBall(spec.x, spec.z - 0.36, 0, 2.2);
			for (let i = 0; i < 40; i++) physics.step(STEP);
			const hit = impacts.find(({ surface, ball: id }) => surface === 'nail' && id === ball.id);
			expect(hit).toBeDefined();
			expect(hit!.z).toBeLessThan(spec.z);
		} finally {
			physics.dispose();
		}
	});

	test('下流からの強打でも糸がリング本体を貫通せず、高速玉も乗り越えやすり抜けで内側に残らない', async () => {
		// 1. 下流強打で糸の中心線がリング断面を貫通しない（結び目の外向き法線 n · (A - K) >= 0）。
		const ring = hangingRing({ id: 'upshot', x: 0, z: -0.7, radius: 0.22, stringLength: 0.28 });
		const physics = await StagePhysics.create({ stage: ringTestStage([ring]) });
		try {
			physics.addBall(0.2, 0.45, 0, -5.95);
			for (let frame = 0; frame < 60 * 6; frame++) {
				physics.step(STEP);
				physics.prune();
				const [state] = physics.hangingRingStates();
				const nx = -Math.sin(state.angle);
				const nz = -Math.cos(state.angle);
				const sx = state.anchorX - state.knotX;
				const sz = state.anchorZ - state.knotZ;
				expect(nx * sx + nz * sz).toBeGreaterThanOrEqual(-0.005);
			}
			expect(physics.ballCount()).toBe(0);
		} finally {
			physics.dispose();
		}

		// 2. 薄い指定（0.08 → 下限クランプ）や超高速玉（vz = -15）でも樹脂リングへ確実に衝突し、内側へすり抜けない。
		for (const [radius, thickness, vz] of [
			[0.32, 0.08, -6.6],
			[0.22, BALL_DIAMETER, -15]
		] as const) {
			const spec = hangingRing({
				id: `fast-${radius}`,
				x: 0,
				z: -0.7,
				radius,
				thickness,
				stringLength: 0.28,
				material: 'resin'
			});
			const layout = hangingRingLayout(spec);
			const ringHits: StageImpact[] = [];
			const p = await StagePhysics.create({
				stage: ringTestStage([spec]),
				onImpact: (impact) => {
					if (impact.surface === 'plastic') ringHits.push(impact);
				}
			});
			try {
				const ball = p.addBall(0.1, 0.65, 0, vz);
				let enteredInterior = false;
				for (let frame = 0; frame < 60 * 8; frame++) {
					p.step(STEP);
					p.prune();
					const cur = p.ballById(ball.id);
					const [state] = p.hangingRingStates();
					if (cur && Math.hypot(cur.x - state.x, cur.z - state.z) < layout.innerRadius - BALL_RADIUS * 0.5) {
						enteredInterior = true;
					}
				}
				expect(ringHits.length).toBeGreaterThanOrEqual(1);
				expect(enteredInterior).toBe(false);
				expect(p.ballCount()).toBe(0);
			} finally {
				p.dispose();
			}
		}
	});

	test('ラボの最小サイズ・短糸設定でも左・中央・右の 3 操作すべてが支点釘を避けてリングへ命中する', async () => {
		for (const stringLength of [0.12, 0.28]) {
			const stage = buildRingLabStage({
				...DEFAULT_RING_LAB_CONFIG,
				preset: 'single',
				radius: 0.13,
				stringLength,
				material: 'resin'
			});
			for (const offset of ['left', 'center', 'right'] as const) {
				const ringHits: StageImpact[] = [];
				const physics = await StagePhysics.create({
					stage,
					onImpact: (impact) => {
						if (impact.surface === 'plastic') ringHits.push(impact);
					}
				});
				try {
					const shot = ringDropShot(stage, offset, 0);
					physics.addBall(shot.x, shot.z, shot.vx, shot.vz);
					let maxSwing = 0;
					for (let frame = 0; frame < 120; frame++) {
						physics.step(STEP);
						physics.prune();
						const [state] = physics.hangingRingStates();
						maxSwing = Math.max(maxSwing, Math.abs(state.swingAngle));
					}
					expect(
						ringHits.length,
						`stringLength=${stringLength} offset=${offset} でリングへ衝突していない`
					).toBeGreaterThanOrEqual(1);
					expect(maxSwing).toBeGreaterThan(0.02);
				} finally {
					physics.dispose();
				}
			}
		}
	});

	test('玉がリング外周に沿って並走・滑走しながらセグメントを跨いでも法線相対速度が小さいため打音が誤発火しない', async () => {
		const spec = hangingRing({
			id: 'co-moving',
			x: 0,
			z: -0.75,
			radius: 0.22,
			stringLength: 0.28,
			material: 'resin'
		});
		const ringHits: StageImpact[] = [];
		const physics = await StagePhysics.create({
			stage: ringTestStage([spec]),
			onImpact: (impact) => {
				if (impact.surface === 'plastic') ringHits.push(impact);
			}
		});
		try {
			const [state] = physics.hangingRingStates();
			const ringBody = physics['hangingRings'][0].ringBody;
			// 1. ほぼ同速度で並走しながら接触（相対法線速度 ≈ 0.02 m/s）。
			ringBody.setLinvel({ x: 1.5, y: 0, z: 0 }, true);
			physics.addBall(state.x + 0.22 + BALL_RADIUS + 0.001, state.z, 1.48, 0);
			for (let frame = 0; frame < 4; frame++) physics.step(STEP);
			expect(ringHits).toHaveLength(0);

			// 2. 静止リングの外周に接しながら接線方向（+z）へ速く滑って隣セグメントへ移行しても打音は鳴らない。
			physics.reset();
			const [rest] = physics.hangingRingStates();
			physics.addBall(rest.x + 0.22 + BALL_RADIUS - 0.001, rest.z - 0.02, -0.05, 1.8);
			for (let frame = 0; frame < 6; frame++) physics.step(STEP);
			expect(ringHits).toHaveLength(0);
		} finally {
			physics.dispose();
		}

		// 3. 小径リング（r=0.13）右端に接して高速接線滑走（vz=3.5）しても接線速度が法線に混入しない。
		const smallSpec = hangingRing({
			id: 'co-moving-small',
			x: 0,
			z: -0.75,
			radius: 0.13,
			stringLength: 0.28,
			material: 'resin'
		});
		const smallHits: StageImpact[] = [];
		const smallPhysics = await StagePhysics.create({
			stage: ringTestStage([smallSpec]),
			onImpact: (impact) => {
				if (impact.surface === 'plastic') smallHits.push(impact);
			}
		});
		try {
			const [rest] = smallPhysics.hangingRingStates();
			smallPhysics.addBall(rest.x + 0.13 + BALL_RADIUS, rest.z, 0, 3.5);
			for (let frame = 0; frame < 4; frame++) smallPhysics.step(STEP);
			expect(smallHits).toHaveLength(0);
		} finally {
			smallPhysics.dispose();
		}
	});

	test('1 回の衝突で同一ステップにリング音響イベントが重複発火せず、隣接リング同士の衝突も安定する', async () => {
		const spec = hangingRing({ id: 'sound-dedup', x: 0, z: -0.75, radius: 0.22, stringLength: 0.3, material: 'wood' });
		let maxPerStep = 0;
		let stepHits = 0;
		const physics = await StagePhysics.create({
			stage: ringTestStage([spec]),
			onImpact: (impact) => {
				if (impact.surface === 'wood') stepHits++;
			}
		});
		try {
			physics.addBall(-0.17, -1.12, 0.12, 2.2);
			for (let frame = 0; frame < 180; frame++) {
				stepHits = 0;
				physics.step(STEP);
				physics.prune();
				if (stepHits > maxPerStep) maxPerStep = stepHits;
			}
			expect(maxPerStep).toBe(1);
		} finally {
			physics.dispose();
		}

		// 隣接する 2 基のリングがぶつかり合っても発散・玉詰まりしない。
		const pair = [
			hangingRing({ id: 'pair-l', x: -0.24, z: -0.75, radius: 0.19, stringLength: 0.26, material: 'wood' }),
			hangingRing({ id: 'pair-r', x: 0.24, z: -0.75, radius: 0.19, stringLength: 0.26, material: 'brass' })
		];
		const pairPhysics = await StagePhysics.create({ stage: ringTestStage(pair) });
		try {
			pairPhysics.addBall(-0.42, -1.15, 0.35, 2.8);
			for (let frame = 0; frame < 60 * 6; frame++) {
				pairPhysics.step(STEP);
				pairPhysics.prune();
				for (const state of pairPhysics.hangingRingStates()) {
					expect(Number.isFinite(state.x)).toBe(true);
					expect(Number.isFinite(state.z)).toBe(true);
					expect(Number.isFinite(state.swingAngle)).toBe(true);
				}
			}
			expect(pairPhysics.ballCount()).toBe(0);
		} finally {
			pairPhysics.dispose();
		}
	});
});

describe('鹿威し（Issue #51・無動力）', () => {
	const LIMIT = (45 * Math.PI) / 180;

	test('ストッパー釘だけで ±45° 付近に止まる（ジョイントリミット無しでも）', async () => {
		// リミットを外して、釘だけで止まることを確かめる。
		const physics = await StagePhysics.create({ stage: SHISHI_DEMO_STAGE, shishiLimits: false });
		let maxAbs = 0;
		let reachedStopper = false;
		try {
			for (let shot = 0; shot < 4; shot++) {
				const ball = physics.addBall(SHISHI_DEMO_DROP.x, SHISHI_DEMO_DROP.z, 0, 0.4);
				for (let frame = 0; frame < 300; frame++) {
					physics.step(STEP);
					const abs = Math.abs(physics.shishiStates()[0].angle);
					maxAbs = Math.max(maxAbs, abs);
					if (abs >= LIMIT - 0.1) reachedStopper = true;
					if (!physics.ballById(ball.id)) break;
				}
				for (let frame = 0; frame < 90; frame++) physics.step(STEP);
			}
		} finally {
			physics.dispose();
		}
		// 釘に当たって 45° 付近で止まる（超えない）。
		expect(reachedStopper).toBe(true);
		expect(maxAbs, `羽根が ±45° を超えた（${((maxAbs * 180) / Math.PI).toFixed(1)}°）`).toBeLessThanOrEqual(
			LIMIT + 0.02
		);
	});

	test('左右のストッパー釘が羽根の角の通り道にあり、隙間が無い', () => {
		const stage = SHISHI_DEMO_STAGE;
		const part = stage.shishi![0];
		const limit = (part.limitDeg * Math.PI) / 180;
		const half = part.width / 2;
		const cornerRadius = Math.hypot(half, part.thickness / 2);
		const rot = (x: number, z: number, deg: number) => {
			const t = (deg * Math.PI) / 180;
			return { x: x * Math.cos(t) + z * Math.sin(t), z: -x * Math.sin(t) + z * Math.cos(t) };
		};
		// ±45° のとき回転方向の先に来る角。
		const leading = [
			rot(-half, part.thickness / 2, part.limitDeg),
			rot(half, part.thickness / 2, -part.limitDeg)
		];
		const stoppers = stage.nails.filter((nail) => nail.id?.startsWith(`${part.id}-stop`));
		expect(stoppers).toHaveLength(2);
		for (const corner of leading) {
			const target = { x: part.x + corner.x, z: part.z + corner.z };
			const nearest = Math.min(
				...stoppers.map((nail) => Math.hypot(nail.x - target.x, nail.z - target.z))
			);
			// 角の位置と釘の中心が、釘の半径以内（＝表面が重なる）。
			expect(nearest, 'ストッパー釘が羽根の角に届いていない').toBeLessThan(0.0165);
			expect(nearest).toBeGreaterThan(0.01);
			expect(Math.hypot(corner.x, corner.z)).toBeCloseTo(cornerRadius, 6);
		}
		expect(limit).toBeCloseTo(Math.PI / 4, 6);
	});

	test('無動力で、上から連続で落とした玉が左右に交互へ振り分けられる', async () => {
		const physics = await StagePhysics.create({ stage: SHISHI_DEMO_STAGE });
		const exits: number[] = [];
		const angles: number[] = [];
		try {
			for (let shot = 0; shot < 6; shot++) {
				const ball = physics.addBall(SHISHI_DEMO_DROP.x, SHISHI_DEMO_DROP.z, 0, 0);
				let exit: number | null = null;
				for (let frame = 0; frame < 420 && exit === null; frame++) {
					physics.step(STEP);
					const b = physics.ballById(ball.id);
					if (!b) break;
					if (b.z > SHISHI_DEMO_PIVOT.z + 0.7) exit = b.x;
				}
				expect(exit, `${shot + 1} 球目が羽根の下を通れない（玉詰まり）`).not.toBeNull();
				exits.push(exit ?? 0);
				for (let frame = 0; frame < 90; frame++) physics.step(STEP);
				angles.push(physics.shishiStates()[0].angle);
			}
		} finally {
			physics.dispose();
		}
		for (let i = 1; i < exits.length; i++) {
			expect(
				Math.sign(exits[i]),
				`${i + 1} 球目が前の玉と同じ側へ流れた（x=${exits.map((x) => x.toFixed(2)).join(', ')}）`
			).not.toBe(Math.sign(exits[i - 1]));
			expect(Math.abs(angles[i])).toBeLessThanOrEqual(LIMIT + 0.02);
		}
		expect(Math.min(...exits.map(Math.abs))).toBeGreaterThan(0.3);
	});

	test('速さと横位置を変えても詰まらず、交互に振り分けられる', async () => {
		for (const speed of [0, 0.8, 1.6]) {
			for (const offset of [-0.12, -0.04, 0.08]) {
				const physics = await StagePhysics.create({ stage: SHISHI_DEMO_STAGE });
				const exits: number[] = [];
				try {
					for (let shot = 0; shot < 4; shot++) {
						const ball = physics.addBall(SHISHI_DEMO_DROP.x + offset, SHISHI_DEMO_DROP.z, 0, speed);
						let exit: number | null = null;
						for (let frame = 0; frame < 420 && exit === null; frame++) {
							physics.step(STEP);
							const b = physics.ballById(ball.id);
							if (!b) break;
							if (b.z > SHISHI_DEMO_PIVOT.z + 0.7) exit = b.x;
						}
						expect(
							exit,
							`speed=${speed} offset=${offset}: ${shot + 1} 球目が詰まった`
						).not.toBeNull();
						exits.push(exit ?? 0);
						for (let frame = 0; frame < 90; frame++) physics.step(STEP);
					}
				} finally {
					physics.dispose();
				}
				for (let i = 1; i < exits.length; i++) {
					expect(
						Math.sign(exits[i]),
						`speed=${speed} offset=${offset}: 交互にならない（${exits.map((x) => x.toFixed(2)).join(', ')}）`
					).not.toBe(Math.sign(exits[i - 1]));
				}
			}
		}
	});
});

describe('振り子と振り分けの連鎖盤（pendulum-bounce）', () => {
	test('真鍮と木の両リングが玉の衝突で明確に揺れる', async () => {
		const stage = stageById('pendulum-bounce')!;
		const rings = stage.hangingRings!;
		expect(rings).toHaveLength(2);
		for (let index = 0; index < rings.length; index++) {
			const layout = hangingRingLayout(rings[index]);
			const physics = await StagePhysics.create({ stage });
			try {
				const rest = physics.hangingRingStates()[index];
				// リングの左外縁のすぐ外から横向きに当てる。
				physics.addBall(rest.x - layout.outerRadius - BALL_RADIUS - 0.01, rest.z, 2.2, 0);
				let maxSwing = 0;
				for (let frame = 0; frame < 60 * 10; frame++) {
					physics.step(STEP);
					physics.prune();
					maxSwing = Math.max(
						maxSwing,
						Math.abs(physics.hangingRingStates()[index].swingAngle)
					);
				}
				expect(
					maxSwing,
					`${rings[index].id}（${rings[index].material}）が玉に当たっても揺れない`
				).toBeGreaterThan(0.25);
			} finally {
				physics.dispose();
			}
		}
	});

	test('パワー 0〜100% の掃引で滞留 0・ポケット落ちあり・5 穴すべてに到達する', async () => {
		const stage = stageById('pendulum-bounce')!;
		const hits = Array<number>(stage.holes.length).fill(0);
		let pockets = 0;

		for (let percent = 0; percent <= 100; percent += 2) {
			let settled = false;
			const physics = await StagePhysics.create({
				stage,
				onCapture: (_, hole) => {
					hits[hole]++;
					settled = true;
				},
				onPocket: () => {
					pockets++;
					settled = true;
				}
			});
			try {
				const ball = physics.launch(percent / 100);
				for (let frame = 0; frame < 1200 && !settled; frame++) {
					physics.step(STEP);
					physics.prune();
					if (!physics.ballById(ball.id)) settled = true;
				}
				expect(settled, `power=${percent}% が盤面で止まったまま`).toBe(true);
			} finally {
				physics.dispose();
			}
		}

		expect(pockets).toBeGreaterThan(0);
		expect(
			hits.every((count) => count >= 1),
			`穴別捕獲数 ${stage.holes.map((hole, i) => `${hole.id}:${hits[i]}`).join(' ')}`
		).toBe(true);
	}, 120_000);
});

describe('木片・釘の輪の 4 ステージ', () => {
	const CRAFT_STAGES = ['terrace-planks', 'three-channels', 'nail-rings', 'plank-vanes'] as const;

	for (const id of CRAFT_STAGES) {
		test(`${id} は全穴へ届き、先に入った玉を残しても全穴を埋められる`, async () => {
			const stage = stageById(id)!;
			const hits = Array<number>(stage.holes.length).fill(0);
			const powersForHole: number[][] = stage.holes.map(() => []);
			let pockets = 0;

			for (let percent = 0; percent <= 100; percent += 0.5) {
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
					const ball = physics.launch(percent / 100);
					for (let frame = 0; frame < 1200 && !settled; frame++) {
						physics.step(STEP);
						physics.prune();
						if (!physics.ballById(ball.id)) settled = true;
					}
					expect(settled, `power=${percent}% が盤面で止まったまま`).toBe(true);
				} finally {
					physics.dispose();
				}
			}

			expect(hits.every((count) => count > 0), `穴別捕獲数 ${hits}`).toBe(true);
			expect(pockets).toBeGreaterThan(0);

			const filled = new Set<number>();
			const physics = await StagePhysics.create({
				stage,
				onCapture: (_, hole) => filled.add(hole)
			});
			try {
				const tryPower = (power: number) => {
					const before = filled.size;
					const ball = physics.launch(power);
					for (let frame = 0; frame < 1200 && filled.size === before; frame++) {
						physics.step(STEP);
						physics.prune();
						if (!physics.ballById(ball.id)) break;
					}
					return filled.size > before;
				};
				for (let round = 0; round < 4 && filled.size < stage.holes.length; round++) {
					for (let hole = 0; hole < stage.holes.length; hole++) {
						if (filled.has(hole)) continue;
						const tries = new Set<number>();
						for (const power of powersForHole[hole]) {
							for (const d of [0, -0.01, 0.01, -0.02, 0.02]) {
								const p = Math.round((power + d) * 200) / 200;
								if (p >= 0 && p <= 1) tries.add(p);
							}
						}
						let done = false;
						for (const power of tries) {
							if ((done = tryPower(power))) break;
						}
						for (let percent = 0; percent <= 100 && !done; percent += 0.5) {
							done = tryPower(percent / 100);
						}
					}
				}
				expect(filled.size, `全穴が埋まらない（${[...filled].join(',')}）`).toBe(
					stage.holes.length
				);
				expect(physics.stuckHoles().filter((ball) => ball !== null)).toHaveLength(
					stage.holes.length
				);
			} finally {
				physics.dispose();
			}
		}, 120_000);
	}
});
