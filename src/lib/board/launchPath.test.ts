import { describe, expect, test } from 'bun:test';
import { BOARD } from './data';
import {
	createLiftPath,
	findLaunchCorridorViolations,
	freeFlightPoint,
	LIFT_SPEED,
	LIFT_TURN_RADIUS_MIN,
	liftAttachPoint,
	releaseSpeed,
	releaseVelocity
} from './launchPath';
import type { Board } from './types';

const path = createLiftPath(BOARD);

describe('リフトの経路（§5.2）', () => {
	test('レーン底から真上に上がり、90° 左へ曲がって放出点で終わる', () => {
		expect(path.attach.x).toBeCloseTo(BOARD.launch.lane.x + BOARD.launch.lane.width / 2, 6);
		expect(path.attach.y).toBeCloseTo(920, 0);
		expect(path.turnStart.x).toBeCloseTo(path.attach.x, 6);
		expect(path.turnStart.y).toBeLessThan(path.attach.y);
		expect(path.release.x).toBeCloseTo(BOARD.launch.point.x, 6);
		expect(path.release.y).toBeCloseTo(BOARD.launch.point.y, 6);
		expect(path.releaseDirection.x).toBeCloseTo(-1, 6);
		expect(path.releaseDirection.y).toBeCloseTo(0, 6);
	});

	test('曲がりの半径は 150px 以上', () => {
		expect(path.radius).toBeGreaterThanOrEqual(LIFT_TURN_RADIUS_MIN);
	});

	test('等速 1000px/s で所要は約 0.6 秒', () => {
		expect(path.speed).toBe(LIFT_SPEED);
		expect(path.duration).toBeGreaterThan(0.5);
		expect(path.duration).toBeLessThan(0.72);
	});

	test('距離の始点と終点はレーン底と放出点に一致する', () => {
		expect(path.at(0).point).toEqual(path.attach);
		expect(path.at(-100).point).toEqual(path.attach);
		expect(path.at(path.length).point.x).toBeCloseTo(path.release.x, 6);
		expect(path.at(path.length).point.y).toBeCloseTo(path.release.y, 6);
		expect(path.at(path.length + 500).point).toEqual(path.at(path.length).point);
	});

	test('進む向きは上→左へ変わり、位置は経路から外れない', () => {
		const first = path.at(10);
		expect(first.direction.x).toBeCloseTo(0, 6);
		expect(first.direction.y).toBeCloseTo(-1, 6);

		const end = path.at(path.length - 1);
		expect(end.direction.x).toBeLessThan(-0.99);
		expect(Math.abs(end.direction.y)).toBeLessThan(0.01);

		for (let d = 0; d <= path.length; d += 5) {
			const point = path.at(d).point;
			// 経路のどこでも、曲がり中心から半径だけ離れている（直線区間を除く）。
			if (d > path.attach.y - path.turnStart.y) {
				const radius = Math.hypot(point.x - path.turnCenter.x, point.y - path.turnCenter.y);
				expect(radius).toBeCloseTo(path.radius, 6);
			}
		}
	});

	test('直線区間では玉の中心がレーンの内法に収まる', () => {
		const lane = BOARD.launch.lane;
		const halfBall = BOARD.dimensions.ballRadius;
		const lineLength = path.attach.y - path.turnStart.y;
		for (let d = 0; d <= lineLength; d += 2) {
			const point = path.at(d).point;
			expect(point.x).toBeGreaterThan(lane.x + halfBall - 0.5);
			expect(point.x).toBeLessThan(lane.x + lane.width - halfBall + 0.5);
		}
	});

	test('曲がりは仕切りの上を通って左へ抜ける（シュートの管が壁の手前にある）', () => {
		// 放出点がレーン上端より上にあるので、曲がりは仕切り（x=1748）を y=420 より下で横切る。
		// リフトはキネマティックで衝突しない（§5.2）。見た目は真鍮の管を仕切りの手前に描く。
		const crossing = (() => {
			for (let d = path.attach.y - path.turnStart.y; d <= path.length; d += 1) {
				const point = path.at(d).point;
				if (point.x <= 1748) return point;
			}
			return null;
		})();
		expect(crossing).not.toBeNull();
		expect(crossing?.y).toBeGreaterThan(BOARD.launch.lane.y);
	});
});

describe('パワーと放出速度（§5.3）', () => {
	test('パワー 0..1 は 600..1500px/s に線形に対応する', () => {
		expect(releaseSpeed(BOARD, 0)).toBe(600);
		expect(releaseSpeed(BOARD, 0.5)).toBe(1050);
		expect(releaseSpeed(BOARD, 1)).toBe(1500);
		// 範囲外は丸める
		expect(releaseSpeed(BOARD, -1)).toBe(600);
		expect(releaseSpeed(BOARD, 2)).toBe(1500);
	});

	test('放出の向きは左と少し上（-powerSpeed, -180）', () => {
		expect(releaseVelocity(BOARD, 0)).toEqual({ x: -600, y: -180 });
		expect(releaseVelocity(BOARD, 1)).toEqual({ x: -1500, y: -180 });
	});

	test('山なりの頂点は 12px ほど上（天井に届かない）', () => {
		const start = freeFlightPoint(BOARD, 0.5, 0);
		const apex = freeFlightPoint(BOARD, 0.5, -BOARD.launch.vy / BOARD.dimensions.gravity);
		expect(start.y - apex.y).toBeGreaterThan(10);
		expect(start.y - apex.y).toBeLessThan(16);
	});
});

describe('飛翔帯の検証（§5.2「放出点のまわりに釘を置かない」）', () => {
	test('実盤面の放出点の飛翔帯には釘が無い', () => {
		expect(findLaunchCorridorViolations(BOARD)).toEqual([]);
	});

	test('飛翔帯に釘を置くと検出する（旧・第1列の右端 x=1092 の再現）', () => {
		const broken: Board = {
			...BOARD,
			elements: [
				...BOARD.elements,
				{
					id: 'peg-in-corridor',
					kind: 'peg',
					shape: { type: 'circle', center: { x: 1092, y: 400 }, radius: BOARD.dimensions.pegRadius },
					motion: { type: 'static' },
					solid: true
				}
			]
		};
		const violations = findLaunchCorridorViolations(broken);
		expect(violations.length).toBe(1);
		expect(violations[0].pegId).toBe('peg-in-corridor');
	});

	test('飛翔帯の終端は進入線（最初の釘の列から接触距離と余白を引いた高さ）', () => {
		// 進入線より下で釘に当たるのは正常な遊び。ここまで含めると釘の列そのものが違反になる。
		const rows = [
			...new Set(
				BOARD.elements
					.filter((element) => element.kind === 'peg' && element.shape.type === 'circle')
					.map((element) => (element.shape.type === 'circle' ? element.shape.center.y : 0))
					.filter((y) => y > BOARD.launch.point.y)
			)
		].sort((a, b) => a - b);
		const entryLine = rows[0] - BOARD.dimensions.ballRadius - BOARD.dimensions.pegRadius - 10;
		expect(entryLine).toBeGreaterThan(BOARD.launch.point.y);
		expect(findLaunchCorridorViolations(BOARD)).toEqual([]);
	});

	test('リフトの始点はレーンの内法から決まる', () => {
		const attach = liftAttachPoint(BOARD.launch.lane);
		expect(attach.x).toBeCloseTo(1810, 6);
		expect(attach.y).toBeCloseTo(920, 6);
	});
});
