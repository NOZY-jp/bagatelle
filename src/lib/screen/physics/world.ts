/**
 * Rapier の盤面。玉は z 方向を固定した 3D 球で、実質 2D として扱う。
 * このモジュールはブラウザでだけ読み込む（Rapier の WASM 初期化を含むため）。
 *
 * 盤面の形状は BOARD（src/lib/board/data.ts）から作る。座標はワールド座標
 * （原点は画面中央・y 上向き・単位は設計 px）。描画側は同じ変換を config.ts で行う。
 *
 * 投球の流れ（docs/game-design.md §5.2）:
 * 1. `lift()` で玉をレーン底に置く。body はキネマティックで、コリジョングループを空にして
 *    他の玉・釘・壁と衝突させない。
 * 2. `LiftPath` 上を等速で進む。複数玉は `liftDelayFor` で間隔を空ける。
 * 3. 経路の終端で動的 body に切り替え、`releaseVelocity` の速度を与える（CCD 有効）。
 *
 * 玉は 40 球を超えたら `trim()` が古い玉・底に落ちた玉から間引く（§9.5）。投球は拒否しない。
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { HOT_POCKET_ORDER } from '../../board/data';
import { capturePoints, pocketTargets, type BallProbe, type PocketTarget } from '../../board/capture';
import {
	createHotPocketState,
	hotPocketAfterCapture,
	hotPocketId,
	tickHotPocket,
	type HotPocketState
} from '../../board/hotPocket';
import { createLiftPath, releaseVelocity, type LiftPath } from '../../board/launchPath';
import {
	createTulipState,
	insideTulipClosingArea,
	tickTulip,
	tulipCaptureEnabled,
	tulipPoseAt,
	tulipPushVelocity,
	tulipSpec,
	type TulipPose,
	type TulipState
} from '../../board/tulip';
import {
	addPayout,
	createPayoutLedger,
	payoutFor,
	type PayoutLedger
} from '../../board/payout';
import {
	FIXED_DT,
	MAX_BALLS,
	MAX_FRAME_DT,
	MAX_SUBSTEPS,
	PEG_FRICTION,
	RESTITUTION_BALL,
	RESTITUTION_PEG,
	RESTITUTION_WALL,
	SPAWN_SPREAD,
	toDesign,
	toWorld,
	type BoardLayout,
	type Vec2
} from '../config';
import { advanceLift, liftDelayFor, type LiftProgress } from '../launch/lift';
import { createTulipBlades, type TulipBladeBodies } from './tulipBlades';
import { WINDMILL } from '../../board/windmill';

/** プレイヤーの色の番号（0..5）。色そのものは描画側が決める（§4.5 の6色）。 */
export type Owner = number;

export type BallState = { id: number; x: number; y: number };

/**
 * 捕捉の結果（§9.3）。玉 ID・投球 ID・穴 ID・払い出し。
 * #15 ではこのイベントをサーバーへ送り、Cookie の玉数に足す。
 */
export type CaptureEvent = {
	ballId: number;
	/** 投球 ID（サーバーの投球と対応付ける。#15 で使う）。開発用の玉は null。 */
	throwId: string | null;
	owner: Owner;
	/** 玉に描いてある番号（§6.2。実況の「1 あお #12」に使う）。 */
	number: number;
	pocketId: string;
	payout: number;
	/** 当たり穴で入ったか（実況の「当たり!」に使う）。 */
	hot: boolean;
};

/** 捕捉した玉の縮小アニメと、飛び出す小さい玉の元データ（描画だけが読む）。 */
export type CaptureView = {
	ballId: number;
	owner: Owner;
	/** 玉に描いてある番号（§6.2）。 */
	number: number;
	/** 捕捉した位置（ワールド座標。描画側で設計座標へ直す）。 */
	at: Vec2;
	pocketId: string;
	payout: number;
	age: number;
};

/** いまの当たり穴（§3.3）。 */
export type HotPocketView = { pocketId: string; remaining: number };

/**
 * チューリップの見えている状態（#17）。**画面のタイマーだけが正本**。
 * 電話にもサーバーにも送らない（サーバーは捕捉イベントの穴 ID から +3 を計算する）。
 */
