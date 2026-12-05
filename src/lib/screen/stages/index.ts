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
import { STAGGERED_HOLES } from './staggered-holes';
import { SHISHI_ODOSHI } from './shishi-odoshi';
import { HANGING_RING_SINGLE, HANGING_RING_TRIO, HANGING_RING_CASCADE } from './hanging-rings';
import { NAILS_ONLY } from './nails-only';
import { TWIN_WINDMILLS } from './twin-windmills';
import type { StageDefinition } from './types';

export const STAGES: readonly StageDefinition[] = [
	FUNNEL_NAILS,
	DIAMOND_FOREST,
	WAVE_PINS,
	DOUBLE_FUNNEL_STAR,
	CASCADE_FOREST,
	STAGGERED_HOLES,
	SHISHI_ODOSHI,
	HANGING_RING_SINGLE,
	HANGING_RING_TRIO,
	HANGING_RING_CASCADE,
	NAILS_ONLY,
	TWIN_WINDMILLS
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
