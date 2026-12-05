import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import {
	DEFAULT_RING_LAB_CONFIG,
	buildRingLabStage,
	ringDropShot,
	type RingLabPreset
} from '../../lab/ring/stage';
import { STAGES } from '../stages';
import {
	BALL_DIAMETER,
	defineStage,
	hangingRing,
	hangingRingZone,
	keepClear
} from '../stages/parts';
import { BALL_RADIUS, BOARD_THICKNESS, NAIL_RADIUS } from '../stages/types';
import {
	DEFAULT_RING_RADIUS,
	DEFAULT_RING_STRING_LENGTH,
	DEFAULT_RING_THICKNESS,
	MAX_RING_INITIAL_ANGLE,
	MAX_RING_THICKNESS,
	MIN_RING_RADIUS,
	MIN_RING_THICKNESS,
	RING_BOARD_CLEARANCE,
	RING_COLLIDER_SEGMENTS,
	hangingRingInitialPose,
	hangingRingLayout
} from './hanging-ring';
import { createHangingRingField, createRingKnotGeometry } from './hanging-ring-mesh';

describe('吊りリング障害物の寸法とビルダー（Issue #53）', () => {
	test('既定寸法は外径が玉の直径より大きく、厚みが玉の直径に一致する', () => {
		const spec = hangingRing({ id: 'hero', x: 0, z: -0.5 });
		const layout = hangingRingLayout(spec);

		expect(spec.radius).toBe(DEFAULT_RING_RADIUS);
		expect(layout.outerDiameter).toBeGreaterThan(BALL_DIAMETER);
		expect(layout.innerRadius).toBeGreaterThan(0);
		expect(layout.innerRadius).toBeLessThan(layout.outerRadius);
		expect(layout.thickness).toBeCloseTo(BALL_DIAMETER, 6);
		expect(layout.thickness).toBe(DEFAULT_RING_THICKNESS);
		expect(layout.bottomY).toBeCloseTo(BOARD_THICKNESS + RING_BOARD_CLEARANCE, 6);
		expect(layout.centerY).toBeCloseTo(BOARD_THICKNESS + RING_BOARD_CLEARANCE + BALL_RADIUS, 6);
		expect(layout.collisionSegments).toHaveLength(RING_COLLIDER_SEGMENTS);
	});

	test('リングの大きさ・糸の長さ・素材・減衰をパラメータで設定できる', () => {
		const small = hangingRingLayout(
			hangingRing({ id: 'small', x: -0.5, z: -0.4, radius: 0.14, stringLength: 0.16, material: 'resin' })
		);
		const large = hangingRingLayout(
			hangingRing({ id: 'large', x: 0.5, z: -0.4, radius: 0.3, stringLength: 0.44, material: 'brass', damping: 0.3 })
		);

		expect(small.outerRadius).toBeCloseTo(0.14, 6);
		expect(small.outerDiameter).toBeGreaterThan(BALL_DIAMETER);
		expect(large.outerRadius).toBeCloseTo(0.3, 6);
		expect(large.outerDiameter).toBeGreaterThan(small.outerDiameter);
		expect(large.stringLength).toBeCloseTo(0.44, 6);
		expect(large.pendulumLength).toBeGreaterThan(small.pendulumLength);
		expect(large.mass).toBeGreaterThan(small.mass);
		expect(large.damping).toBeCloseTo(0.3, 6);
		expect(small.material).toBe('resin');
		expect(large.material).toBe('brass');
	});

	test('安全下限より小さい半径が渡されても玉の直径より大きい外径を保つ', () => {
		const layout = hangingRingLayout({ id: 'tiny', x: 0, z: 0, radius: 0.04 });
		expect(layout.outerRadius).toBe(MIN_RING_RADIUS);
		expect(layout.outerDiameter).toBeGreaterThan(BALL_DIAMETER);
	});

	test('非有限値・盤面スケール超過・正でない質量は RangeError で拒否し、厚みと初期角は安全範囲へ収める', () => {
		expect(() => hangingRingLayout({ id: 'bad-x', x: Number.NaN, z: 0, radius: 0.2 })).toThrow(RangeError);
		expect(() => hangingRingLayout({ id: 'huge-x', x: 1e40, z: 0, radius: 0.2 })).toThrow(RangeError);
		expect(() => hangingRingLayout({ id: 'bad-r', x: 0, z: 0, radius: Number.POSITIVE_INFINITY })).toThrow(
			RangeError
		);
		expect(() => hangingRingLayout({ id: 'huge-r', x: 0, z: 0, radius: 1e200 })).toThrow(RangeError);
		expect(() => hangingRingLayout({ id: 'bad-l', x: 0, z: 0, radius: 0.2, stringLength: Number.NaN })).toThrow(
			RangeError
		);
		expect(() => hangingRingLayout({ id: 'huge-l', x: 0, z: 0, radius: 0.2, stringLength: 1e100 })).toThrow(
			RangeError
		);
		expect(() => hangingRingLayout({ id: 'bad-m', x: 0, z: 0, radius: 0.2, mass: 0 })).toThrow(RangeError);
		expect(() => hangingRingLayout({ id: 'neg-m', x: 0, z: 0, radius: 0.2, mass: -0.01 })).toThrow(RangeError);
		expect(() => hangingRingLayout({ id: 'huge-m', x: 0, z: 0, radius: 0.2, mass: 1e200 })).toThrow(RangeError);
		expect(() => hangingRingLayout({ id: 'huge-d', x: 0, z: 0, radius: 0.2, damping: 100 })).toThrow(RangeError);

		const thin = hangingRingLayout({ id: 'thin', x: 0, z: 0, radius: 0.22, thickness: 0.08 });
		const thick = hangingRingLayout({ id: 'thick', x: 0, z: 0, radius: 0.22, thickness: 0.4 });
		expect(thin.thickness).toBeCloseTo(MIN_RING_THICKNESS, 6);
		expect(thick.thickness).toBeCloseTo(MAX_RING_THICKNESS, 6);

		const flipped = hangingRingLayout({ id: 'flip', x: 0, z: 0, radius: 0.22, initialAngle: Math.PI });
		expect(Math.abs(flipped.initialAngle)).toBeLessThanOrEqual(MAX_RING_INITIAL_ANGLE + 1e-6);
	});

	test('初期姿勢は支点から糸長＋外半径だけ下流（+z）に垂れ下がる', () => {
		const spec = hangingRing({ id: 'rest', x: 0.2, z: -0.6, radius: 0.22, stringLength: 0.3 });
		const pose = hangingRingInitialPose(spec);

		expect(pose.x).toBeCloseTo(0.2, 6);
		expect(pose.z).toBeCloseTo(-0.6 + 0.3 + 0.22, 6);
		expect(pose.knotX).toBeCloseTo(0.2, 6);
		expect(pose.knotZ).toBeCloseTo(-0.6 + 0.3, 6);
		expect(pose.swingAngle).toBeCloseTo(0, 6);
		expect(pose.tautness).toBe(1);
	});

	test('hangingRingZone は支点釘と指定最大角の両端・弧の全域を除外し、遠方の釘は残す', () => {
		const ring = hangingRing({ id: 'z-ring', x: 0, z: -0.5, radius: 0.22, stringLength: 0.28 });
		const maxSwing = Math.PI * 0.42;
		const zones = hangingRingZone(ring, maxSwing);

		// 支点釘の上・静止リング中心・左右最大角の外縁（実測で漏れていた境界点を含む）はすべて除外される。
		expect(keepClear(0, -0.5, zones)).toBe(false);
		expect(keepClear(0, 0, zones)).toBe(false);
		expect(keepClear(0.32, -0.05, zones)).toBe(false);
		expect(keepClear(0.71879, -0.37566, zones)).toBe(false);
		expect(keepClear(-0.71879, -0.37566, zones)).toBe(false);
		// 十分離れた位置は置ける。
		expect(keepClear(1.1, -1.2, zones)).toBe(true);

		// 長い糸でも静止リングの肉厚内（中心から半径内）や先端の弧に隙間ができない。
		const longRing = hangingRing({ id: 'long-ring', x: 0, z: -1.6, radius: 0.11, stringLength: 3 });
		const longZones = hangingRingZone(longRing, maxSwing);
		expect(keepClear(0, 1.61, longZones)).toBe(false);
		const longLayout = hangingRingLayout(longRing);
		for (let i = 0; i <= 40; i++) {
			const a = -maxSwing + (i / 40) * maxSwing * 2;
			const px = longRing.x + Math.sin(a) * longLayout.pendulumLength;
			const pz = longRing.z + Math.cos(a) * longLayout.pendulumLength;
			expect(keepClear(px, pz, longZones)).toBe(false);
		}
	});

	test('defineStage は hangingRings を正規化し、未指定ステージには付け足さない', () => {
		const base = STAGES[0];
		expect(base.hangingRings).toBeUndefined();

		const stage = defineStage({
			...base,
			id: 'with-ring',
			hangingRings: [{ id: 'r1', x: 0, z: -0.5, radius: 0.24 }]
		});
		expect(stage.hangingRings).toHaveLength(1);
		expect(stage.hangingRings?.[0].thickness).toBeCloseTo(BALL_DIAMETER, 6);
		expect(stage.hangingRings?.[0].stringLength).toBe(DEFAULT_RING_STRING_LENGTH);
		expect(stage.hangingRings?.[0].material).toBe('wood');
	});

	test('/lab/ring の全プリセットが有効なステージと釘に干渉しないドロップ座標を生成する', () => {
		const presets: RingLabPreset[] = ['single', 'trio', 'cascade'];
		for (const preset of presets) {
			const stage = buildRingLabStage({ ...DEFAULT_RING_LAB_CONFIG, preset });
			const rings = stage.hangingRings ?? [];
			expect(rings.length).toBeGreaterThanOrEqual(1);
			for (const ring of rings) {
				const layout = hangingRingLayout(ring);
				expect(layout.outerDiameter).toBeGreaterThan(BALL_DIAMETER);
				expect(layout.thickness).toBeCloseTo(BALL_DIAMETER, 4);
			}
			for (let idx = 0; idx < rings.length; idx++) {
				for (const offset of ['left', 'center', 'right'] as const) {
					const shot = ringDropShot(stage, offset, idx);
					expect(Number.isFinite(shot.x)).toBe(true);
					expect(Number.isFinite(shot.z)).toBe(true);
					expect(Math.abs(shot.x)).toBeLessThan(stage.board.innerHalfX);
					for (const nail of stage.nails) {
						expect(Math.hypot(shot.x - nail.x, shot.z - nail.z)).toBeGreaterThan(
							BALL_RADIUS + NAIL_RADIUS
						);
					}
				}
			}
		}
	});

	test('リング結び目は木板にめり込まず、動的タコ糸の三角形巻き順は外向き法線と一致する', () => {
		const spec = hangingRing({ id: 'mesh-check', x: 0, z: -0.6, radius: 0.22, stringLength: 0.28 });
		const layout = hangingRingLayout(spec);
		const knotGeo = createRingKnotGeometry(layout);
		try {
			const pos = knotGeo.getAttribute('position') as THREE.BufferAttribute;
			let minWorldY = Infinity;
			for (let i = 0; i < pos.count; i++) {
				minWorldY = Math.min(minWorldY, layout.centerY + pos.getY(i));
			}
			expect(minWorldY).toBeGreaterThan(BOARD_THICKNESS);
		} finally {
			knotGeo.dispose();
		}

		const field = createHangingRingField([spec]);
		try {
			// field.group の直下にある動的タコ糸メッシュ（BufferGeometry で index 付きかつ頂点数 135）を検査する。
			const twineMesh = field.group.children.find(
				(child): child is THREE.Mesh =>
					child instanceof THREE.Mesh &&
					child.geometry.getIndex() !== null &&
					child.geometry.getAttribute('position').count === 15 * 9
			);
			expect(twineMesh).toBeDefined();
			const geo = twineMesh!.geometry;
			const pos = geo.getAttribute('position') as THREE.BufferAttribute;
			const norm = geo.getAttribute('normal') as THREE.BufferAttribute;
			const idx = geo.getIndex()!;
			const a = new THREE.Vector3();
			const b = new THREE.Vector3();
			const c = new THREE.Vector3();
			const ab = new THREE.Vector3();
			const ac = new THREE.Vector3();
			const faceN = new THREE.Vector3();
			const vertN = new THREE.Vector3();
			let outwardCount = 0;
			for (let i = 0; i < idx.count; i += 3) {
				const ia = idx.getX(i);
				const ib = idx.getX(i + 1);
				const ic = idx.getX(i + 2);
				a.fromBufferAttribute(pos, ia);
				b.fromBufferAttribute(pos, ib);
				c.fromBufferAttribute(pos, ic);
				ab.subVectors(b, a);
				ac.subVectors(c, a);
				faceN.crossVectors(ab, ac).normalize();
				vertN.fromBufferAttribute(norm, ia).normalize();
				if (faceN.dot(vertN) > 0.5) outwardCount++;
			}
			expect(outwardCount).toBe(idx.count / 3);
		} finally {
			field.dispose();
		}
	});
});
