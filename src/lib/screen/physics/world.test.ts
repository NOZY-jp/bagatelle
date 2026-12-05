import { describe, expect, test } from 'bun:test';
import {
	BALL_RADIUS_DESIGN,
	CEILING_APEXES_DESIGN,
	CEILING_APEX_Y_DESIGN,
	CEILING_CURVATURE,
	CEILING_END_Y_DESIGN,
	CEILING_FILLET_DESIGN,
	CEILING_SPEED,
	DIVIDER_X_DESIGN,
	DESIGN_HEIGHT,
	DESIGN_WIDTH,
	FIXED_DT,
	GRAVITY_Y,
	LAUNCH_SPEED,
	OUTER_WALL_LEFT_DESIGN,
	OUTER_WALL_RIGHT_DESIGN,
	PLAYFIELD_LEFT_DESIGN,
	PLAYFIELD_RIGHT_DESIGN,
	RESTITUTION_BALL,
	RESTITUTION_WALL,
	ceilingY,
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
		expect(surfaceGap(minCenter) - ballDiameter).toBeCloseTo(13.68, 1);

		// 最も近い 2 本の中点を玉の中心が通れる（中心間隔の半分 > 釘半径 + 玉半径）
		expect(minCenter / 2).toBeGreaterThan(layout.pegRadius + layout.ballRadius);
		expect(minCenter / 2 - (layout.pegRadius + layout.ballRadius)).toBeCloseTo(6.84, 1);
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

		for (let step = 0; step < 360; step++) {
			world.step(FIXED_DT);
			const ball = world.balls().find((candidate) => candidate.id === handle?.id);
			if (!ball) break;
			lowest = Math.min(lowest, ball.y);
			const speed = Math.hypot(ball.x - previous.x, ball.y - previous.y) / FIXED_DT;
			previous = { x: ball.x, y: ball.y };
			if (speed < STUCK_SPEED && ball.y > -HEIGHT / 2) {
				stuckFor += FIXED_DT;
				maxStuck = Math.max(maxStuck, stuckFor);
			} else {
				stuckFor = 0;
			}
		}

		world.destroy();
		// 2 本の間（中心間隔 104.5）を抜けて、その列より下まで落ちている
		expect(lowest).toBeLessThan(middle.y - minCenter / 2);
		expect(maxStuck).toBeLessThan(0.5);
	});

	test('床は無く、下へ落ちた玉は範囲外回収で消える', async () => {
		const layout = createBoardLayout(WIDTH, HEIGHT);
		const bottom = -HEIGHT / 2;
		// 左右の縦の壁（それぞれ内側と外側の 2 本）と中央の仕切り、フィールドごとの天井 2 本
		expect(layout.walls).toHaveLength(7);
		const hasFloor = layout.walls.some((line) =>
			line.some((point, index) => {
				const next = line[index + 1];
				return next !== undefined && Math.abs(point.y - bottom) < 1 && Math.abs(next.y - bottom) < 1;
			})
		);
		expect(hasFloor).toBe(false);

		const world = await createBoardWorld(layout);
		// 中央の仕切りを避けて、左のフィールドへ落とす
		expect(world.spawn(-300, -200)).not.toBeNull();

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
		const track = { x: layout.tracks.right.x + WIDTH / 2, y: HEIGHT / 2 - layout.tracks.right.y };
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
			// 盤面の左端（内側の壁）。玉は盤面側から左へ当てる
			const wall = layout.walls[1];
			const contactDistance = layout.ballRadius + layout.wallThickness / 2;
			// 内側の壁の中心線から、盤面側の面までの距離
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
		// 右のフィールドの天井（壁の並びの最後）
		const arch = layout.walls[layout.walls.length - 1];
		const contactDistance = layout.ballRadius + layout.wallThickness / 2;

		const world = await createBoardWorld(layout);
		const handle = world.launch(1, 0, 0, 'right');
		expect(handle).not.toBeNull();

		let minGap = Infinity;
		let entered = false;
		let touched = false;
		let separated = false;
		for (let step = 0; step < 240; step++) {
			world.step(FIXED_DT);
			const ball = world.balls().find((candidate) => candidate.id === handle?.id);
			if (!ball) break;
			const nearest = nearestWall(ball.x, ball.y, arch);
			const gap = nearest.d - contactDistance;
			minGap = Math.min(minGap, gap);
			if (gap < 1) touched = true;
			// 接触したあと、天井から離れて落ちる（吸い付かない）
			if (touched && gap > layout.ballRadius) separated = true;
			if (ball.x < WIDTH / 2 - 400) entered = true;
		}
		world.destroy();

		// 2600px/s でもめり込みは 2px 未満で、天井に当たったあとは離れて落ちる。
		expect(minGap).toBeGreaterThan(-2);
		expect(touched).toBe(true);
		expect(separated).toBe(true);
		// 天井に当たっても盤面へ入る
		expect(entered).toBe(true);
	});
});

