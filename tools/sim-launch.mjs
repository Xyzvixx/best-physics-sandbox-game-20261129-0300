// Launch sim (re-authored for repo-v2): does the payload actually move?
// Runs the launcher blueprint as-is in trial-09, plus a simple pusher
// vehicle built left of the payload.
import { stepWorld } from '../game/src/physics.js';
import { compileBuild } from '../game/src/build.js';
import { launcherBlueprint } from '../game/src/blueprints.js';
import { TRIAL_CONTRACTS_12, groundsForTrial } from '../game/src/yards.js';
import { GROUND_Y } from '../game/src/config.js';

const dt = 1 / 60;

function simulate(name, trialId, placed, lightRocketsAtTick) {
  const trial = TRIAL_CONTRACTS_12.find((t) => t.id === trialId);
  const session = { placed, uidCounter: 1000 };
  const world = compileBuild(session, { grounds: groundsForTrial(trial), windTarget: trial.wind || 0 }, 1);
  const payload = { x: trial.payloadX, y: GROUND_Y - 40, px: trial.payloadX, py: GROUND_Y - 40, r: 14, color: '#238F89', isPayload: true };
  world.balls.push(payload);
  let bestPayloadX = payload.x;
  let bestVehicleX = 0;
  let lit = false;
  for (let tick = 1; tick <= trial.timeLimit * 60; tick++) {
    if (lightRocketsAtTick && tick === lightRocketsAtTick && !lit) {
      for (const r of world.rockets) r.lit = true;
      lit = true;
    }
    stepWorld(world, dt);
    if (payload.x > bestPayloadX) bestPayloadX = payload.x;
    for (const p of world.points) if (p.x > bestVehicleX) bestVehicleX = p.x;
    if (tick % 300 === 0) {
      console.log(`  ${name} tick ${tick}: payload=(${payload.x.toFixed(0)},${payload.y.toFixed(0)}) maxPayloadX=${bestPayloadX.toFixed(0)} vehicleMaxX=${bestVehicleX.toFixed(0)} broken=${world.beams.filter((b) => b.broken).length}`);
    }
  }
  const reach = bestPayloadX - trial.payloadX;
  console.log(`RESULT ${name}: trial=${trialId} reach=${reach.toFixed(0)}px (bronze ${trial.metric.bronze} / silver ${trial.metric.silver} / gold ${trial.metric.gold}) vehicleMaxX=${bestVehicleX.toFixed(0)}`);
  return reach;
}

// A: the reference launcher blueprint, rockets lit at 1 s.
simulate('A launcher-blueprint', 'trial-09', launcherBlueprint(), 60);

// B: a simple pusher — chassis + 2 motor hubs, built LEFT of the payload.
const pusher = [];
let nextUid = 1;
for (let i = 0; i < 2; i++) {
  const x = 80 + i * 80;
  pusher.push({ uid: nextUid++, partId: 'deck-panel', x, y: 536, x2: x + 80, y2: 536, angle: 0, length: 80 });
  pusher.push({ uid: nextUid++, partId: 'scrap-beam', x, y: 584, x2: x + 80, y2: 584, angle: 0, length: 80 });
  pusher.push({ uid: nextUid++, partId: 'cross-brace', x, y: 536, x2: x, y2: 584, angle: Math.PI / 2, length: 48 });
  pusher.push({ uid: nextUid++, partId: 'cross-brace', x, y: 536, x2: x + 80, y2: 584, angle: Math.atan2(48, 80), length: Math.hypot(80, 48) });
}
pusher.push({ uid: nextUid++, partId: 'cross-brace', x: 240, y: 536, x2: 240, y2: 584, angle: Math.PI / 2, length: 48 });
for (const wx of [120, 200]) {
  pusher.push({ uid: nextUid++, partId: 'wheel', x: wx, y: 578, angle: 0, length: 0 });
  pusher.push({ uid: nextUid++, partId: 'motor-hub', x: wx, y: 578, angle: 0, length: 0 });
}
simulate('B pusher-left', 'trial-09', pusher, null);
