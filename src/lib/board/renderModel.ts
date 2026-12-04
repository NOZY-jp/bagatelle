/**
 * 盤面データから描画用のプリミティブを作る。
 *
 * 描画（Three.js）はこの戻り値だけを見る。物理（headless.ts）も同じ BOARD を読むので、
 * 盤面の定義は 1 か所（data.ts）だけになる。座標は設計座標のまま返す。
 */
import { polylineSegments } from './geometry';
import type { Board, BoardElement, Vec2 } from './types';

export type RenderStyle =
	| 'wall'
	| 'lane'
	| 'peg'
	| 'pocket'
	| 'bonus'
	| 'tulip'
	| 'windmill'
	| 'tray'
	/** 受け皿の仕切りのような、面で塞ぐバリア。 */
	| 'barrier';

export type RenderCircle = {
	type: 'circle';
	id: string;
	center: Vec2;
	radius: number;
	style: RenderStyle;
	label?: string;
	payout?: number;
};

export type RenderPolyline = {
	type: 'polyline';
	id: string;
	points: Vec2[];
	thickness: number;
	closed: boolean;
	style: RenderStyle;
	label?: string;
};

export type RenderPrimitive = RenderCircle | RenderPolyline;

export type RenderModel = {
	width: number;
	height: number;
	primitives: RenderPrimitive[];
};

function styleOf(element: BoardElement): RenderStyle {
	switch (element.kind) {
		case 'peg':
			return 'peg';
		case 'wall':
			return element.shape.type === 'polygon' ? 'barrier' : 'lane';
		case 'windmill':
			return 'windmill';
		case 'tulip':
			return 'tulip';
		case 'tray':
			return 'tray';
		case 'pocket':
			return element.pocketRole === 'bonus' ? 'bonus' : 'pocket';
	}
}

function primitiveOf(element: BoardElement): RenderPrimitive | null {
	const style = styleOf(element);
	const shape = element.shape;

	if (shape.type === 'circle') {
		const radius = element.motion.type === 'rotate' ? element.motion.sweepRadius : shape.radius;
		return {
			type: 'circle',
			id: element.id,
			center: { ...shape.center },
			radius,
			style,
			label: element.label,
			payout: element.payout
		};
	}

	if (shape.type === 'segment') {
		return {
			type: 'polyline',
			id: element.id,
			points: [{ ...shape.from }, { ...shape.to }],
			thickness: shape.thickness,
			closed: false,
			style,
			label: element.label
		};
	}

	if (shape.type === 'polyline') {
		return {
			type: 'polyline',
			id: element.id,
			points: shape.points.map((point) => ({ ...point })),
			thickness: shape.thickness,
			closed: false,
			style,
			label: element.label
		};
	}

	if (shape.type === 'polygon') {
		return {
			type: 'polyline',
			id: element.id,
			points: shape.points.map((point) => ({ ...point })),
			thickness: 0,
			closed: true,
			style,
			label: element.label
		};
	}

	return null;
}

/** 盤面データ → 描画プリミティブ。要素の順序はデータの順序を保つ。 */
export function toRenderModel(board: Board): RenderModel {
	const primitives: RenderPrimitive[] = [
		{
			type: 'polyline',
			id: 'bounds',
			points: board.bounds.map((point) => ({ ...point })),
			thickness: board.dimensions.wallThickness,
			closed: true,
			style: 'wall',
			label: '外周'
		}
	];

	for (const element of board.elements) {
		const primitive = primitiveOf(element);
		if (primitive) primitives.push(primitive);
	}

	return { width: board.dimensions.width, height: board.dimensions.height, primitives };
}

/** 外周の折れ線（描画で壁を組み立てるときに使う）。 */
export function boundsSegments(board: Board): [Vec2, Vec2][] {
	return polylineSegments(board.bounds, true);
}
