import { describe, expect, test } from 'bun:test';
import { BOARD, CLEARANCE } from './data';
import { distancePointSegment } from './geometry';
import {
	createTulipState,
	insideTulipBladeArea,
	insideTulipClosingArea,
	tickTulip,
	tulipBlades,
	tulipCaptureEnabled,
	tulipClosedBlades,
	tulipOpenBlades,
	tulipPoseAt,
	tulipPushDirection,
	tulipPushVelocity,
	tulipSpec,
	tulipSweptFans,
	tulipWarningPulse,
	TULIP_BLADE,
	TULIP_CYCLE_SECONDS,
	TULIP_CLOSE_DELAY_SECONDS,
	TULIP_MAX_BLINK_HZ,
	TULIP_MIN_ROOF_TILT_DEG,
	TULIP_OPEN_SECONDS,
	TULIP_WARNING_PULSE_HZ,
	TULIP_WARNING_SECONDS,
	type BladeBar
} from './tulip';

const TULIP = tulipSpec(BOARD);
if (!TULIP) throw new Error('盤面にチューリップが無い');
const { center, radius } = TULIP;
const BALL = BOARD.dimensions.ballRadius;

/** 羽根の中心線と点の距離（表面間は厚みの半分を引く）。 */
function bladeGap(bar: BladeBar, point: { x: number; y: number }): number {
	return distancePointSegment(point, bar.hinge, bar.tip) - bar.thickness / 2;
}

describe('チューリップの周期（§3.4・#17）', () => {
	test('8 秒周期で、閉 → 予告(1秒) → 開(2.5秒) の順に回る', () => {
		expect(TULIP_CYCLE_SECONDS).toBe(8);
		expect(TULIP_OPEN_SECONDS).toBe(2.5);
		expect(TULIP_WARNING_SECONDS).toBe(1);

		// 位相の変わり目（4.5 秒で予告、5.5 秒で開、8.0 秒で閉に戻る）。
		expect(tulipPoseAt(0).phase).toBe('closed');
		expect(tulipPoseAt(4.4).phase).toBe('closed');
		expect(tulipPoseAt(4.5).phase).toBe('warning');
		expect(tulipPoseAt(5.4).phase).toBe('warning');
		expect(tulipPoseAt(5.5).phase).toBe('open');
		expect(tulipPoseAt(7.9).phase).toBe('open');
		expect(tulipPoseAt(8).phase).toBe('closed');
		expect(tulipPoseAt(8 + 5.5).phase).toBe('open');

		// 開いている長さは 2.5 秒（5.5..8.0）。
		expect(tulipPoseAt(5.5).openRemaining).toBeCloseTo(TULIP_OPEN_SECONDS, 6);
		expect(tulipPoseAt(7.75).openRemaining).toBeCloseTo(0.25, 6);
		expect(tulipPoseAt(3).openRemaining).toBe(0);

		// 予告は開く前の 1 秒だけ。進行は 0→1。
		expect(tulipPoseAt(4.5).warningProgress).toBeCloseTo(0, 6);
		expect(tulipPoseAt(5.0).warningProgress).toBeCloseTo(0.5, 6);
		expect(tulipPoseAt(6).warningProgress).toBe(0);

		// 1 周期を 0.01 秒刻みで数えても、開は 2.5 秒・予告は 1 秒。
		let openSeconds = 0;
		let warningSeconds = 0;
		for (let t = 0; t < TULIP_CYCLE_SECONDS; t += 0.01) {
			const pose = tulipPoseAt(t);
			if (pose.phase === 'open') openSeconds += 0.01;
			if (pose.phase === 'warning') warningSeconds += 0.01;
		}
		expect(openSeconds).toBeCloseTo(2.5, 2);
		expect(warningSeconds).toBeCloseTo(1, 2);
	});

	test('羽根は開いている間だけ全開になり、そのときだけ捕捉できる', () => {
		expect(tulipPoseAt(1).openness).toBe(0);
		expect(tulipPoseAt(6).openness).toBe(1);
		expect(tulipCaptureEnabled(createTulipState())).toBe(false);

		const open = tickTulip(createTulipState(), 6, { blocked: false }).state;
		expect(open.openness).toBe(1);
		expect(tulipCaptureEnabled(open)).toBe(true);

		// 開閉の途中（全開でない）は捕捉しない。
		const ramping = tickTulip(createTulipState(), 5.56, { blocked: false }).state;
		expect(ramping.openness).toBeGreaterThan(0);
		expect(ramping.openness).toBeLessThan(1);
		expect(tulipCaptureEnabled(ramping)).toBe(false);
	});

	test('予告の点滅は 3Hz 以下', () => {
		expect(TULIP_WARNING_PULSE_HZ).toBeLessThanOrEqual(TULIP_MAX_BLINK_HZ);
		// 1 秒間で 0.5 を下から上へ横切る回数 = 点滅の周波数。
		let cycles = 0;
		const step = 0.0005;
		for (let t = step; t < 1 + step; t += step) {
			const previous = tulipWarningPulse(t - step);
			const current = tulipWarningPulse(t);
			if (previous < 0.5 && current >= 0.5) cycles++;
		}
		expect(cycles).toBe(TULIP_WARNING_PULSE_HZ);
		expect(cycles).toBeLessThanOrEqual(TULIP_MAX_BLINK_HZ);
		expect(tulipWarningPulse(0)).toBeCloseTo(0, 6);
	});
});

