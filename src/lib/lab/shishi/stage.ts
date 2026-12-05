import { archLayout } from '../../screen/stage/arch';
import {
	defineStage,
	lanePockets,
	pocketRow,
	shishiOdoshi
} from '../../screen/stages/parts';
import type { StageDefinition } from '../../screen/stages/types';

/**
 * 鹿威しの見本盤（`/lab/shishi` と物理テストで使う）。
 *
 * 中央の T 字が玉を左右へ交互に振り分ける。玉は上から落として確かめる。
 * 本番の `/screen` は `stages/shishi-odoshi.ts` でこの配置を再利用する。
 */
const BOARD = {
	innerHalfX: 1.6,
	backZ: -2.5,
	frontZ: 2.0,
	wallThickness: 0.16,
	wallHeight: 0.34,
	slopeDeg: 16,
	launch: { x: 1.52, z: -2.28 },
	launchSpeed: { min: 2.6, max: 6.6 }
} as const;

const POCKETS = lanePockets(BOARD, archLayout(BOARD));

/** 鹿威しの位置（この盤の真ん中）。 */
export const SHISHI_DEMO_PIVOT = { x: 0, z: 0.4 };
/**
 * 玉を落とす位置（鹿威しの少し横、盤の奥）。
 *
 * 羽根の V 字のちょうど真上に落とすと、玉が V の底で釣り合って止まる
 * ことがある。実際の盤でも玉は羽根の中心へ真っ直ぐ落ちてくるわけではない
 * ので、見本は少し横から落とす。
 */
export const SHISHI_DEMO_DROP = { x: 0.08, z: -0.6 };

const { shishi, nails } = shishiOdoshi({
	id: 'shishi',
	x: SHISHI_DEMO_PIVOT.x,
	z: SHISHI_DEMO_PIVOT.z,
	tint: '#f08fab'
});

export const SHISHI_DEMO_STAGE: StageDefinition = defineStage({
	id: 'lab-shishi',
	name: '鹿威しの見本盤',
	tagline: 'T 字の羽根が玉を左右に交互へ振り分ける。',
	rules: { initialBalls: 12, likesPerHole: 1 },
	board: { ...BOARD, pocketSpan: POCKETS },
	holes: [
		{ id: 'left', x: -0.95, z: 1.4, radius: 0.13 },
		{ id: 'right', x: 0.95, z: 1.4, radius: 0.13 }
	],
	pockets: pocketRow(1.6, [0, 1, 0, 0, 0, 1, 0]),
	nails,
	bumpers: [],
	guides: [],
	shishi: [shishi]
});
