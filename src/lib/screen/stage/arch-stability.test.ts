import { expect, test } from 'bun:test';
import { StagePhysics } from './physics';
import { STAGES } from '../stages';

for (const stage of STAGES) test(`${stage.id}: full pull crosses the apex without velocity chatter or impact flooding`, async () => {
 const topZ = stage.board.backZ + 0.95;
 let woodStarts = 0;
 const physics = await StagePhysics.create({ stage, onImpact: hit => {
  if (hit.surface === 'wood' && hit.z < topZ) woodStarts++;
 } });
 try {
  const ball = physics.launch(1);
  const body = physics['entries'].find(entry => entry.id === ball.id)!.body;
  let previous = body.linvel(), samples = 0, maxJump = 0;
  for (let i = 0; i < 180; i++) {
   physics.step(1 / 60);
   const b = physics.ballById(ball.id);
   if (!b) break;
   const velocity = body.linvel();
   if (b.z < topZ) {
    samples++;
    maxJump = Math.max(maxJump, Math.hypot(velocity.x - previous.x, velocity.z - previous.z));
    expect(Math.abs(velocity.y)).toBeLessThan(0.08);
   }
   previous = velocity;
  }
  expect(samples).toBeGreaterThan(15);
  expect(maxJump).toBeLessThan(0.35);
  expect(woodStarts).toBeLessThanOrEqual(4);
 } finally { physics.dispose(); }
});
