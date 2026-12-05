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
 * ハマっていた玉は本物の重力で穴の下へ落ち、描画側が「いいね！枠へ飛ぶ」
 * 演出を見せる。
 */
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { pocketIndexOf, pocketPayout, type RoundState } from '../rules';
import { archLayout, archPath } from './arch';
import {

	CUP_TOP_Y,
	STUCK_CENTER_Y,
	returnRoute,
	type ReturnRoute,
	type ChuteSpec,
	type TraySpec
} from './layout';
import type { ArchLayout } from './arch';
import {
	BALL_RADIUS,
	BOARD_THICKNESS,
	NAIL_RADIUS,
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
 * 16 bit のうち上位 16 bit が「属するグループ」、下位 16 bit が
 * 「当たるグループ」。玉は「自分のグループ」と「盤面」だけに当たる。
 */
const GROUP_BOARD = 0x0001;
const GROUP_LANE = 0x0002;
/** 盤面に出た玉: 盤面のもの（壁・木・釘・ゴム）と、盤面の玉に当たる。 */
const BALL_GROUP_BOARD = (GROUP_BOARD << 16) | GROUP_BOARD;
/** レーンの中の玉: 盤面のものには当たるが、玉（盤面・レーン）には当たらない。 */
const BALL_GROUP_LANE = (GROUP_LANE << 16) | GROUP_BOARD;
/** 盤面の静止物: どちらの玉にも当たる。 */
const STATIC_GROUP = (GROUP_BOARD << 16) | (GROUP_BOARD | GROUP_LANE);
/** レーンの壁・仕切り・蓋・アーチ: レーンの玉にも当たる。 */
const LANE_STATIC_GROUP = STATIC_GROUP;
const MAX_STEPS_PER_FRAME = 5;
const GRAVITY = 9.81;

export { STUCK_CENTER_Y };

/** 「落ちて止まった」と見なすまでに必要な静止時間（秒）。 */
const SETTLE_TIME = 0.12;
/** これより遅ければ静止と見なす（m/s）。 */
const SETTLE_SPEED = 0.4;
/** 床の穴の多角形の分割数。見た目の `curveSegments: 40` と揃える。 */
const HOLE_SEGMENTS = 40;
/** すり鉢の縁を穴の口よりわずかに内側に置く（開口の縁と干渉させない）。 */
const CUP_MARGIN_FIX = 0.002;

export type ImpactSurface = 'glass' | 'nail' | 'wood' | 'rubber';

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
	/** 全埋めで穴から落ち、樋を通って枠へ帰る途中。 */
	returning: boolean;
	/** 枠に着いた。 */
	landed: boolean;
};

