/**
 * 盤面検証で使う 2D 幾何。依存なしの純関数だけを置く。
 * 「クリアランス」は形と形の表面の間の距離で、重なっているときは負になる。
 */
import type { CircleShape, Shape, Vec2 } from './types';

export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
export const length = (a: Vec2): number => Math.hypot(a.x, a.y);
export const distance = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
export const round2 = (n: number): number => Math.round(n * 100) / 100;

/** 点 p から線分 ab への最短点。 */
export function closestPointOnSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
	const ab = sub(b, a);
	const len2 = dot(ab, ab);
	if (len2 === 0) return { ...a };
	const t = Math.min(Math.max(dot(sub(p, a), ab) / len2, 0), 1);
	return add(a, mul(ab, t));
}

export function distancePointSegment(p: Vec2, a: Vec2, b: Vec2): number {
	return distance(p, closestPointOnSegment(p, a, b));
}

function cross(a: Vec2, b: Vec2): number {
	return a.x * b.y - a.y * b.x;
}

/** 線分同士が交差するか（端点の接触を含む）。 */
export function segmentsIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
	const r = sub(b, a);
	const s = sub(d, c);
	const denom = cross(r, s);
	const qp = sub(c, a);

	if (Math.abs(denom) < 1e-9) {
		// 平行。一直線のうえで重なる場合だけ交差とみなす。
		if (Math.abs(cross(qp, r)) > 1e-9) return false;
		const rr = dot(r, r);
		if (rr === 0) return false;
		const t0 = dot(qp, r) / rr;
		const t1 = t0 + dot(s, r) / rr;
		return Math.max(Math.min(t0, t1), 0) <= Math.min(Math.max(t0, t1), 1);
	}

	const t = cross(qp, s) / denom;
	const u = cross(qp, r) / denom;
	return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

/** 線分同士の最短距離。交差していれば 0。 */
export function distanceSegmentSegment(a: Vec2, b: Vec2, c: Vec2, d: Vec2): number {
	if (segmentsIntersect(a, b, c, d)) return 0;
	return Math.min(
		distancePointSegment(a, c, d),
		distancePointSegment(b, c, d),
		distancePointSegment(c, a, b),
		distancePointSegment(d, a, b)
	);
}

/** 閉じた多角形の内外判定（even-odd、境界は内側とみなす）。 */
export function pointInPolygon(p: Vec2, ring: Vec2[]): boolean {
	let inside = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const a = ring[i];
		const b = ring[j];
		if (a.y > p.y !== b.y > p.y) {
			const x = ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x;
			if (p.x < x) inside = !inside;
		}
	}
	return inside;
}

/** 点から多角形の境界線までの最短距離（内外を問わない）。 */
export function distancePointPolygonBoundary(p: Vec2, ring: Vec2[]): number {
	let best = Infinity;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		best = Math.min(best, distancePointSegment(p, ring[j], ring[i]));
	}
	return best;
}

/** 折れ線（閉じていれば最後の点から最初の点へ）の隣接点を線分の組にする。 */
export function polylineSegments(points: Vec2[], closed = false): [Vec2, Vec2][] {
	const segments: [Vec2, Vec2][] = [];
	const last = closed ? points.length : points.length - 1;
	for (let i = 0; i < last; i++) {
		segments.push([points[i], points[(i + 1) % points.length]]);
	}
	return segments;
}

/**
 * 円弧を等間隔の点列にする。角度は設計座標（y 下向き）の atan2 で、
 * `from` から `to` へ向かう。
 */
export function arcPoints(
	center: Vec2,
	radius: number,
	fromAngle: number,
	toAngle: number,
	steps: number
): Vec2[] {
	const points: Vec2[] = [];
	for (let i = 0; i <= steps; i++) {
		const angle = fromAngle + ((toAngle - fromAngle) * i) / steps;
		points.push({
			x: center.x + Math.cos(angle) * radius,
			y: center.y + Math.sin(angle) * radius
		});
	}
	return points;
}

/** 形を、円・線分・多角形の境界に分解する。 */
type Primitives = {
	circles: CircleShape[];
	/** [from, to, thickness] */
	segments: [Vec2, Vec2, number][];
	/** 多角形の境界（厚さ 0）と内部判定 */
	polygons: Vec2[][];
};

export function shapePrimitives(shape: Shape): Primitives {
	const result: Primitives = { circles: [], segments: [], polygons: [] };
	switch (shape.type) {
		case 'circle':
			result.circles.push(shape);
			break;
		case 'segment':
			result.segments.push([shape.from, shape.to, shape.thickness]);
			break;
		case 'polyline':
			for (const [a, b] of polylineSegments(shape.points)) {
				result.segments.push([a, b, shape.thickness]);
			}
			break;
		case 'polygon':
			result.polygons.push(shape.points);
			break;
	}
	return result;
}

