/**
 * 払い出し（玉数）の計算。純関数だけ。
 *
 * 設計書 §3.2。点は使わない。玉だけが報酬。
 * 穴の基本の払い出しは盤面定義（data.ts の payout）が持ち、当たり穴のときだけ +2 を上書きする。
 *
 * #15 では画面が捕捉イベントをサーバーへ送り、サーバーが Cookie の玉数に足す。
 * この関数がその計算の正本になる（画面は今のところローカルの累計を持つだけ）。
 */
import type { PocketRole } from './types';

/** 当たり穴の払い出し。中穴の基本 +1 ではなく、この値になる。 */
export const HOT_PAYOUT = 2;

/** 当たり穴が 1 つの穴に留まる秒数（§3.3）。 */
export const HOT_SECONDS = 6;

/** 払い出しの対象。穴の定義（PocketTarget）の一部で足りる。 */
export type PayoutPocket = { id: string; payout: number; role?: PocketRole };

/**
 * 1 球あたりの払い出し。当たり穴なら `HOT_PAYOUT`、それ以外は穴の定義の値。
 */
export function payoutFor(pocket: PayoutPocket, hotPocketId: string | null): number {
	return hotPocketId !== null && pocket.id === hotPocketId ? HOT_PAYOUT : pocket.payout;
}

/** 穴の近くに出す払い出しの表記。0 は「0」、それ以外は「+N」。 */
export function payoutText(payout: number): string {
	return payout > 0 ? `+${payout}` : '0';
}

/** 実況用の「+1球」「0球」。 */
export function payoutSpeech(payout: number): string {
	return `${payout}球`;
}

export type PayoutLedger = {
	total: number;
	byPocket: Record<string, number>;
};

/** 空の累計。 */
export function createPayoutLedger(): PayoutLedger {
	return { total: 0, byPocket: {} };
}

/** 払い出しを足した新しい累計を返す（元は変えない）。 */
export function addPayout(ledger: PayoutLedger, pocketId: string, payout: number): PayoutLedger {
	return {
		total: ledger.total + payout,
		byPocket: { ...ledger.byPocket, [pocketId]: (ledger.byPocket[pocketId] ?? 0) + payout }
	};
}
