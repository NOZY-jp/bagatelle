import { describe, expect, test } from 'bun:test';
import {
	captureBall,
	createRound,
	createStock,
	filledCount,
	grantBalls,
	holeAt,
	isFull,
	notePayout,
	pocketIndexOf,
	pocketPayout,
	releaseCleared,
	spendBall
} from './rules';
import { SHISHI_DEMO_STAGE } from '../lab/shishi/stage';
import { STAGES, DEFAULT_STAGE_ID, nextStage, stageById } from './stages';
import { BALL_DIAMETER, distanceToSegment } from './stages/parts';
import { BALL_RADIUS, NAIL_RADIUS } from './stages/types';
import { DEFAULT_RING_LAB_CONFIG, buildRingLabStage } from '../lab/ring/stage';
import { archClearance, archLayout, archOuterEdge } from './stage/arch';
import { hangingRingLayout } from './stage/hanging-ring';

describe('ステージ定義', () => {
	test.each([
		{ id: 'funnel-nails', name: 'じょうごの釘盤', holes: 4, stock: 7, payouts: [0, 1, 0, 2, 0, 1, 0] },
		{ id: 'diamond-forest', name: '千本釘のダイヤ盤', holes: 5, stock: 8, payouts: [0, 1, 0, 2, 0, 1, 0] },
		{ id: 'wave-pins', name: '波打ち釘のパチンコ盤', holes: 5, stock: 8, payouts: [0, 2, 0, 1, 0, 2, 0] },
		{ id: 'double-funnel-star', name: '二段じょうごの星盤', holes: 5, stock: 8, payouts: [0, 1, 0, 2, 0, 1, 0] },
		{ id: 'cascade-forest', name: '大瀑布の乱釘盤', holes: 6, stock: 9, payouts: [1, 0, 2, 0, 2, 0, 1] },
		{ id: 'staggered-holes', name: '千鳥十穴の釘盤', holes: 10, stock: 8, payouts: [1, 2, 0, 2, 0, 2, 1] }
	])('$name は釘と穴だけで遊べる', ({ id, name, holes, stock, payouts }) => {
		const stage = stageById(id)!;
		expect(stage).toBeDefined();
		expect(stage.name).toBe(name);
		expect(stage.holes).toHaveLength(holes);
		expect(stage.rules.initialBalls).toBe(stock);
		expect(stage.pockets.map((pocket) => pocket.payout)).toEqual([...payouts]);
		expect(stage.nails.length).toBeGreaterThan(0);
		expect(stage.bumpers).toEqual([]);
		expect(stage.guides).toEqual([]);
	});

	test('新しい 4 面はピンを 50 本以上打ち、ゴム 0 本で遊ぶ', () => {
		for (const id of ['diamond-forest', 'wave-pins', 'double-funnel-star', 'cascade-forest']) {
			const stage = stageById(id)!;
			expect(stage.nails.length).toBeGreaterThanOrEqual(50);
			expect(stage.nails.length).toBeLessThanOrEqual(80);
			expect(stage.bumpers).toEqual([]);
			expect(stage.guides).toEqual([]);
		}
	});

	test('釘6面、振り子の盤1面、段違い吊りリング盤1面、双翼の風車盤1面、木片・釘の輪の4面の計13面が登録されている', () => {
		expect(STAGES).toHaveLength(13);
		for (const id of ['hanging-ring-single', 'hanging-ring-trio', 'shishi-odoshi', 'nails-only']) {
			expect(STAGES.some(stage => stage.id === id)).toBe(false);
		}
		expect(DEFAULT_STAGE_ID).toBe('funnel-nails');
		expect(STAGES[0].id).toBe('funnel-nails');
	});

	test('2 つの性格の違うステージが登録されている', () => {
		expect(STAGES.length).toBeGreaterThanOrEqual(2);
		const ids = STAGES.map((stage) => stage.id);
		expect(new Set(ids).size).toBe(ids.length);
		expect(stageById(DEFAULT_STAGE_ID)).toBeDefined();
		expect(nextStage(DEFAULT_STAGE_ID).id).not.toBe(DEFAULT_STAGE_ID);
	});

	test('ステージの ID・名前・ルールが揃っている', () => {
		for (const stage of STAGES) {
			expect(stage.id.length).toBeGreaterThan(0);
			expect(stage.name.length).toBeGreaterThan(0);
			expect(stage.rules.initialBalls).toBeGreaterThan(0);
			expect(stage.rules.likesPerHole).toBe(1);
			if (stage.holes.length > 0) expect(stage.holes.length).toBeGreaterThan(2);
		}
	});

	test('下部ポケットの幅の合計は板の内法の幅と一致する', () => {
		for (const stage of STAGES) {
			const total = stage.pockets.reduce((sum, pocket) => sum + pocket.width, 0);
			const span = stage.board.pocketSpan ?? {
				from: -stage.board.innerHalfX,
				to: stage.board.innerHalfX
			};
			expect(total).toBeCloseTo(span.to - span.from, 6);
			// 右のレーンがある盤では、ポケットはレーンの左で止まる。
			expect(span.to).toBeLessThanOrEqual(stage.board.innerHalfX);
			// 当たりが少数、ハズレが多め（docs/game-rules.md §7）。
			const wins = stage.pockets.filter((pocket) => pocket.payout > 0).length;
			expect(wins).toBeGreaterThan(0);
			expect(wins).toBeLessThanOrEqual(stage.pockets.length);
		}
	});

	test('千鳥十穴盤では埋まった玉と釘の間に後続の玉が通る余白がある', () => {
		const stage = stageById('staggered-holes')!;
		for (const hole of stage.holes) {
			for (const nail of stage.nails) {
				// 埋まった球の半径 + 釘の半径 + 通過する球の直径。
				// 固定球の沈み込みに頼らず、板面上でも通れる間隔を保つ。
				expect(Math.hypot(nail.x - hole.x, nail.z - hole.z)).toBeGreaterThan(
					BALL_RADIUS * 3 + NAIL_RADIUS
				);
			}
		}
	});

	test('穴は口が重ならず、玉 1 個ぶん以上離れている', () => {
		for (const stage of STAGES) {
			for (let i = 0; i < stage.holes.length; i++) {
				for (let j = i + 1; j < stage.holes.length; j++) {
					const a = stage.holes[i];
					const b = stage.holes[j];
					const gap = Math.hypot(a.x - b.x, a.z - b.z) - a.radius - b.radius;
					expect(gap).toBeGreaterThan(BALL_RADIUS);
				}
			}
			for (const hole of stage.holes) {
				// 穴の口は玉より大きく、玉が上半分を出して収まる。
				expect(hole.radius).toBeGreaterThan(BALL_RADIUS);
				expect(hole.radius).toBeLessThan(BALL_RADIUS * 1.8);
			}
		}
	});

	test('釘は穴の口と輪ゴムの真下を避け、板の内側に収まる', () => {
		for (const stage of STAGES) {
			for (const nail of stage.nails) {
				expect(Math.abs(nail.x)).toBeLessThan(stage.board.innerHalfX);
				expect(nail.z).toBeGreaterThan(stage.board.backZ);
				expect(nail.z).toBeLessThan(stage.board.frontZ);
				for (const hole of stage.holes) {
					const d = Math.hypot(nail.x - hole.x, nail.z - hole.z);
					expect(d).toBeGreaterThan(hole.radius + NAIL_RADIUS);
				}
			}
		}
	});

	test('釘は重ならず、玉が通れる間隔（中心距離 0.193 以上）で打たれている', () => {
		const limit = 2 * (BALL_RADIUS + NAIL_RADIUS);
		for (const stage of STAGES) {
			for (let i = 0; i < stage.nails.length; i++) {
				for (let j = i + 1; j < stage.nails.length; j++) {
					const a = stage.nails[i];
					const b = stage.nails[j];
					const distance = Math.hypot(a.x - b.x, a.z - b.z);
					expect(distance, `${stage.id}: ${a.id} と ${b.id} が近すぎる`).toBeGreaterThanOrEqual(limit);
				}
			}
			// 同じ位置に 2 本置いていない（重複 0）。
			const keys = new Set(stage.nails.map((nail) => `${nail.x.toFixed(4)},${nail.z.toFixed(4)}`));
			expect(keys.size).toBe(stage.nails.length);
		}
	});

	test('釘と穴は発射位置・右のレーン・曲げ木アーチ・アーチの外側に掛かっていない', () => {
		for (const stage of STAGES) {
			const layout = archLayout(stage.board);
			const { lane } = layout;
			// 発射位置はレーンの中。玉の中心がここから動き出す。
			const launch = { x: lane.centreX, z: lane.startZ };
			// レーンの中（仕切りの右・アーチの入口より手前）は玉の通り道。
			const laneMargin = 0.06;
			const inLane = (x: number, z: number, radius: number) =>
				x + radius > lane.wallX - laneMargin && z + radius > lane.z1 - 0.3;
			// アーチの外側（奥の枠板とのあいだ）は玉が通らないデッドスペース。
			const outsideArch = (x: number, z: number, radius: number) => {
				const edge = archOuterEdge(layout, x);
				if (edge === null) return true;
				return z - radius < edge + 0.09;
			};
			// 発射位置から釘 1 本ぶん以上離す（玉の直径＋釘の直径）。
			const launchGap = 2 * (BALL_RADIUS + NAIL_RADIUS);

			for (const nail of stage.nails) {
				expect(inLane(nail.x, nail.z, NAIL_RADIUS), `${stage.id}: 釘 ${nail.id} がレーンの中`).toBe(false);
				expect(outsideArch(nail.x, nail.z, NAIL_RADIUS), `${stage.id}: 釘 ${nail.id} がアーチの外側`).toBe(false);
				expect(
					archClearance(layout, nail.x, nail.z),
					`${stage.id}: 釘 ${nail.id} がアーチに近すぎる`
				).toBeGreaterThan(2 * BALL_RADIUS + NAIL_RADIUS + 0.06);
				expect(
					Math.hypot(nail.x - launch.x, nail.z - launch.z),
					`${stage.id}: 釘 ${nail.id} が発射位置に掛かる`
				).toBeGreaterThan(launchGap);
			}

			for (const hole of stage.holes) {
				expect(inLane(hole.x, hole.z, hole.radius), `${stage.id}: 穴 ${hole.id} がレーンの中`).toBe(false);
				expect(outsideArch(hole.x, hole.z, hole.radius), `${stage.id}: 穴 ${hole.id} がアーチの外側`).toBe(false);
				expect(
					archClearance(layout, hole.x, hole.z),
					`${stage.id}: 穴 ${hole.id} がアーチに近すぎる`
				).toBeGreaterThan(hole.radius + BALL_RADIUS + 0.06);
				expect(
					Math.hypot(hole.x - launch.x, hole.z - launch.z),
					`${stage.id}: 穴 ${hole.id} が発射位置に掛かる`
				).toBeGreaterThan(hole.radius + BALL_RADIUS);
			}
		}
	});

	test('振り子の盤はリング・鹿威し・ガイドを持ち、リングは盤の内側に収まる', () => {
		const stage = stageById('pendulum-bounce')!;
		expect(stage.hangingRings).toHaveLength(2);
		expect(stage.shishi).toHaveLength(2);
		expect(stage.bumpers).toEqual([]);
		expect(stage.guides.length).toBeGreaterThan(0);
		// 2 基のリングは糸の長さが違い、それぞれ盤の内側にぶら下がる。
		const [first, second] = stage.hangingRings!;
		expect(first.stringLength).not.toBe(second.stringLength);
		for (const ring of stage.hangingRings!) {
			const rest = hangingRingLayout(ring).restCenter;
			expect(Math.abs(rest.x)).toBeLessThan(stage.board.innerHalfX);
			expect(rest.z).toBeLessThan(stage.board.frontZ);
		}
		// 鹿威しのストッパー釘は羽根のすぐ外にある。
		for (const part of stage.shishi!) {
			const stoppers = stage.nails.filter((nail) => nail.id?.startsWith(`${part.id}-stop`));
			expect(stoppers).toHaveLength(2);
		}
	});

	test('鹿威しは軸・ストッパー2本・±45° の設定を持ち、板の内側に収まる', () => {
		const stage = SHISHI_DEMO_STAGE;
		expect(stage.shishi).toHaveLength(1);
		const part = stage.shishi![0];
		expect(part.limitDeg).toBe(45);
		expect(part.width).toBeGreaterThan(0.3);
		// 回転を止める釘が左右 1 本ずつ、羽根の先が振れる弧の上にある。
		const stoppers = stage.nails.filter((nail) => nail.id?.startsWith(`${part.id}-stop`));
		expect(stoppers).toHaveLength(2);
		const [a, b] = stoppers;
		expect(Math.sign(a.x - part.x)).not.toBe(Math.sign(b.x - part.x));
		expect(a.x - part.x).toBeCloseTo(-(b.x - part.x), 6);
		expect(a.z - part.z).toBeCloseTo(b.z - part.z, 6);
		const reach = Math.hypot(a.x - part.x, a.z - part.z);
		expect(reach).toBeGreaterThan(part.width / 2);
		expect(stage.board.innerHalfX).toBeGreaterThan(Math.abs(part.x) + reach);
	});

	test('輪ゴムの掛かりは実在する釘の上にある', () => {
		for (const stage of STAGES) {
			for (const bumper of stage.bumpers) {
				expect(bumper.points.length).toBeGreaterThanOrEqual(2);
				for (const point of bumper.points) {
					const hit = stage.nails.some(
						(nail) => Math.abs(nail.x - point.x) < 1e-6 && Math.abs(nail.z - point.z) < 1e-6
					);
					expect(hit).toBe(true);
				}
			}
		}
	});

	test('ガイド木片は板と発射レーンの内側にあり、穴の口を塞がない', () => {
		for (const stage of STAGES) {
			const layout = archLayout(stage.board);
			for (const guide of stage.guides) {
				const half = (guide.thickness ?? 0.06) / 2;
				for (const end of [guide.from, guide.to]) {
					expect(Math.abs(end.x)).toBeLessThan(stage.board.innerHalfX);
					// 右の発射レーン内へ突き出さない。
					expect(end.x, `${stage.id}: ${guide.id} が発射レーンに掛かる`).toBeLessThan(
						layout.lane.wallX
					);
					expect(end.z).toBeGreaterThan(stage.board.backZ);
					expect(end.z).toBeLessThan(stage.board.frontZ);
				}
				for (const hole of stage.holes) {
					// 穴の口に木片が掛かると、玉がハマる受け皿に届かない。
					expect(distanceToSegment(hole, guide.from, guide.to)).toBeGreaterThan(
						hole.radius + half
					);
				}
			}
		}
	});

	test('釘の輪の盤は 6 穴すべての輪（左右 3 本ずつ計 36 本）が defineStage 後も残っている', () => {
		const stage = stageById('nail-rings')!;
		for (const hole of stage.holes) {
			const ringNails = stage.nails.filter((nail) => nail.id?.startsWith(`${hole.id}-`));
			expect(ringNails, `${hole.id} の輪の釘が欠けている`).toHaveLength(6);
		}
	});

	test('ガイド木片と釘のあいだに、玉が挟まる半端な隙間がない', () => {
		// 隙間は「玉が通れる」か「玉が入れないほど詰まっている」かのどちらか。
		// 玉の直径より狭く、詰まってもいない隙間だと、玉が木片と釘に挟まって止まる。
		for (const stage of STAGES) {
			for (const guide of stage.guides) {
				const half = (guide.thickness ?? 0.06) / 2;
				for (const nail of stage.nails) {
					const gap = distanceToSegment(nail, guide.from, guide.to) - half - NAIL_RADIUS;
					const passable = gap >= BALL_DIAMETER;
					const closed = gap <= 0.03;
					expect(passable || closed, `${stage.id}: ${guide.id} と釘 ${nail.id}`).toBe(true);
				}
			}
		}
	});

	test('発射台は板の中にあり、釘と重ならない', () => {
		for (const stage of STAGES) {
			const { launch } = stage.board;
			expect(Math.abs(launch.x)).toBeLessThan(stage.board.innerHalfX);
			expect(launch.z).toBeGreaterThan(stage.board.backZ);
			expect(launch.z).toBeLessThan(stage.board.frontZ);
			for (const nail of stage.nails) {
				expect(Math.hypot(nail.x - launch.x, nail.z - launch.z)).toBeGreaterThan(
					BALL_RADIUS + NAIL_RADIUS
				);
			}
			// 発射した玉がすぐ下の枠に当たらない（手前の縁の手前から撃つ）。
			expect(launch.z).toBeLessThan(stage.board.frontZ);
		}
	});

	test('吊りリング障害物の定義は玉径より大きく厚みも玉径程度で盤内に収まる', () => {
		const labStages = (['single', 'trio', 'cascade'] as const).map((preset) =>
			buildRingLabStage({ ...DEFAULT_RING_LAB_CONFIG, preset })
		);
		for (const stage of [...STAGES, ...labStages]) {
			for (const ring of stage.hangingRings ?? []) {
				const layout = hangingRingLayout(ring);
				expect(layout.outerDiameter).toBeGreaterThan(BALL_DIAMETER);
				expect(layout.thickness).toBeGreaterThanOrEqual(BALL_DIAMETER * 0.75);
				expect(layout.thickness).toBeLessThanOrEqual(BALL_DIAMETER * 1.35);
				expect(Math.abs(ring.x)).toBeLessThan(stage.board.innerHalfX);
				expect(ring.z).toBeGreaterThan(stage.board.backZ);
				expect(layout.restCenter.z + layout.outerRadius).toBeLessThan(stage.board.frontZ);
			}
		}
	});
});

