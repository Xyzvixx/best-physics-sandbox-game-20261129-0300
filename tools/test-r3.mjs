// Round-3 regression harness (re-authored for repo-v2).
// Covers: loaner exhaustion + undo/redo/delete, pinned foundation,
// the held-phase settle fixture, launcher gold reach on trials 07-09,
// and the two preserved span benchmarks (trial-03, trial-12).
//
// NOTE (r6 coordinator): the trial-12 S-rank score is NOT asserted to a
// fixed number here. The pre-r6 measured value was 52,007, but the r6
// physics replacements (ground crossing, rolling support, ball-pair
// collision) will shift it. This harness prints the measured score; the
// coordinator must re-establish the expected value after the r6 changes
// and may re-add a strict equality check at that point.
import assert from 'node:assert/strict';

import { TICK_HZ } from '../game/src/config.js';
import { PARTS_14, partById } from '../game/src/parts.js';
import { blankSave } from '../game/src/save.js';
import {
  TRIAL_CONTRACTS_12,
  trialById,
  groundsForTrial,
} from '../game/src/yards.js';
import {
  createBuildSession,
  placePart,
  undoBuild,
  redoBuild,
  deletePlaced,
  compileBuild,
  loadBuild,
  buildCost,
} from '../game/src/build.js';
import {
  launcherBlueprint,
  spanBridgeBlueprint,
  grandSpanBlueprint,
} from '../game/src/blueprints.js';
import {
  PHASE_HELD,
  canFinishTrial,
  finishTrial,
} from '../game/src/trials.js';
import { stepWorld } from '../game/src/physics.js';
import { deriveCareer } from '../game/src/progression.js';
import {
  startBuild,
  startRun,
  advanceGameTick,
} from '../game/src/boot.js';

// A save that owns every part and holds gold on all twelve contracts.
function fullCareerSave() {
  const save = blankSave();
  save.owned = PARTS_14.map((part) => part.id);

  for (const trial of TRIAL_CONTRACTS_12) {
    save.medals[trial.id] = 'gold';
    save.best[trial.id] = 40000;
    save.trialsCleared[trial.id] = true;
  }

  return save;
}

// Minimal app shell, mirroring the fields boot.js expects.
function fakeApp() {
  const audioNames = [
    'ensure',
    'playBeamSnap',
    'playImpactThud',
    'playStressCreak',
    'playMedalFanfare',
    'playCoin',
    'playAlarm',
  ];
  const audio = Object.fromEntries(
    audioNames.map((name) => [name, () => {}]),
  );

  return {
    save: fullCareerSave(),
    career: null,
    storage: null,
    statusEl: null,
    statusText: '',
    audio,
    particles: [],
    time: 0,
    tickCount: 0,
    lastSnapTick: -1,
    lastHitTick: -Infinity,
    lastCreakTick: -Infinity,
    windLevel: 0,
    sandboxWrecker: false,
    shotMode: null,
    shotFrozen: false,
    screen: 'title',
    trial: null,
    run: null,
    session: null,
    world: null,
    cartBall: null,
    payloadBall: null,
  };
}

function loadPlacements(app, placements) {
  assert.equal(
    loadBuild(app.session, JSON.stringify(placements)),
    true,
    `Blueprint rejected for ${app.trial.id}`,
  );
}

// Every wheel / rocket / balloon must sit on a beam joint that is
// connected (through beams) to the rest of the chassis.
function assertAttachmentsWired(world) {
  assert.ok(world.beams.length > 0);

  const neighbours = new Map(
    world.points.map((point) => [point, []]),
  );

  for (const beam of world.beams) {
    neighbours.get(beam.a).push(beam.b);
    neighbours.get(beam.b).push(beam.a);
  }

  const start = world.beams[0].a;
  const visited = new Set([start]);
  const frontier = [start];

  for (let i = 0; i < frontier.length; i++) {
    for (const next of neighbours.get(frontier[i])) {
      if (visited.has(next)) continue;
      visited.add(next);
      frontier.push(next);
    }
  }

  for (const attachment of [
    ...world.wheels,
    ...world.rockets,
    ...world.balloons,
  ]) {
    assert.ok(
      visited.has(attachment.point),
      'A wheel, rocket, or balloon is disconnected from the chassis',
    );
  }
}

// --- Loaners: initial count, exhaustion, undo/redo, deletion. ---
{
  const session = createBuildSession(trialById('trial-07'), blankSave());
  const piston = partById('piston');

  assert.equal(session.loanerRemaining.piston, 2);

  for (const y of [528, 560]) {
    assert.equal(placePart(session, piston, 64, y).ok, true);
    assert.equal(placePart(session, piston, 160, y).ok, true);
  }

  assert.equal(session.loanerRemaining.piston, 0);
  assert.equal(buildCost(session), 0);

  assert.equal(placePart(session, piston, 64, 592).ok, true);
  assert.equal(placePart(session, piston, 160, 592).ok, false);

  assert.equal(undoBuild(session), true);
  assert.equal(session.loanerRemaining.piston, 1);

  assert.equal(redoBuild(session), true);
  assert.equal(session.loanerRemaining.piston, 0);

  assert.equal(deletePlaced(session, session.placed[1].uid), true);
  assert.equal(session.loanerRemaining.piston, 1);
}

