import { expect, test } from 'bun:test';
import { StagePhysics } from './physics';
import { STAGES } from '../stages';

for (const stage of STAGES) test(`${stage.id}: full-power rendering advances on every 120 Hz frame`, async () => {
 const physics = await StagePhysics.create({ stage });
 try {
  const ball = physics.launch(1);
  const rendered: number[] = [];
  const physical: number[] = [];
  for (let i = 0; i < 24; i++) {
   physics.step(1 / 120);
   rendered.push(physics.renderBalls().find(b => b.id === ball.id)!.z);
   physical.push(physics.ballById(ball.id)!.z);
  }
  expect(physical.slice(3).some((z, i) => z === physical[i + 2])).toBe(true);
  for (let i = 3; i < rendered.length; i++) expect(rendered[i]).toBeLessThan(rendered[i - 1]);
 } finally { physics.dispose(); }
});

test('render interpolation leaves authoritative physics untouched and stays between solved positions', async () => {
 const physics = await StagePhysics.create({ stage: STAGES[0] });
 try {
  const start = physics.launch(1);
  physics.step(1 / 60);
  const solved = physics.ballById(start.id)!;
  expect(physics.renderBalls()[0].z).toBeCloseTo(start.z, 6);
  physics.step(1 / 120);
  expect(physics.renderBalls()[0].z).toBeCloseTo((start.z + solved.z) / 2, 6);
  expect(physics.ballById(start.id)).toEqual(solved);
 } finally { physics.dispose(); }
});