describe('盤面（Issue #34 の中央分割と放物線天井）', () => {
	/** ワールド座標 → 図面座標。 */
	const toDesign = (point: { x: number; y: number }) => ({
		x: point.x + WIDTH / 2,
		y: HEIGHT / 2 - point.y
	});

	/** 天井の折れ線（点が 2 つより多い壁）を左右で取り出す。 */
	function ceilings(layout: ReturnType<typeof createBoardLayout>) {
		const lines = layout.walls.filter((line) => line.length > 2).map((line) => line.map(toDesign));
		expect(lines).toHaveLength(2);
		const left = lines.find((line) => line[line.length - 1].x <= DIVIDER_X_DESIGN + 0.01)!;
		const right = lines.find((line) => line[0].x >= DIVIDER_X_DESIGN - 0.01)!;
		return { left, right };
	}

	test('中央 x=960 の仕切りで盤面が左右に分かれている', () => {
		const layout = createBoardLayout(WIDTH, HEIGHT);
		const divider = layout.walls.find((line) =>
			line.every((point) => Math.abs(toDesign(point).x - DIVIDER_X_DESIGN) < 0.01)
		);
		expect(divider).toBeDefined();

		const ys = divider!.map((point) => toDesign(point).y).sort((a, b) => a - b);
		// 上端は 2 本の天井が合わさる谷、下端は画面の下端（床は無い）
		expect(ys[0]).toBeCloseTo(CEILING_END_Y_DESIGN, 6);
		expect(ys[ys.length - 1]).toBeCloseTo(HEIGHT, 6);

		// 盤面（8..1912）のちょうど中央が 960
		expect((PLAYFIELD_LEFT_DESIGN + PLAYFIELD_RIGHT_DESIGN) / 2).toBe(DIVIDER_X_DESIGN);
	});

	test('天井はフィールドごとに 1 本ずつあり、中央では共有しない', () => {
		const layout = createBoardLayout(WIDTH, HEIGHT);
		const { left, right } = ceilings(layout);

		// 左の天井は左のフィールド（外壁 -102 〜 仕切り 960）、右は 960 〜 2022 だけを通る
		expect(left[0].x).toBeCloseTo(OUTER_WALL_LEFT_DESIGN, 6);
		expect(left[left.length - 1].x).toBeCloseTo(DIVIDER_X_DESIGN, 6);
		expect(right[right.length - 1].x).toBeCloseTo(DIVIDER_X_DESIGN, 6);
		expect(right[0].x).toBeCloseTo(OUTER_WALL_RIGHT_DESIGN, 6);
		expect(Math.max(...left.map((point) => point.x))).toBeLessThanOrEqual(DIVIDER_X_DESIGN + 0.01);
		expect(Math.min(...right.map((point) => point.x))).toBeGreaterThanOrEqual(DIVIDER_X_DESIGN - 0.01);

		// 頂点は各フィールドの中央で、中央（960）は谷になる
		for (const [side, line] of [['left', left], ['right', right]] as const) {
			const apexX = CEILING_APEXES_DESIGN[side];
			const highest = line.reduce((best, point) => (point.y < best.y ? point : best));
			// 点列は 16px 刻みなので、頂点は最も近い点で見る（式そのものは ceilingY で確かめる）
			expect(Math.abs(highest.x - apexX)).toBeLessThan(16);
			expect(highest.y).toBeLessThan(CEILING_APEX_Y_DESIGN + 0.1);
			expect(ceilingY(apexX, side)).toBeCloseTo(CEILING_APEX_Y_DESIGN, 6);
		}
		expect(ceilingY(DIVIDER_X_DESIGN, 'left')).toBeCloseTo(CEILING_END_Y_DESIGN, 6);
		expect(ceilingY(DIVIDER_X_DESIGN, 'right')).toBeCloseTo(CEILING_END_Y_DESIGN, 6);
		// 左右は中央 x=960 について鏡像（同じ式で x を反転した点は同じ高さ）
		for (const x of [OUTER_WALL_LEFT_DESIGN, 0, 300, DIVIDER_X_DESIGN]) {
			expect(ceilingY(x, 'left')).toBeCloseTo(ceilingY(2 * DIVIDER_X_DESIGN - x, 'right'), 9);
		}
	});

	test('天井は GRAVITY_Y の放物線（a = g / 2u^2）', () => {
		const layout = createBoardLayout(WIDTH, HEIGHT);
		const { left, right } = ceilings(layout);

		for (const [side, line] of [['left', left], ['right', right]] as const) {
			// 中央のフィレット区間を除いた放物線の部分
			for (const point of line.filter(
				(point) => Math.abs(point.x - DIVIDER_X_DESIGN) > CEILING_FILLET_DESIGN + 15
			)) {
				expect(Math.abs(point.y - ceilingY(point.x, side))).toBeLessThan(0.01);
			}
			// 両端は同じ高さ（外壁の上端と仕切りの谷）
			expect(line[0].y).toBeCloseTo(CEILING_END_Y_DESIGN, 6);
			expect(line[line.length - 1].y).toBeCloseTo(CEILING_END_Y_DESIGN, 6);
		}

		// 曲率は a = g / (2u^2)。天井は現在の重力で水平速度 u の玉が描く軌道と同じ形
		expect(CEILING_CURVATURE).toBeCloseTo(
			Math.abs(GRAVITY_Y) / (2 * CEILING_SPEED ** 2),
			12
		);
		// その速さは発射速度の範囲内（0 < u < LAUNCH_SPEED）
		expect(CEILING_SPEED).toBeGreaterThan(0);
		expect(CEILING_SPEED).toBeLessThan(LAUNCH_SPEED);
	});

	test.each(['right', 'left'] as const)(
		'%s の通路から玉を入れられ、その側の盤面へ落ちる',
		async (side) => {
			const layout = createBoardLayout(WIDTH, HEIGHT);
			const world = await createBoardWorld(layout);
			const handle = world.launch(0.8, 0, 0, side);
			expect(handle).not.toBeNull();

			const sign = side === 'right' ? 1 : -1;
			// 盤面の内側へ 300px 以上入り、その側にとどまる
			let deepest = 0;
			let lowest = 0;
			let crossed = false;
			for (let step = 0; step < 900; step++) {
				world.step(FIXED_DT);
				const ball = world.balls().find((candidate) => candidate.id === handle?.id);
				if (!ball) break;
				const design = toDesign(ball);
				// 外側の壁からどれだけ盤面の内側へ入ったか
				deepest = Math.max(
					deepest,
					sign > 0 ? PLAYFIELD_RIGHT_DESIGN - design.x : design.x - PLAYFIELD_LEFT_DESIGN
				);
				lowest = Math.max(lowest, design.y);
				if (sign * (design.x - DIVIDER_X_DESIGN) < 0) crossed = true;
				world.cull(WIDTH, HEIGHT);
			}
			world.destroy();

			expect(deepest).toBeGreaterThan(300);
			expect(lowest).toBeGreaterThan(600);
			expect(crossed).toBe(false);
		}
	);

	test('左右同時に投げても、玉は中央の仕切りを越えない', async () => {
		const layout = createBoardLayout(WIDTH, HEIGHT);
		const world = await createBoardWorld(layout);
		const right = world.launch(0.9, 0, 0, 'right')!;
		const left = world.launch(0.9, 0, 0, 'left')!;
		const minGap = layout.wallThickness / 2 + layout.ballRadius;
		let closest = Infinity;

		for (let step = 0; step < 900; step++) {
			world.step(FIXED_DT);
			for (const ball of world.balls()) {
				const design = toDesign(ball);
				closest = Math.min(closest, Math.abs(design.x - DIVIDER_X_DESIGN));
				if (ball.id === right.id && design.x < DIVIDER_X_DESIGN) {
					throw new Error('右の玉が仕切りを越えた');
				}
				if (ball.id === left.id && design.x > DIVIDER_X_DESIGN) {
					throw new Error('左の玉が仕切りを越えた');
				}
			}
			world.cull(WIDTH, HEIGHT);
		}
		world.destroy();

		// 玉の中心は仕切りの面から半径 + 半厚より内側へは入れない
		expect(closest).toBeGreaterThanOrEqual(minGap - 1);
	});

	test('天井は放物線の当たり面で、2600px/s でもめり込まない', async () => {
		const layout = createBoardLayout(WIDTH, HEIGHT);
		const { right } = ceilings(layout);
		const contactDistance = layout.ballRadius + layout.wallThickness / 2;
		const world = await createBoardWorld(layout);
		const handle = world.launch(1, 0, 0, 'right')!;

		let minGap = Infinity;
		let touched = false;
		for (let step = 0; step < 240; step++) {
			world.step(FIXED_DT);
			const ball = world.balls().find((candidate) => candidate.id === handle.id);
			if (!ball) break;
			const design = toDesign(ball);
			let nearest = Infinity;
			for (let i = 0; i < right.length - 1; i++) {
				const a = right[i];
				const b = right[i + 1];
				const dx = b.x - a.x;
				const dy = b.y - a.y;
				const t = Math.max(
					0,
					Math.min(1, ((design.x - a.x) * dx + (design.y - a.y) * dy) / (dx * dx + dy * dy || 1))
				);
				nearest = Math.min(
					nearest,
					Math.hypot(design.x - (a.x + t * dx), design.y - (a.y + t * dy))
				);
			}
			const gap = nearest - contactDistance;
			minGap = Math.min(minGap, gap);
			if (gap < 1) touched = true;
		}
		world.destroy();

		expect(touched).toBe(true);
		expect(minGap).toBeGreaterThan(-2);
	});
});