export type TulipView = {
	phase: TulipPose['phase'];
	/** 羽根の開き具合 0..1。 */
	openness: number;
	/** 予告の進行 0..1（縮むリング）。 */
	warningProgress: number;
	/** 羽根が全開で、玉を捕捉できる。 */
	open: boolean;
	/** 閉じ遅延の残り秒（羽根の上に玉がいると閉じるのを待つ）。 */
	hold: number;
	/** タイマーの経過秒（予告の脈を描くのに使う）。 */
	elapsed: number;
	/** 開いている残り秒（開でなければ 0）。#18 の残り時間の弧に使う。 */
	openRemaining: number;
};

/** 画面が持つローカルの払い出し累計（#15 でサーバーの Cookie に接続する）。 */
export type PayoutTotals = PayoutLedger;

export type BallView = {
	id: number;
	x: number;
	y: number;
	owner: Owner;
	/** 玉に描く番号（§6.2。色だけに頼らない識別）。 */
	number: number;
	/** lift: リフトの上（カップに乗っている）。flight: 盤面の物理。 */
	phase: 'lift' | 'flight';
	/** 出てからの秒数（リングの光に使う）。 */
	age: number;
	/** リフト中の軌跡（古い順）。 */
	trail: Vec2[];
	/** 放出からの秒数（放出直後の閃光に使う）。flight でだけ意味がある。 */
	flightAge: number;
	/** いまの速さ（px/s）。トレイルの長さを速さで変える（#18）。 */
	speed: number;
};

/** 風車の見えている状態（#18）。角度は物理と同じキネマティックの角度。 */
export type WindmillView = {
	id: string;
	/** 設計座標の回転中心。 */
	center: Vec2;
	/** いまの角度（rad・向きを含む）。 */
	angle: number;
	direction: 1 | -1;
	angularSpeed: number;
};

/** 放出の閃光。描画だけが使う。 */
export type Flash = { x: number; y: number; owner: Owner; age: number };

export type BoardView = {
	balls: BallView[];
	flashes: Flash[];
	/** 捕捉した玉（縮小アニメと払い出しの飛翔）。 */
	captures: CaptureView[];
	/** いまの当たり穴。 */
	hot: HotPocketView;
	/** 中央チューリップの開閉（#17）。 */
	tulip: TulipView;
	/** 風車 2 基の角度（#18）。 */
	windmills: WindmillView[];
	/** リフトのシュート（ワールド座標）。描画は常にこれを描く。 */
	chute: Vec2[];
	/** 曲がり区間の始点（描画でまっすぐなレールと曲がりを塗り分ける）。 */
	turnStart: Vec2;
};

export type BoardWorld = {
	/** ワールド座標に玉を落とす（開発時のクリック操作用。持ち主と番号を指定できる）。 */
	spawn(x: number, y: number, owner?: Owner, number?: number): BallState | null;
	/**
	 * 投球をリフトに乗せる。power は 0..1。玉が上限なら null。
	 * `owner` は色の番号（0..5）、`number` は玉に描く番号（1..99）。
	 */
	lift(
		power: number,
		owner?: Owner,
		throwId?: string | null,
		number?: number
	): { id: number; owner: Owner; number: number } | null;
	step(dt: number): void;
	cull(): void;
	/** 捕捉イベントを取り出す（取り出したら消える）。実況と #15 の送信に使う。 */
	takeCaptures(): CaptureEvent[];
	/** チューリップの羽根（描画と確認用）。 */
	tulipBlades(): { left: { hinge: Vec2; tip: Vec2 }; right: { hinge: Vec2; tip: Vec2 } } | null;
	/** ローカルの払い出し累計（#15 でサーバーの Cookie に置き換える）。 */
	payoutTotals(): PayoutTotals;
	/** 盤面の玉が limit を超えたら古い玉から間引く。戻り値は間引いた数。 */
	trim(limit: number): number;
	view(): BoardView;
	ballCount(): number;
	destroy(): void;
};

type Entry = {
	id: number;
	body: RAPIER.RigidBody;
	owner: Owner;
	/** 玉に描く番号（§6.2）。 */
	number: number;
	phase: 'lift' | 'flight';
	/** 投球 ID（サーバーの投球と対応付ける）。 */
	throwId: string | null;
	/** リフトの進み（lift のときだけ）。 */
	lift: (LiftProgress & { power: number }) | null;
	/** 出てからの秒数。 */
	age: number;
	/** 放出からの秒数（flight のとき）。 */
	flightAge: number;
	trail: Vec2[];
	/** 間引きの優先度に使う（大きいほど先に消す）。 */
	bornAt: number;
};

