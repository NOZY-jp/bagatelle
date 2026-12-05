/**
 * 盤面の描画。2D canvas に正射影で描く（設計座標 1920×1080 をそのまま写す）。
 *
 * 形はすべて BOARD（src/lib/board/data.ts）から作る。静的な盤面（枠・アーチ・釘・穴・受け皿）は
 * 裏の canvas に 1 度だけ描き、毎フレームはそれを貼って玉だけを描く。
 * デバッグ表示（開発時のみ）は同じ裏 canvas に重ねるので、スクリーンショットに写る。
 *
 * 色は docs/game-design.md 4.5（背景クリーム #F7F1E6、枠 木 #8B5A2B、アーチ・レール 真鍮 #C28838、
 * 釘 銀 #C9CDD3、穴 濃茶 #3A2A1A）。
 */
import { playerColor, PLAYER_COLORS } from '../../board/colors';
import { ballNumberText } from '../../board/identity';
import { BOARD, HOT_POCKET_ORDER } from '../../board/data';
import {
	bladeAngleDeg,
	tulipBlades,
	tulipSpec,
	tulipWarningPulse,
	TULIP_BLADE
} from '../../board/tulip';
import type { DebugModel } from '../../board/debug';
import { toRenderModel, type RenderPrimitive } from '../../board/renderModel';
import type { Board } from '../../board/types';
import { DESIGN_HEIGHT, DESIGN_WIDTH } from '../config';
import type { BallView, BoardView, HotPocketView, TulipView, WindmillView } from '../physics/world';
import { WINDMILL, windmillBlades } from '../../board/windmill';
import { trailPointsFor } from './trail';
import { PULSE, pulse01 } from './pulse';
import {
	burstConfetti,
	confettiActive,
	confettiAlpha,
	CONFETTI_COLORS,
	createConfetti,
	tickConfetti,
	type ConfettiState
} from './confetti';

export type Viewport = { width: number; height: number };

export type BoardScene = {
	resize(viewport: Viewport): void;
	/** 開発時だけ。null で消す。 */
	setDebug(model: DebugModel | null): void;
	sync(view: BoardView): void;
	render(): void;
	destroy(): void;
};

const STAGE_BG = '#241a12';
const FIELD = '#f7f1e6';
const WOOD = '#8b5a2b';
const BRASS = '#c28838';
const PEG_LIGHT = '#f2f4f7';
const PEG_MID = '#c9cdd3';
const PEG_DARK = '#8f959e';
const HOLE = '#3a2a1a';
const HOLE_DEEP = '#241a12';
const TULIP = '#7f9f52';
const LABEL = '#f7f1e6';

const BALL_COLORS = PLAYER_COLORS.map((color) => color.hex);

const BALL_RADIUS = BOARD.dimensions.ballRadius;
const FONT = '"Yu Gothic UI", "Hiragino Sans", "Noto Sans JP", system-ui, sans-serif';

/** リフトのシュートの色（真鍮）。 */
const CHUTE_DARK = '#7d4c17';
const CHUTE_MID = '#c28838';
const CHUTE_LIGHT = '#f0c173';

/** 放出の閃光の寿命（秒）。world.ts の FLASH_SECONDS と揃える。 */
const FLASH_SECONDS = 0.32;

/** 当たり穴の光（§3.3）。リングとビームと「+2球」。 */
const HOT_GOLD = '#ffd35c';
const HOT_LABEL = '+2球';

/**
 * 払い出しの小さい玉が吸い込まれる先（設計座標）。ヘッダー右の「盤面の玉 N」の数字。
 * 玉は穴からここへ飛び、盤面の玉数が増えるのを見せる（§4.2.1 のヘッダー）。
 * 個人の玉数は電話に出すので、ここは盤面全体の玉数の位置（QR の左隣）。
 */
const PAYOUT_TARGET = { x: DESIGN_WIDTH - 250, y: 92 };
/** 捕捉した玉の縮小に使う秒数（world.ts の寿命より短い）。 */
const CAPTURE_SHRINK_SECONDS = 0.34;
/** 飛び出す玉が出始めるまでと、飛び終わるまでの秒数。 */
const FLY_DELAY = 0.14;
const FLY_SECONDS = 0.62;

/** 玉が出たときのリングの寿命（秒）。§5.4「カップに現れた瞬間にリングが光る」。 */
const SPAWN_RING_SECONDS = 0.5;

/** 大当たりの「+3球」を出す秒数（#17）。 */
const TULIP_BANNER_SECONDS = 1.6;
/** チューリップの払い出し（設計書 §3.2）。 */
const TULIP_PAYOUT = 3;

/**
 * 玉のスプライト（§6.2）。**色のリング + 濃い芯**。
 * 中心には白い 2 桁の番号を `drawBallNumber` が載せる（色だけで意味を伝えない）。
 * 芯を濃くするのは、白い数字をどの色の上でも読めるようにするため。
 */
function createBallSprites(): HTMLCanvasElement[] {
	const size = BALL_RADIUS * 2 + 8;
	const supersample = 2;
	return BALL_COLORS.map((color) => {
		const sprite = document.createElement('canvas');
		sprite.width = size * supersample;
		sprite.height = size * supersample;
		const ctx = sprite.getContext('2d');
		if (!ctx) return sprite;
		ctx.scale(supersample, supersample);
		const center = size / 2;

		// 影（下右）
		ctx.fillStyle = 'rgba(40, 24, 12, 0.35)';
		ctx.beginPath();
		ctx.ellipse(center + 2.4, center + 3.2, BALL_RADIUS, BALL_RADIUS * 0.96, 0, 0, Math.PI * 2);
		ctx.fill();

		// 芯（濃いガラス）。白い番号の下地。
		const core = ctx.createRadialGradient(
			center - BALL_RADIUS * 0.3,
			center - BALL_RADIUS * 0.35,
			BALL_RADIUS * 0.1,
			center,
			center,
			BALL_RADIUS
		);
		core.addColorStop(0, '#3a2a1a');
		core.addColorStop(1, '#140d08');
		ctx.beginPath();
		ctx.arc(center, center, BALL_RADIUS - 6, 0, Math.PI * 2);
		ctx.fillStyle = core;
		ctx.fill();

		// 色のリング（太く。色だけでなく番号と併記して識別する）。
		ctx.beginPath();
		ctx.arc(center, center, BALL_RADIUS - 5, 0, Math.PI * 2);
		ctx.strokeStyle = color;
		ctx.lineWidth = 9;
		ctx.stroke();

		// 外周の縁とハイライト。
		ctx.beginPath();
		ctx.arc(center, center, BALL_RADIUS - 0.5, 0, Math.PI * 2);
		ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
		ctx.lineWidth = 1.5;
		ctx.stroke();

		ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
		ctx.beginPath();
		ctx.ellipse(
			center - BALL_RADIUS * 0.42,
			center - BALL_RADIUS * 0.5,
			BALL_RADIUS * 0.22,
			BALL_RADIUS * 0.12,
			-0.6,
			0,
			Math.PI * 2
		);
		ctx.fill();
		return sprite;
	});
}

