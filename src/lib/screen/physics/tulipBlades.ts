/**
 * チューリップの羽根（キネマティックな当たり判定 2 枚）。
 *
 * 画面（`world.ts`）とヘッドレス（`headless.ts`）で同じ体の作り方を使う。
 * 形は `src/lib/board/tulip.ts` の `tulipBlades()` だけから作る（見た目と同じ角度）。
 *
 * - 体はキネマティック（位置で動かす）。玉を押すが、押し返されない。
 * - 当たり判定はカプセル。中心線の長さ = 羽根の長さ − 厚み、半径 = 厚み/2 なので、
 *   外形は「中心線 + 厚み/2」の丸い棒になる（検証の距離計算と同じ形）。
 * - `openness` 0 = 閉（口の上の屋根）、1 = 開（左右へ退く）。
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { bladeLength, tulipBlades, tulipSpec, TULIP_BLADE, type BladeBar } from '../../board/tulip';
import type { Board, Vec2 } from '../../board/types';

/** 羽根の反発係数（壁と同じ。Min 合成で玉に引き上げられない）。 */
const BLADE_RESTITUTION = 0;
const BLADE_FRICTION = 0.05;

export type TulipBladeBodies = {
	/** 羽根の角度を変える（次の物理ステップで反映される）。 */
	setOpenness(openness: number): void;
	/** いまの開き具合。 */
	openness(): number;
	/** 羽根の形（テストと描画の確認用。設計座標）。 */
	bars(): { left: BladeBar; right: BladeBar };
};

/**
 * 羽根の体を作る。`mapPoint` は座標変換（画面はワールド座標へ、ヘッドレスは設計座標のまま）。
 * 形状の正本は設計座標なので、変換は点だけに掛ける（角度は変換後の点から計算する）。
 */
export function createTulipBlades(
	world: RAPIER.World,
	board: Board,
	mapPoint: (point: Vec2) => Vec2 = (point) => point
): TulipBladeBodies | null {
	const spec = tulipSpec(board);
	if (!spec) return null;

	const halfThickness = TULIP_BLADE.thickness / 2;

	const make = (bar: BladeBar) => {
		const hinge = mapPoint(bar.hinge);
		const tip = mapPoint(bar.tip);
		const body = world.createRigidBody(
			RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
				(hinge.x + tip.x) / 2,
				(hinge.y + tip.y) / 2,
				0
			)
		);
		// 羽根は三角形（内側の端が尖る）。丸い端にすると、その頂点が水平な接点になって
		// 玉が屋根の頂点に載ったまま止まる（#17 の掃引で実測）。尖らせると玉は必ず滑り落ちる。
		const dx = tip.x - hinge.x;
		const dy = tip.y - hinge.y;
		const length = Math.hypot(dx, dy) || 1;
		const nx = (dy / length) * halfThickness;
		const ny = (-dx / length) * halfThickness;
		const hull = RAPIER.ColliderDesc.convexHull(
			new Float32Array([
				hinge.x,
				hinge.y,
				0,
				tip.x + nx,
				tip.y + ny,
				0,
				tip.x - nx,
				tip.y - ny,
				0
			])
		);
		if (!hull) return { body, hinge, tip };
		world.createCollider(
			hull
				.setRestitution(BLADE_RESTITUTION)
				.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
				.setFriction(BLADE_FRICTION),
			body
		);
		return { body, hinge, tip };
	};

	const closed = tulipBlades(spec.center, spec.radius, 0);
	const left = make(closed.left);
	const right = make(closed.right);
	// 作った直後は閉じた屋根の姿勢にしておく（次のステップで開閉が反映される）。
	place(left, closed.left, true);
	place(right, closed.right, true);

	let current = 0;

	/** 羽根の位置と角度を決める。`snap` は作った直後（キネマティックの次の位置ではなく即時）。 */
	function place(
		target: { body: RAPIER.RigidBody; hinge: Vec2; tip: Vec2 },
		bar: BladeBar,
		snap = false
	) {
		const hinge = mapPoint(bar.hinge);
		const tip = mapPoint(bar.tip);
		const dx = tip.x - hinge.x;
		const dy = tip.y - hinge.y;
		const length = Math.hypot(dx, dy) || 1;
		// カプセルの軸は体のローカル y。ローカル y が羽根の向きに重なる角度を求める。
		const angle = Math.atan2(-dx / length, dy / length);
		const translation = { x: (hinge.x + tip.x) / 2, y: (hinge.y + tip.y) / 2, z: 0 };
		const rotation = { x: 0, y: 0, z: Math.sin(angle / 2), w: Math.cos(angle / 2) };

		if (snap) {
			target.body.setTranslation(translation, true);
			target.body.setRotation(rotation, true);
			return;
		}
		target.body.setNextKinematicTranslation(translation);
		target.body.setNextKinematicRotation(rotation);
	}

	return {
		setOpenness: (openness: number) => {
			const value = Math.min(Math.max(openness, 0), 1);
			if (value === current) return;
			current = value;
			const bars = tulipBlades(spec.center, spec.radius, value);
			place(left, bars.left);
			place(right, bars.right);
		},
		openness: () => current,
		bars: () => tulipBlades(spec.center, spec.radius, current)
	};
}
