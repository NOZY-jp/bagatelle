import {
	BALL_DIAMETER,
	BOARD_THICKNESS,
	type HangingRingMaterial,
	type HangingRingSpec,
	type Vec2
} from '../stages/types';

/** 玉の直径。リングの大きさと厚みの基準。 */
export const RING_BALL_DIAMETER = BALL_DIAMETER;
/** 板面（BOARD_THICKNESS）からリング底面までの微小クリアランス（床との擦れを防ぐ）。 */
export const RING_BOARD_CLEARANCE = 0.004;
/** リング外半径の既定値（外径 0.42 = 玉の直径の 2.625 倍）。 */
export const DEFAULT_RING_RADIUS = 0.21;
/** リング外半径の安全下限（外径 0.22 > 玉の直径 0.16）。 */
export const MIN_RING_RADIUS = 0.11;
/** 支点座標の上限（Rapier の Float32 でも有限かつ盤面スケール内に収める）。 */
export const MAX_RING_COORD = 1e4;
/** リング外半径の上限（盤面スケール内の有限保証）。 */
export const MAX_RING_RADIUS = 1.5;
/** リングの高さ方向の厚みの既定値（玉の直径 0.16 に一致）。 */
export const DEFAULT_RING_THICKNESS = RING_BALL_DIAMETER;
/** リングの厚みの許容範囲（玉の直径程度に保ち、玉の乗り越えを防ぐ）。 */
export const MIN_RING_THICKNESS = RING_BALL_DIAMETER * 0.85;
export const MAX_RING_THICKNESS = RING_BALL_DIAMETER * 1.25;
/** 釘からリング外縁の結び目までの糸の長さの既定値。 */
export const DEFAULT_RING_STRING_LENGTH = 0.28;
/** 糸の長さの安全下限・上限。 */
export const MIN_RING_STRING_LENGTH = 0.08;
export const MAX_RING_STRING_LENGTH = 3.0;
/** 質量・減衰の上限。 */
export const MAX_RING_MASS = 50;
export const MAX_RING_DAMPING = 50;
/** 初期振り子角の許容上限（支点釘の上流側へ反転させない）。 */
export const MAX_RING_INITIAL_ANGLE = Math.PI * 0.48;
/** 振り子減衰の既定値（1/s）。気持ちよく数回揺れて自然に収束する値。 */
export const DEFAULT_RING_DAMPING = 0.55;
/** 糸の見た目半径（タコ糸・麻紐として俯瞰カメラで読める太さ）。 */
export const RING_STRING_RADIUS = 0.0065;
/** 内側が空いたリングコライダーの円周分割数。 */
export const RING_COLLIDER_SEGMENTS = 24;

export type RingMaterialPreset = {
	density: number;
	restitution: number;
	friction: number;
	defaultTint: string;
};

export const RING_MATERIAL_PRESETS: Record<HangingRingMaterial, RingMaterialPreset> = {
	wood: {
		density: 0.78,
		restitution: 0.44,
		friction: 0.24,
		defaultTint: '#b96d3b'
	},
	brass: {
		density: 1.55,
		restitution: 0.56,
		friction: 0.18,
		defaultTint: '#cfa855'
	},
	resin: {
		density: 0.95,
		restitution: 0.48,
		friction: 0.22,
		defaultTint: '#408787'
	}
};

/** 物理ステップごとの吊りリングの状態（描画・検証・HUD が読む）。 */
export type HangingRingState = {
	id: string;
	/** 釘（支点）の板面座標。 */
	anchorX: number;
	anchorZ: number;
	/** リング中心の現在座標（板面座標系）。 */
	x: number;
	y: number;
	z: number;
	/** リング本体の y 軸まわりの向き（ラジアン、0 が真下向き）。 */
	angle: number;
	/** 釘からリング中心への振り子角（ラジアン、0 が真下 +z、正が右 +x）。 */
	swingAngle: number;
	/** 現在の糸の張り具合（実距離 / 糸の長さ。1 付近でピンと張る）。 */
	tautness: number;
	/** リング外縁の結び目の現在座標（板面座標）。 */
	knotX: number;
	knotZ: number;
};

