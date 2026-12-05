import { expect, test } from 'bun:test';
import { StagePhysics } from './physics';
import { archClearance } from './arch';
import { STAGES } from '../stages';
import { BOARD_THICKNESS, BALL_RADIUS } from '../stages/types';

for (const stage of STAGES) for (const hz of [30, 60, 120]) {
 test(`${stage.id}: weakest to strongest shots leave the lane and descend at ${hz} Hz`, async () => {
  const exitSpeeds: number[] = [];
  for (const power of [0, 0.025, 0.1, 0.4, 0.7, 1]) {
   let spinnerHit = false;
   const physics = await StagePhysics.create({ stage, onImpact: impact => { spinnerHit ||= impact.surface === 'plastic'; } });
   try {
    const ball = physics.launch(power);
    let entered = false, enteredBoard = false, descended = false, returned = false, captured = false, high = 0, minX = ball.x;
    let previous = ball;
    let archContact = 0, slowContact = 0;
    for (let i = 0; i < hz * 20; i++) {
     physics.step(1 / hz);
     const b = physics.ballById(ball.id);
     if (!b) {
      // Recovery removes the ball in the step that crosses the lane boundary.
      returned ||= enteredBoard && previous.x > physics.arch.lane.wallX - 0.02 && previous.z > physics.arch.lane.z1 - BALL_RADIUS;
      break;
     }
     if (!entered && b.z < physics.arch.lane.z1) {
      entered = true;
      if (power === 0 || power === 1) exitSpeeds.push(Math.hypot(b.x - previous.x, b.z - previous.z) * hz);
     }
     const nearArch = b.z < physics.arch.lane.z1 && archClearance(physics.arch, b.x, b.z) < BALL_RADIUS + physics.arch.arch.thickness / 2 + 0.008;
     if (nearArch) {
      archContact += 1 / hz;
      const displacement = Math.hypot(b.x - previous.x, b.z - previous.z);
      // Rapier integrates at 60 Hz, so alternating 120 Hz render samples repeat.
      if (displacement > 1e-6 && displacement * Math.min(hz, 60) < 0.4) slowContact += 1 / hz;
     }
     // Check lift during launch, before the lower pockets can bounce the ball.
     if (!descended) high = Math.max(high, b.y);
     enteredBoard ||= entered && b.x < physics.arch.lane.wallX - 0.1;
     descended ||= enteredBoard && b.z > 0;
     captured ||= enteredBoard && b.stuck;
     returned ||= enteredBoard && b.x > physics.arch.lane.wallX && b.z >= physics.arch.lane.z1;
     minX = Math.min(minX, b.x); previous = b;
    }
    expect(entered, `power ${power} reaches arch`).toBe(true);
    // A hole above z=0 also completes a cleared shot, including at minimum
    // power. Only intermediate shots may be deflected back into the lane.
    expect(descended || captured || (power > 0 && power < 1 && enteredBoard && (spinnerHit || returned)), `power ${power} clears arch`).toBe(true);
    expect(high).toBeLessThan(BOARD_THICKNESS + BALL_RADIUS + 0.05);
    if (power === 1) {
     expect(minX).toBeLessThan(-stage.board.innerHalfX + 0.2);
     expect(archContact).toBeLessThan(1.9);
     expect(slowContact).toBeLessThan(0.1);
    }
   } finally { physics.dispose(); }
  }
  expect(exitSpeeds[1]).toBeGreaterThan(exitSpeeds[0] * 2);
 }, 30000);
}
