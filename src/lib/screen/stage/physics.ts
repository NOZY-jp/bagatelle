/**
 * ステージの物理（Rapier）。板面座標のまま、台の傾きを重力の向きとして持つ。
 *
 * ブラウザ専用（Rapier の WASM 初期化を含む）。ステージ定義だけを読み、
 * DOM にも Three.js にも触れない。
 *
 * 盤面途中の穴は、**床コライダーを本当にくり抜いて**作る。見た目の板
 * （`ExtrudeGeometry`）の天板と完全に一致する `trimesh` を敷き、その下に
 * 穴ごとの受け皿（玉の上半分が板から出る深さの底）を置く。玉は穴の縁に
 * 乗り、重力で落ちて受け皿で揺れながら止まる。**瞬間移動は 1 ミリもない**。
 *
 * 落ちて静止したことを確かめてから `onCapture` を呼び、ルール上の「ハマった」
 * にする。以降の玉には障害物として残る（`docs/game-rules.md` §2）。
 *
 * 全埋めが成立すると `releaseHoles` で受け皿が**物理的に落ちる**。
 * ハマっていた玉は本物の重力で穴の下へ落ち、盤の下（`FALL_KILL_Y`）で
 * 消える。`/screen` は筐体だけを見せる画面なので、抜けた玉を盤の上に
 * 残さない（いいね！枠は別ページ `/likes`）。
 */
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { pocketIndexOf, pocketPayout, type RoundState } from '../rules';
import { MARBLE_VARIANT_COUNT } from '../marble-variants';
import { archLayout, archPath } from './arch';
import {
	hangingRingInitialPose,
	hangingRingLayout,
	wrapAngle,
	type HangingRingLayout,
	type HangingRingState
} from './hanging-ring';
import { SPINNER_HUB_BOTTOM, SPINNER_HUB_TOP, SPINNER_Y, spinnerLayout } from './spinner';
import {
	CUP_RIM_DROP,
	CUP_TOP_Y,
	FALL_KILL_Y,
	HOLE_LINER_INSET,
	HOLE_SEGMENTS,
	STUCK_CENTER_Y,
	stageLayout,
	type StageLayout
} from './layout';
import type { ArchLayout } from './arch';
import {
	BALL_RADIUS,
	BOARD_THICKNESS,
	NAIL_RADIUS,
	type HangingRingMaterial,
	type HangingRingSpec,
	type ShishiSpec,
	type StageDefinition,
	type Vec2
} from '../stages/types';

const FIXED_STEP = 1 / 60;
/**
 * 三角形メッシュ（床・受け皿・アーチ）の内部エッジ処理。
 *
 * 既定のままだと、**平らな床の三角形の継ぎ目**で玉が跳ね上げられる
 * （実測: 面と水平に 6.4 m/s で滑っている玉が、三角形の内部エッジを
 * 越えた瞬間に鉛直 2.7 m/s で跳んだ。玉は `y = 0.16 + 半径` にいるのに、
 * 隣の三角形との法線の折れを「段差」と解釈していた）。
 * `FIX_INTERNAL_EDGES_TWO_SIDED` は隣接する三角形の法線を見て接触点の
 * 法線を補正するので、継ぎ目が消える。表裏どちらの接触にも効く。
 */
const TRIMESH_FLAGS = RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES_TWO_SIDED;
/**
 * 当たり判定のグループ（Rapier の `CollisionGroups`）。
 *
 * 右のレーンは蓋の下に隠れていて、参加者は各自のスマホから**同時に**弾く。
 * レーンの中の玉どうしがぶつかると、後から弾いた人の玉が先の玉に
 * はじかれて弱くなる（マルチプレイの非干渉）。そこでレーンの中にいる
 * あいだの玉は `LANE` グループにし、**盤面のものとは当たるが、玉同士
 * では当たらない**ようにする。盤面へ出た瞬間に `BOARD` へ戻す。
 *
 * 上位 16 bit が所属、下位 16 bit が衝突相手。穴の蓋は盤面球だけを支える。
 */
const GROUP_BOARD = 0x0001;
const GROUP_LANE = 0x0002;
const GROUP_RETURNING = 0x0004;
const GROUP_STATIC = 0x0008;
const GROUP_LID = 0x0010;
const GROUP_RING = 0x0020;
const BALL_GROUP_BOARD =
	(GROUP_BOARD << 16) | (GROUP_BOARD | GROUP_STATIC | GROUP_LID | GROUP_RING);
const BALL_GROUP_LANE = (GROUP_LANE << 16) | GROUP_STATIC;
const BALL_GROUP_RETURNING = (GROUP_RETURNING << 16) | (GROUP_RETURNING | GROUP_STATIC);
const STATIC_GROUP =
	(GROUP_STATIC << 16) | (GROUP_BOARD | GROUP_LANE | GROUP_RETURNING | GROUP_RING);
const LID_STATIC_GROUP = (GROUP_LID << 16) | GROUP_BOARD;
const RING_GROUP = (GROUP_RING << 16) | (GROUP_BOARD | GROUP_STATIC | GROUP_RING);
const MAX_STEPS_PER_FRAME = 5;
const GRAVITY = 9.81;

/** 玉の通常時の物理材質（占有中だけ下げて解除時に戻す）。 */
const BALL_DEFAULT_FRICTION = 0.1;
const BALL_DEFAULT_RESTITUTION = 0.7;
const STUCK_BALL_FRICTION = 0.02;
const STUCK_BALL_RESTITUTION = 0.2;

export { STUCK_CENTER_Y };

/** 「落ちて止まった」と見なすまでに必要な静止時間（秒）。 */
const SETTLE_TIME = 0.12;
/** これより遅ければ静止と見なす（m/s）。 */
const SETTLE_SPEED = 0.36;
/** 受け皿の円周分割数（床の穴と 40 分割で揃え、進入方向差をなくす）。 */
const CUP_SEGMENTS = HOLE_SEGMENTS;
/** 正 40 角形の内接円係数（捕捉偏心の上限でライナー内壁とのクリアランスを保証する）。 */
const HOLE_INRADIUS_FACTOR = Math.cos(Math.PI / HOLE_SEGMENTS);
/** 固定球の球面と描画ライナー内接円の間に必ず残す最小クリアランス。 */
const CAPTURE_LINER_MARGIN = 0.001;
/** 受け皿の底皿の傾き（26° > 最大盤面傾き 18° で、傾斜盤でも必ず中心へ寄る）。 */
const CUP_DISH_ANGLE = (26 * Math.PI) / 180;
const CUP_DISH_TAN = Math.tan(CUP_DISH_ANGLE);
/** 受け皿の底の小さな平ら部（26° 皿が中心の玉にちょうど接して STUCK_CENTER_Y に収まる半径）。 */
const CUP_BOTTOM_FLAT_RADIUS = BALL_RADIUS * Math.tan(CUP_DISH_ANGLE / 2);
/** 受け皿の摩擦と反発（反発は Min 合成で玉の 0.7 に引き上げられないようにする）。 */
const CUP_FRICTION = 0.22;
const CUP_RESTITUTION = 0.02;
/** 埋まった穴を塞ぐ透明蓋コライダー（板面と面一の円盤 trimesh）の開口への重なり。 */
const LID_OVERLAP = 0.004;

/**
 * 穴口内での自然な減速・落ち込みアシストの定数（案B）。
 *
 * すべて未埋めの穴の開口内側（r < hole.radius）かつ板面高さ以下の玉だけに
 * 連続的に働く。穴の外を通る玉・埋まった穴の上を通る玉には一切働かない。
 */
const ASSIST_HEIGHT_MARGIN = 0.002;
const ASSIST_MAX_RISE_SPEED = 0.05;
/** 盤面高さ付近（この深さ未満）で上昇中の玉は空中球としてアシスト対象外にする。 */
const ASSIST_RISE_GUARD_DEPTH = 0.004;
/** 開口縁から内側への立ち上がり倍率（縁かすめで急激に吸い込まないよう 1 に近く抑える）。 */
const ASSIST_RADIAL_SCALE = 1.025;
/** 板面では減衰と下向き加速を大きく抑え、実際に沈み始めてから滑らかに効かせる。 */
const ASSIST_SURFACE_WEIGHT = 0.135;
const ASSIST_SURFACE_DROP_WEIGHT = 0.3;
const ASSIST_SINK_DEPTH = 0.0345;
/** 底皿近く（2.2 mm 以上沈んだ深部）から強める中心寄せの立ち上がり開始深さと幅。 */
const ASSIST_DEEP_CENTER_START = 0.022;
const ASSIST_DEEP_CENTER_SPAN = 0.035;
/** 0.8 mm 以上しっかり穴へ沈み込んだ玉のリップアウト（受け皿からの跳ね出し）だけを抑える深部外向き倍率。 */
const ASSIST_LIP_DAMP_START = 0.008;
const ASSIST_LIP_DAMP_SPAN = 0.01;
const ASSIST_LIP_DAMP_BOOST = 12;
/** 中心向きの速度依存粘性減衰（1/s, (1/s)/(m/s)）。 */
const ASSIST_IN_DAMP_BASE = 3.2;
const ASSIST_IN_DAMP_VEL = 5.8;
/** 外向き（縁を登り返す方向）の速度依存粘性減衰。リップアウトを抑える。 */
const ASSIST_OUT_DAMP_BASE = 9.0;
const ASSIST_OUT_DAMP_VEL = 10.5;
/** 周回（接線方向）の速度依存粘性減衰。スイングバイ旋回を抑える。 */
const ASSIST_TAN_DAMP_BASE = 8.0;
const ASSIST_TAN_DAMP_VEL = 9.5;
/** 回転（スピン）の減衰。高回転の玉が受け皿壁を蹴り返すのを防ぐ。 */
const ASSIST_ANG_DAMP_BASE = 5.5;
const ASSIST_ANG_DAMP_VEL = 7.0;
/** 中心へ寄せるアシスト加速度の基準値（m/s²、盤面高さではほぼ効かせず深部で効かせる）。 */
const ASSIST_CENTER_ACCEL = 9.5;
/** 開口内での穏やかな落ち込みアシスト加速度（m/s²）。 */
const ASSIST_DROP_ACCEL = 6.5;
/** 受け皿に近づいた玉は、下向きアシストを切って揺れを収める。 */
const ASSIST_DROP_DISTANCE = 0.04;
/** 穴の中で上向きに跳ねる速度の減衰（1/s）。 */
const ASSIST_UP_DAMP = 26.0;

export type ImpactSurface = 'glass' | 'nail' | 'wood' | 'rubber' | 'plastic';

export type StageImpact = {
	surface: ImpactSurface;
	speed: number;
	/** 玉の番号（音の間引きキー）。 */
	ball: number;
	x: number;
	z: number;
};

export type StageBall = {
	id: number;
	x: number;
	y: number;
	z: number;
	/** 穴にハマって動かない。 */
	stuck: boolean;
	/** どの穴にハマったか（stuck のときだけ）。 */
	hole: number | null;
	skin: number;
	/** 全埋めで穴から落ち、盤の下へ抜けていく途中。 */
	returning: boolean;
};

export type StagePhysicsOptions = {
	stage: StageDefinition;
	onImpact?: (impact: StageImpact) => void;
	/** 穴にハマった瞬間。 */
	onCapture?: (ball: number, hole: number) => void;
	/** 下部ポケットに入った瞬間。 */
	onPocket?: (ball: number, pocket: number, payout: number) => void;
	/** 全埋めで穴から落ちた玉が盤の下へ抜けた瞬間（1 個につき 1 回）。 */
	onEscape?: (ball: number) => void;
	/**
	 * 鹿威しのジョイントリミットを使うか（既定 true）。テストで false に
	 * すると、羽根が本当にストッパー釘だけで止まるかを確かめられる。
	 */
	shishiLimits?: boolean;
};

/**
 * 次の玉とプランジャーの位置。
 *
 * 玉はレーンの下端に**出現するのではなく、最初からそこに置いてある**。
 * `hold` はその 1 個を台の上に固定し（引き絞った位置に滑らせる）、
 * `launch` はその 1 個に初速を与える。撃ったあとは次の玉が同じ位置に
 * 現れる（`pending`）。1 投 = 1 球の数え方が物理だけで閉じる。
 */