export type HangingRingLayout = {
	id: string;
	anchor: Vec2;
	outerRadius: number;
	outerDiameter: number;
	innerRadius: number;
	innerDiameter: number;
	midRadius: number;
	bandWidth: number;
	thickness: number;
	bevel: number;
	/** リング中心の y 座標。 */
	centerY: number;
	/** リング底面の y 座標。 */
	bottomY: number;
	/** リング上面の y 座標。 */
	topY: number;
	/** 支点釘の板上面からの立ち上がり高さ（頭の一番太い位置）。 */
	nailStand: number;
	/** 釘側の結び目の y 座標（板面座標系）。 */
	nailTieY: number;
	/** リング側の結び目の y 座標（板面座標系）。 */
	ringTieY: number;
	stringLength: number;
	/** リング中心から結び目（外縁）までの距離。 */
	attachRadius: number;
	/** 支点からリング中心までの有効振り子長。 */
	pendulumLength: number;
	mass: number;
	inertiaY: number;
	damping: number;
	restitution: number;
	friction: number;
	material: HangingRingMaterial;
	tint: string;
	initialAngle: number;
	/** 真下に垂れ下がった静止状態のリング中心。 */
	restCenter: Vec2;
	/** 凸分割されたリング円弧セグメント（roundConvexHull のコア輪郭）。 */
	collisionSegments: Vec2[][];
	colliderBevel: number;
	colliderHalfDepth: number;
};

/** 角度を [-π, π] に正規化する。 */
export function wrapAngle(angle: number): number {
	let wrapped = (angle + Math.PI) % (Math.PI * 2);
	if (wrapped < 0) wrapped += Math.PI * 2;
	return wrapped - Math.PI;
}

