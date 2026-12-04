/**
 * フル掃引（500 投）。通常の `bun test` には入れない重い確認。
 *
 *   bun run test:sweep            # 500 投
 *   bun run test:sweep 1000 7     # 1000 投 / シード 7
 */
import { BOARD } from '../src/lib/board/data';
import { validateBoard, formatIssue } from '../src/lib/board/validate';
import { formatSweepReport, runSweep } from '../src/lib/screen/physics/sweep';

const throws = Number(process.argv[2] ?? 500);
const seed = Number(process.argv[3] ?? 20260101);

const validation = validateBoard(BOARD);
if (!validation.ok) {
	console.error('盤面の静的検証が失敗した');
	for (const issue of validation.issues) console.error('  ' + formatIssue(issue));
	process.exit(1);
}
console.log(`静的検証: OK（${BOARD.elements.length} 要素）`);

const startedAt = performance.now();
const report = await runSweep(BOARD, { throws, seed, keepThrows: false });
const elapsed = ((performance.now() - startedAt) / 1000).toFixed(1);

console.log(formatSweepReport(report));
console.log(`所要 ${elapsed}s`);
if (!report.ok) {
	console.error('掃引が受け入れ条件を満たさない');
	process.exit(1);
}
