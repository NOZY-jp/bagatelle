// bun run scripts/trace-arch-physics.ts — per-solved-frame motion and contacts.
import { mkdir, writeFile } from 'node:fs/promises';
import { StagePhysics, type StageImpact } from '../src/lib/screen/stage/physics';
import { STAGES } from '../src/lib/screen/stages';
const output = process.env.PHYSICS_TRACE || '/tmp/bagatelle-arch-physics';
await mkdir(output, { recursive: true });
for (const stage of STAGES) {
 let time = 0;
 const impacts: Array<StageImpact & { time: number }> = [];
 const physics = await StagePhysics.create({ stage, onImpact: hit => impacts.push({ time, ...hit }) });
 try {
  const ball = physics.launch(1);
  const entry = physics['entries'].find(entry => entry.id === ball.id)!;
  const frames = [];
  for (let i = 0; i < 240; i++) {
   time = i / 60;
   const start = performance.now(); physics.step(1 / 60); const physicsMs = performance.now() - start;
   const current = physics.ballById(ball.id);
   if (!current) break;
   const contacts: unknown[] = [];
   physics.world.contactPairsWith(entry.collider, other => {
    physics.world.contactPair(entry.collider, other, manifold => {
     contacts.push({ surface: physics['tags'].get(other.handle)?.kind,
      normal: manifold.normal(), points: manifold.numContacts(), solverPoints: manifold.numSolverContacts(),
      impulses: Array.from({ length: manifold.numContacts() }, (_, n) => manifold.contactImpulse(n)),
      distances: Array.from({ length: manifold.numSolverContacts() }, (_, n) => manifold.solverContactDist(n)) });
    });
   });
   frames.push({ time, physicsMs, ...current, velocity: entry.body.linvel(), contacts });
  }
  await writeFile(`${output}/${stage.id}.json`, JSON.stringify({ frames, impacts }, null, 2));
  console.log(JSON.stringify({ stage: stage.id, frames: frames.length, impacts: impacts.length,
   maxPhysicsMs: Math.max(...frames.map(frame => frame.physicsMs)) }));
 } finally { physics.dispose(); }
}
console.log(`Motion/contact traces: ${output}`);