/** 玉の中心の白い番号（§6.2。直径 80px の玉に 24px 以上）。 */
const BALL_NUMBER_FONT = 28;

export function createBoardScene(canvas: HTMLCanvasElement, board: Board = BOARD): BoardScene {
	const context = canvas.getContext('2d');
	if (!context) throw new Error('2D canvas が使えません');

	const model = toRenderModel(board);
	const ballSprites = createBallSprites();
	const layer = document.createElement('canvas');
	const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
	const spriteSize = BALL_RADIUS * 2 + 8;

	let viewport: Viewport = { width: DESIGN_WIDTH, height: DESIGN_HEIGHT };
	let debug: DebugModel | null = null;
	let view: BoardView = {
		balls: [],
		flashes: [],
		captures: [],
		hot: { pocketId: HOT_POCKET_ORDER[0], remaining: 0 },
		tulip: { phase: 'closed', openness: 0, warningProgress: 0, open: false, hold: 0, elapsed: 0, openRemaining: 0 },
		windmills: [],
		chute: [],
		turnStart: { x: 0, y: 0 }
	};

	/** 中央チューリップの口（羽根の角度はここから作る）。 */
	const tulip = tulipSpec(board);
	const tulipId = board.elements.find((element) => element.kind === 'tulip')?.id ?? '';
	/** 大当たりの紙吹雪（#17）。 */
	let confetti: ConfettiState = createConfetti();
	let burstSeed = 0;
	let burstCaptureId: number | null = null;
	let lastFrameAt = 0;

	/** 穴の中心と半径（当たり穴の光と払い出しの飛翔に使う）。 */
	const pocketShapes = new Map<string, { center: { x: number; y: number }; radius: number }>();
	for (const primitive of model.primitives) {
		if (primitive.type !== 'circle') continue;
		if (primitive.style !== 'pocket' && primitive.style !== 'bonus' && primitive.style !== 'tulip') {
			continue;
		}
		pocketShapes.set(primitive.id, { center: { ...primitive.center }, radius: primitive.radius });
	}

	function drawPocket(g: CanvasRenderingContext2D, primitive: RenderPrimitive) {
		if (primitive.type !== 'circle') return;
		const { center, radius } = primitive;
		const isTulip = primitive.style === 'tulip';

		const gradient = g.createRadialGradient(
			center.x,
			center.y + radius * 0.2,
			radius * 0.2,
			center.x,
			center.y,
			radius
		);
		gradient.addColorStop(0, HOLE_DEEP);
		gradient.addColorStop(1, HOLE);
		g.beginPath();
		g.arc(center.x, center.y, radius, 0, Math.PI * 2);
		g.fillStyle = gradient;
		g.fill();
		g.lineWidth = isTulip ? 5 : 4;
		g.strokeStyle = isTulip ? TULIP : BRASS;
		g.stroke();

		if (isTulip) {
			// チューリップの口（羽根は毎フレーム描く。static には入れない）。
			g.save();
			g.beginPath();
			g.arc(center.x, center.y, radius * 0.86, 0, Math.PI * 2);
			g.strokeStyle = 'rgba(127, 159, 82, 0.35)';
			g.lineWidth = 3;
			g.stroke();
			g.restore();
		}

		// チューリップの払い出しは羽根より上に出す（開閉で隠れないように drawTulip が描く）。
		if (isTulip) return;

		const payout = primitive.payout ?? 0;
		const size = radius >= 62 ? 30 : 28;
		g.font = `700 ${size}px ${FONT}`;
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		g.fillStyle = LABEL;
		g.fillText(payout > 0 ? `+${payout}` : '0', center.x, center.y + 1);
	}

	function drawPeg(g: CanvasRenderingContext2D, primitive: RenderPrimitive) {
		if (primitive.type !== 'circle') return;
		const { center, radius } = primitive;

		g.fillStyle = 'rgba(40, 24, 12, 0.18)';
		g.beginPath();
		g.arc(center.x + 2, center.y + 3, radius, 0, Math.PI * 2);
		g.fill();

		const gradient = g.createRadialGradient(
			center.x - radius * 0.4,
			center.y - radius * 0.4,
			radius * 0.15,
			center.x,
			center.y,
			radius
		);
		gradient.addColorStop(0, PEG_LIGHT);
		gradient.addColorStop(0.55, PEG_MID);
		gradient.addColorStop(1, PEG_DARK);
		g.beginPath();
		g.arc(center.x, center.y, radius, 0, Math.PI * 2);
		g.fillStyle = gradient;
		g.fill();
		g.lineWidth = 1;
		g.strokeStyle = 'rgba(255, 255, 255, 0.5)';
		g.stroke();
	}

	function paintDebug(g: CanvasRenderingContext2D, data: DebugModel) {
		const { cellSize, cols, free, unreachable } = data.grid;

		// 玉の中心が置ける自由空間。
		g.fillStyle = 'rgba(56, 176, 214, 0.10)';
		for (let index = 0; index < free.length; index++) {
			if (free[index] !== 1) continue;
			const col = index % cols;
			const row = (index - col) / cols;
			g.fillRect(col * cellSize, row * cellSize, cellSize, cellSize);
		}

		// 到達不能（閉じた領域）。
		g.fillStyle = 'rgba(110, 110, 110, 0.55)';
		for (let index = 0; index < unreachable.length; index++) {
			if (unreachable[index] !== 1) continue;
			const col = index % cols;
			const row = (index - col) / cols;
			g.fillRect(col * cellSize, row * cellSize, cellSize, cellSize);
		}

		// 玉の半径ぶん膨らませた障害物。
		for (const obstacle of data.obstacles) {
			g.beginPath();
			g.arc(obstacle.center.x, obstacle.center.y, obstacle.inflatedRadius, 0, Math.PI * 2);
			g.fillStyle = 'rgba(214, 60, 60, 0.10)';
			g.fill();
			g.lineWidth = 1.5;
			g.strokeStyle = 'rgba(214, 60, 60, 0.55)';
			g.stroke();
		}

		// 可動域（閉じたチューリップ・風車）。
		g.setLineDash([10, 8]);
		g.lineWidth = 2;
		g.strokeStyle = 'rgba(240, 190, 40, 0.9)';
		for (const moving of data.moving) {
			g.beginPath();
			g.arc(moving.center.x, moving.center.y, moving.radius, 0, Math.PI * 2);
			g.stroke();
		}
		g.setLineDash([]);

		// 穴の口。
		g.lineWidth = 2;
		g.strokeStyle = 'rgba(60, 220, 240, 0.95)';
		for (const pocket of data.pockets) {
			g.beginPath();
			g.arc(pocket.center.x, pocket.center.y, pocket.mouthRadius, 0, Math.PI * 2);
			g.stroke();
		}

		// 釘の間隔（同じ行の隣どうし）。
		g.font = `600 18px ${FONT}`;
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		for (const spacing of data.spacing) {
			g.beginPath();
			g.moveTo(spacing.from.x, spacing.from.y);
			g.lineTo(spacing.to.x, spacing.to.y);
			g.lineWidth = 1.5;
			g.strokeStyle = 'rgba(30, 30, 30, 0.35)';
			g.stroke();
			const mid = { x: (spacing.from.x + spacing.to.x) / 2, y: spacing.from.y };
			g.fillStyle = 'rgba(255, 255, 255, 0.8)';
			g.fillRect(mid.x - 20, mid.y - 11, 40, 22);
			g.fillStyle = '#1c1c1c';
			g.fillText(String(Math.round(spacing.gap)), mid.x, mid.y);
		}

		// 通れない隙間（赤）。玉の直径未満の隙間。
		for (const gap of data.gaps) {
			g.beginPath();
			g.arc(gap.at.x, gap.at.y, 16, 0, Math.PI * 2);
			g.fillStyle = 'rgba(230, 30, 30, 0.9)';
			g.fill();
			g.strokeStyle = '#ffffff';
			g.lineWidth = 2;
			g.stroke();
			g.font = `700 16px ${FONT}`;
			g.fillStyle = '#ffffff';
			g.fillText(String(Math.round(gap.gap)), gap.at.x, gap.at.y);
		}

		// 発射レーンと放出点。
		g.setLineDash([14, 10]);
		g.lineWidth = 2;
		g.strokeStyle = 'rgba(90, 220, 120, 0.95)';
		g.strokeRect(data.launch.lane.x, data.launch.lane.y, data.launch.lane.width, data.launch.lane.height);
		g.setLineDash([]);
		g.beginPath();
		g.arc(data.launch.point.x, data.launch.point.y, BALL_RADIUS, 0, Math.PI * 2);
		g.stroke();

		// 集計（アーチの内側の中央に出す）。
		const lines = [
			`閉領域 ${data.summary.enclosedCells} / 到達不能な穴 ${data.summary.unreachablePockets.length} / 通れない隙間 ${data.summary.impassableGaps}`,
			`自由空間 ${data.grid.freeCells} セル / ${data.grid.cellSize}px グリッド`
		];
		g.font = `700 22px ${FONT}`;
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		const boxWidth = 940;
		g.fillStyle = 'rgba(20, 14, 10, 0.82)';
		g.fillRect(960 - boxWidth / 2, 322, boxWidth, 64);
		g.fillStyle = FIELD;
		lines.forEach((line, index) => g.fillText(line, 960, 344 + index * 26));
	}

	function paintStatic() {
		const g = layer.getContext('2d');
		if (!g) return;
		layer.width = Math.max(Math.round(viewport.width * pixelRatio), 1);
		layer.height = Math.max(Math.round(viewport.height * pixelRatio), 1);
		const scale = (viewport.width / DESIGN_WIDTH) * pixelRatio;
		g.setTransform(scale, 0, 0, scale, 0, 0);
		g.clearRect(0, 0, DESIGN_WIDTH, DESIGN_HEIGHT);
		g.fillStyle = STAGE_BG;
		g.fillRect(0, 0, DESIGN_WIDTH, DESIGN_HEIGHT);

		const bounds = model.primitives.find((primitive) => primitive.id === 'bounds');

		// 盤面の内側（クリーム）。
		if (bounds?.type === 'polyline') {
			g.beginPath();
			bounds.points.forEach((point, index) => {
				if (index === 0) g.moveTo(point.x, point.y);
				else g.lineTo(point.x, point.y);
			});
			g.closePath();
			g.fillStyle = FIELD;
			g.fill();
		}

		// 外周の木枠と真鍮の象眼。
		if (bounds?.type === 'polyline') {
			g.lineJoin = 'round';
			g.lineWidth = 20;
			g.strokeStyle = WOOD;
			g.stroke();
			g.lineWidth = 4;
			g.strokeStyle = BRASS;
			g.stroke();
		}

		// 発射レーンの仕切りとフード、受け皿。
		for (const primitive of model.primitives) {
			if (primitive.id === 'bounds' || primitive.type !== 'polyline') continue;
			g.beginPath();
			primitive.points.forEach((point, index) => {
				if (index === 0) g.moveTo(point.x, point.y);
				else g.lineTo(point.x, point.y);
			});
			if (primitive.closed) g.closePath();
			g.lineJoin = 'round';
			g.lineCap = 'round';
			if (primitive.style === 'barrier') {
				// 受け皿の仕切り。物理形状と同じ三角を木で塗り、真鍮の縁を付ける。
				g.fillStyle = '#a9743a';
				g.fill();
				g.lineWidth = 3;
				g.strokeStyle = BRASS;
				g.stroke();
				continue;
			}
			g.lineWidth = primitive.thickness + 4;
			g.strokeStyle = WOOD;
			g.stroke();
			g.lineWidth = Math.max(primitive.thickness - 6, 2);
			g.strokeStyle = BRASS;
			g.stroke();
		}

		// 穴（釘より下に描く）。
		for (const primitive of model.primitives) {
			if (primitive.type !== 'circle') continue;
			if (primitive.style === 'pocket' || primitive.style === 'bonus' || primitive.style === 'tulip') {
				drawPocket(g, primitive);
			}
		}

		// 釘。
		for (const primitive of model.primitives) {
			if (primitive.type === 'circle' && primitive.style === 'peg') drawPeg(g, primitive);
		}

		if (debug) paintDebug(g, debug);
	}

	function resize(next: Viewport) {
		viewport = { width: Math.max(next.width, 1), height: Math.max(next.height, 1) };
		canvas.width = Math.max(Math.round(viewport.width * pixelRatio), 1);
		canvas.height = Math.max(Math.round(viewport.height * pixelRatio), 1);
		paintStatic();
	}

	/** ワールド座標 → 設計座標。 */
	const designPoint = (point: { x: number; y: number }) => ({
		x: point.x + DESIGN_WIDTH / 2,
		y: DESIGN_HEIGHT / 2 - point.y
	});

	/**
	 * リフトのシュート（真鍮の管）。静的レイヤーの上、玉の下に描く。
	 * レーンから仕切りを越えて放出点へ抜ける曲がりを見せる。
	 */
	function drawChute(g: CanvasRenderingContext2D) {
		if (view.chute.length < 2) return;
		const points = view.chute.map(designPoint);

		g.save();
		g.lineCap = 'round';
		g.lineJoin = 'round';

		const trace = () => {
			g.beginPath();
			points.forEach((point, index) => {
				if (index === 0) g.moveTo(point.x, point.y);
				else g.lineTo(point.x, point.y);
			});
		};

		// 管の影と縁、真鍮の本体、上辺のハイライト。
		trace();
		g.lineWidth = 18;
		g.strokeStyle = 'rgba(40, 24, 12, 0.25)';
		g.stroke();

		trace();
		g.lineWidth = 15;
		g.strokeStyle = CHUTE_DARK;
		g.stroke();

		trace();
		g.lineWidth = 11;
		g.strokeStyle = CHUTE_MID;
		g.stroke();

		trace();
		g.lineWidth = 3;
		g.strokeStyle = CHUTE_LIGHT;
		g.stroke();

		// 放出点の口（真鍮のリング）。
		const mouth = points[points.length - 1];
		g.beginPath();
		g.arc(mouth.x, mouth.y, 16, 0, Math.PI * 2);
		g.fillStyle = CHUTE_DARK;
		g.fill();
		g.lineWidth = 4;
		g.strokeStyle = CHUTE_LIGHT;
		g.stroke();
		g.restore();
	}

	/** リフトのカップ（プレイヤーの色）。玉の下に置く。 */
	function drawCup(g: CanvasRenderingContext2D, x: number, y: number, owner: number) {
		const color = playerColor(owner).hex;
		g.save();
		g.beginPath();
		g.ellipse(x, y + 30, 40, 15, 0, 0, Math.PI * 2);
		g.fillStyle = 'rgba(30, 18, 8, 0.35)';
		g.fill();

		g.beginPath();
		g.moveTo(x - 38, y + 20);
		g.quadraticCurveTo(x, y + 52, x + 38, y + 20);
		g.lineTo(x + 30, y + 14);
		g.quadraticCurveTo(x, y + 34, x - 30, y + 14);
		g.closePath();
		g.fillStyle = color;
		g.fill();
		g.lineWidth = 2;
		g.strokeStyle = 'rgba(255, 255, 255, 0.55)';
		g.stroke();
		g.restore();
	}

	/** 軌跡（色付きの尾）。速い玉ほど長く、玉が多いときは短くする（#18）。 */
	function drawTrail(
		g: CanvasRenderingContext2D,
		ball: BallView,
		flying: boolean
	) {
		const trail = ball.trail;
		if (trail.length === 0) return;
		const points = trailPointsFor(ball.speed, view.balls.length, { lift: !flying });
		const shown = trail.slice(-points);
		if (shown.length < 2) return;

		const color = playerColor(ball.owner).hex;
		const last = designPoint(shown[shown.length - 1]);
		g.save();
		g.beginPath();
		shown.forEach((point, index) => {
			const at = designPoint(point);
			if (index === 0) g.moveTo(at.x, at.y);
			else g.lineTo(at.x, at.y);
		});
		g.lineTo(last.x, last.y);
		g.lineCap = 'round';
		g.lineJoin = 'round';
		// 外側の淡い光 → 内側の濃い芯の 2 本で、点を重ねずに尾を描く（40 球でも負荷が増えない）。
		g.globalAlpha = flying ? 0.2 : 0.16;
		g.strokeStyle = color;
		g.lineWidth = flying ? 16 : 20;
		g.stroke();
		g.globalAlpha = flying ? 0.7 : 0.46;
		g.lineWidth = flying ? 7 : 8;
		g.stroke();
		g.restore();
	}

	/** 玉の中心に白い 2 桁の番号（§6.2）。 */
	function drawBallNumber(g: CanvasRenderingContext2D, x: number, y: number, number: number) {
		g.save();
		g.font = `700 ${BALL_NUMBER_FONT}px ${FONT}`;
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		g.lineWidth = 4;
		g.strokeStyle = 'rgba(20, 13, 8, 0.85)';
		g.fillStyle = '#ffffff';
		const text = ballNumberText(number);
		g.strokeText(text, x, y + 1);
		g.fillText(text, x, y + 1);
		g.restore();
	}

	/** 玉が出た瞬間のリング（プレイヤーの色）。 */
	function drawSpawnRing(g: CanvasRenderingContext2D, ball: BallView, x: number, y: number) {
		if (ball.age > SPAWN_RING_SECONDS) return;
		const t = ball.age / SPAWN_RING_SECONDS;
		const color = playerColor(ball.owner).hex;
		g.save();
		g.beginPath();
		g.arc(x, y, BALL_RADIUS + 10 + 34 * t, 0, Math.PI * 2);
		g.strokeStyle = color;
		g.globalAlpha = 0.85 * (1 - t);
		g.lineWidth = 6;
		g.stroke();
		g.restore();
	}

	function drawBall(g: CanvasRenderingContext2D, ball: BallView) {
		const at = designPoint(ball);
		const sprite = ballSprites[ball.owner % ballSprites.length];
		const flying = ball.phase === 'flight';
		drawTrail(g, ball, flying);
		if (!flying) drawCup(g, at.x, at.y, ball.owner);
		g.drawImage(sprite, at.x - spriteSize / 2, at.y - spriteSize / 2, spriteSize, spriteSize);
		drawBallNumber(g, at.x, at.y, ball.number);
		drawSpawnRing(g, ball, at.x, at.y);
	}

	/** 角の丸い矩形（当たり穴のラベル）。 */
	function roundRect(
		g: CanvasRenderingContext2D,
		x: number,
		y: number,
		width: number,
		height: number,
		radius: number
	) {
		const r = Math.min(radius, width / 2, height / 2);
		g.beginPath();
		g.moveTo(x + r, y);
		g.lineTo(x + width - r, y);
		g.quadraticCurveTo(x + width, y, x + width, y + r);
		g.lineTo(x + width, y + height - r);
		g.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
		g.lineTo(x + r, y + height);
		g.quadraticCurveTo(x, y + height, x, y + height - r);
		g.lineTo(x, y + r);
		g.quadraticCurveTo(x, y, x + r, y);
		g.closePath();
	}

	/** 当たり穴の光るリング・ビーム・「+2球」（§3.3）。 */
	function drawHotPocket(g: CanvasRenderingContext2D, hot: HotPocketView) {
		const pocket = pocketShapes.get(hot.pocketId);
		if (!pocket) return;
		const { center, radius } = pocket;
		// 点滅は pulse.ts の周波数だけを使う（3Hz 以下）。
		const pulse = pulse01(performance.now() / 1000, PULSE.hotPocketHz);

		g.save();

		// 穴から上へ伸びるビーム（玉の上に薄くかかる）。
		const height = 250;
		const beam = g.createLinearGradient(center.x, center.y - height, center.x, center.y);
		beam.addColorStop(0, 'rgba(255, 211, 92, 0)');
		beam.addColorStop(0.55, `rgba(255, 211, 92, ${0.07 + 0.07 * pulse})`);
		beam.addColorStop(1, `rgba(255, 211, 92, ${0.22 + 0.16 * pulse})`);
		g.beginPath();
		g.moveTo(center.x - 16, center.y - radius * 0.3);
		g.lineTo(center.x - 52, center.y - height);
		g.lineTo(center.x + 52, center.y - height);
		g.lineTo(center.x + 16, center.y - radius * 0.3);
		g.closePath();
		g.fillStyle = beam;
		g.fill();

		// 光るリング。
		g.beginPath();
		g.arc(center.x, center.y, radius + 5 + 5 * pulse, 0, Math.PI * 2);
		g.strokeStyle = `rgba(255, 214, 102, ${0.55 + 0.4 * pulse})`;
		g.lineWidth = 6;
		g.shadowColor = HOT_GOLD;
		g.shadowBlur = 22 + 20 * pulse;
		g.stroke();
		g.shadowBlur = 0;

		// 「+2球」のラベル（穴の上）。
		g.font = `700 30px ${FONT}`;
		const labelWidth = 112;
		const labelHeight = 44;
		const labelX = center.x - labelWidth / 2;
		const labelY = center.y - radius - 76;
		g.fillStyle = 'rgba(38, 22, 8, 0.9)';
		roundRect(g, labelX, labelY, labelWidth, labelHeight, 10);
		g.fill();
		g.strokeStyle = HOT_GOLD;
		g.lineWidth = 2;
		roundRect(g, labelX, labelY, labelWidth, labelHeight, 10);
		g.stroke();
		g.fillStyle = HOT_GOLD;
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		g.fillText(HOT_LABEL, center.x, labelY + labelHeight / 2 + 1);

		g.restore();
	}

	/** 捕捉した玉の縮小と、穴から飛び出す払い出しの玉（§3.3・§9.3）。 */
	function drawCaptures(g: CanvasRenderingContext2D) {
		for (const capture of view.captures) {
			const at = designPoint(capture.at);

			// 穴に入った瞬間の輪。
			if (capture.age < 0.36) {
				const t = capture.age / 0.36;
				g.save();
				g.beginPath();
				g.arc(at.x, at.y, BALL_RADIUS * (0.7 + 0.9 * t), 0, Math.PI * 2);
				g.strokeStyle = capture.payout > 0 ? HOT_GOLD : 'rgba(247, 241, 230, 0.8)';
				g.globalAlpha = 0.8 * (1 - t);
				g.lineWidth = 5;
				g.stroke();
				g.restore();
			}

			// 玉が縮みながら穴へ吸い込まれる。
			if (capture.age <= CAPTURE_SHRINK_SECONDS) {
				const t = capture.age / CAPTURE_SHRINK_SECONDS;
				const size = spriteSize * (1 - 0.72 * t);
				g.save();
				g.globalAlpha = 1 - 0.9 * t;
				g.drawImage(
					ballSprites[capture.owner % ballSprites.length],
					at.x - size / 2,
					at.y - size / 2,
					size,
					size
				);
				g.restore();
			}

			// 払い出しの数だけ小さい玉が飛び出し、電話（QR）の方へ吸い込まれる。
			if (capture.payout <= 0) continue;
			const count = Math.min(capture.payout, 3);
			const color = playerColor(capture.owner).hex;
			const radius = Math.max(10, BALL_RADIUS * 0.34);

			for (let index = 0; index < count; index++) {
				const startedAt = FLY_DELAY + index * 0.09;
				const t = (capture.age - startedAt) / FLY_SECONDS;
				if (t < 0 || t > 1) continue;
				const eased = t * t * (3 - 2 * t);
				// 上に膨らむ放物線で、右上の電話へ。
				const controlX = (at.x + PAYOUT_TARGET.x) / 2;
				const controlY = Math.min(at.y, PAYOUT_TARGET.y) - 210;
				const x = (1 - eased) ** 2 * at.x + 2 * (1 - eased) * eased * controlX + eased ** 2 * PAYOUT_TARGET.x;
				const y = (1 - eased) ** 2 * at.y + 2 * (1 - eased) * eased * controlY + eased ** 2 * PAYOUT_TARGET.y;
				const shrink = 1 - 0.45 * eased;

				g.save();
				g.globalAlpha = t < 0.82 ? 1 : (1 - t) / 0.18;
				const gradient = g.createRadialGradient(
					x - radius * 0.3,
					y - radius * 0.35,
					radius * 0.15,
					x,
					y,
					radius
				);
				gradient.addColorStop(0, '#ffffff');
				gradient.addColorStop(0.45, color);
				gradient.addColorStop(1, 'rgba(20, 14, 10, 0.9)');
				g.beginPath();
				g.arc(x, y, radius * shrink, 0, Math.PI * 2);
				g.fillStyle = gradient;
				g.fill();
				g.restore();
			}
		}
	}

	/**
	 * 風車（#18）。羽根 4 枚を物理と同じ角度（`BoardView.windmills`）で描く。
	 * 回転中心は真鍮の軸、羽根は木に真鍮の縁。掃過円はうっすら見せて可動域を伝える。
	 */
	function drawWindmills(g: CanvasRenderingContext2D, mills: WindmillView[]) {
		for (const mill of mills) {
			const center = mill.center;
			const blades = windmillBlades(center, mill.angle);

			g.save();
			// 掃過円（可動域）。玉はここまでしか来られない。
			g.beginPath();
			g.arc(center.x, center.y, WINDMILL.sweepRadius, 0, Math.PI * 2);
			g.strokeStyle = 'rgba(194, 136, 56, 0.16)';
			g.setLineDash([10, 10]);
			g.lineWidth = 2;
			g.stroke();
			g.setLineDash([]);

			// 羽根の影（右下）→ 羽根 → 上面の光。
			for (const pass of ['shadow', 'blade', 'shine'] as const) {
				for (const blade of blades) {
					const dx = blade.tip.x - blade.hinge.x;
					const dy = blade.tip.y - blade.hinge.y;
					const length = Math.hypot(dx, dy) || 1;
					const nx = (-dy / length) * (blade.thickness / 2);
					const ny = (dx / length) * (blade.thickness / 2);
					const offset = pass === 'shadow' ? 6 : 0;
					const scale = pass === 'shine' ? 0.45 : 1;

					g.beginPath();
					g.moveTo(blade.hinge.x + nx * scale + offset, blade.hinge.y + ny * scale + offset);
					g.lineTo(blade.tip.x + nx * scale + offset, blade.tip.y + ny * scale + offset);
					g.lineTo(blade.tip.x - nx * scale + offset, blade.tip.y - ny * scale + offset);
					g.lineTo(blade.hinge.x - nx * scale + offset, blade.hinge.y - ny * scale + offset);
					g.closePath();

					if (pass === 'shadow') {
						g.fillStyle = 'rgba(40, 24, 12, 0.28)';
						g.fill();
						continue;
					}
					if (pass === 'blade') {
						const fill = g.createLinearGradient(
							blade.hinge.x - nx,
							blade.hinge.y - ny,
							blade.hinge.x + nx,
							blade.hinge.y + ny
						);
						fill.addColorStop(0, '#f0c173');
						fill.addColorStop(0.5, BRASS);
						fill.addColorStop(1, '#8a5a20');
						g.fillStyle = fill;
						g.fill();
						g.lineJoin = 'round';
						g.lineWidth = 2;
						g.strokeStyle = 'rgba(36, 26, 18, 0.7)';
						g.stroke();
						continue;
					}
					g.strokeStyle = 'rgba(255, 255, 255, 0.55)';
					g.lineWidth = 2;
					g.stroke();
				}
			}

			// 軸。
			g.beginPath();
			g.arc(center.x, center.y, 12, 0, Math.PI * 2);
			g.fillStyle = '#f0c173';
			g.fill();
			g.lineWidth = 3;
			g.strokeStyle = '#8a5a20';
			g.stroke();
			g.beginPath();
			g.arc(center.x - 2, center.y - 2, 4, 0, Math.PI * 2);
			g.fillStyle = 'rgba(255, 255, 255, 0.75)';
			g.fill();
			g.restore();
		}
	}

	/**
	 * チューリップ（#17）。羽根の角度は物理と同じ `tulipBlades()` から取る。
	 * 閉 = 口の上の屋根、開 = 左右へ退く。予告は縮むリングと光（2Hz、3Hz 以下）。
	 */
	/** チューリップの状態を示す小さな札（5m からでも読めるように状態を文字でも出す）。 */
	function drawTulipPill(
		g: CanvasRenderingContext2D,
		x: number,
		y: number,
		text: string,
		style: 'closed' | 'warning' | 'open',
		alpha = 1
	) {
		g.save();
		g.font = `700 28px ${FONT}`;
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		g.globalAlpha = alpha;
		const width = Math.max(g.measureText(text).width + 34, 84);
		const height = 46;
		const fill =
			style === 'open' ? 'rgba(255, 211, 92, 0.95)' : style === 'warning' ? 'rgba(38, 22, 8, 0.92)' : 'rgba(38, 22, 8, 0.88)';
		const stroke = style === 'closed' ? 'rgba(247, 241, 230, 0.7)' : HOT_GOLD;
		g.fillStyle = fill;
		roundRect(g, x - width / 2, y - height / 2, width, height, 12);
		g.fill();
		g.lineWidth = 3;
		g.strokeStyle = stroke;
		g.stroke();
		g.fillStyle = style === 'open' ? '#241a12' : style === 'warning' ? HOT_GOLD : LABEL;
		g.fillText(text, x, y + 1);
		g.restore();
	}

	/** 残り時間の弧（12 時から時計回り。`remaining` 0..1）。 */
	function drawCountdownRing(
		g: CanvasRenderingContext2D,
		center: { x: number; y: number },
		radius: number,
		remaining: number,
		color: string,
		width = 6
	) {
		const start = -Math.PI / 2;
		const end = start + Math.PI * 2 * Math.min(Math.max(remaining, 0), 1);
		g.save();
		g.beginPath();
		g.arc(center.x, center.y, radius, start, end);
		g.strokeStyle = color;
		g.lineWidth = width;
		g.lineCap = 'round';
		g.stroke();
		g.restore();
	}

	/**
	 * チューリップ（#17・#18）。羽根の角度は物理と同じ `tulipBlades()` から取る。
	 *
	 * 5m から見ても **閉（屋根）と開（口）が判別できる**ように、#18 で次を強めた:
	 * - 閉: 屋根を濃い緑の板として太い輪郭で描き、下に濃い影を落とす。口は屋根で隠れる。
	 * - 開: 口を大きな濃茶の円として見せ、金の縁と内側の光を付ける。残り時間の弧を出す。
	 * - 予告: 縮むリング（2Hz）に加えて、残り時間の弧と「まもなく開く」の札を出す。
	 * - どの状態でも口の上に「閉」「開 +3球」の札を出し、色だけで意味を伝えない。
	 */
	function drawTulip(g: CanvasRenderingContext2D, view2: TulipView) {
		if (!tulip) return;
		const { center, radius } = tulip;
		const pulse = pulse01(view2.elapsed, PULSE.tulipWarningHz);
		const openness = Math.min(Math.max(view2.openness, 0), 1);
		const bars = tulipBlades(center, radius, openness);

		// 1. 口（穴）。閉じている間は屋根の板が上に重なるので見えない。
		g.save();
		const mouth = g.createRadialGradient(
			center.x,
			center.y + radius * 0.2,
			radius * 0.15,
			center.x,
			center.y,
			radius
		);
		mouth.addColorStop(0, HOLE_DEEP);
		mouth.addColorStop(1, HOLE);
		g.beginPath();
		g.arc(center.x, center.y, radius, 0, Math.PI * 2);
		g.fillStyle = mouth;
		g.fill();
		// 開いているときは金の太い縁（開いていることが 5m から分かる）。
		g.lineWidth = openness > 0.5 ? 8 : 5;
		g.strokeStyle = openness > 0.5 ? HOT_GOLD : BRASS;
		g.stroke();

		if (openness > 0.02) {
			const glow = g.createRadialGradient(center.x, center.y, radius * 0.1, center.x, center.y, radius);
			glow.addColorStop(0, `rgba(255, 211, 92, ${0.5 * openness})`);
			glow.addColorStop(0.6, `rgba(255, 211, 92, ${0.18 * openness})`);
			glow.addColorStop(1, 'rgba(255, 211, 92, 0)');
			g.beginPath();
			g.arc(center.x, center.y, radius, 0, Math.PI * 2);
			g.fillStyle = glow;
			g.fill();
		}
		g.restore();

		// 2. 予告: 外から縮むリング（2Hz・3Hz 以下）と、残り 1 秒の弧。
		if (view2.phase === 'warning') {
			const t = Math.min(Math.max(view2.warningProgress, 0), 1);
			const ringRadius = radius * 2.1 - radius * 1.0 * t;
			g.save();
			g.beginPath();
			g.arc(center.x, center.y, ringRadius, 0, Math.PI * 2);
			g.strokeStyle = `rgba(255, 211, 92, ${0.45 + 0.45 * pulse})`;
			g.lineWidth = 6;
			g.shadowColor = HOT_GOLD;
			g.shadowBlur = 16 + 18 * pulse;
			g.stroke();
			g.shadowBlur = 0;
			g.restore();
			drawCountdownRing(g, center, radius + 16, 1 - t, HOT_GOLD, 9);
		}

		// 3. 開いている残り時間（2.5 秒）の弧。閉じる予告にもなる。
		if (view2.phase === 'open' && openness >= 1) {
			const ratio = Math.min(Math.max((view2.openRemaining ?? 0) / 2.5, 0), 1);
			drawCountdownRing(g, center, radius + 12, ratio, 'rgba(255, 211, 92, 0.95)', 8);
		}

		// 4. 閉じた屋根の「板」。羽根 2 枚だけだと 5m からは線にしか見えないので、
		//    口を覆う濃緑の円板として描く（開くと羽根の退避に合わせて消える）。
		//    座標と口径は変えない（閉 = 口が塞がっている、開 = 口が開いている、を形で示す）。
		if (openness < 0.5) {
			const lid = 1 - openness * 2;
			const pivot = bars.left.hinge;
			const lidRadius = radius + 8;
			g.save();
			g.globalAlpha = lid;
			// 影（板が口を覆っていることを立体で見せる）。
			g.beginPath();
			g.ellipse(center.x + 5, center.y + 12, lidRadius, lidRadius * 0.92, 0, 0, Math.PI * 2);
			g.fillStyle = 'rgba(24, 18, 10, 0.32)';
			g.fill();
			g.beginPath();
			g.arc(center.x, center.y, lidRadius, 0, Math.PI * 2);
			const lidFill = g.createLinearGradient(center.x, center.y - lidRadius, center.x, center.y + lidRadius);
			lidFill.addColorStop(0, '#d9e9b3');
			lidFill.addColorStop(0.45, TULIP);
			lidFill.addColorStop(1, '#31451d');
			g.fillStyle = lidFill;
			g.fill();
			g.lineWidth = 6;
			g.strokeStyle = 'rgba(24, 18, 10, 0.9)';
			g.stroke();
			// 真鍮の縁と、屋根の稜線（左右の羽根の合わせ目）。
			g.beginPath();
			g.arc(center.x, center.y, lidRadius - 3, 0, Math.PI * 2);
			g.lineWidth = 3;
			g.strokeStyle = 'rgba(194, 136, 56, 0.9)';
			g.stroke();
			g.beginPath();
			g.moveTo(center.x - lidRadius + 6, center.y - 2);
			g.lineTo(pivot.x, pivot.y - 3);
			g.lineTo(center.x + lidRadius - 6, center.y - 2);
			g.lineWidth = 5;
			g.lineJoin = 'round';
			g.strokeStyle = BRASS;
			g.stroke();
			g.restore();
		}

		// 5. 羽根 2 枚（見た目と物理で同じ角度）。
		for (const bar of [bars.left, bars.right]) {
			const angle = (bladeAngleDeg(bar) * Math.PI) / 180;
			const nx = Math.sin(angle) * (TULIP_BLADE.thickness / 2);
			const ny = -Math.cos(angle) * (TULIP_BLADE.thickness / 2);

			g.save();
			if (openness < 0.5) {
				g.beginPath();
				g.moveTo(bar.hinge.x + 8, bar.hinge.y + 14);
				g.lineTo(bar.tip.x + nx + 8, bar.tip.y + ny + 14);
				g.lineTo(bar.tip.x - nx + 8, bar.tip.y - ny + 14);
				g.closePath();
				g.fillStyle = 'rgba(20, 14, 10, 0.35)';
				g.fill();
			}
			g.beginPath();
			g.moveTo(bar.hinge.x, bar.hinge.y);
			g.lineTo(bar.tip.x + nx, bar.tip.y + ny);
			g.lineTo(bar.tip.x - nx, bar.tip.y - ny);
			g.closePath();
			const fill = g.createLinearGradient(
				bar.hinge.x - nx,
				bar.hinge.y - ny,
				bar.tip.x + nx,
				bar.tip.y + ny
			);
			fill.addColorStop(0, openness < 0.5 ? '#c8dd9c' : '#b7cf8a');
			fill.addColorStop(0.45, TULIP);
			fill.addColorStop(1, '#3d5527');
			g.fillStyle = fill;
			g.fill();
			g.lineWidth = openness < 0.5 ? 5 : 3;
			g.lineJoin = 'round';
			g.strokeStyle = 'rgba(24, 18, 10, 0.85)';
			g.stroke();
			g.beginPath();
			g.moveTo(bar.hinge.x + nx * 0.4, bar.hinge.y + ny * 0.4);
			g.lineTo(bar.tip.x + nx * 0.72, bar.tip.y + ny * 0.72);
			g.strokeStyle = 'rgba(255, 255, 255, 0.65)';
			g.lineWidth = 3;
			g.stroke();
			g.restore();
		}

		// 6. 回転軸。
		g.save();
		g.beginPath();
		g.arc(bars.left.hinge.x, bars.left.hinge.y, 6, 0, Math.PI * 2);
		g.fillStyle = BRASS;
		g.fill();
		g.strokeStyle = 'rgba(20, 14, 10, 0.7)';
		g.lineWidth = 2;
		g.stroke();
		g.restore();

		// 7. 払い出し（羽根の上に出す。開閉で隠れない）。
		g.save();
		g.font = `700 34px ${FONT}`;
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		g.lineWidth = 6;
		g.strokeStyle = 'rgba(20, 13, 8, 0.9)';
		g.fillStyle = LABEL;
		g.strokeText(`+${TULIP_PAYOUT}`, center.x, center.y + 1);
		g.fillText(`+${TULIP_PAYOUT}`, center.x, center.y + 1);
		g.restore();

		// 8. 状態の札（色だけに頼らない）。
		const pillY = center.y - radius - 40;
		if (view2.phase === 'open' && openness >= 0.5) {
			drawTulipPill(g, center.x, pillY, '開 +3球', 'open');
		} else if (view2.phase === 'warning') {
			drawTulipPill(g, center.x, pillY, 'まもなく開く', 'warning', 0.7 + 0.3 * pulse);
		} else {
			drawTulipPill(g, center.x, pillY, '閉', 'closed');
		}
	}

	/** 大当たりの「+3球」（点は出さない）。 */
	function drawTulipBanner(g: CanvasRenderingContext2D) {
		if (!tulip) return;
		const win = view.captures.find(
			(capture) => capture.pocketId === tulipId && capture.payout >= 3
		);
		if (!win) return;
		const t = Math.min(win.age / TULIP_BANNER_SECONDS, 1);
		if (t >= 1) return;
		const at = designPoint(win.at);
		const rise = 34 * t;
		const alpha = t < 0.7 ? 1 : (1 - t) / 0.3;

		g.save();
		g.globalAlpha = alpha;
		g.font = `700 46px ${FONT}`;
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		g.lineWidth = 8;
		g.strokeStyle = 'rgba(20, 13, 8, 0.85)';
		g.fillStyle = HOT_GOLD;
		// 状態の札（口の上 40px）と重ならない高さに出す。
		g.strokeText('+3球', at.x, at.y - 190 - rise);
		g.fillText('+3球', at.x, at.y - 190 - rise);
		g.restore();
	}

	/** 紙吹雪（大当たりのときだけ 100 個・2 秒）。 */
	function drawConfetti(g: CanvasRenderingContext2D, state: ConfettiState) {
		if (!confettiActive(state)) return;
		g.save();
		g.globalAlpha = confettiAlpha(state);
		for (const particle of state.particles) {
			g.save();
			g.translate(particle.x, particle.y);
			g.rotate(particle.angle);
			g.fillStyle = CONFETTI_COLORS[particle.color % CONFETTI_COLORS.length];
			g.fillRect(-particle.size / 2, -particle.size / 6, particle.size, particle.size / 3);
			g.restore();
		}
		g.restore();
	}

	/** 放出の閃光（プレイヤーの色）。 */
	function drawFlashes(g: CanvasRenderingContext2D) {
		for (const flash of view.flashes) {
			const t = Math.min(flash.age / FLASH_SECONDS, 1);
			const at = designPoint(flash);
			const radius = BALL_RADIUS * (1.2 + 1.1 * t);
			const gradient = g.createRadialGradient(at.x, at.y, 0, at.x, at.y, radius);
			gradient.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
			gradient.addColorStop(0.35, playerColor(flash.owner).hex);
			gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
			g.save();
			g.globalAlpha = 1 - t;
			g.beginPath();
			g.arc(at.x, at.y, radius, 0, Math.PI * 2);
			g.fillStyle = gradient;
			g.fill();
			g.restore();
		}
	}

	return {
		resize,
		setDebug: (next: DebugModel | null) => {
			debug = next;
			paintStatic();
		},
		sync: (next: BoardView) => {
			view = next;

			// 大当たり（チューリップ +3 球）で紙吹雪をまく（#17）。同じ捕捉で 2 度まかない。
			for (const capture of next.captures) {
				if (capture.pocketId !== tulipId || capture.payout < 3) continue;
				if (capture.ballId === burstCaptureId) continue;
				burstCaptureId = capture.ballId;
				confetti = burstConfetti(confetti, designPoint(capture.at), (burstSeed += 1));
			}
		},
		render: () => {
			const scale = (viewport.width / DESIGN_WIDTH) * pixelRatio;
			const now = performance.now();
			const dt = lastFrameAt === 0 ? 1 / 60 : Math.min((now - lastFrameAt) / 1000, 0.1);
			lastFrameAt = now;
			confetti = tickConfetti(confetti, dt);

			context.setTransform(1, 0, 0, 1, 0, 0);
			context.clearRect(0, 0, canvas.width, canvas.height);
			context.drawImage(layer, 0, 0);
			context.setTransform(scale, 0, 0, scale, 0, 0);

			drawChute(context);
			drawWindmills(context, view.windmills ?? []);
			drawTulip(context, view.tulip);

			for (const ball of view.balls) {
				if (ball.phase !== 'lift') continue;
				drawBall(context, ball);
			}
			for (const ball of view.balls) {
				if (ball.phase === 'lift') continue;
				drawBall(context, ball);
			}

			drawCaptures(context);
			drawTulipBanner(context);
			drawFlashes(context);
			drawConfetti(context, confetti);
			drawHotPocket(context, view.hot);
		},
		destroy: () => {
			view = {
				balls: [],
				flashes: [],
				captures: [],
				hot: { pocketId: HOT_POCKET_ORDER[0], remaining: 0 },
				tulip: { phase: 'closed', openness: 0, warningProgress: 0, open: false, hold: 0, elapsed: 0, openRemaining: 0 },
				windmills: [],
				chute: [],
				turnStart: { x: 0, y: 0 }
			};
			confetti = createConfetti();
			burstCaptureId = null;
			layer.width = 0;
			layer.height = 0;
		}
	};
}