export type LaneBall = {
	ball: number;
	x: number;
	y: number;
	z: number;
};

type Tag =
	| { kind: 'wood' }
	| { kind: 'plastic' }
	| { kind: 'nail'; index: number }
	| { kind: 'rubber'; index: number }
	| { kind: 'ring'; index: number; material: HangingRingMaterial }
	| { kind: 'shishi'; index: number }
	| { kind: 'ball'; index: number };

type HangingRingEntry = {
	spec: HangingRingSpec;
	layout: HangingRingLayout;
	anchorBody: RAPIER.RigidBody;
	ringBody: RAPIER.RigidBody;
};

type Entry = {
	id: number;
	body: RAPIER.RigidBody;
	collider: RAPIER.Collider;
	skin: number;
	stuck: boolean;
	hole: number | null;
	/** 捕捉済みの印（同じ玉を二度数えない）。 */
	captured: boolean;
	/** ポケット・盤外に出た（もう描かない）。 */
	gone: boolean;
	/** 全埋めで穴から落ち、盤の下へ抜けていく途中。 */
	returning: boolean;
};

export class StagePhysics {
	readonly stage: StageDefinition;
	private readonly world: RAPIER.World;
	private readonly events: RAPIER.EventQueue;
	private readonly tags = new Map<number, Tag>();
	private readonly entries: Entry[] = [];
	private readonly filled: boolean[];
	/** 穴ごとの受け皿（底）。全埋めで下へ落とす。 */
	private readonly cups: RAPIER.Collider[] = [];
	private readonly spinners: RAPIER.RigidBody[] = [];
	private readonly hangingRings: HangingRingEntry[] = [];
	/** 1 ステップ内で重複通知を抑えるためのリング接触ペア集合（再利用）。 */
	private readonly ringHitPairs = new Set<string>();
	/** 埋まった穴の開口を塞ぐ見えない蓋コライダー（板面と面一）。 */
	private readonly lids: Array<RAPIER.Collider | null>;
	/** 同時進入した他球が抜けるまで蓋の設置を待つフラグ。 */
	private readonly pendingLids: boolean[];
	/** 全埋め後に通過中の玉が抜けてから受け皿を戻す待ちフラグ。 */
	private pendingRestore = false;
	/** 穴の受け皿と下部ポケットの寸法（scene も同じ数字を読む）。 */
	readonly route: StageLayout;
	/** 右のレーンと曲げ木アーチの寸法（scene も同じ数字を読む）。 */
	readonly arch: ArchLayout;
	/** 鹿威しの羽根（回転軸まわりに ±45° で揺れる）。 */
	private readonly shishi: Array<{
		spec: ShishiSpec;
		body: RAPIER.RigidBody;
		joint: RAPIER.RevoluteImpulseJoint;
	}> = [];
	/** レーンの中にいる玉の id（発射ごとに 1 個まで）。 */
	private readonly inLane = new Set<number>();
	/** まだ判定していない、穴の中で揺れている玉の静止タイマー。 */
	private readonly settling = new Map<number, number>();
	private readonly onImpact?: (impact: StageImpact) => void;
	private readonly onCapture?: (ball: number, hole: number) => void;
	private readonly onPocket?: (ball: number, pocket: number, payout: number) => void;
	private readonly onEscape?: (ball: number) => void;
	private readonly shishiLimits: boolean;
	private readonly pocketZ: number;
	private accumulator = 0;
	private previousBalls = new Map<number, StageBall>();
	private previousSpinnerAngles: number[] = [];
	private nextId = 1;
	private disposed = false;
	/** 全埋め解除で受け皿が抜け、全穴を一時蓋で塞いでいる。 */
	private released = false;
	/** 全埋め解除の落下監視中か。 */
	private returningRound = false;
	/** 今回の全埋め解除で盤の下へ抜けるのを待つ玉の ID。 */
	private readonly activeReturnIds = new Set<number>();
	/** 抜けた玉が全部盤の下へ落ちきった。 */
	private clearFinished = false;
	/** 抜けていく玉の経過時間（引っかかっても演出が終わるように）。 */
	private clearElapsed = 0;

	private constructor(
		world: RAPIER.World,
		events: RAPIER.EventQueue,
		options: StagePhysicsOptions,
		route: StageLayout,
		arch: ArchLayout
	) {
		this.world = world;
		this.events = events;
		this.stage = options.stage;
		this.onImpact = options.onImpact;
		this.onCapture = options.onCapture;
		this.onPocket = options.onPocket;
		this.onEscape = options.onEscape;
		this.shishiLimits = options.shishiLimits !== false;
		this.filled = options.stage.holes.map(() => false);
		this.lids = options.stage.holes.map(() => null);
		this.pendingLids = options.stage.holes.map(() => false);
		this.route = route;
		this.arch = arch;
		this.pocketZ = route.pocket.collectZ;
	}

	static async create(options: StagePhysicsOptions): Promise<StagePhysics> {
		await RAPIER.init();
		const stage = options.stage;
		const slope = ((stage.board.slopeDeg ?? 16) * Math.PI) / 180;
		const world = new RAPIER.World({
			x: 0,
			y: -GRAVITY * Math.cos(slope),
			z: GRAVITY * Math.sin(slope)
		});
		world.timestep = FIXED_STEP;
		world.numSolverIterations = 8;

		const events = new RAPIER.EventQueue(true);
		const arch = archLayout(stage.board);
		const self = new StagePhysics(
			world,
			events,
			options,
			stageLayout(stage),
			arch
		);
		try {
			self.build();
		} catch (error) {
			self.dispose();
			throw error;
		}
		return self;
	}

	// -----------------------------------------------------------------------
	// 静的な盤面
	// -----------------------------------------------------------------------

	private tag(collider: RAPIER.Collider, tag: Tag): void {
		this.tags.set(collider.handle, tag);
	}

	private createStaticCollider(desc: RAPIER.ColliderDesc): RAPIER.Collider {
		return this.world.createCollider(desc.setCollisionGroups(STATIC_GROUP));
	}

