import { expect, test } from 'bun:test';
import { StagePhysics } from './physics';
import { STAGES } from '../stages';
import { MARBLE_VARIANT_COUNT } from '../marble-variants';

test('explicit participant skins survive launch, while standalone balls still cycle', async () => {
 const physics = await StagePhysics.create({ stage: STAGES[0] });
 try {
  for (let skin = 0; skin < MARBLE_VARIANT_COUNT; skin++) {
   const ball = physics.launch(0.5, 0, skin);
   expect(ball.skin).toBe(skin);
   physics.step(1 / 240);
   expect(physics.ballById(ball.id)?.skin).toBe(skin);
  }
  expect(physics.addBall(0, 1).skin).toBe(0);
  expect(physics.addBall(0, 1).skin).toBe(1);
 } finally { physics.dispose(); }
});