describe('羽根の形（閉時は屋根・開時は左右へ退く）', () => {
	test('閉じた屋根は口の上をふさぎ、中央が高く左右へ傾く', () => {
		const { left, right } = tulipClosedBlades(center, radius);

		// 中央（軸）が高く、先端は口の縁の高さまで下る。
		expect(right.hinge.y).toBeLessThan(center.y - 10);
		expect(Math.min(right.tip.y, left.tip.y)).toBeGreaterThan(right.hinge.y + 10);

		// 屋根の傾きは 8° 以上（玉が止まる平坦な場所を作らない）。
		const tilt = (Math.atan2(right.tip.y - right.hinge.y, right.tip.x - right.hinge.x) * 180) / Math.PI;
		expect(tilt).toBeGreaterThanOrEqual(TULIP_MIN_ROOF_TILT_DEG);

		// 2 枚は中央の軸で接し、先端は口の左右の縁（すき間が無い）。
		expect(left.hinge.x).toBeCloseTo(center.x, 6);
		expect(right.hinge.x).toBeCloseTo(center.x, 6);
		expect(left.hinge.y).toBeCloseTo(right.hinge.y, 6);
		expect(left.tip.x).toBeCloseTo(center.x - radius, 6);
		expect(right.tip.x).toBeCloseTo(center.x + radius, 6);
		expect(right.tip.y).toBeCloseTo(center.y, 6);
		expect(left.tip.y).toBeCloseTo(center.y, 6);

		// 屋根は口の横幅いっぱいに架かり、口の縁の高さの線との差は玉の半径未満
		// （＝玉が屋根と縁の間をすり抜けられない）。
		for (let x = center.x - radius; x <= center.x + radius; x += 1) {
			const point = { x, y: center.y };
			const nearest = Math.min(
				distancePointSegment(point, left.hinge, left.tip),
				distancePointSegment(point, right.hinge, right.tip)
			);
			expect(nearest).toBeLessThanOrEqual(BALL);
		}

		// 屋根の頂点は口の中心より十分に上（玉の半径の 1/2 以上）にあり、玉は載っても
		// 傾斜で左右へ転がる（中央で静止しない）。
		const roofApex = left.hinge.y - TULIP_BLADE.thickness / 2;
		expect(center.y - roofApex).toBeGreaterThan(BALL * 0.5);
	});

	test('開いた羽根は左右へ退き、玉の中心が入る口の上半分を空ける', () => {
		const { left, right } = tulipOpenBlades(center, radius);
		for (const bar of [left, right]) {
			// 閉じた屋根（先端が口の縁）より下へ退く。
			expect(bar.tip.y).toBeGreaterThan(center.y);
		}
		// 2 枚は左右に開く（重ならない）。
		expect(right.tip.x - left.tip.x).toBeGreaterThan(TULIP_BLADE.thickness);
		expect(right.tip.x).toBeGreaterThan(center.x);
		expect(left.tip.x).toBeLessThan(center.x);

		// 開いた羽根は軸より下だけ。玉の中心が入る口の上半分（捕捉円の上端 y=630）は、
		// 羽根の面（軸 + 厚みの半分）より 8px 以上上に空いている。
		for (const bar of [left, right]) {
			expect(bar.hinge.y).toBeCloseTo(bar.tip.y - (bar.tip.y - bar.hinge.y), 6);
			expect(bar.tip.y).toBeGreaterThan(bar.hinge.y);
		}
		const jointSurface = right.hinge.y - TULIP_BLADE.thickness / 2;
		expect(jointSurface - (center.y - radius)).toBeGreaterThan(8);
	});

	test('左右の羽根は x = 中心 について対称', () => {
		for (const openness of [0, 0.3, 0.5, 1]) {
			const { left, right } = tulipBlades(center, radius, openness);
			expect(left.hinge.x + right.hinge.x).toBeCloseTo(center.x * 2, 6);
			expect(left.tip.x + right.tip.x).toBeCloseTo(center.x * 2, 6);
			expect(left.tip.y).toBeCloseTo(right.tip.y, 6);
		}
	});

	test('羽根の掃過域は釘・他の穴・レーンから玉の半径ぶん離れている', () => {
		const fans = tulipSweptFans(center, radius);
		expect(fans).toHaveLength(2);

		const others = BOARD.elements.filter(
			(element) => element.kind === 'peg' || element.kind === 'pocket'
		);
		expect(others.length).toBeGreaterThan(20);

		for (const element of others) {
			if (element.shape.type !== 'circle') continue;
			const required =
				element.kind === 'peg'
					? CLEARANCE.pegToMovingPart
					: CLEARANCE.pocketToMovingPart;
			for (const fan of fans) {
				// 扇形の外側の辺までの距離（玉の中心が通れる余白）を測る。
				const gap = fanGap(fan, element.shape.center) - element.shape.radius;
				expect(gap).toBeGreaterThanOrEqual(required);
			}
		}

		// 掃過域は口のまわり（半径 + 8px）に収まる（閉じたチューリップを障害物として扱う
		// #11 のモデルと矛盾しない）。
		for (const fan of fans) {
			for (const point of fan) {
				const distance = Math.hypot(point.x - center.x, point.y - center.y);
				expect(distance).toBeLessThanOrEqual(radius + TULIP_BLADE.envelopeAllowance);
			}
		}

		// 発射レーンにも掛からない。
		const lane = BOARD.launch.lane;
		for (const fan of fans) {
			for (const point of fan) {
				const insideLane =
					point.x > lane.x &&
					point.x < lane.x + lane.width &&
					point.y > lane.y &&
					point.y < lane.y + lane.height;
				expect(insideLane).toBe(false);
			}
		}
	});

	test('掃引の「羽根の上」の判定は、羽根の掃過域の近くだけを拾う', () => {
		// 閉じた屋根の真上（玉の中心が載る位置）。
		expect(insideTulipBladeArea(center, radius, BALL, { x: center.x, y: center.y - 60 })).toBe(true);
		// 口の中心も羽根の掃過域（開閉の途中で羽根が通る）。
		expect(insideTulipBladeArea(center, radius, BALL, { ...center })).toBe(true);
		// ずっと下の受け皿は拾わない。
		expect(insideTulipBladeArea(center, radius, BALL, { x: center.x, y: 930 })).toBe(false);
		// 右の釘の列も拾わない。
		expect(insideTulipBladeArea(center, radius, BALL, { x: 1314, y: 770 })).toBe(false);
	});

});