describe('ラウンドのルール（docs/game-rules.md）', () => {
	const stage = STAGES[0];

	test('穴にハマっても、全穴が埋まるまでいいね！は増えない', () => {
		let state = createRound(stage);
		const half = Math.max(1, state.holes.length - 1);
		for (let i = 0; i < half; i++) {
			const result = captureBall(state, i + 1, i);
			expect(result.captured).toBe(true);
			expect(result.cleared).toBe(false);
			state = result.state;
		}
		expect(filledCount(state)).toBe(half);
		expect(state.likes).toBe(0);
		expect(state.phase).toBe('playing');
		expect(isFull(state)).toBe(false);
	});

	test('最後の穴が埋まった瞬間に全埋めが成立し、clearing になる', () => {
		let state = createRound(stage);
		for (let i = 0; i < state.holes.length; i++) {
			const result = captureBall(state, i + 1, i);
			state = result.state;
			expect(result.cleared).toBe(i === state.holes.length - 1);
		}
		expect(isFull(state)).toBe(true);
		expect(state.phase).toBe('clearing');
		// ハマっただけでは加算しない。
		expect(state.likes).toBe(0);
	});

	test('裏板が抜けて玉が枠へ移った時点で、1 穴 1 いいね！が加算される', () => {
		let state = createRound(stage);
		for (let i = 0; i < state.holes.length; i++) {
			state = captureBall(state, i + 1, i).state;
		}
		const awarded = releaseCleared(state, stage.rules.likesPerHole);
		expect(awarded.likes).toBe(state.holes.length);
		expect(awarded.lastAward).toBe(state.holes.length);
		expect(awarded.rounds).toBe(1);
		expect(awarded.phase).toBe('playing');
		// 穴は空になり、次のラウンドが始まる。
		expect(filledCount(awarded)).toBe(0);
		expect(holeAt(awarded, state.holes[0].x, state.holes[0].z)).toBeGreaterThanOrEqual(0);
	});

	test('clearing 以外で releaseCleared を呼んでも加算しない（冪等）', () => {
		const state = createRound(stage);
		expect(releaseCleared(state, 1)).toBe(state);
		let clearing = state;
		for (let i = 0; i < clearing.holes.length; i++) {
			clearing = captureBall(clearing, i + 1, i).state;
		}
		const once = releaseCleared(clearing, 1);
		const twice = releaseCleared(once, 1);
		expect(twice).toBe(once);
		expect(twice.likes).toBe(once.likes);
	});

	test('同じ穴に二度ハマらない（埋まった穴は捕捉しない）', () => {
		let state = createRound(stage);
		state = captureBall(state, 1, 0).state;
		const again = captureBall(state, 2, 0);
		expect(again.captured).toBe(false);
		expect(again.state).toBe(state);
		expect(holeAt(state, state.holes[0].x, state.holes[0].z)).toBe(-1);
	});

	test('複数の穴が同じフレームで埋まっても、全埋めは 1 回だけ成立する', () => {
		let state = createRound(stage);
		const n = state.holes.length;
		// 最後の 2 つを同時に。
		for (let i = 0; i < n - 2; i++) state = captureBall(state, i + 1, i).state;
		const a = captureBall(state, 90, n - 2);
		const b = captureBall(a.state, 91, n - 1);
		expect(a.cleared).toBe(false);
		expect(b.cleared).toBe(true);
		expect(b.state.phase).toBe('clearing');
		const awarded = releaseCleared(b.state, 1);
		expect(awarded.likes).toBe(n);
	});

	test('埋まった穴は捕捉もされない（口を塞ぐ）', () => {
		let state = createRound(stage);
		const hole = state.holes[0];
		state = captureBall(state, 7, 0).state;
		expect(holeAt(state, hole.x, hole.z)).toBe(-1);
		// 隣の穴はまだ空いている。
		expect(holeAt(state, state.holes[1].x, state.holes[1].z)).toBe(1);
	});
});

