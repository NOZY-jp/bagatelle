/**
 * ステージの登録リスト。
 *
 * 新しいステージを足す手順はこれだけ:
 *
 * 1. `src/lib/screen/stages/<id>.ts` に `defineStage({...})` を 1 つ書く。
 *    parts.ts のビルダー（`staggerGrid` / `diagonalRow` / `pocketRow` …）で
 *    釘・輪ゴム・穴・ポケットを組み合わせる。
 * 2. このファイルで import して `STAGES` に並べる。
 *
 * `/screen` の切り替え UI と物理・描画は `STAGES` だけを読む。
 */
import { CASCADE_FOREST } from './cascade-forest';
import { DIAMOND_FOREST } from './diamond-forest';
import { DOUBLE_FUNNEL_STAR } from './double-funnel-star';
import { FUNNEL_NAILS } from './funnel-nails';
import { WAVE_PINS } from './wave-pins';
import { PENDULUM_BOUNCE } from './pendulum-bounce';
import { STAGGERED_HOLES } from './staggered-holes';
import { HANGING_RING_CASCADE } from './hanging-rings';
import { TWIN_WINDMILLS } from './twin-windmills';
import { TERRACE_PLANKS } from './terrace-planks';
import { THREE_CHANNELS } from './three-channels';
import { NAIL_RINGS } from './nail-rings';
import { PLANK_VANES } from './plank-vanes';
import type { StageDefinition } from './types';

export const STAGES: readonly StageDefinition[] = [
	FUNNEL_NAILS,
	DIAMOND_FOREST,
	WAVE_PINS,
	DOUBLE_FUNNEL_STAR,
	CASCADE_FOREST,
	STAGGERED_HOLES,
	PENDULUM_BOUNCE,
	HANGING_RING_CASCADE,
	TWIN_WINDMILLS,
	TERRACE_PLANKS,
	THREE_CHANNELS,
	NAIL_RINGS,
	PLANK_VANES
];

export const DEFAULT_STAGE_ID = FUNNEL_NAILS.id;

export function stageById(id: string): StageDefinition | undefined {
	return STAGES.find((stage) => stage.id === id);
}

/** 表示順で次のステージ（端は循環する）。 */
export function nextStage(id: string): StageDefinition {
	const index = STAGES.findIndex((stage) => stage.id === id);
	return STAGES[(index + 1 + STAGES.length) % STAGES.length];
}
