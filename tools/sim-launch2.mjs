// Test the launcher blueprint shifted left so it can actually push the
// payload (re-authored for repo-v2).
import { stepWorld } from '../game/src/physics.js';
import { compileBuild } from '../game/src/build.js';
import { launcherBlueprint } from '../game/src/blueprints.js';
import { TRIAL_CONTRACTS_12, groundsForTrial } from '../game/src/yards.js';
import { GROUND_Y } from '../game/src/config.js';

const dt = 1 / 60;

function simulateShift(name, dx) {
  const trial = TRIAL_CONTRACTS_12.find((t) => t.id === 'trial-09');
  const placed = launcherBlueprint().map((p) => {
    const shifted = { ...p, x: p.x + dx };
    if (p.x2 !== undefined) shifted.x2 = p.x2 + dx;
    return shifted;
  });
  const session = { placed, uidCounter: 1000 };
  const world = compileBuild(session, { grounds: groundsForTrial(trial), windTarget: trial.wind || 0 }, 1);
  const payload = { x: trial.payloadX, y: GROUND_Y - 40, px: trial.payloadX, py: GROUND_Y - 40, r: 14, color: '#238F89', isPayload: true };
  world.balls.push(payload);
  let bestPayloadX = payload.x;
  for (let tick = 1; tick <= trial.timeLimit * 60; tick++) {
    if (tick === 60) for (const r of world.rockets) r.lit = true;
    stepWorld(world, dt);
    if (payload.x > bestPayloadX) bestPayloadX = payload.x;
  }
  const reach = bestPayloadX - trial.payloadX;
  console.log(`RESULT ${name} shift=${dx}: reach=${reach.toFixed(0)}px (bronze ${trial.metric.bronze} / silver ${trial.metric.silver} / gold ${trial.metric.gold})`);
  return reach;
}

simulateShift('launcher-shift-160', -160);
simulateShift('launcher-shift-240', -240);