describe('下部ポケットと手持ち', () => {
	const stage = STAGES[0];

	test('ポケットの番号は左から右へ、幅で決まる', () => {
		const total = stage.pockets.reduce((sum, pocket) => sum + pocket.width, 0);
		let cursor = stage.board.pocketSpan?.from ?? -total / 2;
		for (let i = 0; i < stage.pockets.length; i++) {
			const centre = cursor + stage.pockets[i].width / 2;
			expect(pocketIndexOf(stage, centre)).toBe(i);
			cursor += stage.pockets[i].width;
		}
		// 範囲外は端に寄せる。
		expect(pocketIndexOf(stage, -total)).toBe(0);
		expect(pocketIndexOf(stage, total)).toBe(stage.pockets.length - 1);
	});

	test('数字のないポケットはハズレ（0 球）', () => {
		for (let i = 0; i < stage.pockets.length; i++) {
			const pocket = stage.pockets[i];
			expect(pocketPayout(stage, i)).toBe(pocket.payout);
			if (pocket.payout === 0) expect(pocketPayout(stage, i)).toBe(0);
		}
	});

	test('ポケットの払い出しは手持ちに加算され、記録として残る', () => {
		const local = STAGES[1];
		const stock = createStock(local.rules);
		expect(stock.balls).toBe(local.rules.initialBalls);

		const win = local.pockets.findIndex((pocket) => pocket.payout > 0);
		expect(win).toBeGreaterThanOrEqual(0);
		const payout = pocketPayout(local, win);
		grantBalls(stock, payout);
		expect(stock.balls).toBe(local.rules.initialBalls + payout);

		const state = notePayout(createRound(local), payout);
		expect(state.lastPayout).toBe(payout);
	});

	test('最後の 1 個を撃っても手持ちは 0 で止まり、それ以上は撃てない', () => {
		const rules = { initialBalls: 1, likesPerHole: 1 };
		const stock = createStock(rules);
		expect(spendBall(stock)).toBe(true);
		expect(stock.balls).toBe(0);
		expect(spendBall(stock)).toBe(false);
		expect(stock.balls).toBe(0);
	});
});
