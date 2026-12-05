/**
 * `/screen` の 1 ステージぶんの実行。
 *
 * 物理（stage/physics）・ルール（rules）・描画（stage/scene）・音（/lab の
 * 実録音）をつなぎ、画面が読む状態を押し出す。ステージを切り替えるときは
 * この実行を捨てて作り直す（盤面・穴・物理がまとめて初期化される）。
 */
import type { Throw } from '../../server/throws';
import { MarbleAudio } from '../../lab/marble/audio';
import { CorinthAudio } from '../../lab/sound/audio';
import {
	createRound,
	captureBall,
	filledCount,
	releaseCleared,
	notePayout,
	createStock,
	spendBall,
	grantBalls,
	type RoundState
} from '../rules';
import type { StageDefinition } from '../stages/types';
import type { LaneSpec } from './arch';
import type { HangingRingState } from './hanging-ring';
import { STUCK_CENTER_Y, StagePhysics } from './physics';
import { createStageScene, type StageScene } from './scene';
import { CelebrationAudio } from './celebration-audio';

export type ScreenState = {
	stageId: string;
	stageName: string;
	phase: RoundState['phase'];
	filled: number;
	holes: number;
	likes: number;
	lastAward: number;
	rounds: number;
	/** 画面単体で試すときの手持ち（実際の残数はサーバーが持つ）。 */
	stock: number;
	ballsOnBoard: number;
	lastPayout: number | null;
	message: string;
};

export type StageRuntime = {
	/** 発射台から撃つ。撃てないときは false。 */
	launch(power?: number, aim?: number, owner?: Pick<Throw, 'id' | 'sessionId' | 'variant'>): boolean;
	/** 盤面の好きな位置に玉を落とす（クリック・検証用）。 */
	drop(x: number, z: number, vx?: number, vz?: number, owner?: Pick<Throw, 'id' | 'sessionId' | 'variant'>): void;
	/** 画面座標（clientX/clientY）→ 板面座標。盤の外なら null。 */
	boardPointAt(clientX: number, clientY: number): { x: number; z: number } | null;
	/** 穴の真上に玉を落とす（穴埋めの検証用）。 */
	dropIntoHole(index: number): void;
	/** 全埋めの演出が終わるのを待たずに加算まで進める（検証用）。 */
	finishClear(): void;
	/** 紙吹雪と効果音を出す（全埋めのデバッグ用）。 */
	celebrate(): void;
	/** ユーザー操作中に音を有効にする。 */
	unlockAudio(): void;
	/** 発射の溜め（0..1）。レーンの下の玉が光って溜まりを示す。 */
	setPull(value: number): void;
	/** 画面の大きさが変わったとき（カメラを寄せ直す）。 */
	resize(viewport: { width: number; height: number }): void;
	/** 盤面を初期状態へ戻す（玉・吊りリングの姿勢をリセット）。 */
	reset(): void;
	/** 吊りリングの現在状態（検証・ラボ UI 用）。 */
	hangingRings(): HangingRingState[];
	setMuted(muted: boolean): void;
	state(): ScreenState;
	/** 検証用: 盤の玉（レーンの中の玉を含む）とレーンの寸法。 */
	debugBalls(): {
		balls: Array<{ id: number; skin: number; sessionId?: string; throwId?: number; x: number; y: number; z: number; stuck: boolean }>;
		lane: LaneSpec;
		queuedInLane: number;
	};
	dispose(): void;
};

/** 全埋め 1 回ぶんの受け渡し。 */
export type EscapeEvent = { count: number; likes: number; ball: number };

export type RuntimeOptions = {
	canvas: HTMLCanvasElement;
	stage: StageDefinition;
	viewport: { width: number; height: number };
	/** 切り替え前のいいね！総数（盤面全体の総数なので持ち越す）。 */
	initialLikes?: number;
	/** Carousel owns the prepared scene and its render loop. */
	scene?: StageScene;
	onClearComplete?: () => void;
	/** The screen keeps the celebration alive while cabinet runtimes change. */
	celebrationAudio?: CelebrationAudio;
	onCelebrate?: () => void;
	onState?: (state: ScreenState) => void;
	onPocket?: (event: { throwId: number; count: number }) => void;
	/**
	 * 全埋めで穴から抜けた玉が盤の下へ落ちた瞬間に 1 回。
	 * `/screen` はこの通知だけをサーバーへ送り、`/likes` が count 個を
	 * 枠へ落とす（玉 1 個ずつの通知ではない）。
	 */
	onEscape?: (event: EscapeEvent) => void;
};

const INITIAL_MESSAGE = '長押しで溜めて離す / Space で紙吹雪';

