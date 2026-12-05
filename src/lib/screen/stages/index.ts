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
import { CENTER_DELTA } from './center-delta';
import { CROSS_BANK } from './cross-bank';
import { DIAMOND_FOREST } from './diamond-forest';
import { DOUBLE_FUNNEL_STAR } from './double-funnel-star';
import { FUNNEL_BOUNCE } from './funnel-bounce';
import { FUNNEL_NAILS } from './funnel-nails';
import { TRAMPOLINE_RETURN } from './trampoline-return';
import { TRIPLE_TRIANGLE } from './triple-triangle';
import { WAVE_PINS } from './wave-pins';
import type { StageDefinition } from './types';

export const STAGES: readonly StageDefinition[] = [
	FUNNEL_NAILS,
	DIAMOND_FOREST,
	WAVE_PINS,
	DOUBLE_FUNNEL_STAR,
	CASCADE_FOREST,
	TRAMPOLINE_RETURN,
	TRIPLE_TRIANGLE,
	CROSS_BANK,
	FUNNEL_BOUNCE,
	CENTER_DELTA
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
