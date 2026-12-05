/**
 * /screen と同じ Rapier 物理で、空のステージへの 1 球ずつの入球率を測る。
 * bun run scripts/sweep-stage.ts staggered-holes 1000
 * 発射の強さを 0〜1 で等間隔にし、毎投リセットする（照準は正面）。
 * --filled を付けると全穴を埋めた状態で、後続の玉の詰まりを調べる。
 */
import { StagePhysics } from '../src/lib/screen/stage/physics';
import { stageById } from '../src/lib/screen/stages';

const stage = stageById(process.argv[2] ?? 'staggered-holes');
const throws = Number(process.argv[3] ?? 1000);
const filled = process.argv.includes('--filled');
if (!stage || !Number.isInteger(throws) || throws < 1) {
	console.error('Usage: bun run scripts/sweep-stage.ts <stage-id> <positive throws>');
	process.exit(1);
}

const holes = stage.holes.map(() => 0);
const pockets = stage.pockets.map(() => 0);
let captured = false;
let pocketed = false;
let unresolved = 0;
let unresolvedOnBoard = 0;
let recovered = 0;
let prefilling = false;
const stalled: Array<{ power: number; balls: ReturnType<StagePhysics['balls']> }> = [];
const physics = await StagePhysics.create({
	stage,
	onCapture: (_ball, hole) => {
		if (prefilling) return;
		holes[hole]++;
		captured = true;
	},
	onPocket: (_ball, pocket) => {
		pockets[pocket]++;
		pocketed = true;
	}
});

try {
	for (let shot = 0; shot < throws; shot++) {
		physics.reset();
		if (filled) {
			prefilling = true;
			for (const hole of stage.holes) physics.addBall(hole.x, hole.z - 0.02, 0, 0.3);
			for (let frame = 0; frame < 240 && physics.stuckHoles().some((id) => id === null); frame++) {
				physics.step(1 / 60);
			}
			if (physics.stuckHoles().some((id) => id === null)) {
				throw new Error('全穴を埋める準備が完了しませんでした');
			}
			prefilling = false;
		}
		captured = false;
		pocketed = false;
		physics.launch((shot + 0.5) / throws);
		for (let frame = 0; frame < 60 * 30; frame++) {
			physics.step(1 / 60);
			physics.prune();
			if (captured || pocketed || physics.liveCount() === 0) break;
		}
		if (!captured && !pocketed) {
			if (physics.liveCount() > 0) {
				unresolved++;
				const balls = physics.balls().filter((ball) => !ball.stuck);
				if (balls.some((ball) => ball.z < stage.board.frontZ - 0.12)) unresolvedOnBoard++;
				stalled.push({ power: (shot + 0.5) / throws, balls });
			}
			else recovered++;
		}
	}
} finally {
	physics.dispose();
}

const captures = holes.reduce((sum, count) => sum + count, 0);
console.log(JSON.stringify({
	stage: stage.id,
	throws,
	filled,
	nails: stage.nails.length,
	captures,
	captureRate: captures / throws,
	holes: Object.fromEntries(stage.holes.map((hole, i) => [hole.id, holes[i]])),
	pockets,
	recovered,
	unresolved,
	unresolvedOnBoard,
	stalled: stalled.slice(0, 3)
}, null, 2));
if (unresolved > 0) process.exitCode = 1;
