import { describe, expect, test } from 'bun:test';
import {
	BALL_RADIUS_DESIGN,
	DESIGN_HEIGHT,
	DESIGN_WIDTH,
	FIXED_DT,
	RESTITUTION_BALL,
	RESTITUTION_WALL,
	createBoardLayout
} from '../config';
import { createBoardWorld } from './world';

const WIDTH = DESIGN_WIDTH;
const HEIGHT = DESIGN_HEIGHT;

function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
	return Math.hypot(a.x - b.x, a.y - b.y);
}

/** 玉が詰まっていないかを見るためのしきい値（px/s）。 */
const STUCK_SPEED = 25;

describe('盤面（Issue #30 の追加指示）', () => {
	test('玉の半径は 37.4（直径 74.8）で、画面サイズに比例する', () => {
		const layout = createBoardLayout(WIDTH, HEIGHT);
		expect(BALL_RADIUS_DESIGN).toBe(37.4);
		expect(layout.ballRadius).toBeCloseTo(37.4, 6);

		const half = createBoardLayout(WIDTH / 2, HEIGHT / 2);
		expect(half.ballRadius).toBeCloseTo(18.7, 6);
	});

	test('すべての釘の間を玉が通り抜けられる（表面間隔 > 玉の直径）', () => {
		const layout = createBoardLayout(WIDTH, HEIGHT);
		const ballDiameter = layout.ballRadius * 2;
		const surfaceGap = (a: number) => a - layout.pegRadius * 2;

		let minCenter = Number.POSITIVE_INFINITY;
		for (let i = 0; i < layout.pegs.length; i++) {
			for (let j = i + 1; j < layout.pegs.length; j++) {
				minCenter = Math.min(minCenter, distance(layout.pegs[i], layout.pegs[j]));
			}
		}

		// 同列の隣り合う釘（設計上の最小中心間隔 104.5）
		const row = layout.pegs
			.filter((peg) => Math.abs(peg.y - createBoardLayout(WIDTH, HEIGHT).pegs[0].y) < 1)
			.sort((a, b) => a.x - b.x);
		expect(surfaceGap(row[1].x - row[0].x)).toBeCloseTo(92.5, 1);
		expect(surfaceGap(row[1].x - row[0].x)).toBeGreaterThan(ballDiameter);

		// 列をずらした斜めの隣も含めた最小間隔（玉直径 74.8 より広い）
		expect(surfaceGap(minCenter)).toBeGreaterThan(ballDiameter);
		expect(surfaceGap(minCenter) - ballDiameter).toBeCloseTo(13.44, 1);

		// 最も近い 2 本の中点を玉の中心が通れる（中心間隔の半分 > 釘半径 + 玉半径）
		expect(minCenter / 2).toBeGreaterThan(layout.pegRadius + layout.ballRadius);
		expect(minCenter / 2 - (layout.pegRadius + layout.ballRadius)).toBeCloseTo(6.72, 1);
	});

	test('最も近い釘の間を実際に落下して通り抜ける（詰まらない）', async () => {
		const layout = createBoardLayout(WIDTH, HEIGHT);
		let best: [number, number] = [0, 1];
		let minCenter = Number.POSITIVE_INFINITY;
		for (let i = 0; i < layout.pegs.length; i++) {
			for (let j = i + 1; j < layout.pegs.length; j++) {
				const d = distance(layout.pegs[i], layout.pegs[j]);
				if (d < minCenter) {
					minCenter = d;
					best = [i, j];
				}
			}
		}
		const a = layout.pegs[best[0]];
		const b = layout.pegs[best[1]];
		const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };

		const world = await createBoardWorld(layout);
		// 釘の列の真上から落とす（真下の 2 本の間を通る）
		const handle = world.spawn(middle.x, middle.y + 180);
		expect(handle).not.toBeNull();

		let lowest = middle.y + 180;
		let previous = { x: middle.x, y: middle.y + 180 };
		let stuckFor = 0;
		let maxStuck = 0;
		/** 釘の列の下端。ここより下へ抜けたら「通り抜けた」。 */
		const rowBottom = middle.y - minCenter / 2;

		for (let step = 0; step < 360; step++) {
			world.step(FIXED_DT);
			const ball = world.balls().find((candidate) => candidate.id === handle?.id);
			if (!ball) break;
			lowest = Math.min(lowest, ball.y);
			const speed = Math.hypot(ball.x - previous.x, ball.y - previous.y) / FIXED_DT;
			previous = { x: ball.x, y: ball.y };
			// 詰まりを見るのは**釘の列の高さにいるあいだ**だけ。列を抜けた
			// あとは盤の外へ落ちるだけで、遅い瞬間があっても「詰まり」では
			// ない（列の下でゆっくり転がる玉を詰まりと数えると、CPU の
			// 違いで結果が変わる脆いテストになる。CI で実際に落ちた）。
			if (speed < STUCK_SPEED && ball.y > rowBottom) {
				stuckFor += FIXED_DT;
				maxStuck = Math.max(maxStuck, stuckFor);
			} else {
				stuckFor = 0;
			}
		}

		world.destroy();
		// 2 本の間（中心間隔 104.5）を抜けて、その列より下まで落ちている
		expect(lowest).toBeLessThan(rowBottom);
		// 釘の列の高さで 0.5 秒以上止まっていない（＝挟まっていない）。
		expect(maxStuck).toBeLessThan(0.5);
	});

	test('床は無く、下へ落ちた玉は範囲外回収で消える', async () => {
		const layout = createBoardLayout(WIDTH, HEIGHT);
		const bottom = -HEIGHT / 2;
		// 左右の縦の壁（右は内側と外側の 2 本）とアーチだけ（底辺をふさぐ水平の線分が無い）
		expect(layout.walls).toHaveLength(4);
		const hasFloor = layout.walls.some((line) =>
			line.some((point, index) => {
				const next = line[index + 1];
				return next !== undefined && Math.abs(point.y - bottom) < 1 && Math.abs(next.y - bottom) < 1;
			})
		);
		expect(hasFloor).toBe(false);

		const world = await createBoardWorld(layout);
		expect(world.spawn(0, -200)).not.toBeNull();

		let removed = false;
		for (let step = 0; step < 720; step++) {
			world.step(FIXED_DT);
			world.cull(WIDTH, HEIGHT);
			if (world.ballCount() === 0) {
				removed = true;
				break;
			}
		}
		world.destroy();
		expect(removed).toBe(true);
	});

	test('玉は画面右の外から真上に打ち出され、アーチに沿って盤面へ入る', async () => {
		const layout = createBoardLayout(WIDTH, HEIGHT);
		// 画面（1920）の右外、右の壁（x=1912）の上端（379）より下
		const track = { x: layout.track.start.x + WIDTH / 2, y: HEIGHT / 2 - layout.track.start.y };
		expect(track.x).toBeGreaterThan(WIDTH);
		expect(track.x).toBeGreaterThan(1912);
		expect(track.y).toBeGreaterThan(379);
		expect(track.x + layout.ballRadius).toBeGreaterThan(WIDTH);

		const world = await createBoardWorld(layout);
		const handle = world.launch(0.6, 0, 0);
		expect(handle).not.toBeNull();

		let startY = track.y;
		let highest = track.y;
		let lowest = track.y;
		let entered = false;
		let pegged = false;
		let resting = 0;
		let maxResting = 0;
		let previous: { x: number; y: number } | null = null;

		for (let step = 0; step < 1200; step++) {
			world.step(FIXED_DT);
			world.cull(WIDTH, HEIGHT);
			const ball = world.balls().find((candidate) => candidate.id === handle?.id);
			if (!ball) break;
			const designX = ball.x + WIDTH / 2;
			const designY = HEIGHT / 2 - ball.y;
			highest = Math.min(highest, designY);
			lowest = Math.max(lowest, designY);
			if (designX < 1900) entered = true;
			if (designX < 1912 && designY > 363) pegged = true;
			if (previous) {
				const speed = Math.hypot(ball.x - previous.x, ball.y - previous.y) / FIXED_DT;
				if (speed < 25) {
					resting += FIXED_DT;
					maxResting = Math.max(maxResting, resting);
				} else {
					resting = 0;
				}
			}
			previous = { x: ball.x, y: ball.y };
		}
		world.destroy();

		// 真上に上がり、アーチに当たって盤面へ入り、釘の列を抜けて下へ落ちる
		expect(startY - highest).toBeGreaterThan(150);
		expect(entered).toBe(true);
		expect(pegged).toBe(true);
		expect(maxResting).toBeLessThan(2);
		expect(lowest).toBeGreaterThan(363);
	});
});

