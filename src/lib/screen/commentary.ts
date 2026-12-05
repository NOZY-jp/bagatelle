/**
 * 実況の文面（§3.3・§7.2・§6.2）。純関数だけ。
 *
 * 「誰が・どこに・何球」を短く出す。点は出さない。
 * プレイヤーの表記は「1 あお #12」（色の番号・色名・番号。§6.2）。表記は `playerLabel` の 1 か所。
 */
import { identityLabel } from '../board/identity';
import { BOARD, findElement } from '../board/data';
import { payoutText } from '../board/payout';
import type { CaptureEvent } from './physics/world';

/** 実況の先頭に置く時刻（HH:MM:SS）。 */
export function clockLabel(at = new Date()): string {
	const pad = (value: number) => String(value).padStart(2, '0');
	return `${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`;
}

/**
 * プレイヤーの呼び名（§6.2）。「1 あお #12」。
 * 色だけで意味を伝えないよう、色名と番号を必ず併記する。ここを直せば実況のすべてに反映される。
 */
export function playerLabel(owner: number, number: number): string {
	return identityLabel({ color: owner, number });
}

/** 穴の呼び名。盤面定義の pocketRole から決める（ID を直書きしない）。 */
export function pocketName(pocketId: string): string {
	switch (findElement(BOARD, pocketId)?.pocketRole) {
		case 'bottom':
			return '底穴';
		case 'mid':
			return '中穴';
		case 'bonus':
			return '増玉穴';
		case 'tulip':
			return 'チューリップ';
		default:
			return pocketId;
	}
}

/**
 * 捕捉 1 件の実況。
 * 例: 「12:00:01 1 あお #12 中穴 +1球」「12:00:03 1 あお #12 当たり! +2球」
 *     「12:00:05 1 あお #12 底穴 0球」
 */
export function formatCaptureLine(event: CaptureEvent, at = new Date()): string {
	const head = `${clockLabel(at)} ${playerLabel(event.owner, event.number)}`;
	if (event.hot) return `${head} 当たり! ${payoutText(event.payout)}球`;
	return `${head} ${pocketName(event.pocketId)} ${payoutText(event.payout)}球`;
}