function circleVsSegment(circle: CircleShape, a: Vec2, b: Vec2, thickness: number): number {
	return distancePointSegment(circle.center, a, b) - circle.radius - thickness / 2;
}

function circleVsPolygon(circle: CircleShape, ring: Vec2[]): number {
	const d = distancePointPolygonBoundary(circle.center, ring);
	if (pointInPolygon(circle.center, ring)) return -(d + circle.radius);
	return d - circle.radius;
}

function segmentVsPolygon(a: Vec2, b: Vec2, thickness: number, ring: Vec2[]): number {
	if (pointInPolygon(a, ring) || pointInPolygon(b, ring)) return -1;
	let best = Infinity;
	for (const [c, d] of polylineSegments(ring, true)) {
		best = Math.min(best, distanceSegmentSegment(a, b, c, d) - thickness / 2);
	}
	return best;
}

function polygonVsPolygon(a: Vec2[], b: Vec2[]): number {
	for (const p of a) if (pointInPolygon(p, b)) return -1;
	for (const p of b) if (pointInPolygon(p, a)) return -1;

	let best = Infinity;
	for (const [a1, a2] of polylineSegments(a, true)) {
		for (const [b1, b2] of polylineSegments(b, true)) {
			best = Math.min(best, distanceSegmentSegment(a1, a2, b1, b2));
		}
	}
	return best;
}

/**
 * 2 つの形状の表面の間の距離。重なっていれば負の値。
 * 形は円・線分（太さあり）・多角形だけなので、その組み合わせを全部見る。
 */
export function shapeClearance(a: Shape, b: Shape): number {
	const pa = shapePrimitives(a);
	const pb = shapePrimitives(b);
	let best = Infinity;

	for (const ca of pa.circles) {
		for (const cb of pb.circles) {
			best = Math.min(best, distance(ca.center, cb.center) - ca.radius - cb.radius);
		}
		for (const [s1, s2, t] of pb.segments) {
			best = Math.min(best, circleVsSegment(ca, s1, s2, t));
		}
		for (const poly of pb.polygons) {
			best = Math.min(best, circleVsPolygon(ca, poly));
		}
	}
	for (const [s1, s2, t] of pa.segments) {
		for (const cb of pb.circles) {
			best = Math.min(best, circleVsSegment(cb, s1, s2, t));
		}
		for (const [u1, u2, ut] of pb.segments) {
			best = Math.min(best, distanceSegmentSegment(s1, s2, u1, u2) - t / 2 - ut / 2);
		}
		for (const poly of pb.polygons) {
			best = Math.min(best, segmentVsPolygon(s1, s2, t, poly));
		}
	}
	for (const poly of pa.polygons) {
		for (const cb of pb.circles) {
			best = Math.min(best, circleVsPolygon(cb, poly));
		}
		for (const [s1, s2, t] of pb.segments) {
			best = Math.min(best, segmentVsPolygon(s1, s2, t, poly));
		}
		for (const other of pb.polygons) {
			best = Math.min(best, polygonVsPolygon(poly, other));
		}
	}

	return best;
}

export function boundingRadius(shape: Shape): number {
	switch (shape.type) {
		case 'circle':
			return shape.radius;
		case 'segment':
			return Math.max(length(sub(shape.from, shape.to)) / 2, shape.thickness / 2);
		case 'polyline': {
			let far = 0;
			let cx = 0;
			let cy = 0;
			for (const p of shape.points) {
				cx += p.x;
				cy += p.y;
			}
			cx /= Math.max(shape.points.length, 1);
			cy /= Math.max(shape.points.length, 1);
			for (const p of shape.points) {
				far = Math.max(far, Math.hypot(p.x - cx, p.y - cy));
			}
			return far + shape.thickness / 2;
		}
		case 'polygon': {
			let far = 0;
			const first = shape.points[0] ?? { x: 0, y: 0 };
			for (const p of shape.points) far = Math.max(far, distance(p, first));
			return far;
		}
	}
}

/** 形の代表点（エラーに出す座標）。 */
export function shapeAnchor(shape: Shape): Vec2 {
	switch (shape.type) {
		case 'circle':
			return shape.center;
		case 'segment':
			return { x: (shape.from.x + shape.to.x) / 2, y: (shape.from.y + shape.to.y) / 2 };
		case 'polyline':
		case 'polygon': {
			const points = shape.points;
			if (points.length === 0) return { x: 0, y: 0 };
			const x = points.reduce((sum, p) => sum + p.x, 0) / points.length;
			const y = points.reduce((sum, p) => sum + p.y, 0) / points.length;
			return { x, y };
		}
	}
}