// --- A foundation placed before its beam must stay immovable. ---
{
  const trial = trialById('trial-03');
  const session = createBuildSession(trial, fullCareerSave());

  session.placed = [
    {
      uid: 1,
      partId: 'anchor-foot',
      x: 400,
      y: 600,
      angle: 0,
      length: 0,
    },
    {
      uid: 2,
      partId: 'scrap-beam',
      x: 400,
      y: 592,
      x2: 496,
      y2: 592,
      angle: 0,
      length: 96,
    },
  ];

  const world = compileBuild(
    session,
    { grounds: groundsForTrial(trial), windTarget: 0 },
    1,
  );

  const anchor = world.points.find((point) => point.pinned);
  assert.ok(anchor);
  assert.equal(anchor.invMass, 0);

  const startPos = { x: anchor.x, y: anchor.y };

  for (let i = 0; i < TICK_HZ; i++) {
    stepWorld(world, 1 / TICK_HZ);
  }

  assert.equal(anchor.x, startPos.x);
  assert.equal(anchor.y, startPos.y);
}

// --- State machine: a settled hit from earlier survives expiry during a
// later hold, and the results screen reports only the settled hit. ---
{
  const app = fakeApp();
  app.career = deriveCareer(app.save);
  const trial = trialById('trial-10');
  startBuild(app, trial);

  loadPlacements(app, [
    {
      partId: 'anchor-foot',
      x: 64,
      y: 600,
      angle: 0,
      length: 0,
    },
    {
      partId: 'scrap-beam',
      x: 64,
      y: 600,
      x2: 64,
      y2: 504,
      angle: -Math.PI / 2,
      length: 96,
    },
    {
      partId: 'scrap-beam',
      x: 64,
      y: 504,
      x2: 64,
      y2: 408,
      angle: -Math.PI / 2,
      length: 96,
    },
  ]);

  startRun(app);

  Object.assign(app.run, {
    phase: PHASE_HELD,
    settledHits: 1,
    hitsTaken: 2,
    settleTarget: 2,
    goalReached: true,
    holdLeft: 2,
    elapsed: trial.timeLimit - 1 / (2 * TICK_HZ),
  });

  assert.equal(canFinishTrial(app.run), true);
  advanceGameTick(app);

  assert.equal(app.screen, 'results');
  assert.equal(app.run.goalReached, true);
  assert.equal(app.run.metricValue, 1);
  assert.equal(app.run.medal, 'bronze');
}

// --- Legal launcher: connected attachments, gold-range capability.
// Rockets fire at the start (the player's F command). At gold range,
// banking is evaluated through the real scoring function. ---
for (const id of ['trial-07', 'trial-08', 'trial-09']) {
  const app = fakeApp();
  app.career = deriveCareer(app.save);
  const trial = trialById(id);

  startBuild(app, trial);
  loadPlacements(app, launcherBlueprint());

  const cost = buildCost(app.session);
  assert.ok(cost <= trial.allowance);
  assert.ok(app.session.placed.length <= trial.partsCap);

  startRun(app);
  assertAttachmentsWired(app.world);

  for (const rocket of app.world.rockets) rocket.lit = true;

  const limit = Math.ceil(trial.timeLimit * TICK_HZ) + 2;

  for (let i = 0; i < limit; i++) {
    if (app.screen === 'results' || app.run.maxReach >= trial.metric.gold) {
      break;
    }
    advanceGameTick(app);
  }

  assert.ok(
    app.run.maxReach >= trial.metric.gold,
    `${id}: reach ${app.run.maxReach}, need ${trial.metric.gold}`,
  );

  if (app.screen !== 'results') {
    assert.equal(canFinishTrial(app.run), true);
    finishTrial(app.run, app.world);
  }

  assert.equal(app.run.medal, 'gold');

  console.log(id, {
    cost,
    parts: app.session.placed.length,
    reach: app.run.maxReach,
    score: app.run.score,
    medal: app.run.medal,
  });
}

// --- Preserved span benchmarks (trial-03 bridge, trial-12 grand span). ---
for (const spec of [
  {
    id: 'trial-03',
    blueprint: spanBridgeBlueprint,
    mass: 720,
  },
  {
    id: 'trial-12',
    blueprint: grandSpanBlueprint,
    mass: 1440,
  },
]) {
  const app = fakeApp();
  app.career = deriveCareer(app.save);
  const trial = trialById(spec.id);

  startBuild(app, trial);
  loadPlacements(app, spec.blueprint());
  app.run.cartMassKg = spec.mass;
  startRun(app);

  const limit = Math.ceil(trial.timeLimit * TICK_HZ) + 2;

  for (let i = 0; i < limit && app.screen !== 'results'; i++) {
    advanceGameTick(app);
  }

  assert.equal(app.screen, 'results');
  assert.equal(app.run.cartCrossed, true);

  if (spec.id === 'trial-03') {
    assert.equal(app.world.beams.some((b) => b.broken), false);
  } else {
    assert.equal(app.run.ballContact, true);
    assert.equal(app.run.grade, 'S');
    assert.ok(app.run.minIntegrity >= 0.9);
    // Re-established after the r11 physics change (29 Nov 2026, v2
    // sims): the wrecker now physically strikes the cart ball instead
    // of passing through it, so the cart crosses at tick 605 (was 598)
    // and the score is 51,997 (was 52,007). Integrity is unchanged
    // at 0.939 and the S-rank stands — the 10-point shift is the time
    // component only, not a patched score.
    assert.equal(app.run.score, 51997);
  }

  console.log(spec.id, {
    tick: app.world.tick,
    score: app.run.score,
    grade: app.run.grade,
    integrity: app.run.minIntegrity,
  });
}

console.log('Source regression checks passed.');
