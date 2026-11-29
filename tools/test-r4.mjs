// Round-4 targeted regressions (re-authored for repo-v2).
// 1. A moving wrecker must register contact at a beam's midpoint even
//    while staying outside both endpoint circles.
// 2. An untouched tall tower cannot lend its flag to a low struck decoy,
//    and a second standing tower cannot rescue the struck tower's settle.
import assert from 'node:assert/strict';
import {
  createWorld,
  addPoint,
  addBeam,
  makePoint,
  stepWorld,
  structureComponent,
  structureTop,
} from '../game/src/physics.js';
import {
  createTrialRun,
  recordWreckHit,
  checkHold,
  PHASE_HELD,
  PHASE_RUNNING,
} from '../game/src/trials.js';
import { trialById } from '../game/src/yards.js';
import { blankSave } from '../game/src/save.js';

// --- Wrecker midpoint contact. ---
{
  const world = createWorld(1);
  const left = addPoint(world, 592, 400, 0, 4);
  const right = addPoint(world, 688, 400, 0, 4);
  addBeam(world, left, right, 'girder', 0.12);

  // Ball centre sits exactly on the beam midpoint, moving right, with
  // the previous position 10 px back so the swing is real.
  const ball = makePoint(640, 400, 1 / 300, 26);
  ball.px = 630;

  world.wrecker = {
    ax: 640,
    ay: 0,
    chain: 400,
    radius: 26,
    mass: 300,
    point: ball,
    released: true,
  };

  stepWorld(world, 1 / 60);

  assert.ok(
    world.events.some((event) => event.type === 'wreck-hit'),
    'wrecker must contact the beam midpoint',
  );
}

// --- Flag ownership: hits belong to the struck tower's own component. ---
{
  const world = createWorld(2);
  world.grounds = [{ x1: 0, x2: 1280, y: 600 }];

  const towerFoot = addPoint(world, 80, 600, 0, 4);
  const towerFlag = addPoint(world, 80, 240, 1 / 12, 4);
  const towerBeam = addBeam(world, towerFoot, towerFlag, 'girder', 0.12);

  const decoyFoot = addPoint(world, 640, 600, 0, 4);
  const decoyTop = addPoint(world, 640, 540, 1 / 12, 4);
  addBeam(world, decoyFoot, decoyTop, 'girder', 0.12);

  const run = createTrialRun(trialById('trial-10'), blankSave());

  const describeHit = (point) => {
    const component = structureComponent(world, point);
    return {
      component: component.points,
      componentTop: component.top,
      supported: component.supported,
    };
  };

  // A hit on the low decoy must not count: it is a different component
  // and its top is far below the flag height.
  assert.equal(recordWreckHit(run, describeHit(decoyTop)), false);
  assert.equal(run.hitsTaken, 0);

  // A hit on the real tower's flag counts.
  assert.equal(recordWreckHit(run, describeHit(towerFlag)), true);
  assert.equal(run.hitsTaken, 1);

  // A second tower standing elsewhere must not rescue the struck one:
  // break the first tower's beam, so the tallest standing structure is
  // the remote tower, then verify the settle still fails.
  const remoteFoot = addPoint(world, 1000, 600, 0, 4);
  const remoteFlag = addPoint(world, 1000, 200, 1 / 12, 4);
  addBeam(world, remoteFoot, remoteFlag, 'girder', 0.12);

  towerBeam.broken = true;
  assert.equal(structureTop(world), 200);

  run.phase = PHASE_HELD;
  run.settleTarget = 1;
  run.holdLeft = 2;

  checkHold(run, world);

  assert.equal(run.phase, PHASE_RUNNING);
  assert.equal(run.settledHits, 0);
}

console.log('Round-4 targeted regressions passed.');