export type StagePhysicsOptions = {
	stage: StageDefinition;
	onImpact?: (impact: StageImpact) => void;
	/** 穴にハマった瞬間。 */
	onCapture?: (ball: number, hole: number) => void;
	/** 下部ポケットに入った瞬間。 */
	onPocket?: (ball: number, pocket: number, payout: number) => void;
	/** 帰りの玉がいいね！枠に着いた瞬間。 */
	onTray?: (ball: number, x: number, z: number) => void;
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
	| { kind: 'nail'; index: number }
	| { kind: 'rubber'; index: number }
	| { kind: 'ball'; index: number };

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
	/** 全埋めで穴から裏へ落ち、樋を通って枠へ帰る途中。 */
	returning: boolean;
	/** 枠の中に落ち着いた。 */
	landed: boolean;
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
	/** 裏の帰り道の寸法（scene も同じ数字を読む）。 */
	readonly route: ReturnRoute;
	/** 右のレーンと曲げ木アーチの寸法（scene も同じ数字を読む）。 */
	readonly arch: ArchLayout;
	/** レーンの中にいる玉の id（発射ごとに 1 個まで）。 */
	private readonly inLane = new Set<number>();
	/** まだ判定していない、穴の中で揺れている玉の静止タイマー。 */
	private readonly settling = new Map<number, number>();
	private readonly onImpact?: (impact: StageImpact) => void;
	private readonly onCapture?: (ball: number, hole: number) => void;
	private readonly onPocket?: (ball: number, pocket: number, payout: number) => void;
	private readonly onTray?: (ball: number, x: number, z: number) => void;
	private readonly pocketZ: number;
	private accumulator = 0;
	private nextId = 1;
	private disposed = false;
	/** 全埋めで受け皿が抜けた（以降の玉は裏へ抜ける）。 */
	private released = false;
	/** 帰りの玉が全部枠に着いた。 */
	private clearFinished = false;
	/** 帰りの経過時間（枠に詰まっても演出が終わるように）。 */
	private clearElapsed = 0;

	private constructor(
		world: RAPIER.World,
		events: RAPIER.EventQueue,
		options: StagePhysicsOptions,
		route: ReturnRoute,
		arch: ArchLayout
	) {
		this.world = world;
		this.events = events;
		this.stage = options.stage;
		this.onImpact = options.onImpact;
		this.onCapture = options.onCapture;
		this.onPocket = options.onPocket;
		this.onTray = options.onTray;
		this.filled = options.stage.holes.map(() => false);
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
			returnRoute(stage),
			arch
		);
		self.build();
		return self;
	}

	// -----------------------------------------------------------------------
	// 静的な盤面
	// -----------------------------------------------------------------------

	private tag(collider: RAPIER.Collider, tag: Tag): void {
		this.tags.set(collider.handle, tag);
	}

	private build(): void {
		const world = this.world;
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
		const holeRings = stage.holes.map((hole) => {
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
			return (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
		};
		for (const face of faces) {
			// 上から見て反時計回り = 面の法線が +y。
			if (crossY(face[0], face[1], face[2]) >= 0) indices.push(face[0], face[1], face[2]);
			else indices.push(face[0], face[2], face[1]);
		}

		const floorVertices = new Float32Array(verts);
		const floorIndices = new Uint32Array(indices);
		const floor = world.createCollider(
			RAPIER.ColliderDesc.trimesh(floorVertices, floorIndices, TRIMESH_FLAGS)
				.setFriction(0.04)
				.setRestitution(0.14)
				.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
		);
		this.tag(floor, { kind: 'wood' });

		// 穴の下の受け皿（すり鉢）。
		//
		// 板には本当に穴が空いているので、玉は縁から**落ちる**。受け皿は
		// 口のすぐ下から中心へ向かって浅くすぼまる鉢で、落ちた玉は底へ
		// 転がって止まり、上半分を板の上に出す（中心が STUCK_CENTER_Y）。
		//
		// 平たい皿は実測で失敗した: 玉が皿の上を転がって穴の中心から
		// 0.05 ずれた位置で止まり、見た目が「穴の縁に引っかかっている」に
		// なる。縁から中心へ必ず落ちる形にするのが正解。
		const RING = 24;
		for (const cup of route.cups) {
			const topRadius = cup.radius - 0.004;
			const topY = BOARD_THICKNESS;
			const bottomY = CUP_TOP_Y;
			const vertices: number[] = [];
			for (let i = 0; i < RING; i++) {
				const a = (i / RING) * Math.PI * 2;
				vertices.push(cup.x + Math.cos(a) * topRadius, topY, cup.z + Math.sin(a) * topRadius);
			}
			for (let i = 0; i < RING; i++) {
				const a = (i / RING) * Math.PI * 2;
				// 底は小さく。玉が底の一点へ転がり落ちる。
				vertices.push(cup.x + Math.cos(a) * 0.02, bottomY, cup.z + Math.sin(a) * 0.02);
			}
			const centre = vertices.length / 3;
			vertices.push(cup.x, bottomY, cup.z);
			const faces: number[] = [];
			for (let i = 0; i < RING; i++) {
				const j = (i + 1) % RING;
				faces.push(i, RING + i, RING + j);
				faces.push(i, RING + j, j);
				faces.push(centre, RING + j, RING + i);
			}
			const collider = world.createCollider(
				RAPIER.ColliderDesc.trimesh(
					new Float32Array(vertices),
					new Uint32Array(faces),
					TRIMESH_FLAGS
				)
					// すり鉢は滑らせる。摩擦があると斜面の途中で止まる。
					.setFriction(0.04)
					.setRestitution(0.04)
			);
			this.tag(collider, { kind: 'wood' });
			this.cups.push(collider);
		}

		// 裏の帰り道。板の下を左へ下る樋で、落ちた玉はここを転がって
		// 板の左端から顔を出し、いいね！枠へ流れ込む。
		this.buildArch();
		this.buildChute(route.chute);
		this.buildTray(route.tray);

		const halfWall = wallHeight / 2;
		const wallY = BOARD_THICKNESS + halfWall;
		const addRail = (hx: number, hz: number, x: number, z: number) => {
			const collider = world.createCollider(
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
				const collider = world.createCollider(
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
		const finY = BOARD_THICKNESS + 0.09;
		const { from: pocketLeft, to: pocketRight } = this.pocketSpan();
		const totalWidth = pocketRight - pocketLeft;
		const pocketCentreX = (pocketLeft + pocketRight) / 2;
		let left = pocketLeft;
		for (let i = 0; i < stage.pockets.length - 1; i++) {
			left += stage.pockets[i].width;
			const divider = world.createCollider(
				RAPIER.ColliderDesc.cuboid(0.015, 0.09, finHalfZ)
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

			const pocketFloor = world.createCollider(
				RAPIER.ColliderDesc.cuboid(halfXp, 0.05, spanZ / 2)
					.setTranslation(pocketCentreX, pocket.floorY - 0.05, pocket.frontZ + spanZ / 2)
					.setFriction(0.36)
					.setRestitution(0.06)
			);
			this.tag(pocketFloor, { kind: 'wood' });

			const roofDepth = pocket.roofZ1 - pocket.roofZ0;
			const cover = world.createCollider(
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
			const back = world.createCollider(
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
			const collider = world.createCollider(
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
			const collider = world.createCollider(
				RAPIER.ColliderDesc.cylinder(nailHeight / 2, NAIL_RADIUS)
					.setTranslation(nail.x, BOARD_THICKNESS + nailHeight / 2, nail.z)
					.setFriction(0.2)
					.setRestitution(0.5)
					.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
			);
			this.tag(collider, { kind: 'nail', index: i });
		}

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
				const collider = world.createCollider(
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
		const world = this.world;
		const boardTop = BOARD_THICKNESS;

		// レーンの仕切り。玉が当たる内側の面を `lane.wallX` に置く。
		//
		// `z0` は板の手前（大きい z）、`z1` は奥（小さい z）なので、長さは
		// 差の絶対値で取る。符号のまま長さにすると負になり、仕切りが
		// 1 枚も建たない（実測: レーンの玉が仕切りをすり抜けて盤面へ出た）。
		const laneLength = Math.abs(lane.z1 - lane.z0);
		if (laneLength > 0.05) {
			const divider = world.createCollider(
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
			const cover = world.createCollider(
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
		const strip = world.createCollider(
			RAPIER.ColliderDesc.trimesh(vertices, indices, TRIMESH_FLAGS)
				.setFriction(0.002)
				.setRestitution(0)
				.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
				.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
		);
		this.tag(strip, { kind: 'wood' });
	}

	// -----------------------------------------------------------------------
	// 裏の帰り道・いいね！枠
	// -----------------------------------------------------------------------

	/**
	 * 板の下を左へ下る樋。
	 *
	 * 樋は「底 + 左右の側板」。玉は板の裏へ落ちたあと、この面を左へ転がり、
	 * 板の左端から顔を出して枠へ入る。重力の板面成分は +z 向きなので、
	 * 樋の側板（z 方向）が玉を受け止める。
	 */
	private buildChute(chute: ChuteSpec): void {
		const length = chute.x1 - chute.x0;
		const angle = chute.tilt;
		const halfZSpan = (chute.z1 - chute.z0) / 2;
		const centreZ = (chute.z0 + chute.z1) / 2;
		// 樋は z 軸まわりに傾ける。傾けると側板の向きも変わるので、底と同じ
		// 回転で置かないと側板が樋を斜めに横切って玉が止まる。
		const rotation = quatFromZAngle(angle);

		const bottom = this.world.createCollider(
			RAPIER.ColliderDesc.cuboid(length / 2, chute.thickness / 2, halfZSpan)
				.setTranslation(chute.centreX, chute.centreTopY - chute.thickness / 2, centreZ)
				.setRotation(rotation)
				// 木の樋なので滑る。玉が止まらず枠まで抜ける。
				.setFriction(0.02)
				.setRestitution(0.2)
				.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
		);
		this.tag(bottom, { kind: 'wood' });

		// 左右の側板。樋の外側に立てて、玉を樋から落とさない。
		//
		// 高さは控えめにする。樋は z 軸まわりに傾いているので、長い板を
		// 高く立てると右端が板の面（y = 0 のすぐ上）を突き抜け、盤面を
		// 転がる玉が「見えない壁」に跳ね上げられる（実測: レーンの玉が
		// 板の途中で 2.6 m/s 上方へ跳んだ）。
		for (const z of [chute.z0, chute.z1]) {
			const outward = z === chute.z0 ? -1 : 1;
			const skirt = this.world.createCollider(
				RAPIER.ColliderDesc.cuboid(length / 2, 0.035, 0.02)
					.setTranslation(
						chute.centreX,
						chute.centreTopY + 0.035,
						centreZ + outward * (halfZSpan + 0.02)
					)
					.setRotation(rotation)
					.setFriction(0.12)
					.setRestitution(0.2)
			);
			this.tag(skirt, { kind: 'wood' });
		}
	}

	/**
	 * いいね！枠。本物の床と四方の壁を持ち、玉はここでも物理で転がる。
	 * 右壁（盤面側）の開口が樋の出口で、そこから玉が入ってくる。
	 */
	private buildTray(tray: TraySpec): void {
		const world = this.world;
		const halfX = tray.halfX;
		const halfZ = tray.halfZ;
		const t = tray.wallThickness;
		const floorTop = tray.floorY;

		const floor = world.createCollider(
			RAPIER.ColliderDesc.cuboid(halfX, 0.05, halfZ)
				.setTranslation(tray.x, floorTop - 0.05, tray.z)
				.setFriction(0.4)
				.setRestitution(0.2)
		);
		this.tag(floor, { kind: 'wood' });

		const wall = (hx: number, hz: number, x: number, z: number) => {
			const collider = world.createCollider(
				RAPIER.ColliderDesc.cuboid(hx, tray.wallHeight, hz)
					.setTranslation(x, floorTop + tray.wallHeight, z)
					.setFriction(0.3)
					.setRestitution(0.32)
			);
			this.tag(collider, { kind: 'wood' });
		};
		// 左・奥・手前は普通の壁。
		wall(t / 2, halfZ, tray.x - halfX + t / 2, tray.z);
		wall(halfX, t / 2, tray.x, tray.z - halfZ + t / 2);
		wall(halfX, t / 2, tray.x, tray.z + halfZ - t / 2);

		// 右壁（盤面側）は開口を残して 3 枚に割る。
		const rightX = tray.x + halfX - t / 2;
		const mouth0 = Math.max(tray.mouthZ0, tray.z - halfZ + t);
		const mouth1 = Math.min(tray.mouthZ1, tray.z + halfZ - t);
		// 開口は「敷居 + 上の桟」だけ。ここを塞ぐと玉が枠に入れない
		// （実測: 樋の終わりで 3 個とも x 一定のまま止まった）。
		const sillHeight = 0.03;
		const sill = world.createCollider(
			RAPIER.ColliderDesc.cuboid(t / 2, sillHeight / 2, (mouth1 - mouth0) / 2)
				.setTranslation(rightX, floorTop + sillHeight / 2, (mouth0 + mouth1) / 2)
				.setFriction(0.2)
				.setRestitution(0.2)
		);
		this.tag(sill, { kind: 'wood' });

		// 開口より上だけ壁を残す（玉は下から転がり込む）。
		const mouthTop = tray.mouthTopY;
		const aboveHeight = Math.max(0.04, floorTop + tray.wallHeight * 2 - mouthTop);
		const mouthAbove = world.createCollider(
			RAPIER.ColliderDesc.cuboid(t / 2, aboveHeight / 2, (mouth1 - mouth0) / 2)
				.setTranslation(
					rightX,
					mouthTop + aboveHeight / 2,
					(mouth0 + mouth1) / 2
				)
				.setFriction(0.3)
				.setRestitution(0.1)
		);
		this.tag(mouthAbove, { kind: 'wood' });

		const backSpan = mouth0 - (tray.z - halfZ);
		if (backSpan > 0.01) {
			wall(t / 2, backSpan / 2, rightX, tray.z - halfZ + backSpan / 2);
		}
		const frontSpan = tray.z + halfZ - mouth1;
		if (frontSpan > 0.01) {
			wall(t / 2, frontSpan / 2, rightX, mouth1 + frontSpan / 2);
		}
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
	launch(power: number, aim = 0): StageBall {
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
			-Math.cos(spread) * laneSpeed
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
			if (entry.gone || entry.stuck) continue;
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

	addBall(x: number, z: number, vx = 0, vz = 0): StageBall {
		const id = this.nextId++;
		const skin = (id - 1) % 8;
		const body = this.world.createRigidBody(
			RAPIER.RigidBodyDesc.dynamic()
				.setTranslation(x, BOARD_THICKNESS + BALL_RADIUS + 0.002, z)
				.setLinearDamping(0.1)
				.setAngularDamping(0.18)
				.setCcdEnabled(true)
				// 玉は眠らせない。眠るとすり鉢の斜面や樋の途中で固まって
				// 「落ちきらない玉」になる（実測で再現）。
				.setCanSleep(false)
		);
		const collider = this.world.createCollider(
			RAPIER.ColliderDesc.ball(BALL_RADIUS)
				.setDensity(2.4)
				.setFriction(0.1)
				.setRestitution(0.7)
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
			returning: false,
			landed: false
		};
		this.entries.push(entry);
		return this.snapshot(entry);
	}

	/**
	 * 玉を穴に「座らせる」。瞬間移動はしない。
	 *
	 * 玉はもう物理的に穴の中の受け皿に落ちて止まっているので、ここでは
	 * 動かないように固定するだけ（位置はそのまま）。上半分が板から出た
	 * 高さで止まる。
	 */
	private pinToHole(entry: Entry, hole: number): void {
		entry.body.setBodyType(RAPIER.RigidBodyType.Fixed, true);
		entry.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
		entry.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
		entry.stuck = true;
		entry.hole = hole;
		this.filled[hole] = true;
	}

	/**
	 * 全埋め: 受け皿を抜いて、ハマっていた玉を**本物の重力で**裏へ落とす。
	 *
	 * 受け皿のコライダーを外すと、玉はそのまま落下して裏の樋に落ち、
	 * 樋を左へ転がって枠へ入る（`releaseLatch()` で固定を解く）。
	 */
	releaseHoles(): void {
		for (const cup of this.cups) {
			if (cup.isValid()) this.world.removeCollider(cup, false);
		}
		this.cups.length = 0;
		for (const entry of this.entries) {
			if (!entry.stuck) continue;
			entry.stuck = false;
			entry.hole = null;
			entry.returning = true;
			// 動体に戻して、重力に落とす。位置は触らない。
			entry.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
			entry.body.setGravityScale(1, true);
			// 穴の中の静止用に上げた減衰を戻す（戻さないと樋を這うようにしか
			// 転がらない）。
			entry.body.setLinearDamping(0.1);
			entry.body.setAngularDamping(0.18);
			// 皿が無いので穴の底は開いている。まず真下へ。
			entry.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
		}
		this.filled.fill(false);
		this.released = true;
	}

	/** この玉が椀に「ハマった」ことにする（静止判定から呼ぶ）。 */
	private settleInto(entry: Entry, hole: number): void {
		entry.captured = true;
		entry.stuck = true;
		entry.hole = hole;
		this.filled[hole] = true;
		entry.body.setLinearDamping(6);
		entry.body.setAngularDamping(6);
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
			this.world.step(this.events);
			this.drainImpacts();
			this.capture(FIXED_STEP);
			this.updateLaneGroups();
			this.settlePockets();
			this.watchReturn(FIXED_STEP);
			this.accumulator -= FIXED_STEP;
			steps++;
		}
		if (steps === MAX_STEPS_PER_FRAME) this.accumulator = 0;
	}

	/**
	 * 穴の捕捉。
	 *
	 * 位置で瞬間的に捕捉するのではなく、**玉が穴の中の受け皿に落ちて
	 * 揺れが収まった**のを見てから「ハマった」にする。玉は動体のままで、
	 * 中心が口の内側・受け皿の近く・ほぼ静止、が条件。
	 */
	private capture(dt: number): void {
		for (const entry of this.entries) {
			if (entry.captured || entry.stuck || entry.gone) continue;
			const p = entry.body.translation();
			// 玉がすり鉢の底まで落ちていれば、中心は板の面の高さあたり。
			// 斜面の途中で止まっている玉は「まだ落ちきっていない」ので、
			// ここでは捕捉しない（中途半端な高さで固定されるのを防ぐ）。
			if (p.y > CUP_TOP_Y + BALL_RADIUS + 0.008) {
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
			if (held >= SETTLE_TIME) this.settleInto(entry, index);
		}
	}

	/**
	 * その座標の下にある、まだ埋まっていない穴。
	 * 玉の半径ぶん内側で判定するので、縁に乗っている玉は入らない。
	 */
	private holeIndexUnder(x: number, z: number): number {
		for (let i = 0; i < this.stage.holes.length; i++) {
			if (this.filled[i]) continue;
			const hole = this.stage.holes[i];
			if (Math.hypot(x - hole.x, z - hole.z) <= hole.radius * 0.82) return i;
		}
		return -1;
	}

	/**
	 * 下部ポケット。板の手前の縁を越えた玉は、屋根の下に入ってから回収する
	 * （屋根に隠れてから消えるので、玉がプツッと消えるところが見えない）。
	 */
	private settlePockets(): void {
		for (const entry of this.entries) {
			if (entry.gone || entry.stuck) continue;
			const p = entry.body.translation();
			if (p.y > BOARD_THICKNESS + 0.3) continue;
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

	/** 音のための接触。玉の速さがしきい値を超えたときだけ返す。 */
	private drainImpacts(): void {
		const report = this.onImpact;
		const prev = new Map<number, { x: number; y: number; z: number }>();
		for (const entry of this.entries) {
			if (!entry.body.isValid()) continue;
			const v = entry.body.linvel();
			prev.set(entry.id, { x: v.x, y: v.y, z: v.z });
		}

		this.events.drainCollisionEvents((h1, h2, started) => {
			if (!started || !report) return;
			const t1 = this.tags.get(h1);
			const t2 = this.tags.get(h2);
			if (!t1 || !t2) return;

			const ballTag = t1.kind === 'ball' ? t1 : t2.kind === 'ball' ? t2 : null;
			if (!ballTag) return;
			const other = ballTag === t1 ? t2 : t1;
			const entry = this.entries[ballTag.index];
			if (!entry || entry.gone) return;
			const v = prev.get(entry.id);
			if (!v) return;
			const speed = Math.hypot(v.x, v.y, v.z);
			const p = entry.body.translation();

			if (other.kind === 'ball') {
				if (speed < 0.4) return;
				report({ surface: 'glass', speed, ball: entry.id, x: p.x, z: p.z });
			} else if (other.kind === 'nail') {
				if (speed < 0.7) return;
				report({ surface: 'nail', speed, ball: entry.id, x: p.x, z: p.z });
			} else if (other.kind === 'rubber') {
				if (speed < 0.5) return;
				report({ surface: 'rubber', speed, ball: entry.id, x: p.x, z: p.z });
			} else {
				if (speed < 1.1) return;
				report({ surface: 'wood', speed, ball: entry.id, x: p.x, z: p.z });
			}
		});
	}

	/**
	 * 帰りの玉（穴 → 樋 → 枠）を見張る。
	 *
	 * 枠の床の上で遅くなったら「着いた」と見なし、全部着いたら全埋めの演出を
	 * 終える。枠に詰まって止まってしまっても、時間で打ち切る。
	 */
	private watchReturn(dt: number): void {
		if (!this.released || this.clearFinished) return;
		this.clearElapsed += dt;
		const tray = this.route.tray;
		let pending = 0;
		for (const entry of this.entries) {
			if (!entry.returning || entry.gone) continue;
			if (entry.landed) continue;
			const p = entry.body.translation();
			const v = entry.body.linvel();
			const speed = Math.hypot(v.x, v.y, v.z);
			const inTray =
				p.x > tray.x - tray.halfX - 0.1 &&
				p.x < tray.x + tray.halfX + 0.1 &&
				p.z > tray.z - tray.halfZ - 0.1 &&
				p.z < tray.z + tray.halfZ + 0.1 &&
				p.y < tray.floorY + 0.4;
			// 枠の中で遅くなったら着地。玉はそのまま枠に残って転がり続ける。
			if (inTray && speed < 0.8) {
				entry.landed = true;
				this.onTray?.(entry.id, p.x, p.z);
				continue;
			}
			pending++;
		}
		// 枠に詰まって転がり続ける玉があっても、演出は必ず終わらせる。
		if (pending === 0 || this.clearElapsed > 12) this.clearFinished = true;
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
			returning: entry.returning,
			landed: entry.landed
		};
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

	/** 裏へ抜けて枠へ帰っている玉の数。 */
	returningCount(): number {
		return this.entries.filter((entry) => entry.returning && !entry.gone).length;
	}

	/** 裏の帰り道がすべて終わったか（runtime の加算の合図）。 */
	clearComplete(): boolean {
		return this.clearFinished;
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
			// 裏の樋・いいね！枠は板の下（y が負）にあるので、そこにいる玉は
			// 落ちた玉ではない。本当に盤の外へ落ちたものだけ片づける。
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
		this.filled.fill(false);
		this.inLane.clear();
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

/** Quaternion (z 軸まわり)。樋の傾きに使う。 */
function quatFromZAngle(angle: number): { x: number; y: number; z: number; w: number } {
	return { x: 0, y: 0, z: Math.sin(angle / 2), w: Math.cos(angle / 2) };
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