	private build(): void {
		const stage = this.stage;
		const { innerHalfX, backZ, frontZ, wallThickness, wallHeight } = stage.board;

		const halfZ = (frontZ - backZ) / 2;
		const centreZ = (frontZ + backZ) / 2;
		const route = this.route;

		// 底板。天板の上面が板の面（y = BOARD_THICKNESS）で、**穴を本当にくり抜く**。
		// 見た目の `ExtrudeGeometry` と同じ多角形を `trimesh` にしないと、
		// 「玉は穴に入るのに板の上を転がっている」ズレが出る。穴の下には
		// 受け皿を置き、玉は縁から落ちて皿で揺れながら止まる。
		const outerHalfX = innerHalfX + wallThickness;
		const shapeX0 = -outerHalfX;
		const shapeX1 = outerHalfX;
		const shapeZ0 = backZ - wallThickness;
		const shapeZ1 = frontZ;
		const outline: Array<[number, number]> = [
			[shapeX0, shapeZ0],
			[shapeX1, shapeZ0],
			[shapeX1, shapeZ1],
			[shapeX0, shapeZ1]
		];

		// 天板: 外周の多角形から穴の円をくり抜いた三角分割。
		// `THREE.ShapeUtils.triangulateShape` は見た目の `ExtrudeGeometry` が
		// 使うのと同じ関数なので、当たりと見た目が 1 ミリもずれない。
		const contour = [
			new THREE.Vector2(shapeX0, shapeZ0),
			new THREE.Vector2(shapeX1, shapeZ0),
			new THREE.Vector2(shapeX1, shapeZ1),
			new THREE.Vector2(shapeX0, shapeZ1)
		];
		const holeRings = route.holes.map((hole) => {
			const points: THREE.Vector2[] = [];
			for (let i = 0; i < HOLE_SEGMENTS; i++) {
				const angle = (i / HOLE_SEGMENTS) * Math.PI * 2;
				points.push(
					new THREE.Vector2(
						hole.x + Math.cos(angle) * hole.radius,
						hole.z + Math.sin(angle) * hole.radius
					)
				);
			}
			return points;
		});
		const points2d = contour.concat(...holeRings);
		const faces = THREE.ShapeUtils.triangulateShape(contour, holeRings);
		const verts: number[] = [];
		for (const point of points2d) verts.push(point.x, BOARD_THICKNESS, point.y);
		const indices: number[] = [];
		const crossY = (a: number, b: number, c: number) => {
			const ax = verts[a * 3];
			const az = verts[a * 3 + 2];
			const bx = verts[b * 3];
			const bz = verts[b * 3 + 2];
			const cx = verts[c * 3];
			const cz = verts[c * 3 + 2];
			return (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
		};
		for (const face of faces) {
			// 右手系の外積 (b - a) × (c - a) が +y を向くように頂点を並べる。
			if (crossY(face[0], face[1], face[2]) >= 0) indices.push(face[0], face[1], face[2]);
			else indices.push(face[0], face[2], face[1]);
		}

		const floorVertices = new Float32Array(verts);
		const floorIndices = new Uint32Array(indices);
		const floor = this.createStaticCollider(
			RAPIER.ColliderDesc.trimesh(floorVertices, floorIndices, TRIMESH_FLAGS)
				.setFriction(0.04)
				.setRestitution(0.14)
				.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
		);
		this.tag(floor, { kind: 'wood' });

		// 穴の下の受け皿（垂直側壁＋底の緩やかなセンタリング皿）。
		//
		// 受け皿の上端を板の上面より CUP_RIM_DROP だけ下げ、半径も穴の口より
		// わずかに内側に収めることで、床コライダーの開口縁との干渉を完全になくす。
		// 上部を垂直壁にすることで、勢いのある玉が奥の壁に当たっても上向きに
		// 跳ね上げられにくくし、底の傾斜皿（CUP_DISH_ANGLE = 26°）で中心へ収めて上半分を板の上に出す。
		this.buildCups();

		// 右のレーンと曲げ木アーチ。`/screen` の玉はここから盤面へ出る。
		this.buildArch();

		const halfWall = wallHeight / 2;
		const wallY = BOARD_THICKNESS + halfWall;
		const addRail = (hx: number, hz: number, x: number, z: number) => {
			const collider = this.createStaticCollider(
				RAPIER.ColliderDesc.cuboid(hx, halfWall, hz)
					.setTranslation(x, wallY, z)
					.setFriction(0.12)
					.setRestitution(0.4)
			);
			this.tag(collider, { kind: 'wood' });
		};
		// 奥と左右の枠板。手前は下部ポケットに向かって開いている。
		// 右の枠板はレーンの外壁でもある（玉はレーンの中でしか走らない）。
		addRail(wallThickness / 2, halfZ + wallThickness, -innerHalfX - wallThickness / 2, centreZ);
		addRail(wallThickness / 2, halfZ + wallThickness, innerHalfX + wallThickness / 2, centreZ);
		addRail(innerHalfX + wallThickness, wallThickness / 2, 0, backZ - wallThickness / 2);

		// 手前の縁のうち、下部ポケットの無いところ（左の端からポケットの桶の
		// 右端まで）を塞ぐ。ここが開いていると、玉はポケットの外から
		// 板の外（台の上）へ落ち、ポケットにも入らず消えてしまう。
		{
			const { from: pocketLeft } = this.pocketSpan();
			const pocketRight = this.pocketRightX();
			const lipZ = frontZ + 0.04;
			for (const [from, to] of [
				[-outerHalfX, pocketLeft],
				[pocketRight, outerHalfX]
			]) {
				const span = to - from;
				if (span < 0.01) continue;
				const collider = this.createStaticCollider(
					RAPIER.ColliderDesc.cuboid(span / 2, halfWall, 0.04)
						.setTranslation((from + to) / 2, wallY, lipZ)
						.setFriction(0.3)
						.setRestitution(0.1)
				);
				this.tag(collider, { kind: 'wood' });
			}
		}

		// 下部ポケットの仕切り。
		//
		// 仕切りは桶の**中**に立てる。板の縁（z = frontZ）まで仕切りを伸ばすと、
		// 板の上を転がってきた玉が仕切りの側面に当たって桶へ入れない
		// （実測: 玉が z = 1.87 で止まった）。縁から少し下げて、玉が縁を
		// 越えて落ちてから仕切りのあいだに入るようにする。
		const pocketDepth = 0.26;
		const finZ0 = frontZ + 0.12;
		const finZ1 = frontZ + pocketDepth + 0.1;
		const finHalfZ = (finZ1 - finZ0) / 2;
		const finZ = (finZ0 + finZ1) / 2;
		// 仕切りは床から浮かせる（下端 0.20）。
		const finY = BOARD_THICKNESS + 0.11;
		const { from: pocketLeft, to: pocketRight } = this.pocketSpan();
		const totalWidth = pocketRight - pocketLeft;
		const pocketCentreX = (pocketLeft + pocketRight) / 2;
		let left = pocketLeft;
		for (let i = 0; i < stage.pockets.length - 1; i++) {
			left += stage.pockets[i].width;
			// 仕切りは**床から浮かせる**。下端を板の面（0.16）に合わせると、
			// 桶へ落ちた玉の上側だけが仕切りの下端に引っかかり、床との
			// 隙間 0.13（玉の直径 0.16 より狭い）に挟まって止まる（実測:
			// x=1.19, z=2.17）。下端を 0.20 まで上げれば、床を転がる玉は
			// 仕切りの下をそのまま通り抜けて回収線まで届く。
			const divider = this.createStaticCollider(
				RAPIER.ColliderDesc.cuboid(0.015, 0.07, finHalfZ)
					.setTranslation(left, finY, finZ)
					.setFriction(0.34)
					.setRestitution(0.1)
			);
			this.tag(divider, { kind: 'wood' });
		}

		// ポケットの桶と屋根。
		//
		// 玉は板の手前の縁から桶に落ち、屋根の下へ転がり込んでから回収される。
		// 屋根があるので「玉がプッと消える」瞬間が画面に出ない。
		{
			const pocket = route.pocket;
			const spanZ = pocket.backZ - pocket.frontZ;
			const halfXp = totalWidth / 2 + 0.07;

			const pocketFloor = this.createStaticCollider(
				RAPIER.ColliderDesc.cuboid(halfXp, 0.05, spanZ / 2)
					.setTranslation(pocketCentreX, pocket.floorY - 0.05, pocket.frontZ + spanZ / 2)
					.setFriction(0.36)
					.setRestitution(0.06)
			);
			this.tag(pocketFloor, { kind: 'wood' });

			// 桶の床は板の縁より少し奥（frontZ - 0.05）まで敷いてある。
			// 板との隙間から玉が落ちないためだが、この「板の下の棚」に玉が
			// 入ると、床（0.03）と天板（0.16）の 0.13 の隙間に挟まって
			// 動かなくなる（実測: x=0.50, z=2.09 で停止）。棚を板の面まで
			// 埋めて、玉が入り込む隙間そのものをなくす。
			const lipDepth = frontZ - pocket.frontZ;
			if (lipDepth > 0.001) {
				const lip = this.createStaticCollider(
					RAPIER.ColliderDesc.cuboid(
						halfXp,
						(BOARD_THICKNESS - pocket.floorY) / 2,
						lipDepth / 2
					)
						.setTranslation(
							pocketCentreX,
							(BOARD_THICKNESS + pocket.floorY) / 2,
							pocket.frontZ + lipDepth / 2
						)
						.setFriction(0.3)
						.setRestitution(0.1)
				);
				this.tag(lip, { kind: 'wood' });
			}

			const roofDepth = pocket.roofZ1 - pocket.roofZ0;
			const cover = this.createStaticCollider(
				RAPIER.ColliderDesc.cuboid(halfXp, pocket.roofThickness / 2, roofDepth / 2)
					.setTranslation(
						pocketCentreX,
						pocket.roofY + pocket.roofThickness / 2,
						(pocket.roofZ0 + pocket.roofZ1) / 2
					)
					.setFriction(0.2)
					.setRestitution(0.1)
			);
			this.tag(cover, { kind: 'wood' });

			// 桶の奥の壁。屋根の下で玉を受け止める。
			const back = this.createStaticCollider(
				RAPIER.ColliderDesc.cuboid(halfXp, 0.16, 0.03)
					.setTranslation(pocketCentreX, pocket.floorY + 0.16, pocket.backZ)
					.setFriction(0.4)
					.setRestitution(0.05)
			);
			this.tag(back, { kind: 'wood' });
		}

		// ガイド木片・仕切り。板に立てた帯。
		for (const guide of stage.guides) {
			const thickness = guide.thickness ?? 0.06;
			const height = guide.height ?? 0.3;
			const dx = guide.to.x - guide.from.x;
			const dz = guide.to.z - guide.from.z;
			const length = Math.hypot(dx, dz);
			if (length < 1e-6) continue;
			const collider = this.createStaticCollider(
				RAPIER.ColliderDesc.cuboid(length / 2, height / 2, thickness / 2)
					.setTranslation(
						(guide.from.x + guide.to.x) / 2,
						BOARD_THICKNESS + height / 2,
						(guide.from.z + guide.to.z) / 2
					)
					.setRotation(quatFromYAngle(-Math.atan2(dz, dx)))
					.setFriction(0.14)
					.setRestitution(0.4)
			);
			this.tag(collider, { kind: 'wood' });
		}

		// 立ち真鍮釘。玉が当たるのは頭の高さなので、軸の円柱で受ける。
		const nailTop = BOARD_THICKNESS + 0.2;
		const nailHeight = nailTop - BOARD_THICKNESS;
		for (let i = 0; i < stage.nails.length; i++) {
			const nail = stage.nails[i];
			const collider = this.createStaticCollider(
				RAPIER.ColliderDesc.cylinder(nailHeight / 2, NAIL_RADIUS)
					.setTranslation(nail.x, BOARD_THICKNESS + nailHeight / 2, nail.z)
					.setFriction(0.2)
					.setRestitution(0.5)
					.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
			);
			this.tag(collider, { kind: 'nail', index: i });
		}

		this.buildSpinners();
		this.buildHangingRings();

		// 輪ゴムバンパー。張られた直線を、太さのある帯として置く。
		for (let i = 0; i < stage.bumpers.length; i++) {
			const bumper = stage.bumpers[i];
			const n = bumper.points.length;
			for (let j = 0; j < n; j++) {
				const a = bumper.points[j];
				const b = bumper.points[(j + 1) % n];
				const dx = b.x - a.x;
				const dz = b.z - a.z;
				const length = Math.hypot(dx, dz);
				if (length < 1e-6) continue;
				// 輪ゴムの帯は**玉の中心の高さ**に張る。板のすぐ上に寝かせると、
				// 転がってきた玉が帯の上に乗ってしまい（実測: 玉の下端が帯の
				// 上面より下に食い込む）、弾かれずに帯を伝ってゆっくり滑る。
				// 玉の中心と同じ高さの薄い帯なら、玉は必ず帯の「側面」に当たる。
				const collider = this.createStaticCollider(
					RAPIER.ColliderDesc.cuboid(length / 2, 0.018, 0.01)
						.setTranslation(
							(a.x + b.x) / 2,
							BOARD_THICKNESS + BALL_RADIUS,
							(a.z + b.z) / 2
						)
						.setRotation(quatFromYAngle(-Math.atan2(dz, dx)))
						// 輪ゴムは玉を弾き返す（受け止めない）。
						.setFriction(0.1)
						.setRestitution(0.9)
						.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
				);
				this.tag(collider, { kind: 'rubber', index: i });
			}
		}

		// 鹿威し。上から見て逆 T 字の羽根を、根元の釘を y 軸まわりの
		// 回転軸にして吊る。動力は無い（モーターもバネもタイマーも無し）。
		//
		// 羽根は板の上に立った高さ `height`（釘と同じくらい）の壁で、玉は
		// 縦棒と横棒で作る 90° の V 字ポケットで受ける。玉の重みで羽根が
		// 回り、横棒を伝って玉が外へ転がり出ると、羽根はそのまま反対側の
		// ストッパー釘まで回って止まる。羽根は左右対称なので重力の
		// モーメントは 0 で、次に玉が来るまで倒れた側に留まる。
		const shishiParts = stage.shishi ?? [];
		for (let i = 0; i < shishiParts.length; i++) {
			const part = shishiParts[i];
			const limit = (part.limitDeg * Math.PI) / 180;
			const y = BOARD_THICKNESS + part.height / 2;
			// 最初は片側（+45°）のストッパーに寄りかかった状態から始める。
			// 0° で始めると、最初の玉が羽根の中央に当たって回らずに止まる。
			const start = limit;
			const body = this.world.createRigidBody(
				RAPIER.RigidBodyDesc.dynamic()
					.setTranslation(part.x, y, part.z)
					.setRotation({ x: 0, y: Math.sin(start / 2), z: 0, w: Math.cos(start / 2) })
					.setLinearDamping(0.4)
					// 玉が離れたあと、ストッパーで跳ね返らずに止まる減衰。
					.setAngularDamping(0.6)
					.setCanSleep(false)
					.setCcdEnabled(true)
			);
			// 横棒（一直線）。0° のとき x 方向。
			const bar = this.world.createCollider(
				RAPIER.ColliderDesc.cuboid(part.width / 2, part.height / 2, part.thickness / 2)
					.setDensity(0.9)
					.setFriction(0.12)
					.setRestitution(0.2)
					.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
				body
			);
			this.tag(bar, { kind: 'shishi', index: i });
			// 縦棒（0° のとき -z 方向＝上向き）。横棒とで V 字ポケットを作る。
			const stem = this.world.createCollider(
				RAPIER.ColliderDesc.cuboid(
					part.thickness / 2,
					part.height / 2,
					part.stem / 2
				)
					.setTranslation(0, 0, -part.stem / 2)
					.setDensity(0.9)
					.setFriction(0.12)
					.setRestitution(0.2),
				body
			);
			this.tag(stem, { kind: 'shishi', index: i });

			// 根元の真鍮釘（見えるのは描画だけ）。ここを y 軸まわりの回転軸に
			// する。根元に当たり判定は置かない（玉が交点で止まる）。
			const anchor = this.world.createRigidBody(
				RAPIER.RigidBodyDesc.fixed().setTranslation(part.x, y, part.z)
			);
			const joint = this.world.createImpulseJoint(
				RAPIER.JointData.revolute({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }),
				body,
				anchor,
				true
			) as RAPIER.RevoluteImpulseJoint;
			// リミットはストッパー釘の保険。実際に止めるのは左右の釘。
			// テストでは `shishiLimits: false` で外し、釘だけで止まることを見る。
			joint.setLimits(-limit, limit);
			if (!this.shishiLimits) joint.setLimits(-Math.PI, Math.PI);
			joint.setContactsEnabled(false);

			this.shishi.push({ spec: part, body, joint });
		}
	}

	private buildSpinners(): void {
		for (const spec of this.stage.spinners ?? []) {
			const layout = spinnerLayout(spec);
			// 釘の位置で中心を固定し、板に垂直な軸の回転だけ残す。
			const rotorDesc = RAPIER.RigidBodyDesc.dynamic()
				.setTranslation(spec.x, SPINNER_Y, spec.z)
				.setRotation(quatFromYAngle(spec.angle ?? 0))
				.lockTranslations()
				.enabledRotations(false, true, false)
				.setGravityScale(0)
				.setAngularDamping(2.34);
			const isCrescent = spec.shape === 'crescent';
			const plasticDensity = 0.9;
			if (isCrescent) {
				// 非対称な羽根も、釘の軸で回るよう質量中心を軸に固定する。
				const mass = 0.64 * spec.radius ** 2 * layout.bladeThickness * plasticDensity;
				const inertia = mass * (0.48 * spec.radius) ** 2;
				rotorDesc.setAdditionalMassProperties(
					mass,
					{ x: 0, y: 0, z: 0 },
					{ x: inertia * 0.7, y: inertia, z: inertia * 0.3 },
					quatFromYAngle(0)
				);
			}
			const rotor = this.world.createRigidBody(rotorDesc);
			const addPlastic = (shape: RAPIER.ColliderDesc) => {
				const collider = this.world.createCollider(
					shape.setDensity(isCrescent ? 0 : plasticDensity).setFriction(0.22).setRestitution(0.25),
					rotor
				);
				this.tag(collider, { kind: 'plastic' });
			};
			const halfHeight = (SPINNER_HUB_TOP - SPINNER_HUB_BOTTOM) / 2;
			addPlastic(RAPIER.ColliderDesc.cylinder(halfHeight, layout.hubRadius)
				.setTranslation(0, SPINNER_HUB_BOTTOM + halfHeight, 0));
			const halfDepth = layout.bladeThickness / 2 - layout.bladeBevel;
			for (const outline of layout.collisionOutlines) {
				const points = new Float32Array(
					outline.flatMap(({ x, z }) => [x, -halfDepth, z, x, halfDepth, z])
				);
				const blade = RAPIER.ColliderDesc.roundConvexHull(points, layout.bladeBevel);
				if (!blade) throw new Error(`風車の羽根を作れませんでした: ${spec.id}`);
				for (const angle of layout.bladeAngles) {
					addPlastic(blade.setRotation(quatFromYAngle(angle)));
				}
			}
			this.spinners.push(rotor);
		}
	}

	/**
	 * 釘から糸で吊るされたリング障害物を作る。
	 *
	 * - 釘は固定剛体（静的円柱コライダー付き）として支点に立てる。
	 * - リングは板面（x, z）内の並進と y 軸回転だけ許可した動体剛体とし、
	 *   内側が空いた 24 分割の凸包コライダー（roundConvexHull）で本物のリング形状を作る。
	 * - 釘とリング外縁の結び目を Rapier の `RopeJoint` で結び、盤面の傾斜重力（+z）で
	 *   自然に垂れ下がって振り子振動するようにする。
	 */
	private buildHangingRings(): void {
		const specs = this.stage.hangingRings ?? [];
		for (let index = 0; index < specs.length; index++) {
			const spec = specs[index];
			const layout = hangingRingLayout(spec);
			const pose = hangingRingInitialPose(spec);

			// 支点となる真鍮釘の固定剛体と円柱コライダー。
			const anchorBody = this.world.createRigidBody(
				RAPIER.RigidBodyDesc.fixed().setTranslation(spec.x, layout.centerY, spec.z)
			);
			const nailHalfHeight = layout.nailStand / 2;
			const nailLocalY = BOARD_THICKNESS + nailHalfHeight - layout.centerY;
			const nailCollider = this.world.createCollider(
				RAPIER.ColliderDesc.cylinder(nailHalfHeight, NAIL_RADIUS)
					.setTranslation(0, nailLocalY, 0)
					.setFriction(0.2)
					.setRestitution(0.5)
					.setCollisionGroups(STATIC_GROUP)
					.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
				anchorBody
			);
			this.tag(nailCollider, { kind: 'nail', index: this.stage.nails.length + index });

			// 中空リングの動体剛体。板面内（x, z）の振り子運動と y 軸回転のみ許可する。
			const ringDesc = RAPIER.RigidBodyDesc.dynamic()
				.setTranslation(pose.x, pose.y, pose.z)
				.setRotation(quatFromYAngle(pose.angle))
				.enabledTranslations(true, false, true)
				.enabledRotations(false, true, false)
				.setLinearDamping(layout.damping)
				.setAngularDamping(layout.damping * 1.4)
				.setAdditionalSolverIterations(8)
				.setCcdEnabled(true)
				.setCanSleep(false)
				.setAdditionalMassProperties(
					layout.mass,
					{ x: 0, y: 0, z: 0 },
					{ x: layout.inertiaY * 0.6, y: layout.inertiaY, z: layout.inertiaY * 0.6 },
					quatFromYAngle(0)
				);
			const ringBody = this.world.createRigidBody(ringDesc);

			const halfDepth = layout.colliderHalfDepth;
			for (const segment of layout.collisionSegments) {
				const points = new Float32Array(
					segment.flatMap(({ x, z }) => [x, -halfDepth, z, x, halfDepth, z])
				);
				const shape = RAPIER.ColliderDesc.roundConvexHull(points, layout.colliderBevel);
				if (!shape) throw new Error(`吊りリングの当たり判定を作れませんでした: ${spec.id}`);
				const collider = this.world.createCollider(
					shape
						.setDensity(0)
						.setFriction(layout.friction)
						.setRestitution(layout.restitution)
						.setCollisionGroups(RING_GROUP)
						.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
					ringBody
				);
				this.tag(collider, { kind: 'ring', index, material: layout.material });
			}

			// 釘（支点）からリング外縁（ローカル -z 端）へ糸（RopeJoint）を結ぶ。
			const rope = RAPIER.JointData.rope(
				layout.stringLength,
				{ x: 0, y: 0, z: 0 },
				{ x: 0, y: 0, z: -layout.attachRadius }
			);
			this.world.createImpulseJoint(rope, anchorBody, ringBody, true);

			this.hangingRings.push({ spec, layout, anchorBody, ringBody });
		}
	}

	/**
	 * 吊りリングの結び目まわりの姿勢安定化。
	 *
	 * 振り子のスイング自体は傾斜重力と RopeJoint に任せつつ、`sin(delta)` ベースの
	 * 不連続のないねじれ復元（バネ・ダンパ）を角速度へ穏やかに掛ける。
	 */
	private updateHangingRings(dt: number): void {
		if (this.hangingRings.length === 0) return;
		for (const entry of this.hangingRings) {
			const { layout, ringBody } = entry;
			const p = ringBody.translation();
			const q = ringBody.rotation();
			const v = ringBody.linvel();
			const av = ringBody.angvel();

			const cx = p.x - layout.anchor.x;
			const cz = p.z - layout.anchor.z;
			const centerDist = Math.hypot(cx, cz);
			const ringAngle = wrapAngle(2 * Math.atan2(q.y, q.w));
			const targetAngle = centerDist > 0.02 ? Math.atan2(cx, cz) : 0;
			const delta = wrapAngle(ringAngle - targetAngle);

			// ±π 付近でも符号反転による不連続が起きないよう sin(delta) ベースで復元する。
			const omega = Math.abs(delta) > 0.55 ? 16 : 9.5;
			const zeta = 0.78;
			let nextAngVel = av.y - omega * omega * Math.sin(delta) * dt;
			nextAngVel *= Math.exp(-2 * zeta * omega * dt);
			nextAngVel = Math.max(-12, Math.min(12, nextAngVel));
			ringBody.setAngvel({ x: 0, y: nextAngVel, z: 0 }, true);

			// 異常な高速衝突でも発散しないように線速度の上限を保護する。
			const speed = Math.hypot(v.x, v.z);
			if (speed > 9) {
				const scale = 9 / speed;
				ringBody.setLinvel({ x: v.x * scale, y: 0, z: v.z * scale }, true);
			}
		}
	}

	/**
	 * ステップ後の幾何拘束: 結び目から支点への糸がリング本体を貫通しない姿勢に保つ。
	 *
	 * 結び目 K におけるリング外向き法線 n = (K - C) / R に対し、n · (A - K) >= 0
	 * （すなわち |C - A| cos(delta) >= R）を満たす角度範囲へ滑らかに収める。
	 */
	private clampHangingRingGeometry(): void {
		if (this.hangingRings.length === 0) return;
		for (const entry of this.hangingRings) {
			const { layout, ringBody } = entry;
			const p = ringBody.translation();
			let cx = p.x - layout.anchor.x;
			let cz = p.z - layout.anchor.z;
			let centerDist = Math.hypot(cx, cz);

			// 糸が大きく緩んでリング中心が支点釘へ食い込むのを防ぐ。
			const minCenterDist = layout.outerRadius + NAIL_RADIUS + 0.012;
			if (centerDist < minCenterDist) {
				const ux = centerDist > 1e-5 ? cx / centerDist : 0;
				const uz = centerDist > 1e-5 ? cz / centerDist : 1;
				cx = ux * minCenterDist;
				cz = uz * minCenterDist;
				centerDist = minCenterDist;
				ringBody.setTranslation(
					{ x: layout.anchor.x + cx, y: layout.centerY, z: layout.anchor.z + cz },
					true
				);
				const v = ringBody.linvel();
				const vn = v.x * ux + v.z * uz;
				if (vn < 0) {
					ringBody.setLinvel({ x: v.x - vn * ux, y: 0, z: v.z - vn * uz }, true);
				}
			}

			const q = ringBody.rotation();
			const ringAngle = wrapAngle(2 * Math.atan2(q.y, q.w));
			const targetAngle = Math.atan2(cx, cz);
			const delta = wrapAngle(ringAngle - targetAngle);
			const cosLimit = Math.min(0.998, (layout.outerRadius + 0.008) / centerDist);
			const maxTilt = Math.min(Math.PI * 0.35, Math.acos(cosLimit));

			if (Math.abs(delta) > maxTilt) {
				const clampedAngle = wrapAngle(targetAngle + Math.sign(delta) * maxTilt);
				ringBody.setRotation(quatFromYAngle(clampedAngle), true);
				const av = ringBody.angvel();
				if (Math.sign(av.y) === Math.sign(delta)) {
					ringBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
				}
			}
		}
	}

	private resetHangingRings(): void {
		for (const entry of this.hangingRings) {
			const pose = hangingRingInitialPose(entry.spec);
			entry.ringBody.setTranslation({ x: pose.x, y: pose.y, z: pose.z }, true);
			entry.ringBody.setRotation(quatFromYAngle(pose.angle), true);
			entry.ringBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
			entry.ringBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
			entry.ringBody.wakeUp();
		}
	}

	// -----------------------------------------------------------------------
	// 下部ポケットの範囲とプランジャー
	// -----------------------------------------------------------------------

	/**
	 * 下部ポケットの列が占める x の範囲。
	 *
	 * 右に発射レーンがある盤（`/screen` の全ステージ）では、ポケットを
	 * レーンの仕切りの左で止める。ポケットを板の幅いっぱいに取ると、
	 * レーンに落ちた玉まで「ポケットに入った」ことになり、またレーンの
	 * 外壁が桶の右の壁も兼ねてしまう（発射した玉が桶へ落ちる）。
	 */
	private pocketSpan(): { from: number; to: number } {
		const { pocketSpan, innerHalfX } = this.stage.board;
		return pocketSpan ?? { from: -innerHalfX, to: innerHalfX };
	}

	/** ポケットの桶の右端（手前の縁をここまで塞ぐ）。 */
	private pocketRightX(): number {
		return this.pocketSpan().to + 0.07;
	}

	// -----------------------------------------------------------------------
	// 右のレーン・曲げ木アーチ
	// -----------------------------------------------------------------------

	/**
	 * 右の発射レーンと、上の曲げ木アーチ。
	 *
	 * コリント盤の 1 投は「レーンを上がる → アーチに乗って上を回る →
	 * 左へ振り出されて釘の場へ落ちる」。アーチは `bendwood.ts` の 240 分割の
	 * 点列から trimesh を作る（箱を並べると継ぎ目で玉が弾かれる）。
	 * 摩擦はほぼ 0、反発も 0: アーチは玉を弾く壁ではなく、玉を運ぶ道。
	 */
	private buildArch(): void {
		const layout = this.arch;
		const { arch, lane } = layout;
		const boardTop = BOARD_THICKNESS;

		// レーンの仕切り。玉が当たる内側の面を `lane.wallX` に置く。
		//
		// `z0` は板の手前（大きい z）、`z1` は奥（小さい z）なので、長さは
		// 差の絶対値で取る。符号のまま長さにすると負になり、仕切りが
		// 1 枚も建たない（実測: レーンの玉が仕切りをすり抜けて盤面へ出た）。
		const laneLength = Math.abs(lane.z1 - lane.z0);
		if (laneLength > 0.05) {
			const divider = this.createStaticCollider(
				RAPIER.ColliderDesc.cuboid(
					lane.thickness / 2,
					lane.height / 2,
					laneLength / 2
				)
					.setTranslation(
						lane.wallX - lane.thickness / 2,
						boardTop + lane.height / 2,
						(lane.z0 + lane.z1) / 2
					)
					.setFriction(0.06)
					.setRestitution(0.2)
			);
			this.tag(divider, { kind: 'wood' });
		}

		// レーンの蓋。玉はこの下を通って上へ抜ける。当たりとしても置くので、
		// 強い一投で玉が跳ねてもレーンから飛び出さない（見えない壁を作らず、
		// 見えている木がそのまま当たる）。
		{
			const coverLeft = lane.wallX - lane.coverOverhang;
			const coverRight = this.stage.board.innerHalfX + 0.02;
			const coverLength = Math.abs(lane.z1 - lane.coverZ0);
			const cover = this.createStaticCollider(
				RAPIER.ColliderDesc.cuboid(
					(coverRight - coverLeft) / 2,
					lane.coverThickness / 2,
					coverLength / 2
				)
					.setTranslation(
						(coverLeft + coverRight) / 2,
						boardTop + lane.coverY + lane.coverThickness / 2,
						(lane.coverZ0 + lane.z1) / 2
					)
					.setFriction(0.2)
					.setRestitution(0.1)
			);
			this.tag(cover, { kind: 'wood' });
		}

		// 曲げ木アーチ。**1 枚の trimesh の帯**。
		//
		// `/lab/corinth` と同じ作り。箱や球を並べると継ぎ目で玉が弾かれ、
		// 共有頂点の trimesh なら接触の法線が弧に沿って滑らかに回るので、
		// かすめた玉は「当たって跳ねる」ではなく「沿って曲がる」。
		// 摩擦はほぼ 0（玉は転がりながら壁をこするので、少しの摩擦でも
		// アーチの途中で失速する）。反発も 0（`Min` で玉の 0.7 を消す）。
		//
		// 帯の下端は板の下面まで埋める。板の面と同じ高さにすると、玉が
		// 帯の**下端の面**に乗って上へ跳ね上げられる（実測: 4.4 m/s の球が
		// 鉛直 2.6 m/s で跳ねた）。
		const path = archPath(layout);
		const halfT = arch.thickness * 0.5;
		const bottom = boardTop - 0.06;
		const top = boardTop + arch.height;
		const columns = path.length;
		const vertices = new Float32Array(columns * 2 * 3);
		const indices = new Uint32Array((columns - 1) * 6);
		for (let i = 0; i < columns; i++) {
			const p = path[i];
			// 内側の面を path に置き、板厚は外側へ（枠板の中に埋まる）。
			const x = p.x + p.nx * halfT;
			const z = p.z + p.nz * halfT;
			vertices[i * 6 + 0] = x;
			vertices[i * 6 + 1] = bottom;
			vertices[i * 6 + 2] = z;
			vertices[i * 6 + 3] = x;
			vertices[i * 6 + 4] = top;
			vertices[i * 6 + 5] = z;
		}
		for (let i = 0; i + 1 < columns; i++) {
			const a = i * 2;
			const b = a + 1;
			const c = a + 2;
			const d = a + 3;
			const k = i * 6;
			indices[k + 0] = a;
			indices[k + 1] = c;
			indices[k + 2] = b;
			indices[k + 3] = b;
			indices[k + 4] = c;
			indices[k + 5] = d;
		}
		const strip = this.createStaticCollider(
			RAPIER.ColliderDesc.trimesh(vertices, indices, TRIMESH_FLAGS)
				.setFriction(0.002)
				.setRestitution(0)
				.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
				.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
		);
		this.tag(strip, { kind: 'wood' });
	}

	// -----------------------------------------------------------------------
	// 玉
	// -----------------------------------------------------------------------

	/**
	 * 右の隠されたレーンの**下から弾き上げる**。power は 0..1、aim は左右の
	 * 振り（-1..1）。
	 *
	 * 玉はレーンの下端（板の手前）に置かれ、そこから真上（板の奥、-z）へ
	 * 打ち出される。蓋をしたレーンの中を右の内壁に沿って上がり、上端で
	 * 蓋が切れると曲げ木アーチに乗り、盤の上を回って左へ振り出される。
	 * 見えるのは「下から弾かれて、上から出てくる」ところだけ。
	 *
	 * レーンの中にいるあいだ、玉は `BALL_GROUP_LANE`（他の玉と当たらない）。
	 * 盤面へ出た瞬間に `BALL_GROUP_BOARD` へ戻す（`updateLaneGroups`）。
	 */
	launch(power: number, aim = 0, variant?: number): StageBall {
		const { lane } = this.arch;
		const { launchSpeed } = this.stage.board;
		const clamped = Math.min(1, Math.max(0, power));
		const laneSpeed = Math.sqrt(
			launchSpeed.min * launchSpeed.min +
				(launchSpeed.max * launchSpeed.max - launchSpeed.min * launchSpeed.min) * clamped
		);
		const spread = Math.min(1, Math.max(-1, aim)) * (Math.PI / 12);

		const ball = this.addBall(
			lane.centreX,
			lane.startZ,
			Math.sin(spread) * laneSpeed,
			-Math.cos(spread) * laneSpeed,
			variant
		);
		// レーンの中の玉として登録する。
		this.inLane.add(ball.id);
		const entry = this.entries.find((candidate) => candidate.id === ball.id);
		if (entry) entry.collider.setCollisionGroups(BALL_GROUP_LANE);
		return ball;
	}

	/**
	 * 蓋の下（レーン）にいる玉の扱い。
	 *
	 * レーンの中にいるあいだの玉は `BALL_GROUP_LANE`：盤面のものには当たるが、
	 * **他の玉とは当たらない**。参加者が同時に弾いても、先に撃った人の玉に
	 * はじかれて弱くなることはない。アーチの入口を越えて盤面へ出たら
	 * `BALL_GROUP_BOARD` に戻す。
	 *
	 * 力を弱く撃ってアーチに届かず、蓋の下へ落ちて戻ってきた玉は、
	 * **黙って回収する**。蓋の下なので消えるところは画面に出ないし、
	 * レーンの底に溜まると次の人の通り道を塞ぐ。
	 */
	private updateLaneGroups(): void {
		const { lane } = this.arch;
		// 蓋の下（レーン）の領域: 仕切りの右、アーチの入口より手前。
		const inLaneRegion = (x: number, z: number) => x > lane.wallX - 0.02 && z > lane.z1 - 0.02;
		for (const entry of this.entries) {
			if (entry.gone || entry.stuck || entry.returning) continue;
			const p = entry.body.translation();
			const inside = inLaneRegion(p.x, p.z);
			const tracked = this.inLane.has(entry.id);
			if (!tracked && !inside) continue;

			if (!inside) {
				// 盤面へ出た（アーチに乗った）。もう普通の玉。
				if (tracked) {
					this.inLane.delete(entry.id);
					entry.collider.setCollisionGroups(BALL_GROUP_BOARD);
				}
				continue;
			}
			if (!tracked) {
				// 盤面からレーンへ落ちて戻ってきた玉も、ここからは玉と当たらない。
				this.inLane.add(entry.id);
				entry.collider.setCollisionGroups(BALL_GROUP_LANE);
			}
			const v = entry.body.linvel();
			const speed = Math.hypot(v.x, v.z);
			// 下向きに戻ってきた、または底で止まった: 静かに回収する。
			if (v.z > 0.15 || (p.z > lane.startZ + 0.02 && speed < 0.4)) {
				this.inLane.delete(entry.id);
				entry.gone = true;
				entry.captured = true;
				this.tags.delete(entry.collider.handle);
				this.world.removeRigidBody(entry.body);
			}
		}
	}

	/** 鹿威しの羽根の角度（rad、逆 T 字が 0）。描画と検証用。 */
	shishiStates(): Array<{ id: string; angle: number; limit: number }> {
		return this.shishi.map((entry) => {
			const q = entry.body.rotation();
			// y 軸まわりの回転だけなので quaternion から直接取り出す。
			const angle = 2 * Math.atan2(q.y, q.w);
			return {
				id: entry.spec.id,
				angle: Number.isFinite(angle) ? angle : 0,
				limit: (entry.spec.limitDeg * Math.PI) / 180
			};
		});
	}

	/** いまレーンの中にいる玉（描画と検証用）。 */
	laneBalls(): LaneBall[] {
		const out: LaneBall[] = [];
		for (const id of this.inLane) {
			const ball = this.ballById(id);
			if (ball) out.push({ ball: id, x: ball.x, y: ball.y, z: ball.z });
		}
		return out;
	}

	/** レーンの中に玉がいるか。 */
	laneBusy(): boolean {
		return this.inLane.size > 0;
	}

	addBall(x: number, z: number, vx = 0, vz = 0, variant?: number): StageBall {
		const id = this.nextId++;
		const skin = variant !== undefined && Number.isInteger(variant) && variant >= 0 && variant < MARBLE_VARIANT_COUNT
			? variant : (id - 1) % MARBLE_VARIANT_COUNT;
		const body = this.world.createRigidBody(
			RAPIER.RigidBodyDesc.dynamic()
				.setTranslation(x, BOARD_THICKNESS + BALL_RADIUS + 0.002, z)
				.setLinearDamping(0.1)
				.setAngularDamping(0.18)
				.setCcdEnabled(true)
				// 玉は眠らせない。眠るとすり鉢の斜面の途中で固まって
				// 「落ちきらない玉」になる（実測で再現）。
				.setCanSleep(false)
		);
		const collider = this.world.createCollider(
			RAPIER.ColliderDesc.ball(BALL_RADIUS)
				.setDensity(2.4)
				.setFriction(BALL_DEFAULT_FRICTION)
				.setRestitution(BALL_DEFAULT_RESTITUTION)
				.setCollisionGroups(BALL_GROUP_BOARD)
				.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
			body
		);
		this.tag(collider, { kind: 'ball', index: this.entries.length });

		body.setLinvel({ x: vx, y: 0, z: vz }, true);
		const entry: Entry = {
			id,
			body,
			collider,
			skin,
			stuck: false,
			hole: null,
			captured: false,
			gone: false,
			returning: false
		};
		this.entries.push(entry);
		return this.snapshot(entry);
	}

	/**
	 * 穴ごとの受け皿コライダーを生成する。
	 *
	 * 上部（topY → kneeY）を垂直円筒壁にして、勢いのある玉が奥側の壁に
	 * 当たっても上方向へ跳ね上げられないようにし、下部（kneeY → bottomY）を
	 * 傾斜皿（CUP_DISH_ANGLE = 26°）にして中心へ自然と落ち着かせる。上端は板面より
	 * CUP_RIM_DROP 下げ、半径も開口より内側なので床コライダーと干渉しない。
	 */
	private buildCups(): void {
		if (this.cups.length > 0) return;
		const topY = BOARD_THICKNESS - CUP_RIM_DROP;
		const bottomY = CUP_TOP_Y;
		for (const cup of this.route.cups) {
			const wallRadius = cup.radius;
			const flatRadius = Math.min(CUP_BOTTOM_FLAT_RADIUS, wallRadius * 0.35);
			const dishHeight = (wallRadius - flatRadius) * CUP_DISH_TAN;
			const kneeY = Math.min(topY - 0.008, bottomY + dishHeight);

			const vertices: number[] = [];
			// Ring 0: 上端（垂直壁の上）
			for (let i = 0; i < CUP_SEGMENTS; i++) {
				const a = (i / CUP_SEGMENTS) * Math.PI * 2;
				vertices.push(cup.x + Math.cos(a) * wallRadius, topY, cup.z + Math.sin(a) * wallRadius);
			}
			// Ring 1: 垂直壁の下端（底皿の開始位置）
			for (let i = 0; i < CUP_SEGMENTS; i++) {
				const a = (i / CUP_SEGMENTS) * Math.PI * 2;
				vertices.push(cup.x + Math.cos(a) * wallRadius, kneeY, cup.z + Math.sin(a) * wallRadius);
			}
			// Ring 2: 底の小さな平ら座面の外周
			for (let i = 0; i < CUP_SEGMENTS; i++) {
				const a = (i / CUP_SEGMENTS) * Math.PI * 2;
				vertices.push(cup.x + Math.cos(a) * flatRadius, bottomY, cup.z + Math.sin(a) * flatRadius);
			}
			const centre = vertices.length / 3;
			vertices.push(cup.x, bottomY, cup.z);

			const ring1 = CUP_SEGMENTS;
			const ring2 = CUP_SEGMENTS * 2;
			const faces: number[] = [];
			for (let i = 0; i < CUP_SEGMENTS; i++) {
				const j = (i + 1) % CUP_SEGMENTS;
				// 垂直側壁（内側向き法線）
				faces.push(i, ring1 + i, ring1 + j);
				faces.push(i, ring1 + j, j);
				// 底皿の斜面（内側・上向き法線）
				faces.push(ring1 + i, ring2 + i, ring2 + j);
				faces.push(ring1 + i, ring2 + j, ring1 + j);
				// 底の座面（上向き法線）
				faces.push(centre, ring2 + j, ring2 + i);
			}
			const collider = this.createStaticCollider(
				RAPIER.ColliderDesc.trimesh(
					new Float32Array(vertices),
					new Uint32Array(faces),
					TRIMESH_FLAGS
				)
					.setFriction(CUP_FRICTION)
					.setRestitution(CUP_RESTITUTION)
					.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
			);
			this.tag(collider, { kind: 'wood' });
			this.cups.push(collider);
		}
	}

	private removeAllCups(): void {
		for (const cup of this.cups) {
			this.tags.delete(cup.handle);
			if (cup.isValid()) this.world.removeCollider(cup, false);
		}
		this.cups.length = 0;
	}

	/**
	 * 埋まった穴の開口を板面と面一に塞ぐ透明な蓋コライダーを張る。
	 *
	 * ハマった玉は板面から上半分を出したまま障害物として残るが、その周囲の
	 * 隙間（穴半径 − 玉半径）に後続の玉が落ち込んだり引っかかったりしないよう、
	 * 床の trimesh と完全に同じ高さ（y = BOARD_THICKNESS）・同じ摩擦/反発の
	 * 円盤 trimesh で開口を塞ぐ。円柱（cylinder）だと外周側面の角で転がる玉が
	 * 跳ね上げられるため、側面を持たない水平円盤 trimesh を使う。描画メッシュは
	 * 作らないのでユーザーには見えない。
	 */
	private installLid(holeIndex: number): void {
		if (this.lids[holeIndex]) return;
		const hole = this.route.holes[holeIndex];
		if (!hole) return;
		const radius = hole.radius + LID_OVERLAP;
		const vertices = new Float32Array((HOLE_SEGMENTS + 1) * 3);
		vertices[0] = hole.x;
		vertices[1] = BOARD_THICKNESS;
		vertices[2] = hole.z;
		for (let i = 0; i < HOLE_SEGMENTS; i++) {
			const a = (i / HOLE_SEGMENTS) * Math.PI * 2;
			const base = (i + 1) * 3;
			vertices[base] = hole.x + Math.cos(a) * radius;
			vertices[base + 1] = BOARD_THICKNESS;
			vertices[base + 2] = hole.z + Math.sin(a) * radius;
		}
		const indices = new Uint32Array(HOLE_SEGMENTS * 3);
		for (let i = 0; i < HOLE_SEGMENTS; i++) {
			const j = (i + 1) % HOLE_SEGMENTS;
			const base = i * 3;
			// 上から見て反時計回り = 法線が +y。
			indices[base] = 0;
			indices[base + 1] = 1 + j;
			indices[base + 2] = 1 + i;
		}
		const collider = this.world.createCollider(
			RAPIER.ColliderDesc.trimesh(vertices, indices, TRIMESH_FLAGS)
				.setFriction(0.04)
				.setRestitution(0.14)
				.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
				.setCollisionGroups(LID_STATIC_GROUP)
		);
		this.tag(collider, { kind: 'wood' });
		this.lids[holeIndex] = collider;
		this.pendingLids[holeIndex] = false;
	}

	/** 他の動体玉が穴の開口に重なっていなければ即座に蓋を張り、重なっていれば抜けるまで待つ。 */
	private tryInstallLid(holeIndex: number): void {
		if (this.released || !this.filled[holeIndex] || this.lids[holeIndex]) return;
		if (this.hasOtherBallInHoleOpening(holeIndex)) {
			this.pendingLids[holeIndex] = true;
			return;
		}
		this.installLid(holeIndex);
	}

	private isBallOverlappingLid(entry: Entry, holeIndex: number): boolean {
		if (entry.gone || entry.stuck || entry.returning || this.inLane.has(entry.id)) return false;
		const hole = this.route.holes[holeIndex];
		if (!hole) return false;
		const lidRadius = hole.radius + LID_OVERLAP;
		const p = entry.body.translation();
		const radialGap = Math.max(0, Math.hypot(p.x - hole.x, p.z - hole.z) - lidRadius);
		return Math.hypot(radialGap, p.y - BOARD_THICKNESS) < BALL_RADIUS - 0.001;
	}

	private hasOtherBallInHoleOpening(holeIndex: number): boolean {
		for (const entry of this.entries) {
			if (this.isBallOverlappingLid(entry, holeIndex)) return true;
		}
		return false;
	}

	/**
	 * 蓋の設置を待っている穴に低速の後続球が取り残された場合、
	 * 固定球の横の窪みから板面上・外側へ滑らかに押し出して離脱させる。
	 */
	private flushPendingLids(dt: number): void {
		if (this.released) return;
		const flatY = BOARD_THICKNESS + BALL_RADIUS;
		for (let i = 0; i < this.pendingLids.length; i++) {
			if (!this.pendingLids[i]) continue;
			this.tryInstallLid(i);
			if (!this.pendingLids[i]) continue;
			const hole = this.stage.holes[i];
			if (!hole) continue;
			for (const entry of this.entries) {
				if (!this.isBallOverlappingLid(entry, i)) continue;
				const p = entry.body.translation();
				const v = entry.body.linvel();
				const dx = p.x - hole.x;
				const dz = p.z - hole.z;
				const r = Math.hypot(dx, dz);
				const ux = r > 1e-4 ? dx / r : 0;
				const uz = r > 1e-4 ? dz / r : 1;
				const vRad = v.x * ux + v.z * uz;
				const addOut = Math.min(12 * dt, Math.max(0, 0.75 - vRad));
				let vy = v.y;
				if (p.y < flatY + 0.004) {
					vy = Math.min(1.1, Math.max(v.y + 18 * dt, 0.45));
				}
				entry.body.setLinvel(
					{ x: v.x + ux * addOut, y: vy, z: v.z + uz * addOut },
					true
				);
			}
		}
	}

	private hasBallPassingThroughHoles(): boolean {
		for (const entry of this.entries) {
			if (entry.gone || !entry.returning) continue;
			const p = entry.body.translation();
			if (p.y > BOARD_THICKNESS + BALL_RADIUS || p.y < CUP_TOP_Y - BALL_RADIUS) continue;
			for (const hole of this.route.holes) {
				if (Math.hypot(p.x - hole.x, p.z - hole.z) < hole.radius + BALL_RADIUS) return true;
			}
		}
		return false;
	}

	private flushPendingRestore(): void {
		if (this.pendingRestore) this.restoreHoles();
	}

	private removeLid(hole: number): void {
		const lid = this.lids[hole];
		if (!lid) return;
		this.tags.delete(lid.handle);
		this.world.removeCollider(lid, false);
		this.lids[hole] = null;
	}

	/**
	 * 玉を穴に「座らせる」。瞬間移動はしない。
	 *
	 * 玉はもう物理的に穴の中の受け皿に落ちて止まっているので、ここでは
	 * 動かないように固定するだけ（位置はそのまま）。占有中だけ反発と摩擦を
	 * 下げ、高速の後続球が正面から当たっても飛び出したりくさびで止まったり
	 * しないようにする（解除時に通常値へ戻す）。
	 */
	private pinToHole(entry: Entry, hole: number): void {
		entry.body.setBodyType(RAPIER.RigidBodyType.Fixed, true);
		entry.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
		entry.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
		entry.collider.setFriction(STUCK_BALL_FRICTION);
		entry.collider.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min);
		entry.collider.setRestitution(STUCK_BALL_RESTITUTION);
		entry.collider.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min);
		entry.stuck = true;
		entry.hole = hole;
		this.filled[hole] = true;
	}

	/**
	 * 全埋め: 受け皿を外して、ハマっていた玉を重力で裏へ落とす。
	 *
	 * 二重呼び出しは無作用。先に `released` を立てて捕捉・アシストを止めてから
	 * 受け皿を外す。全穴の一時蓋は盤面球を支え、抜けていく玉は通す。
	 */
	releaseHoles(): void {
		if (this.released) return;
		this.released = true;
		this.returningRound = true;
		this.activeReturnIds.clear();
		this.pendingRestore = false;
		this.clearFinished = false;
		this.clearElapsed = 0;
		this.removeAllCups();
		this.pendingLids.fill(false);
		this.settling.clear();
		for (const entry of this.entries) {
			if (!entry.stuck) continue;
			entry.stuck = false;
			entry.hole = null;
			entry.returning = true;
			this.activeReturnIds.add(entry.id);
			// 動体に戻して、重力に落とす。位置は触らない。
			entry.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
			// 板面法線に沿って抜く。傾斜方向の重力で板厚の木口へ横ずれ食い込みするのを防ぐ。
			entry.body.setEnabledTranslations(false, true, false, true);
			entry.body.setGravityScale(1, true);
			entry.collider.setFriction(BALL_DEFAULT_FRICTION);
			entry.collider.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Average);
			entry.collider.setRestitution(BALL_DEFAULT_RESTITUTION);
			entry.collider.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Average);
			entry.collider.setCollisionGroups(BALL_GROUP_RETURNING);
			// 穴の中の静止用に上げた減衰を戻す（戻さないと落ちきらない）。
			entry.body.setLinearDamping(0.1);
			entry.body.setAngularDamping(0.18);
			// 帰還球は蓋を通過する。まず真下へ。
			entry.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
			entry.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
			entry.body.wakeUp();
		}
		this.filled.fill(false);
		for (let i = 0; i < this.lids.length; i++) this.installLid(i);
	}

	/**
	 * 帰還球が抜けたら受け皿を戻し、空き穴の一時蓋を外す。
	 * 早送り後に次ラウンドが使い始めた穴の占有状態は保持する。
	 */
	restoreHoles(): void {
		if (!this.released) return;
		if (this.hasBallPassingThroughHoles()) {
			this.pendingRestore = true;
			return;
		}
		this.pendingRestore = false;
		this.buildCups();
		for (let i = 0; i < this.lids.length; i++) {
			if (!this.filled[i]) this.removeLid(i);
		}
		this.released = false;
	}

	/** 穴の開口に蓋コライダーがあるか。 */
	hasLid(holeIndex: number): boolean {
		return this.lids[holeIndex] != null;
	}

	/** 穴の受け皿が現在有効か（描画の暗い底の表示同期に使う）。 */
	holeCupsEnabled(): boolean {
		return !this.released && this.cups.length === this.stage.holes.length;
	}

	/** この玉が椀に「ハマった」ことにする（静止判定から呼ぶ）。 */
	private settleInto(entry: Entry, hole: number): void {
		entry.captured = true;
		this.settling.delete(entry.id);
		this.pinToHole(entry, hole);
		this.tryInstallLid(hole);
		this.onCapture?.(entry.id, hole);
	}

	// -----------------------------------------------------------------------
	// ステップと判定
	// -----------------------------------------------------------------------

	step(dt: number): void {
		if (this.disposed) return;
		this.accumulator += Math.min(Math.max(dt, 0), 0.1);
		let steps = 0;
		while (this.accumulator >= FIXED_STEP && steps < MAX_STEPS_PER_FRAME) {
			this.previousBalls = new Map(this.balls().map(ball => [ball.id, ball]));
			this.previousSpinnerAngles = this.spinnerAngles();
			// 吊りリングがある盤で超高速の玉が飛ぶときだけサブステップ分割し、薄い外壁のすり抜けを防ぐ。
			let substeps = 1;
			if (this.hangingRings.length > 0) {
				let maxSpeed = 0;
				for (const entry of this.entries) {
					if (entry.gone || entry.stuck || entry.returning) continue;
					const v = entry.body.linvel();
					const speed = Math.hypot(v.x, v.y, v.z);
					if (speed > maxSpeed) maxSpeed = speed;
				}
				if (maxSpeed > 5.0) {
					substeps = Math.min(6, Math.ceil(maxSpeed / 3.2));
				}
			}
			const subDt = FIXED_STEP / substeps;
			if (substeps > 1) this.world.timestep = subDt;
			const trackRingHits = this.hangingRings.length > 0;
			if (trackRingHits) this.ringHitPairs.clear();
			for (let s = 0; s < substeps; s++) {
				const preStep = this.snapshotImpactVelocities();
				this.applyHoleAssist(subDt);
				this.updateHangingRings(subDt);
				this.world.step(this.events);
				this.clampHangingRingGeometry();
				this.drainImpacts(preStep, trackRingHits ? this.ringHitPairs : null);
			}
			if (substeps > 1) this.world.timestep = FIXED_STEP;
			this.capture(FIXED_STEP);
			this.flushPendingLids(FIXED_STEP);
			this.updateLaneGroups();
			this.settlePockets();
			this.watchReturn(FIXED_STEP);
			this.flushPendingRestore();
			this.accumulator -= FIXED_STEP;
			steps++;
		}
		if (steps === MAX_STEPS_PER_FRAME) this.accumulator = 0;
	}

	/**
	 * 未埋めの穴口内での自然な減速・落ち込みアシスト（案B）。
	 *
	 * - 発動条件: `released` でなく、未埋め穴の開口内側（r < hole.radius）かつ
	 *   板面転がり高さ付近以下にある動体の玉のみ。
	 * - 穴の外を通る玉・すでに埋まった穴の上を通る玉には一切働かない。
	 * - 境界 r = hole.radius で重み 0 から滑らか（C1 smoothstep）に立ち上がり、
	 *   速度依存の指数粘性ブレーキ（周回・登り返し強め）＋緩やかな中心寄り
	 *   落ち込みアシストを連続適用する。瞬間移動やワープは行わない。
	 */
	private applyHoleAssist(dt: number): void {
		if (this.released || this.stage.holes.length === 0) return;
		const flatY = BOARD_THICKNESS + BALL_RADIUS;
		const maxY = flatY + ASSIST_HEIGHT_MARGIN;
		const minY = CUP_TOP_Y - 0.02;

		for (const entry of this.entries) {
			if (
				entry.captured ||
				entry.stuck ||
				entry.gone ||
				entry.returning ||
				this.inLane.has(entry.id)
			) {
				continue;
			}
			const p = entry.body.translation();
			if (p.y > maxY || p.y < minY) continue;
			const v = entry.body.linvel();
			if (p.y >= flatY - ASSIST_RISE_GUARD_DEPTH && v.y > ASSIST_MAX_RISE_SPEED) continue;

			for (let i = 0; i < this.route.holes.length; i++) {
				if (this.filled[i]) continue;
				const hole = this.route.holes[i];
				const dx = p.x - hole.x;
				const dz = p.z - hole.z;
				const r = Math.hypot(dx, dz);
				if (r >= hole.radius) continue;

				const radialIn = 1 - r / hole.radius;
				const tRadial = Math.min(1, radialIn * ASSIST_RADIAL_SCALE);
				const wRadial = tRadial * tRadial * (3 - 2 * tRadial);
				const drop = Math.max(0, flatY - p.y);
				const wSink = Math.min(1, drop / ASSIST_SINK_DEPTH);
				const sinkRamp = wSink * wSink * (3 - 2 * wSink);
				const strength = ASSIST_SURFACE_WEIGHT + (1 - ASSIST_SURFACE_WEIGHT) * sinkRamp;
				const engage = strength * Math.max(wRadial, wSink * Math.min(1, radialIn * 3));
				const speedH = Math.hypot(v.x, v.z);
				let vx = v.x;
				let vy = v.y;
				let vz = v.z;

				if (r > 1e-4) {
					const ux = dx / r;
					const uz = dz / r;
					let vRad = vx * ux + vz * uz;
					let vTan = -vx * uz + vz * ux;

					const tanRate = engage * (ASSIST_TAN_DAMP_BASE + ASSIST_TAN_DAMP_VEL * speedH);
					vTan *= Math.exp(-tanRate * dt);

					if (vRad > 0) {
						const lipSink = Math.min(
							1,
							Math.max(0, (drop - ASSIST_LIP_DAMP_START) / ASSIST_LIP_DAMP_SPAN)
						);
						const outRate =
							engage *
							(ASSIST_OUT_DAMP_BASE + ASSIST_OUT_DAMP_VEL * speedH) *
							(1 + 1.5 * wSink + ASSIST_LIP_DAMP_BOOST * lipSink);
						vRad *= Math.exp(-outRate * dt);
					} else {
						const inRate = engage * (ASSIST_IN_DAMP_BASE + ASSIST_IN_DAMP_VEL * speedH);
						vRad *= Math.exp(-inRate * dt);
					}

					const centerRadius = hole.radius * (0.35 - 0.27 * sinkRamp);
					const centerRamp = Math.min(1, r / centerRadius);
					const deepSink = Math.min(
						1,
						Math.max(0, (drop - ASSIST_DEEP_CENTER_START) / ASSIST_DEEP_CENTER_SPAN)
					);
					const centerWeight = 0.06 + 0.54 * wSink + 0.6 * deepSink;
					const aCenter = ASSIST_CENTER_ACCEL * engage * centerRamp * centerWeight;
					vRad -= aCenter * dt;

					vx = vRad * ux - vTan * uz;
					vz = vRad * uz + vTan * ux;
				} else {
					const inDecay = Math.exp(
						-engage * (ASSIST_IN_DAMP_BASE + ASSIST_IN_DAMP_VEL * speedH) * dt
					);
					vx *= inDecay;
					vz *= inDecay;
				}

				if (drop < ASSIST_DROP_DISTANCE) {
					const dropWeight =
						ASSIST_SURFACE_DROP_WEIGHT + (1 - ASSIST_SURFACE_DROP_WEIGHT) * sinkRamp;
					vy -= ASSIST_DROP_ACCEL * wRadial * dropWeight * dt;
				}
				if (vy > 0 && (wSink > 0.05 || wRadial > 0.35)) {
					vy *= Math.exp(-ASSIST_UP_DAMP * engage * dt);
				}

				entry.body.setLinvel({ x: vx, y: vy, z: vz }, true);

				const av = entry.body.angvel();
				const angDecay = Math.exp(
					-engage * (ASSIST_ANG_DAMP_BASE + ASSIST_ANG_DAMP_VEL * speedH) * dt
				);
				entry.body.setAngvel(
					{ x: av.x * angDecay, y: av.y * angDecay, z: av.z * angDecay },
					true
				);
				break;
			}
		}
	}

	/**
	 * 穴の捕捉。
	 *
	 * 位置で瞬間的に捕捉するのではなく、**玉が穴の中の受け皿に落ちて
	 * 揺れが収まった**のを見てから「ハマった」にする。玉は動体のままで、
	 * 中心が口の内側・受け皿の近く・ほぼ静止、が条件。
	 */
	private capture(dt: number): void {
		if (this.released) return;
		for (const entry of this.entries) {
			if (entry.captured || entry.stuck || entry.gone || this.inLane.has(entry.id)) continue;
			const p = entry.body.translation();
			// 玉がすり鉢の底まで落ちていれば、中心は板の面の高さあたり。
			// 斜面の途中で止まっている玉は「まだ落ちきっていない」ので、
			// ここでは捕捉しない（中途半端な高さで固定されるのを防ぐ）。
			if (p.y < STUCK_CENTER_Y - 0.025 || p.y > STUCK_CENTER_Y + 0.008) {
				this.settling.delete(entry.id);
				continue;
			}
			if (Math.abs(p.x) > this.stage.board.innerHalfX + 1) continue;
			const index = this.holeIndexUnder(p.x, p.z);
			if (index < 0) {
				this.settling.delete(entry.id);
				continue;
			}
			const v = entry.body.linvel();
			const speed = Math.hypot(v.x, v.y, v.z);
			if (speed > SETTLE_SPEED) {
				this.settling.set(entry.id, 0);
				continue;
			}
			const held = (this.settling.get(entry.id) ?? 0) + dt;
			this.settling.set(entry.id, held);
			if (held >= SETTLE_TIME) {
				this.settleInto(entry, index);
				if (this.released) return;
			}
		}
	}

	/**
	 * その座標の下にある、まだ埋まっていない穴。
	 *
	 * 40 角形ライナー内接円から玉半径と安全余白を引いた範囲に収まる玉だけを
	 * 捕捉対象にし、木口・ライナーへのめり込み固定を幾何的に防ぐ。
	 */
	private holeIndexUnder(x: number, z: number): number {
		for (let i = 0; i < this.route.holes.length; i++) {
			if (this.filled[i]) continue;
			const hole = this.route.holes[i];
			const linerInradius = (hole.radius - HOLE_LINER_INSET) * HOLE_INRADIUS_FACTOR;
			const clearanceCap = Math.max(0.008, linerInradius - BALL_RADIUS - CAPTURE_LINER_MARGIN);
			const centerCap = Math.max(0.008, (hole.radius - BALL_RADIUS) * 0.58);
			const maxCaptureR = Math.min(hole.radius * 0.82, clearanceCap, centerCap);
			if (Math.hypot(x - hole.x, z - hole.z) <= maxCaptureR) return i;
		}
		return -1;
	}

	/**
	 * 下部ポケット。板の手前の縁を越えた玉は、屋根の下に入ってから回収する
	 * （屋根に隠れてから消えるので、玉がプツッと消えるところが見えない）。
	 */
	private settlePockets(): void {
		for (const entry of this.entries) {
			if (entry.gone || entry.stuck || entry.returning) continue;
			const p = entry.body.translation();
			if (p.y < BOARD_THICKNESS - 0.25 || p.y > BOARD_THICKNESS + 0.3) continue;
			if (p.z < this.pocketZ) continue;
			const index = pocketIndexOf(this.stage, p.x);
			if (index < 0) continue;
			entry.gone = true;
			entry.captured = true;
			this.tags.delete(entry.collider.handle);
			this.world.removeRigidBody(entry.body);
			this.onPocket?.(entry.id, index, pocketPayout(this.stage, index));
		}
	}

	/** 衝突音判定のため、リングが存在するときだけステップ直前の玉・リングの位置と速度を控える。 */
	private snapshotImpactVelocities(): {
		balls: Map<number, { x: number; z: number; vx: number; vy: number; vz: number }>;
		rings: Array<{ x: number; y: number; z: number; vx: number; vy: number; vz: number; wy: number }>;
	} | null {
		if (!this.onImpact || this.hangingRings.length === 0) return null;
		const balls = new Map<number, { x: number; z: number; vx: number; vy: number; vz: number }>();
		for (const entry of this.entries) {
			if (entry.gone || !entry.body.isValid()) continue;
			const pos = entry.body.translation();
			const v = entry.body.linvel();
			balls.set(entry.id, { x: pos.x, z: pos.z, vx: v.x, vy: v.y, vz: v.z });
		}
		const rings = this.hangingRings.map(({ ringBody }) => {
			const pos = ringBody.translation();
			const v = ringBody.linvel();
			const av = ringBody.angvel();
			return { x: pos.x, y: pos.y, z: pos.z, vx: v.x, vy: v.y, vz: v.z, wy: av.y };
		});
		return { balls, rings };
	}

	/** 音のための接触。玉の速さ（リングは同一時点での法線方向相対速度）がしきい値を超えたときだけ返す。 */
	private drainImpacts(
		preStep: {
			balls: Map<number, { x: number; z: number; vx: number; vy: number; vz: number }>;
			rings: Array<{ x: number; y: number; z: number; vx: number; vy: number; vz: number; wy: number }>;
		} | null,
		ringHitPairs: Set<string> | null
	): void {
		const report = this.onImpact;
		const postBalls = new Map<number, { x: number; y: number; z: number }>();
		if (report) {
			for (const entry of this.entries) {
				if (!entry.body.isValid()) continue;
				const v = entry.body.linvel();
				postBalls.set(entry.id, { x: v.x, y: v.y, z: v.z });
			}
		}

		this.events.drainCollisionEvents((h1, h2, started) => {
			if (!started) return;
			const t1 = this.tags.get(h1);
			const t2 = this.tags.get(h2);
			if (!t1 || !t2) return;

			const ballTag = t1.kind === 'ball' ? t1 : t2.kind === 'ball' ? t2 : null;
			if (!ballTag) return;
			const other = ballTag === t1 ? t2 : t1;
			const entry = this.entries[ballTag.index];
			if (!entry || entry.gone) return;
			const v = postBalls.get(entry.id);
			if (!v) return;
			const speed = Math.hypot(v.x, v.y, v.z);
			if (!report) return;
			const p = entry.body.translation();

			if (other.kind === 'ball') {
				if (speed < 0.4) return;
				report({ surface: 'glass', speed, ball: entry.id, x: p.x, z: p.z });
			} else if (other.kind === 'nail') {
				if (speed < 0.7) return;
				report({ surface: 'nail', speed, ball: entry.id, x: p.x, z: p.z });
			} else if (other.kind === 'plastic') {
				if (speed < 0.5) return;
				report({ surface: 'plastic', speed, ball: entry.id, x: p.x, z: p.z });
			} else if (other.kind === 'rubber') {
				if (speed < 0.5) return;
				report({ surface: 'rubber', speed, ball: entry.id, x: p.x, z: p.z });
			} else if (other.kind === 'ring') {
				// 24 分割コライダーの複数セグメント同時接触を 1 ステップ 1 通知にまとめる。
				const pairKey = `${entry.id}:${other.index}`;
				if (ringHitPairs?.has(pairKey)) return;
				const preBall = preStep?.balls.get(entry.id);
				const bvx = preBall?.vx ?? v.x;
				const bvz = preBall?.vz ?? v.z;
				const bx = preBall?.x ?? p.x;
				const bz = preBall?.z ?? p.z;
				const ring = preStep?.rings[other.index];
				// ステップ前の同一時点の玉位置・リング中心から法線を求め、接線速度の混入を防ぐ。
				let rvx = 0;
				let rvz = 0;
				let nx = 0;
				let nz = 1;
				if (ring) {
					const rx = bx - ring.x;
					const rz = bz - ring.z;
					const rLen = Math.hypot(rx, rz);
					if (rLen > 1e-5) {
						nx = rx / rLen;
						nz = rz / rLen;
					}
					rvx = ring.vx + ring.wy * rz;
					rvz = ring.vz - ring.wy * rx;
				}
				const relNormal = Math.abs((bvx - rvx) * nx + (bvz - rvz) * nz);
				if (relNormal < 0.5) return;
				ringHitPairs?.add(pairKey);
				const surface: ImpactSurface =
					other.material === 'brass'
						? 'nail'
						: other.material === 'resin'
							? 'plastic'
							: 'wood';
				report({ surface, speed: relNormal, ball: entry.id, x: p.x, z: p.z });
			} else {
				if (speed < 1.1) return;
				report({ surface: 'wood', speed, ball: entry.id, x: p.x, z: p.z });
			}
		});
	}

	/**
	 * 全埋めで板の裏へ落ちた玉を見張る。
	 *
	 * 玉は本物の重力で落ち、`FALL_KILL_Y` を下回ったところで盤の下へ抜けた
	 * ものとして消す（`onEscape` を 1 個につき 1 回）。`/screen` は筐体だけ
	 * なので、抜けた玉はここで消え、いいね！への受け渡しは呼び出し側
	 * （runtime）がこの通知で行う。
	 *
	 * 途中で板の裏の何かに引っかかって落ちきらない玉があっても、演出は
	 * 時間で打ち切る（12 秒）。盤に残すと次のラウンドの邪魔になる。
	 */
	private watchReturn(dt: number): void {
		if (!this.returningRound) return;
		this.clearElapsed += dt;
		for (const entry of this.entries) {
			if (!this.activeReturnIds.has(entry.id)) continue;
			if (entry.gone) {
				this.activeReturnIds.delete(entry.id);
				continue;
			}
			const p = entry.body.translation();
			if (p.y <= FALL_KILL_Y) {
				entry.gone = true;
				entry.captured = true;
				this.activeReturnIds.delete(entry.id);
				this.tags.delete(entry.collider.handle);
				this.world.removeRigidBody(entry.body);
				this.onEscape?.(entry.id);
			}
		}
		if (this.activeReturnIds.size === 0 || this.clearElapsed >= 12) {
			// 引っかかった玉は残さない（盤の下なので見えていない）。
			for (const entry of this.entries) {
				if (!this.activeReturnIds.has(entry.id) || entry.gone) continue;
				entry.gone = true;
				entry.captured = true;
				this.tags.delete(entry.collider.handle);
				this.world.removeRigidBody(entry.body);
				this.onEscape?.(entry.id);
			}
			this.returningRound = false;
			this.activeReturnIds.clear();
			this.clearFinished = true;
			this.restoreHoles();
		}
	}

	// -----------------------------------------------------------------------
	// 読み出し
	// -----------------------------------------------------------------------

	private snapshot(entry: Entry): StageBall {
		const p = entry.body.isValid()
			? entry.body.translation()
			: { x: 0, y: 0, z: 0 };
		return {
			id: entry.id,
			x: p.x,
			y: p.y,
			z: p.z,
			stuck: entry.stuck,
			hole: entry.hole,
			skin: entry.skin,
			returning: entry.returning
		};
	}

	/** ステージ定義と同じ順番の風車の角度。 */
	/** Render one fixed step behind, interpolated at the display's cadence. */
	renderBalls(): StageBall[] {
		const alpha = this.accumulator / FIXED_STEP;
		return this.balls().map(ball => {
			const previous = this.previousBalls.get(ball.id);
			if (!previous || ball.stuck || previous.stuck !== ball.stuck || previous.returning !== ball.returning) return ball;
			return { ...ball,
				x: previous.x + (ball.x - previous.x) * alpha,
				y: previous.y + (ball.y - previous.y) * alpha,
				z: previous.z + (ball.z - previous.z) * alpha
			};
		});
	}

	renderSpinnerAngles(): number[] {
		const alpha = this.accumulator / FIXED_STEP;
		return this.spinnerAngles().map((angle, i) => {
			const previous = this.previousSpinnerAngles[i] ?? angle;
			const delta = Math.atan2(Math.sin(angle - previous), Math.cos(angle - previous));
			return previous + delta * alpha;
		});
	}

	spinnerAngles(): number[] {
		return this.spinners.map((body) => {
			const { y, w } = body.rotation();
			return 2 * Math.atan2(y, w);
		});
	}

	/** ステージ定義と同じ順番の吊りリングの姿勢（描画・検証用）。 */
	hangingRingStates(): HangingRingState[] {
		return this.hangingRings.map(({ layout, ringBody }) => {
			const p = ringBody.translation();
			const q = ringBody.rotation();
			const angle = wrapAngle(2 * Math.atan2(q.y, q.w));
			const knotX = p.x - layout.attachRadius * Math.sin(angle);
			const knotZ = p.z - layout.attachRadius * Math.cos(angle);
			const stringDist = Math.hypot(knotX - layout.anchor.x, knotZ - layout.anchor.z);
			const tautness = Math.min(1.05, stringDist / layout.stringLength);
			const swingAngle = wrapAngle(Math.atan2(p.x - layout.anchor.x, p.z - layout.anchor.z));
			return {
				id: layout.id,
				anchorX: layout.anchor.x,
				anchorZ: layout.anchor.z,
				x: p.x,
				y: p.y,
				z: p.z,
				angle,
				swingAngle,
				tautness,
				knotX,
				knotZ
			};
		});
	}

	/** 盤面・レーン・裏の帰り道にいる、消えていない玉。 */
	balls(): StageBall[] {
		return this.entries.filter((entry) => !entry.gone).map((entry) => this.snapshot(entry));
	}

	/** 1 個の玉の位置（検証用）。 */
	ballById(id: number): StageBall | null {
		const entry = this.entries.find((candidate) => candidate.id === id);
		return entry && !entry.gone ? this.snapshot(entry) : null;
	}

	/** 盤面に残っている玉の数（ハマった玉を含む）。 */
	ballCount(): number {
		return this.entries.filter((entry) => !entry.gone).length;
	}

	/** 板の裏へ抜けていく途中の玉の数。 */
	returningCount(): number {
		return this.entries.filter((entry) => entry.returning && !entry.gone).length;
	}

	/** 抜けた玉がすべて盤の下へ落ちきったか（runtime の加算の合図）。 */
	clearComplete(): boolean {
		return this.clearFinished && this.holeCupsEnabled();
	}

	/** まだハマっていない、転がっている玉。 */
	liveCount(): number {
		return this.entries.filter((entry) => !entry.gone && !entry.stuck).length;
	}

	/** ハマっている穴の番号（空なら null）。 */
	stuckHoles(): Array<number | null> {
		return this.stage.holes.map((_, index) => {
			const entry = this.entries.find((body) => body.hole === index && body.stuck);
			return entry ? entry.id : null;
		});
	}

	/** ラウンドの状態に、いまハマっている玉を写す。 */
	applyToRound(state: RoundState): RoundState {
		const stuck = this.stuckHoles();
		return {
			...state,
			holes: state.holes.map((hole, index) => ({ ...hole, ballId: stuck[index] }))
		};
	}

	/** 板の外へ落ちた玉を片づける（描画の玉も消える）。 */
	prune(): void {
		for (const entry of this.entries) {
			if (entry.gone || entry.stuck) continue;
			const p = entry.body.translation();
			// 全埋めで板の裏へ抜けていく玉は `watchReturn` が片づける。
			// ここでは本当に盤の外へ落ちたものだけを消す。
			if (p.y > -2.2 && Math.abs(p.x) < this.stage.board.innerHalfX + 4) continue;
			entry.gone = true;
			entry.captured = true;
			this.tags.delete(entry.collider.handle);
			this.world.removeRigidBody(entry.body);
		}
	}

	clearBalls(): void {
		for (const entry of this.entries) {
			if (entry.gone) continue;
			this.tags.delete(entry.collider.handle);
			if (entry.body.isValid()) this.world.removeRigidBody(entry.body);
		}
		this.entries.length = 0;
		this.inLane.clear();
		this.returningRound = false;
		this.activeReturnIds.clear();
		this.clearFinished = false;
		this.clearElapsed = 0;
		this.filled.fill(false);
		this.pendingLids.fill(false);
		this.settling.clear();
		for (let i = 0; i < this.lids.length; i++) this.removeLid(i);
		this.restoreHoles();
	}

	/** 盤面を初期状態へ戻す（玉・透明蓋を片づけ、穴の受け皿と吊りリングを初期姿勢へ復元する）。 */
	reset(): void {
		this.clearBalls();
		this.resetHangingRings();
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.events.free();
		this.world.free();
	}
}