/** 多角形（扇形）の外側までの距離。内側なら 0。 */
function fanGap(fan: { x: number; y: number }[], point: { x: number; y: number }): number {
	// 扇形はヒンジを頂点とする凸なので、点が内側なら 0、外側なら辺までの最短距離。
	let inside = true;
	let nearest = Infinity;
	for (let i = 0; i < fan.length; i++) {
		const a = fan[i];
		const b = fan[(i + 1) % fan.length];
		nearest = Math.min(nearest, distancePointSegment(point, a, b));
		const cross = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
		if (cross < 0) inside = false;
	}
	return inside ? 0 : nearest;
}

describe('閉じる瞬間に玉を挟まない（#17）', () => {
	test('閉じ始めに羽根の上に玉がいれば 0.3 秒遅らせ、その間は全開のまま', () => {
		// 閉じる直前（7.8 秒 = 開）から進める。
		let state = tickTulip(createTulipState(), 7.8, { blocked: false }).state;
		expect(tulipCaptureEnabled(state)).toBe(true);

		// 閉じ始め（7.88 秒から羽根が閉じ始める）に玉がいると遅延する。
		const step = 1 / 120;
		let delayed = false;
		let heldOpen = 0;
		let firstPush = false;
		for (let i = 0; i < 200; i++) {
			const tick = tickTulip(state, step, { blocked: true });
			state = tick.state;
			if (tick.delayed) delayed = true;
			if (state.hold > 0) {
				heldOpen += step;
				expect(state.openness).toBe(1);
			}
			if (tick.push) {
				firstPush = true;
				break;
			}
		}

		expect(delayed).toBe(true);
		expect(firstPush).toBe(true);
		// 0.3 秒ぶん開いたままだった（±1 ステップ）。
		expect(heldOpen).toBeGreaterThanOrEqual(TULIP_CLOSE_DELAY_SECONDS - step);
		expect(heldOpen).toBeLessThanOrEqual(TULIP_CLOSE_DELAY_SECONDS + step);
		// 押したあとは閉じる。
		expect(state.openness).toBe(0);
	});

	test('玉がいなければ遅らせない', () => {
		let state = tickTulip(createTulipState(), 7.8, { blocked: false }).state;
		const step = 1 / 120;
		let delayed = false;
		for (let i = 0; i < 100; i++) {
			const tick = tickTulip(state, step, { blocked: false });
			state = tick.state;
			if (tick.delayed) delayed = true;
		}
		expect(delayed).toBe(false);
		expect(state.openness).toBe(0);
		expect(state.hold).toBe(0);
	});

	test('遅延は周期ごとに 1 回だけ（居座り続けても開閉は止まらない）', () => {
		let state = createTulipState();
		const step = 1 / 120;
		let delays = 0;
		let pushes = 0;
		// 2 周期ぶん（閉じ遅延の 0.3 秒を含む）、ずっと玉が居座る。
		for (let i = 0; i < Math.ceil((TULIP_CYCLE_SECONDS * 2 + 1) / step); i++) {
			const tick = tickTulip(state, step, { blocked: true });
			state = tick.state;
			if (tick.delayed) delays++;
			if (tick.push) pushes++;
		}
		expect(delays).toBe(2);
		expect(pushes).toBe(2);
		// 2 周期目の開は来ている（止まっていない）。
		expect(tulipPoseAt(state.elapsed - step).openRemaining).toBeGreaterThanOrEqual(0);
	});

	test('閉じる場所の判定は口の半径 + 玉の半径の内側', () => {
		expect(insideTulipClosingArea(center, radius, BALL, { ...center })).toBe(true);
		expect(insideTulipClosingArea(center, radius, BALL, { x: center.x, y: center.y - 60 })).toBe(true);
		expect(
			insideTulipClosingArea(center, radius, BALL, { x: center.x, y: center.y - radius - BALL - 1 })
		).toBe(false);

		// 押す向きは口の中心から外へ。
		expect(tulipPushDirection(center, { x: center.x + 10, y: center.y })).toBe(1);
		expect(tulipPushDirection(center, { x: center.x - 10, y: center.y })).toBe(-1);

		// 押す速度は横だけ変え、縦はそのまま（玉を消さずに横へ小さく押す）。
		const right = tulipPushVelocity(center, { x: center.x + 30, y: center.y }, { x: -12, y: 340 });
		expect(right.x).toBe(220);
		expect(right.y).toBe(340);
		const left = tulipPushVelocity(center, { x: center.x - 30, y: center.y }, { x: 12, y: 340 });
		expect(left.x).toBe(-220);
		expect(left.y).toBe(340);
	});
});
