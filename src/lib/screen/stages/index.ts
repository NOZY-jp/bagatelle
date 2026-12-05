/**
 * ステージの登録リスト。
 *
 * 新しいステージを足す手順はこれだけ:
 *
 * 1. `src/lib/screen/stages/<id>.ts` に `defineStage({...})` を 1 つ書く。
 *    parts.ts のビルダー（`staggerGrid` / `bumper2` / `bumper3` / `pocketRow` …）で
 *    釘・輪ゴム・穴・ポケットを組み合わせる。
 * 2. このファイルで import して `STAGES` に並べる。
 *
 * `/screen` の切り替え UI と物理・描画は `STAGES` だけを読む。
 */
import { FIRST_BOARD } from './first-board';
import { FUNNEL_NAILS } from './funnel-nails';
import { GATE_CORRIDOR } from './gate-corridor';
import { RUBBER_BOARD } from './rubber-board';
import type { StageDefinition } from './types';

export const STAGES: readonly StageDefinition[] = [FIRST_BOARD, RUBBER_BOARD, FUNNEL_NAILS, GATE_CORRIDOR];

export const DEFAULT_STAGE_ID = FIRST_BOARD.id;

export function stageById(id: string): StageDefinition | undefined {
	return STAGES.find((stage) => stage.id === id);
}

/** 表示順で次のステージ（端は循環する）。 */
export function nextStage(id: string): StageDefinition {
	const index = STAGES.findIndex((stage) => stage.id === id);
	return STAGES[(index + 1 + STAGES.length) % STAGES.length];
}
