import { expect, test } from 'bun:test';
import { STAGES } from './index';
import { StagePhysics } from '../stage/physics';
import type { StageDefinition } from './types';

test('every exported stage definition is registered exactly once', async () => {
	const files = [...new Bun.Glob('*.ts').scanSync({ cwd: import.meta.dir })]
		.filter(file => !file.endsWith('.test.ts') && file !== 'index.ts');
	const definitions = (await Promise.all(files.map(file => import(`./${file}`))))
		.flatMap(module => Object.values(module))
		.filter((value): value is StageDefinition => !!value && typeof value === 'object'
			&& 'holes' in value && 'pockets' in value && 'board' in value && 'id' in value);
	expect(new Set(STAGES.map(stage => stage.id)).size).toBe(STAGES.length);
	expect(definitions.map(stage => stage.id).sort()).toEqual(STAGES.map(stage => stage.id).sort());
});

for (const stage of STAGES.filter(stage => stage.shishi?.length || stage.hangingRings?.length || stage.spinners?.length)) {
	test(`${stage.id}: the mechanism board preserves its goals and resets its progress`, async () => {
		const captured = new Set<number>();
		const physics = await StagePhysics.create({ stage, onCapture: (_ball, hole) => captured.add(hole) });
		try {
			if (stage.id === 'nails-only') {
				expect(stage.holes).toHaveLength(0); // Original pocket-only board.
				physics.launch(1);
			} else expect(stage.holes.length).toBeGreaterThan(0);
			for (const hole of stage.holes) physics.addBall(hole.x, hole.z, 0, 0.4);
			for (let i = 0; i < 600 && captured.size < stage.holes.length; i++) physics.step(1 / 60);
			expect(captured.size).toBe(stage.holes.length);
			physics.reset();
			expect(physics.ballCount()).toBe(0);
			expect(physics.stuckHoles().every(hole => hole === null)).toBe(true);
		} finally {
			physics.dispose();
		}
	});
}
