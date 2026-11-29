// Launch reach test for the v1.3 compact launcher (J2 round-3 fix).
// Mirrors sim-launch2.mjs but uses launcherBlueprint() and fires the
// rockets at the start (the player's F command), as the J2 harness does.
// Gold reach on trial-09 is 1040 px; trials 07/08 are 560/800.
// Re-authored for repo-v2; prints the measured reach per trial.
import { createWorld, stepWorld, payloadReach } from '../game/src/physics.js';
import { createBuildSession, compileBuild, loadBuild, buildCost } from '../game/src/build.js';
import { launcherBlueprint } from '../game/src/blueprints.js';
import { trialById, groundsForTrial } from '../game/src/yards.js';
import { createTrialRun, PHASE_RUNNING } from '../game/src/trials.js';
import { blankSave } from '../game/src/save.js';
import { TICK_HZ } from '../game/src/config.js';

const SAVE = blankSave();
SAVE.owned.push('piston', 'rocket', 'lift-balloon', 'motor-hub');

for (const id of ['trial-07', 'trial-08', 'trial-09']) {
  const trial = trialById(id);
  const session = createBuildSession(trial, SAVE);
  const loaded = loadBuild(session, JSON.stringify(launcherBlueprint()));
  const cost = buildCost(session);
  const world = compileBuild(session, { grounds: groundsForTrial(trial), windTarget: trial.wind || 0 }, 1);
  // Payload crate at the launch line (x=200), as the game spawns it.
  world.balls.push({ x: 200, y: 560, px: 200, py: 560, r: 14, isPayload: true });
  const run = createTrialRun(trial, SAVE);
  run.phase = PHASE_RUNNING;
  // Fire rockets at the start (the player's F command).
  for (const r of world.rockets) r.lit = true;
  // Motor hubs drive (the game sets motor on the wheels at run start).
  for (const w of world.wheels) w.motor = 260;
  let bestReach = 0;
  const limit = Math.ceil(trial.timeLimit * TICK_HZ) + 2;
  for (let i = 0; i < limit; i++) {
    stepWorld(world, 1 / TICK_HZ);
    bestReach = Math.max(bestReach, payloadReach(world, 200));
    if (bestReach >= trial.metric.gold) break;
  }
  // Attachment check: every wheel/rocket/balloon shares a beam joint.
  const beamJoints = new Set();
  for (const b of world.beams) { beamJoints.add(b.a); beamJoints.add(b.b); }
  const allAttached = [...world.wheels, ...world.rockets, ...world.balloons]
    .every((a) => beamJoints.has(a.point));
  console.log(id, {
    loadBuild: loaded,
    cost,
    allowance: trial.allowance,
    parts: session.placed.length,
    partsCap: trial.partsCap,
    reach: Math.round(bestReach),
    gold: trial.metric.gold,
    attached: allAttached,
  });
}