/**
 * 点 (x, z) から角度 `angle` の向きへ伸ばした半直線が、長方形 `rect` の
 * 外周と交わる点。板の穴を扇状に三角分割するのに使う。
 */
function rayToRect(
	x: number,
	z: number,
	angle: number,
	rect: Array<[number, number]>
): [number, number] {
	const dx = Math.cos(angle);
	const dz = Math.sin(angle);
	let best = Infinity;
	let hit: [number, number] = [x + dx, z + dz];
	for (let i = 0; i < rect.length; i++) {
		const [ax, az] = rect[i];
		const [bx, bz] = rect[(i + 1) % rect.length];
		const ex = bx - ax;
		const ez = bz - az;
		const denom = dx * ez - dz * ex;
		if (Math.abs(denom) < 1e-9) continue;
		const t = ((ax - x) * ez - (az - z) * ex) / denom;
		const u = ((ax - x) * dz - (az - z) * dx) / denom;
		if (t < 0 || u < 0 || u > 1) continue;
		if (t < best) {
			best = t;
			hit = [x + dx * t, z + dz * t];
		}
	}
	return hit;
}

/** Quaternion (y 軸まわり)。板面座標は z が手前向きなので符号を取る。 */
function quatFromYAngle(angle: number): { x: number; y: number; z: number; w: number } {
	return { x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) };
}

/** 穴の位置（描画でも使う）。 */
export function holePosition(stage: StageDefinition, index: number): Vec2 {
	const hole = stage.holes[index];
	return { x: hole.x, z: hole.z };
}