describe('壁の当たり（Issue #32）', () => {
	/** 壁の中心線への最近点までの距離と、壁 → 点 の法線。 */
	function nearestWall(x: number, y: number, line: Vec2Like[]) {
		let best = { d: Infinity, nx: 0, ny: 0 };
		for (let i = 0; i < line.length - 1; i++) {
			const a = line[i];
			const b = line[i + 1];
			const dx = b.x - a.x;
			const dy = b.y - a.y;
			const lengthSq = dx * dx + dy * dy || 1;
			const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / lengthSq));
			const px = a.x + t * dx;
			const py = a.y + t * dy;
			const d = Math.hypot(x - px, y - py);
			if (d < best.d) best = { d, nx: (x - px) / (d || 1), ny: (y - py) / (d || 1) };
		}
		return best;
	}

	type Vec2Like = { x: number; y: number };

	test('壁の反発係数は 0（玉の 0.2 に引き上げられない）', async () => {
		expect(RESTITUTION_WALL).toBe(0);
		expect(RESTITUTION_BALL).toBeGreaterThan(0);
	});

	test.each([45, 30, 20])(
		'縦の壁へ %i° で当てても跳ね返らず、壁に沿って滑る',
		async (degrees) => {
			const layout = createBoardLayout(WIDTH, HEIGHT);
			const wall = layout.walls[0];
			const contactDistance = layout.ballRadius + layout.wallThickness / 2;
			// 左の壁（Figma の Line 1）の中心線から、内側の面までの距離
			const surface = wall[0].x + layout.wallThickness / 2;

			const world = await createBoardWorld(layout);
			const angle = (degrees * Math.PI) / 180;
			const speed = 2400;
			const handle = world.spawn(
				surface + layout.ballRadius + 150,
				0,
				{ x: -Math.sin(angle) * speed, y: -Math.cos(angle) * speed }
			);
			expect(handle).not.toBeNull();

			let contactStep = -1;
			let normal = { nx: 0, ny: 0 };
			let previous: Vec2Like | null = null;
			let maxOutward = 0;
			let maxGapWhileTouching = 0;

			for (let step = 0; step < 180; step++) {
				world.step(FIXED_DT);
				const ball = world.balls().find((candidate) => candidate.id === handle?.id);
				if (!ball) break;
				const nearest = nearestWall(ball.x, ball.y, wall);
				const gap = nearest.d - contactDistance;
				if (contactStep < 0 && gap < 1.5) {
					contactStep = step;
					normal = { nx: nearest.nx, ny: nearest.ny };
				}
				if (contactStep >= 0 && previous) {
					const velocity = {
						x: (ball.x - previous.x) / FIXED_DT,
						y: (ball.y - previous.y) / FIXED_DT
					};
					maxOutward = Math.max(maxOutward, velocity.x * normal.nx + velocity.y * normal.ny);
					maxGapWhileTouching = Math.max(maxGapWhileTouching, gap);
				}
				previous = { x: ball.x, y: ball.y };
				// 壁の下端（設計 1080）の丸めた端に触れる手前で止める
				if (ball.y < -HEIGHT / 2 + 120) break;
			}
			world.destroy();

			expect(contactStep).toBeGreaterThan(0);
			// 衝突前は 2400px/s で壁へ向かっていたが、衝突後に壁から離れる速度はほぼ 0
			expect(maxOutward).toBeLessThan(40);
			// 壁から離れず、沿って滑る
			expect(maxGapWhileTouching).toBeLessThan(3);
		}
	);

	test('高速でアーチに当たっても、壁に深くめり込んで押し戻されない', async () => {
		const layout = createBoardLayout(WIDTH, HEIGHT);
		const arch = layout.walls.find((line) => line.length > 2)!;
		const contactDistance = layout.ballRadius + layout.wallThickness / 2;

		const world = await createBoardWorld(layout);
		const handle = world.launch(1, 0, 0);
		expect(handle).not.toBeNull();

		let minGap = Infinity;
		let entered = false;
		let fellAwayBeforePegs = false;
		let previousY = layout.track.start.y;
		for (let step = 0; step < 240; step++) {
			world.step(FIXED_DT);
			const ball = world.balls().find((candidate) => candidate.id === handle?.id);
			if (!ball) break;
			const nearest = nearestWall(ball.x, ball.y, arch);
			const gap = nearest.d - contactDistance;
			minGap = Math.min(minGap, gap);
			const abovePegs = ball.y > layout.pegs[0].y + layout.ballRadius + layout.pegRadius;
			if (minGap < 1 && gap > layout.ballRadius && ball.y < previousY && abovePegs) {
				fellAwayBeforePegs = true;
			}
			previousY = ball.y;
			if (ball.x < WIDTH / 2 - 100) entered = true;
		}
		world.destroy();

		// 2600px/s でもめり込みは 2px 未満で、釘に触れる前にアーチを離れて落ちる。
		expect(minGap).toBeGreaterThan(-2);
		expect(fellAwayBeforePegs).toBe(true);
		// アーチに当たっても盤面へ入る（#30 の回帰）
		expect(entered).toBe(true);
	});
});
