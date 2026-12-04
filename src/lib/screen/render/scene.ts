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
import { BOARD } from '../../board/data';
import type { DebugModel } from '../../board/debug';
import { toRenderModel, type RenderPrimitive } from '../../board/renderModel';
import type { Board } from '../../board/types';
import { DESIGN_HEIGHT, DESIGN_WIDTH } from '../config';
import type { BallState } from '../physics/world';

export type Viewport = { width: number; height: number };

export type BoardScene = {
	resize(viewport: Viewport): void;
	/** 開発時だけ。null で消す。 */
	setDebug(model: DebugModel | null): void;
	sync(balls: BallState[]): void;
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

const BALL_COLORS = ['#d1453f', '#e0a13a', '#4c9a63', '#3f7fd0', '#8a5fc9', '#cf6a9b'];

const BALL_RADIUS = BOARD.dimensions.ballRadius;
const FONT = '"Yu Gothic UI", "Hiragino Sans", "Noto Sans JP", system-ui, sans-serif';

/** 玉のスプライト（ガラス玉。色付きの芯・白いハイライト・下右の影）。 */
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

		const gradient = ctx.createRadialGradient(
			center - BALL_RADIUS * 0.35,
			center - BALL_RADIUS * 0.4,
			BALL_RADIUS * 0.1,
			center,
			center,
			BALL_RADIUS
		);
		gradient.addColorStop(0, '#ffffff');
		gradient.addColorStop(0.35, color);
		gradient.addColorStop(1, '#1d2530');
		ctx.beginPath();
		ctx.arc(center, center, BALL_RADIUS, 0, Math.PI * 2);
		ctx.fillStyle = gradient;
		ctx.fill();
		ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
		ctx.lineWidth = 1.5;
		ctx.stroke();

		// ハイライト
		ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
		ctx.beginPath();
		ctx.ellipse(
			center - BALL_RADIUS * 0.38,
			center - BALL_RADIUS * 0.42,
			BALL_RADIUS * 0.24,
			BALL_RADIUS * 0.16,
			-0.6,
			0,
			Math.PI * 2
		);
		ctx.fill();
		return sprite;
	});
}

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
	let balls: BallState[] = [];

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
			// 閉じた屋根の筋（#17 で開閉する）。
			g.save();
			g.beginPath();
			g.arc(center.x, center.y, radius * 0.72, 0, Math.PI * 2);
			g.clip();
			g.strokeStyle = 'rgba(127, 159, 82, 0.5)';
			g.lineWidth = 3;
			for (let i = -2; i <= 2; i++) {
				g.beginPath();
				g.moveTo(center.x - radius, center.y + i * radius * 0.3);
				g.lineTo(center.x + radius, center.y + i * radius * 0.3);
				g.stroke();
			}
			g.restore();
		}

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
			if (primitive.style === 'tray') {
				// V 字の受け皿。谷と底の間を薄い木色で塗って、溝として見せる。
				const floor = board.dimensions.height - board.dimensions.commentaryHeight;
				const first = primitive.points[0];
				const last = primitive.points[primitive.points.length - 1];
				g.beginPath();
				g.moveTo(first.x, floor);
				for (const point of primitive.points) g.lineTo(point.x, point.y);
				g.lineTo(last.x, floor);
				g.closePath();
				g.fillStyle = 'rgba(139, 90, 43, 0.16)';
				g.fill();
				g.lineWidth = primitive.thickness;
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

	return {
		resize,
		setDebug: (next: DebugModel | null) => {
			debug = next;
			paintStatic();
		},
		sync: (next: BallState[]) => {
			balls = next;
		},
		render: () => {
			const scale = (viewport.width / DESIGN_WIDTH) * pixelRatio;
			context.setTransform(1, 0, 0, 1, 0, 0);
			context.clearRect(0, 0, canvas.width, canvas.height);
			context.drawImage(layer, 0, 0);
			context.setTransform(scale, 0, 0, scale, 0, 0);

			for (const ball of balls) {
				const sprite = ballSprites[ball.id % ballSprites.length];
				// ワールド座標 → 設計座標
				const x = ball.x + DESIGN_WIDTH / 2;
				const y = DESIGN_HEIGHT / 2 - ball.y;
				context.drawImage(sprite, x - spriteSize / 2, y - spriteSize / 2, spriteSize, spriteSize);
			}
		},
		destroy: () => {
			balls = [];
			layer.width = 0;
			layer.height = 0;
		}
	};
}