export async function createStageRuntime(options: RuntimeOptions): Promise<StageRuntime> {
	const { canvas, stage } = options;
	const viewport = options.viewport;

	const owners = new Map<number, Pick<Throw, 'id' | 'sessionId' | 'variant'>>();
	let round = createRound(stage);
	if (options.initialLikes) round = { ...round, likes: options.initialLikes };
	const stock = createStock(stage.rules);
	let message = INITIAL_MESSAGE;
	let lastPayout: number | null = null;

	let marbleAudio: MarbleAudio | null = null;
	let boardAudio: CorinthAudio | null = null;

	const physics = await StagePhysics.create({
		stage,
		onImpact: (impact) => {
			switch (impact.surface) {
				case 'glass':
					marbleAudio?.impact(impact.speed, 0.08, `g:${impact.ball}`);
					break;
				case 'nail':
					boardAudio?.hit('nail', impact.speed, `n:${impact.ball}:${impact.x.toFixed(2)}`, 0.08);
					break;
				case 'plastic':
					boardAudio?.hit('plastic', impact.speed, `p:${impact.ball}`);
					break;
				case 'rubber':
					boardAudio?.hit('wood', impact.speed * 1.1, `r:${impact.ball}`, 0.08);
					break;
				case 'wood':
					boardAudio?.hit('wood', impact.speed, `w:${impact.ball}`, 0.08);
					break;
			}
		},
		onCapture: (_ball, hole) => {
			const result = captureBall(round, _ball, hole);
			if (!result.captured) return;
			round = result.state;
			if (result.cleared) {
				message = `全埋め！ ${round.holes.length} いいね！`;
				startClear();
			} else {
				message = `穴にハマった（${filledCount(round)} / ${round.holes.length}）`;
			}
			push();
		},
		onPocket: (_ball, pocket, payout) => {
			round = notePayout(round, payout);
			lastPayout = payout;
			const owner = owners.get(_ball);
			owners.delete(_ball);
			if (owner?.sessionId) options.onPocket?.({ throwId: owner.id, count: payout });
			else grantBalls(stock, payout);
			message =
				payout > 0
					? `ポケット${pocket + 1} で +${payout} 球`
					: `ポケット${pocket + 1} はハズレ`;
			push();
		},
		onEscape: (ball) => {
			// 全埋め 1 回につき 1 件だけ外へ知らせる（玉 1 個ずつ送ると、
			// 枠側で「上から降ってくる」間隔がばらけて団子になる）。
			if (reportedEscape) return;
			reportedEscape = true;
			options.onEscape?.({
				count: stage.holes.length,
				likes: stage.holes.length * stage.rules.likesPerHole,
				ball
			});
		}
	});

	let activeScene: StageScene;
	let activeMarbleAudio: MarbleAudio;
	let activeBoardAudio: CorinthAudio;
	try {
		activeScene = options.scene ?? createStageScene(canvas, stage, viewport);
		activeMarbleAudio = new MarbleAudio();
		activeBoardAudio = new CorinthAudio({ volume: 0.8 });
	} catch (error) {
		physics.dispose();
		throw error;
	}
	marbleAudio = activeMarbleAudio;
	boardAudio = activeBoardAudio;
	const celebrationAudio = options.celebrationAudio ?? new CelebrationAudio();

	function unlockAudio(): void {
		activeMarbleAudio.unlock();
		activeBoardAudio.unlock();
		celebrationAudio.unlock();
	}

	function celebrate(): void {
		if (options.onCelebrate) options.onCelebrate();
		else activeScene.celebrate();
		celebrationAudio.play();
	}

	function push(): void {
		options.onState?.(snapshot());
	}

	function snapshot(): ScreenState {
		return {
			stageId: stage.id,
			stageName: stage.name,
			phase: round.phase,
			filled: filledCount(round),
			holes: round.holes.length,
			likes: round.likes,
			lastAward: round.lastAward,
			rounds: round.rounds,
			stock: stock.balls,
			ballsOnBoard: physics.ballCount(),
			lastPayout,
			message
		};
	}

	let clearing = false;
	/** この全埋めの受け渡しをもう知らせたか。 */
	let reportedEscape = false;

	/**
	 * 全埋めの開始。
	 *
	 * 受け皿を抜くだけで、玉はあとは**本物の物理**が運ぶ: 穴の中へ落ち、
	 * 板の裏へ抜けて盤の下で消える。ワープも整列もない。
	 * 抜けきったら `onEscape` で 1 回だけ外へ知らせ、`/likes` が同じ数だけ
	 * 玉を枠へ落とす。加算は全部が抜けきってから（`finishClear`）。
	 */
	function startClear(): void {
		if (clearing) return;
		clearing = true;
		reportedEscape = false;
		celebrate();
		physics.releaseHoles();
		activeScene.setHoleBottomsVisible(physics.holeCupsEnabled());
		message = '全埋め！ 玉が盤の下へ抜けています';
		push();
	}

	function finishClear(): void {
		if (!clearing) return;
		clearing = false;
		physics.restoreHoles();
		activeScene.setHoleBottomsVisible(physics.holeCupsEnabled());
		round = releaseCleared(round, stage.rules.likesPerHole);
		message = `いいね！ +${round.lastAward}`;
		push();
		options.onClearComplete?.();
	}

	function launch(power = 0.8, aim = 0, owner?: Pick<Throw, 'id' | 'sessionId' | 'variant'>): boolean {
		unlockAudio();
		if (!owner?.sessionId && !spendBall(stock)) {
			message = '手持ちの玉がありません';
			push();
			return false;
		}
		const ball = physics.launch(power, aim, owner?.variant);
		if (owner?.sessionId) owners.set(ball.id, owner);
		push();
		return true;
	}

	function drop(x: number, z: number, vx = 0, vz = 0, owner?: Pick<Throw, 'id' | 'sessionId' | 'variant'>): void {
		unlockAudio();
		const ball = physics.addBall(x, z, vx, vz, owner?.variant);
		if (owner?.sessionId) owners.set(ball.id, owner);
		push();
	}

	function dropIntoHole(index: number): void {
		const hole = stage.holes[index];
		if (!hole) return;
		physics.addBall(hole.x, hole.z, 0, 0.4);
	}

	activeMarbleAudio.prepare();
	activeBoardAudio.prepare();
	try {
		if (!options.scene) await activeScene.prepare();
	} catch (error) {
		physics.dispose();
		if (!options.scene) activeScene.dispose();
		activeMarbleAudio.dispose();
		activeBoardAudio.dispose();
		if (!options.celebrationAudio) celebrationAudio.dispose();
		throw error;
	}
	let frame = 0;
	let last = performance.now();
	const loop = (now: number) => {
		const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
		last = now;
		physics.step(dt);
		physics.prune();
		const live = new Set(physics.balls().map(ball => ball.id));
		for (const id of owners.keys()) if (!live.has(id)) owners.delete(id);
		if (clearing && physics.clearComplete()) finishClear();
		activeScene.setHoleBottomsVisible(physics.holeCupsEnabled());
		activeScene.sync(physics.renderBalls(), physics.renderSpinnerAngles(), physics.hangingRingStates());
		activeScene.setShishiAngles(physics.shishiStates());
		if (!options.scene) activeScene.render(dt);
		frame = requestAnimationFrame(loop);
	};
	frame = requestAnimationFrame(loop);
	push();

	// 動作確認用のフック（ステージの当たり判定・カメラを外から見る）。
	(window as unknown as { __bagatelleStageScene?: StageScene }).__bagatelleStageScene = activeScene;

	return {
		launch,
		drop,
		boardPointAt: (clientX, clientY) => activeScene.boardPointAt(clientX, clientY),
		dropIntoHole,
		finishClear,
		celebrate,
		unlockAudio,
		setPull(value) {
			activeScene.setCharge(value);
		},
		resize(next) {
			activeScene.resize(next);
		},
		reset() {
			clearing = false;
			reportedEscape = false;
			owners.clear();
			physics.reset();
			activeScene.reset();
			celebrationAudio.stop();
			activeScene.setCharge(0);
			activeScene.setHoleBottomsVisible(physics.holeCupsEnabled());
			activeScene.sync(physics.renderBalls(), physics.renderSpinnerAngles(), physics.hangingRingStates());
			activeScene.setShishiAngles(physics.shishiStates());
			round = createRound(stage);
			if (options.initialLikes) round = { ...round, likes: options.initialLikes };
			stock.balls = stage.rules.initialBalls;
			lastPayout = null;
			message = INITIAL_MESSAGE;
			push();
		},
		hangingRings() {
			return physics.hangingRingStates();
		},
		setMuted(muted: boolean) {
			activeMarbleAudio.setMuted(muted);
			activeBoardAudio.setMuted(muted);
			celebrationAudio.setMuted(muted);
		},
		state: snapshot,
		debugBalls() {
			return {
				balls: physics.balls().map((ball) => ({
					id: ball.id,
					skin: ball.skin,
					sessionId: owners.get(ball.id)?.sessionId,
					throwId: owners.get(ball.id)?.id,
					x: ball.x,
					y: ball.y,
					z: ball.z,
					stuck: ball.stuck
				})),
				lane: physics.arch.lane,
				queuedInLane: physics.laneBalls().length
			};
		},
		dispose() {
			cancelAnimationFrame(frame);
			physics.dispose();
			if (!options.scene) activeScene.dispose();
			activeMarbleAudio.dispose();
			activeBoardAudio.dispose();
			if (!options.celebrationAudio) celebrationAudio.dispose();
		}
	};
}

export { STUCK_CENTER_Y };