/**
 * 捕捉した玉の縮小アニメと飛翔の寿命（秒）。飛翔は 0.14 秒後から 0.62 秒かけるので、
 * これより長く持つ（飛び終わってから消す）。
 */
const CAPTURE_ANIM_SECONDS = 1.1;

/** リフトの玉の衝突グループ（メンバーシップ 0x0002 / フィルタ 0 = 何とも衝突しない）。 */
const LIFT_COLLISION_GROUPS = 0x0002_0000;
/** 通常の玉の衝突グループ（既定: すべてと衝突）。 */
const NORMAL_COLLISION_GROUPS = 0xffff_ffff;

/** 放出直後の閃光の寿命（秒）。 */
const FLASH_SECONDS = 0.32;

/** 軌跡の記録間隔（px）。 */
const TRAIL_STEP = 34;
/** 軌跡の最大点数。 */
const TRAIL_MAX = 14;

/** 間引きで「底に落ちた玉」とみなす設計座標の y。 */
const TRAY_ZONE_Y = 880;

export async function createBoardWorld(layout: BoardLayout): Promise<BoardWorld> {
	const { pegs, walls, ballRadius, pegRadius, wallThickness } = layout;

	await RAPIER.init();

	const world = new RAPIER.World({ x: layout.gravityX, y: layout.gravityY, z: 0 });
	world.timestep = FIXED_DT;

	// Rapier の線速度の上限は 400 * lengthUnit。設計 px をそのまま使うため、
	// 1 単位 = 100 と宣言して上限を 40000 px/s に上げる。
	// 既定（1）のままだと速度が 400 px/s で頭打ちになり、重力が効かず慣性も出ない。
	world.integrationParameters.lengthUnit = 100;

	const path = createLiftPath(layout.board);

	/** 2 点間を細い直方体でつないで固定の壁にする。 */
	function addSegment(from: Vec2, to: Vec2) {
		const dx = to.x - from.x;
		const dy = to.y - from.y;
		const length = Math.hypot(dx, dy);
		if (length === 0) return;

		const angle = Math.atan2(dy, dx);
		const body = world.createRigidBody(
			RAPIER.RigidBodyDesc.fixed()
				.setTranslation((from.x + to.x) / 2, (from.y + to.y) / 2, 0)
				.setRotation({ x: 0, y: 0, z: Math.sin(angle / 2), w: Math.cos(angle / 2) })
		);
		world.createCollider(
			RAPIER.ColliderDesc.cuboid(length / 2, wallThickness / 2, wallThickness / 2)
				.setRestitution(RESTITUTION_WALL)
				// Min 合成にして、玉側の反発係数に引き上げられないようにする
				.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
				.setFriction(0.05),
			body
		);
	}

	for (const peg of pegs) {
		const body = world.createRigidBody(
			RAPIER.RigidBodyDesc.fixed().setTranslation(peg.x, peg.y, 0)
		);
		world.createCollider(
			RAPIER.ColliderDesc.ball(pegRadius)
				.setRestitution(RESTITUTION_PEG)
				.setFriction(PEG_FRICTION),
			body
		);
	}

	// 外周・アーチ・レーンの仕切りとフードは、すべて同じ壁として扱う
	for (const line of walls) {
		for (let i = 0; i < line.length - 1; i++) addSegment(line[i], line[i + 1]);
	}

	// 受け皿の仕切りのような面で塞ぐバリア。凸包の固定 body にする。
	for (const element of layout.board.elements) {
		if (element.kind !== 'wall' || !element.solid || element.shape.type !== 'polygon') continue;
		const hull = RAPIER.ColliderDesc.convexHull(
			new Float32Array(element.shape.points.flatMap((point) => [toWorld(point).x, toWorld(point).y, 0]))
		);
		if (!hull) continue;
		const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
		world.createCollider(
			hull
				.setRestitution(RESTITUTION_WALL)
				.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
				.setFriction(0.05),
			body
		);
	}

	const entries = new Map<number, Entry>();
	const flashes: Flash[] = [];
	let nextId = 1;
	let accumulator = 0;
	let elapsed = 0;

	// 捕捉（§9.3）。穴は盤面定義から作る。チューリップは開いているステップだけ対象に入れる（#17）。
	const staticPockets: PocketTarget[] = pocketTargets(layout.board, { tulipOpen: false });
	const openPockets: PocketTarget[] = pocketTargets(layout.board, { tulipOpen: true });
	const tulip = tulipSpec(layout.board);
	/** チューリップの羽根（キネマティック）。閉時は屋根、開時は左右へ退く。 */
	const blades: TulipBladeBodies | null = createTulipBlades(world, layout.board, toWorld);

	/**
	 * 風車（#18）。キネマティックの羽根 4 枚（直交する 2 本の直方体）を毎ステップ回す。
	 * 角度は設計座標の回転中心に対して向き（±1）付きで進める。描画も同じ角度を使う。
	 */
	const windmills: {
		id: string;
		center: Vec2;
		body: RAPIER.RigidBody;
		direction: 1 | -1;
		angularSpeed: number;
		angle: number;
	}[] = [];
	for (const element of layout.board.elements) {
		if (element.kind !== 'windmill' || element.motion.type !== 'rotate') continue;
		if (element.shape.type !== 'circle') continue;
		const pivot = toWorld(element.motion.pivot);
		const body = world.createRigidBody(
			RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pivot.x, pivot.y, 0)
		);
		const half = WINDMILL.bladeThickness / 2;
		for (const [hx, hy] of [
			[WINDMILL.radius, half],
			[half, WINDMILL.radius]
		]) {
			world.createCollider(
				RAPIER.ColliderDesc.cuboid(hx, hy, half)
					.setRestitution(RESTITUTION_PEG)
					.setFriction(0.05),
				body
			);
		}
		windmills.push({
			id: element.id,
			center: { ...element.shape.center },
			body,
			direction: element.motion.direction,
			angularSpeed: element.motion.angularSpeed,
			angle: 0
		});
	}

	function windmillStep() {
		for (const mill of windmills) {
			mill.angle += mill.direction * mill.angularSpeed * FIXED_DT;
			const half = mill.angle / 2;
			mill.body.setNextKinematicRotation({ x: 0, y: 0, z: Math.sin(half), w: Math.cos(half) });
		}
	}
	/** 開閉のタイマー（画面の 1 本）。ページを再読み込みすると 0 に戻る。 */
	let tulipState: TulipState = createTulipState();
	/** 当たり穴の状態（§3.3）。物理の固定刻みで進む。 */
	let hot: HotPocketState = createHotPocketState(HOT_POCKET_ORDER);
	/** 縮小アニメ中の玉（物理からは外れている。描画だけが読む）。 */
	const capturedBalls: CaptureView[] = [];
	/** まだ取り出していない捕捉イベント。 */
	let captureQueue: CaptureEvent[] = [];
	/** ローカルの払い出し累計（#15 でサーバーの Cookie に置き換える）。 */
	let ledger: PayoutLedger = createPayoutLedger();

	function addDynamicBall(
		x: number,
		y: number,
		v: Vec2,
		owner: Owner,
		throwId: string | null = null,
		number = 1
	): Entry | null {
		if (entries.size >= MAX_BALLS) return null;

		const id = nextId++;
		const body = world.createRigidBody(
			RAPIER.RigidBodyDesc.dynamic()
				.setTranslation(x, y, 0)
				// z の移動と回転を止めて 2D として振る舞わせる
				.enabledTranslations(true, true, false)
				.lockRotations()
				.setLinearDamping(0.05)
				// CCD: 速い玉が壁を抜けないようにする（§5.2）
				.setCcdEnabled(true)
				// 眠らせない。釘の上で止まったまま重力に反応しなくなるのを防ぐ。
				.setCanSleep(false)
		);
		world.createCollider(
			RAPIER.ColliderDesc.ball(ballRadius)
				.setRestitution(RESTITUTION_BALL)
				.setFriction(0.05)
				.setCollisionGroups(NORMAL_COLLISION_GROUPS),
			body
		);
		body.setLinvel({ x: v.x, y: v.y, z: 0 }, true);

		entries.set(id, {
			id,
			body,
			owner,
			number,
			throwId,
			phase: 'flight',
			lift: null,
			age: 0,
			flightAge: 0,
			trail: [],
			bornAt: elapsed
		});
		return entries.get(id) ?? null;
	}

	/** リフトに乗った玉を作る。キネマティックで、何とも衝突しない。 */
	function addLiftBall(
		power: number,
		owner: Owner,
		throwId: string | null = null,
		number = 1
	): Entry | null {
		if (entries.size >= MAX_BALLS) return null;

		// 前の玉との間隔（経路上で 140px）。前が近ければレーン底で待たせる。
		const active = [...entries.values()].filter((entry) => entry.phase === 'lift' && entry.lift);
		const front =
			active.length > 0 ? Math.min(...active.map((entry) => entry.lift?.distance ?? path.length)) : null;

		const id = nextId++;
		// 経路は設計座標で作る。body はワールド座標（原点は中央・y 上向き）なので変換する。
		const attach = toWorld(path.attach);
		const body = world.createRigidBody(
			RAPIER.RigidBodyDesc.kinematicPositionBased()
				.setTranslation(attach.x, attach.y, 0)
				.enabledTranslations(true, true, false)
				.lockRotations()
		);
		world.createCollider(
			RAPIER.ColliderDesc.ball(ballRadius).setCollisionGroups(LIFT_COLLISION_GROUPS),
			body
		);

		const entry: Entry = {
			id,
			body,
			owner,
			number,
			throwId,
			phase: 'lift',
			lift: {
				distance: 0,
				delay: liftDelayFor(front, undefined, path.speed),
				power: Math.min(Math.max(Number.isFinite(power) ? power : 0, 0), 1)
			},
			age: 0,
			flightAge: 0,
			trail: [],
			bornAt: elapsed
		};
		entries.set(id, entry);
		return entry;
	}

	/** 経路の終端で動的 body に切り替え、放出の速度を与える。 */
	function releaseLift(entry: Entry) {
		const power = entry.lift?.power ?? 0;
		const point = toWorld(path.release);
		const velocity = releaseVelocity(layout.board, power);

		entry.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
		entry.body.setTranslation({ x: point.x, y: point.y, z: 0 }, true);
		const colliders = entry.body.numColliders();
		for (let i = 0; i < colliders; i++) {
			entry.body.collider(i).setCollisionGroups(NORMAL_COLLISION_GROUPS);
		}
		entry.body.enableCcd(true);
		entry.body.setLinvel({ x: velocity.x, y: velocity.y, z: 0 }, true);

		entry.phase = 'flight';
		entry.lift = null;
		entry.flightAge = 0;
		entry.trail = [];
		flashes.push({ x: point.x, y: point.y, owner: entry.owner, age: 0 });
	}

	function lift(
		power: number,
		owner: Owner = 0,
		throwId: string | null = null,
		number = 1
	): { id: number; owner: Owner; number: number } | null {
		const entry = addLiftBall(power, owner, throwId, number);
		return entry ? { id: entry.id, owner: entry.owner, number: entry.number } : null;
	}

	/** 開発用: 盤面に玉を落とす。`owner` と `number` を省略すると玉ごとに変える。 */
	function spawn(x: number, y: number, owner?: Owner, number?: number): BallState | null {
		const entry = addDynamicBall(
			x,
			y,
			{ x: (Math.random() - 0.5) * SPAWN_SPREAD, y: 0 },
			owner ?? nextId % 6,
			null,
			number ?? (nextId % 99) + 1
		);
		return entry ? { id: entry.id, x, y } : null;
	}

	/**
	 * 物理ステップのあとに、盤面の玉の中心から捕捉を決める。
	 *
	 * - 同じステップの玉をまとめて判定し、当たり穴の払い出しを全員に適用してから 1 回だけ移す。
	 * - 捕捉した玉はすぐ物理から外すので、次のステップでは二重に捕捉しない。
	 */
	/** 閉じる前に空けるべき場所（口の半径 + 玉の半径）に玉がいるか。 */
	function bladeBlocked(): boolean {
		if (!tulip) return false;
		for (const entry of entries.values()) {
			if (entry.phase !== 'flight') continue;
			if (insideTulipClosingArea(tulip.center, tulip.radius, ballRadius, toDesign(entry.body.translation()))) {
				return true;
			}
		}
		return false;
	}

	/** 遅らせても残った玉を横へ小さく押す。玉は消さない・捕捉しない。 */
	function pushBallsOffBlades(): void {
		if (!tulip) return;
		for (const entry of entries.values()) {
			if (entry.phase !== 'flight') continue;
			const at = toDesign(entry.body.translation());
			if (!insideTulipClosingArea(tulip.center, tulip.radius, ballRadius, at)) continue;
			const velocity = tulipPushVelocity(tulip.center, at, entry.body.linvel());
			entry.body.setLinvel({ x: velocity.x, y: velocity.y, z: 0 }, true);
		}
	}

	/** 羽根の開閉を進める（タイマーは物理の固定刻みで進む）。 */
	function tulipStep() {
		const tick = tickTulip(tulipState, FIXED_DT, { blocked: bladeBlocked() });
		tulipState = tick.state;
		blades?.setOpenness(tulipState.openness);
		if (tick.push) pushBallsOffBlades();
	}

	function captureStep() {
		hot = tickHotPocket(hot, FIXED_DT, HOT_POCKET_ORDER);

		const probes: BallProbe[] = [];
		for (const entry of entries.values()) {
			if (entry.phase !== 'flight') continue;
			probes.push({ ballId: entry.id, point: toDesign(entry.body.translation()) });
		}
		if (probes.length === 0) return;

		const hotId = hotPocketId(hot, HOT_POCKET_ORDER);
		const targets = tulipCaptureEnabled(tulipState) ? openPockets : staticPockets;
		const captures = capturePoints(probes, targets);
		if (captures.length === 0) return;

		for (const capture of captures) {
			const entry = entries.get(capture.ballId);
			if (!entry) continue;
			const pocket = capture.pocket;
			const payout = payoutFor(pocket, hotId);
			const isHot = pocket.id === hotId;

			entries.delete(entry.id);
			world.removeRigidBody(entry.body);

			capturedBalls.push({
				ballId: entry.id,
				owner: entry.owner,
				number: entry.number,
				at: toWorld({ x: pocket.x, y: pocket.y }),
				pocketId: pocket.id,
				payout,
				age: 0
			});
			captureQueue.push({
				ballId: entry.id,
				throwId: entry.throwId,
				owner: entry.owner,
				number: entry.number,
				pocketId: pocket.id,
				payout,
				hot: isHot
			});
			ledger = addPayout(ledger, pocket.id, payout);
		}

		// 払い出しを全員に適用したあとで、当たり穴を 1 回だけ移す。
		hot = hotPocketAfterCapture(
			hot,
			captures.map((capture) => capture.pocket.id),
			HOT_POCKET_ORDER
		);
	}

	/** 軌跡を TRAIL_STEP 間隔で残す（古いものから捨てる）。 */
	function pushTrail(entry: Entry, at: Vec2) {
		const last = entry.trail[entry.trail.length - 1];
		if (last && Math.hypot(last.x - at.x, last.y - at.y) < TRAIL_STEP) return;
		entry.trail.push({ ...at });
		if (entry.trail.length > TRAIL_MAX) entry.trail.shift();
	}

	function step(dt: number) {
		const frame = Math.min(Math.max(dt, 0), MAX_FRAME_DT);
		elapsed += frame;

		// リフトはフレームの実時間で動かす（キネマティックなので固定刻みに縛られない）。
		for (const entry of entries.values()) {
			entry.age += frame;

			// 飛んでいる玉も色付きのトレイルを残す（§6.2）。放出の瞬間に空にしている。
			if (entry.phase === 'flight') {
				entry.flightAge += frame;
				const flying = entry.body.translation();
				pushTrail(entry, { x: flying.x, y: flying.y });
				continue;
			}
			if (!entry.lift) continue;

			const released = advanceLift(entry.lift, frame, path);
			const pose = path.at(entry.lift.distance);
			const at = toWorld(pose.point);
			entry.body.setNextKinematicTranslation({ x: at.x, y: at.y, z: 0 });
			pushTrail(entry, at);

			if (released) releaseLift(entry);
		}

		for (let i = flashes.length - 1; i >= 0; i--) {
			flashes[i].age += frame;
			if (flashes[i].age >= FLASH_SECONDS) flashes.splice(i, 1);
		}

		for (let i = capturedBalls.length - 1; i >= 0; i--) {
			capturedBalls[i].age += frame;
			if (capturedBalls[i].age >= CAPTURE_ANIM_SECONDS) capturedBalls.splice(i, 1);
		}

		// 経過時間は 0.2 秒で切る（タブ復帰時の暴走を防ぐ）
		accumulator += frame;

		// 重いフレームでも実時間に追いつくまで回す。上限に達したら残りは捨てる
		let steps = 0;
		while (accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
			tulipStep();
			windmillStep();
			world.step();
			captureStep();
			accumulator -= FIXED_DT;
			steps++;
		}

		if (steps === MAX_SUBSTEPS) accumulator = 0;
	}

	function takeCaptures(): CaptureEvent[] {
		const events = captureQueue;
		captureQueue = [];
		return events;
	}

	function payoutTotals(): PayoutTotals {
		return { total: ledger.total, byPocket: { ...ledger.byPocket } };
	}

	/** 盤面の外に出た玉を取り除く。ワールド座標の範囲は設計座標から決まる。 */
	function cull() {
		const margin = ballRadius * 4;
		const design = toDesign({ x: 0, y: 0 });
		const left = -design.x - margin;
		const right = design.x + margin;
		const bottom = -design.y - margin;
		const top = design.y + margin;

		for (const [id, entry] of entries) {
			const { x, y } = entry.body.translation();
			if (x < left || x > right || y < bottom || y > top) {
				world.removeRigidBody(entry.body);
				entries.delete(id);
			}
		}
	}

	/**
	 * 玉を limit 以下に間引く（§9.5）。
	 *
	 * リフト上の玉は投げたばかりなので消さない。盤面の玉を
	 * 「底に落ちた玉（設計 y>880）→ 古い玉」の順に消す。捕捉扱いにはせず、実況にも出さない。
	 */
	function trim(limit: number): number {
		const free = [...entries.values()].filter((entry) => entry.phase === 'flight');
		let excess = entries.size - limit;
		if (excess <= 0) return 0;

		const landed = free
			.filter((entry) => toDesign(entry.body.translation()).y > TRAY_ZONE_Y)
			.sort((a, b) => a.bornAt - b.bornAt);
		const rest = free.sort((a, b) => a.bornAt - b.bornAt);

		let removed = 0;
		for (const entry of [...landed, ...rest]) {
			if (excess - removed <= 0) break;
			if (!entries.has(entry.id)) continue;
			world.removeRigidBody(entry.body);
			entries.delete(entry.id);
			removed++;
		}
		return removed;
	}

	function view(): BoardView {
		const balls: BallView[] = [];
		for (const entry of entries.values()) {
			const { x, y } = entry.body.translation();
			const velocity = entry.body.linvel();
			balls.push({
				id: entry.id,
				x,
				y,
				owner: entry.owner,
				number: entry.number,
				phase: entry.phase,
				age: entry.age,
				trail: entry.trail.map((point) => ({ ...point })),
				flightAge: entry.flightAge,
				speed: Math.hypot(velocity.x, velocity.y)
			});
		}
		const pose = tulipPoseAt(tulipState.elapsed);
		return {
			balls,
			flashes: flashes.map((flash) => ({ ...flash })),
			captures: capturedBalls.map((capture) => ({ ...capture, at: { ...capture.at } })),
			hot: { pocketId: hotPocketId(hot, HOT_POCKET_ORDER), remaining: hot.remaining },
			tulip: {
				phase: pose.phase,
				openness: tulipState.openness,
				warningProgress: pose.warningProgress,
				open: tulipCaptureEnabled(tulipState),
				hold: tulipState.hold,
				elapsed: tulipState.elapsed,
				openRemaining: pose.openRemaining
			},
			windmills: windmills.map((mill) => ({
				id: mill.id,
				center: { ...mill.center },
				angle: mill.angle,
				direction: mill.direction,
				angularSpeed: mill.angularSpeed
			})),
			chute: path.samples.map(toWorld),
			turnStart: toWorld(path.turnStart)
		};
	}

	return {
		spawn,
		lift,
		step,
		cull,
		takeCaptures,
		tulipBlades: () => blades?.bars() ?? null,
		payoutTotals,
		trim,
		view,
		ballCount: () => entries.size,
		destroy: () => world.free()
	};
}

/** 設計座標のヘルパーを画面からも使えるように再輸出する。 */
export { toDesign, toWorld };