/** 同じ寸法と面取りから、見た目と中空リングの当たり判定を作る。 */
export function hangingRingLayout(spec: HangingRingSpec): HangingRingLayout {
	if (
		!Number.isFinite(spec.x) ||
		!Number.isFinite(spec.z) ||
		!Number.isFinite(Math.fround(spec.x)) ||
		!Number.isFinite(Math.fround(spec.z)) ||
		Math.abs(spec.x) > MAX_RING_COORD ||
		Math.abs(spec.z) > MAX_RING_COORD
	) {
		throw new RangeError(
			`吊りリングの釘座標は絶対値 ${MAX_RING_COORD} 以下の有限値にしてください (${spec.id})`
		);
	}
	if (!Number.isFinite(spec.radius) || spec.radius > MAX_RING_RADIUS) {
		throw new RangeError(
			`吊りリングの radius は ${MAX_RING_RADIUS} 以下の有限値にしてください (${spec.id})`
		);
	}
	for (const [name, value] of [
		['thickness', spec.thickness],
		['bandWidth', spec.bandWidth],
		['stringLength', spec.stringLength],
		['mass', spec.mass],
		['damping', spec.damping],
		['restitution', spec.restitution],
		['initialAngle', spec.initialAngle]
	] as const) {
		if (value !== undefined && !Number.isFinite(value)) {
			throw new RangeError(`吊りリングの ${name} は有限値にしてください (${spec.id})`);
		}
	}
	if (spec.stringLength !== undefined && spec.stringLength > MAX_RING_STRING_LENGTH) {
		throw new RangeError(
			`吊りリングの stringLength は ${MAX_RING_STRING_LENGTH} 以下にしてください (${spec.id})`
		);
	}
	if (spec.mass !== undefined && (spec.mass <= 0 || spec.mass > MAX_RING_MASS)) {
		throw new RangeError(
			`吊りリングの mass は 0 より大きく ${MAX_RING_MASS} 以下にしてください (${spec.id})`
		);
	}
	if (spec.damping !== undefined && (spec.damping < 0 || spec.damping > MAX_RING_DAMPING)) {
		throw new RangeError(
			`吊りリングの damping は 0 以上 ${MAX_RING_DAMPING} 以下にしてください (${spec.id})`
		);
	}

	const material: HangingRingMaterial = spec.material ?? 'wood';
	const preset = RING_MATERIAL_PRESETS[material];

	const outerRadius = Math.max(MIN_RING_RADIUS, spec.radius);
	const defaultBand = Math.min(0.058, Math.max(0.032, outerRadius * 0.24));
	const requestedBand = spec.bandWidth ?? defaultBand;
	const bandWidth = Math.min(Math.max(0.024, requestedBand), outerRadius * 0.55);
	const innerRadius = outerRadius - bandWidth;
	const midRadius = (outerRadius + innerRadius) / 2;

	const thickness = Math.min(
		MAX_RING_THICKNESS,
		Math.max(MIN_RING_THICKNESS, spec.thickness ?? DEFAULT_RING_THICKNESS)
	);
	const bevel = Math.min(0.014, bandWidth * 0.28, thickness * 0.18);

	const bottomY = BOARD_THICKNESS + RING_BOARD_CLEARANCE;
	const centerY = bottomY + thickness / 2;
	const topY = bottomY + thickness;

	// 釘はリング上面より少し高く立て、丸頭のすぐ下にタコ糸を巻く。
	const nailStand = Math.max(0.205, RING_BOARD_CLEARANCE + thickness + 0.042);
	const nailTieY = BOARD_THICKNESS + RING_BOARD_CLEARANCE + thickness + 0.01;
	const ringTieY = topY - Math.min(bevel * 0.55, 0.006);

	const stringLength = Math.max(MIN_RING_STRING_LENGTH, spec.stringLength ?? DEFAULT_RING_STRING_LENGTH);
	const attachRadius = outerRadius;
	const pendulumLength = stringLength + attachRadius;

	// 中空円筒の解析体積と慣性モーメント。
	const volume = Math.PI * (outerRadius * outerRadius - innerRadius * innerRadius) * thickness;
	const mass = Math.max(0.001, spec.mass ?? volume * preset.density);
	const inertiaY = 0.5 * mass * (outerRadius * outerRadius + innerRadius * innerRadius);
	if (!Number.isFinite(mass) || !Number.isFinite(inertiaY) || mass <= 0 || inertiaY <= 0) {
		throw new RangeError(`吊りリングの質量・慣性モーメントが不正です (${spec.id})`);
	}

	const damping = Math.max(0.02, spec.damping ?? DEFAULT_RING_DAMPING);
	const restitution = Math.min(0.95, Math.max(0.05, spec.restitution ?? preset.restitution));
	const tint = spec.tint ?? preset.defaultTint;
	const initialAngle = Math.min(
		MAX_RING_INITIAL_ANGLE,
		Math.max(-MAX_RING_INITIAL_ANGLE, wrapAngle(spec.initialAngle ?? 0))
	);

	// roundConvexHull は指定した bevel だけ外へ膨らむので、コア輪郭を bevel 分だけ内側に取る。
	const colliderBevel = Math.min(bevel, bandWidth * 0.28, thickness * 0.22);
	const outerCore = outerRadius - colliderBevel;
	const innerCore = innerRadius + colliderBevel;
	const colliderHalfDepth = Math.max(0.01, thickness / 2 - colliderBevel);

	const collisionSegments: Vec2[][] = [];
	for (let i = 0; i < RING_COLLIDER_SEGMENTS; i++) {
		const a0 = (i / RING_COLLIDER_SEGMENTS) * Math.PI * 2;
		const a1 = ((i + 1) / RING_COLLIDER_SEGMENTS) * Math.PI * 2;
		collisionSegments.push([
			{ x: Math.sin(a0) * outerCore, z: Math.cos(a0) * outerCore },
			{ x: Math.sin(a1) * outerCore, z: Math.cos(a1) * outerCore },
			{ x: Math.sin(a1) * innerCore, z: Math.cos(a1) * innerCore },
			{ x: Math.sin(a0) * innerCore, z: Math.cos(a0) * innerCore }
		]);
	}

	return {
		id: spec.id,
		anchor: { x: spec.x, z: spec.z },
		outerRadius,
		outerDiameter: outerRadius * 2,
		innerRadius,
		innerDiameter: innerRadius * 2,
		midRadius,
		bandWidth,
		thickness,
		bevel,
		centerY,
		bottomY,
		topY,
		nailStand,
		nailTieY,
		ringTieY,
		stringLength,
		attachRadius,
		pendulumLength,
		mass,
		inertiaY,
		damping,
		restitution,
		friction: preset.friction,
		material,
		tint,
		initialAngle,
		restCenter: { x: spec.x, z: spec.z + pendulumLength },
		collisionSegments,
		colliderBevel,
		colliderHalfDepth
	};
}

/** 初期角度（またはリセット時）のリング姿勢と結び目座標。 */
export function hangingRingInitialPose(spec: HangingRingSpec): HangingRingState {
	const layout = hangingRingLayout(spec);
	const angle = layout.initialAngle;
	const sin = Math.sin(angle);
	const cos = Math.cos(angle);
	const x = layout.anchor.x + sin * layout.pendulumLength;
	const z = layout.anchor.z + cos * layout.pendulumLength;
	const knotX = layout.anchor.x + sin * layout.stringLength;
	const knotZ = layout.anchor.z + cos * layout.stringLength;
	return {
		id: layout.id,
		anchorX: layout.anchor.x,
		anchorZ: layout.anchor.z,
		x,
		y: layout.centerY,
		z,
		angle,
		swingAngle: angle,
		tautness: 1,
		knotX,
		knotZ
	};
}
