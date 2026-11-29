// Goal + welding + loaner tests (re-authored for repo-v2; v1.1 fixes).
import { createWorld, stepWorld, payloadReach } from '../game/src/physics.js';
import { compileBuild, createBuildSession, placePart, buildCost } from '../game/src/build.js';
import { createTrialRun, checkGoal, checkHold, canFinishTrial, PHASE_RUNNING, PHASE_HELD, PHASE_DONE } from '../game/src/trials.js';
import { TRIAL_CONTRACTS_12, groundsForTrial, trialById } from '../game/src/yards.js';
import { GROUND_Y } from '../game/src/config.js';
import { blankSave } from '../game/src/save.js';

const SAVE = blankSave();

let passed = 0;
let failed = 0;
function check(name, cond) {
  if (cond) {
    passed++;
    console.log('PASS', name);
  } else {
    failed++;
    console.log('FAIL', name);
  }
}

// --- 1. Height completes at BRONZE (168 px for trial-04), not gold ---
{
  const trial = trialById('trial-04');
  const session = createBuildSession(trial, null);
  // A simple tower: a vertical column reaching y=400 (200 px high).
  session.placed = [
    { uid: 1, partId: 'scrap-beam', x: 640, y: 600, x2: 640, y2: 400, angle: -Math.PI / 2, length: 200 },
    { uid: 2, partId: 'anchor-foot', x: 640, y: 600, angle: 0, length: 0 },
  ];
  const world = compileBuild(session, { grounds: groundsForTrial(trial), windTarget: 0 }, 1);
  const run = createTrialRun(trial, SAVE);
  run.phase = PHASE_RUNNING;
  const hit = checkGoal(run, world, null);
  check('height T4 completes at bronze (200px >= 168)', hit === true && run.phase === PHASE_HELD && run.goalReached === true);
  // Hold: 8 s at bronze height -> DONE.
  for (let i = 0; i < 8 * 60 + 5; i++) { stepWorld(world, 1 / 60); checkHold(run, world); }
  check('height hold completes (phase DONE)', run.phase === PHASE_DONE);
}

// --- 2. Distance completes at BRONZE via the PAYLOAD only ---
{
  const trial = trialById('trial-07');
  const world = createWorld(1);
  world.grounds = groundsForTrial(trial);
  // A long static arm reaching x=900 must NOT count (the v1 exploit).
  const session = createBuildSession(trial, null);
  session.placed = [{ uid: 1, partId: 'scrap-beam', x: 200, y: 500, x2: 900, y2: 500, angle: 0, length: 700 }];
  const w2 = compileBuild(session, { grounds: groundsForTrial(trial), windTarget: 0 }, 1);
  w2.balls.push({ x: 200, y: 560, px: 200, py: 560, r: 14, isPayload: true });
  const run = createTrialRun(trial, SAVE);
  run.phase = PHASE_RUNNING;
  const hitBefore = checkGoal(run, w2, null);
  check('distance: static arm does NOT complete (payload at 200)', hitBefore === false && run.maxReach === 0);
  check('payloadReach of a static arm is 0', payloadReach(w2, 200) === 0);
  // Move the payload to 200+300 (bronze 240) -> bankable, NOT finished:
  // v1.2 keeps a distance run going after bronze so the payload can fly
  // further (silver/gold); the player banks it with Enter.
  w2.balls[0].x = 500; w2.balls[0].px = 500;
  const hitAfter = checkGoal(run, w2, null);
  check('distance reaches bronze (payload reach 300 >= 240)', hitAfter === false && run.goalReached === true && run.phase === PHASE_RUNNING);
  check('distance run is bankable with Enter', canFinishTrial(run) === true);
}

// --- 3. Survive completes at BRONZE hits + flag up, then settles ---
{
  const trial = trialById('trial-10'); // bronze 1 hit, flag 168
  const session = createBuildSession(trial, null);
  session.placed = [
    { uid: 1, partId: 'scrap-beam', x: 640, y: 600, x2: 640, y2: 400, angle: -Math.PI / 2, length: 200 },
    { uid: 2, partId: 'anchor-foot', x: 640, y: 600, angle: 0, length: 0 },
  ];
  const world = compileBuild(session, { grounds: groundsForTrial(trial), windTarget: 0 }, 1);
  const run = createTrialRun(trial, SAVE);
  run.phase = PHASE_RUNNING;
  // A hit arrives via recordWreckHit in live play, which sets BOTH
  // fields: hitsTaken (total contacts, for the HUD) and pendingHits
  // (contacts awaiting judgment). Setting hitsTaken alone no longer
  // opens a settle — that was the round-8 bug (a failed settle's
  // contacts stayed eligible through hitsTaken alone).
  run.hitsTaken = 1; // bronze
  run.pendingHits = 1;
  const hit = checkGoal(run, world, null);
  check('survive T10 completes at bronze (1 hit + flag up)', hit === true && run.phase === PHASE_HELD && run.holdLeft === 2);
  // Settle 2 s with the flag up -> the hit is BANKED and the run goes
  // back to RUNNING (v1.2: the player can keep going for more hits or
  // bank with Enter; v1.1 finished the run at once).
  for (let i = 0; i < 2 * 60 + 5; i++) { stepWorld(world, 1 / 60); checkHold(run, world); }
  check('survive settle banks the hit (RUNNING, settled 1, goal reached)', run.phase === PHASE_RUNNING && run.settledHits === 1 && run.goalReached === true);
  check('survive run is bankable with Enter', canFinishTrial(run) === true);
  // Collapse during the settle -> drops back to RUNNING, goal unreached.
  const run2 = createTrialRun(trial, SAVE);
  run2.phase = PHASE_RUNNING;
  run2.hitsTaken = 1;
  run2.pendingHits = 1;
  checkGoal(run2, world, null);
  // Knock the tower down (move every point to the ground).
  for (const p of world.points) { p.y = 600; p.py = 600; }
  checkHold(run2, world);
  check('survive collapse during settle drops to RUNNING', run2.phase === PHASE_RUNNING && run2.goalReached === false);
}

// --- 4. Point parts weld to the joint they are placed on ---
{
  const trial = trialById('trial-09');
  const session = createBuildSession(trial, null);
  session.placed = [
    { uid: 1, partId: 'scrap-beam', x: 400, y: 500, x2: 480, y2: 500, angle: 0, length: 80 },
    { uid: 2, partId: 'wheel', x: 400, y: 500, angle: 0, length: 0 },
    { uid: 3, partId: 'rocket', x: 480, y: 500, angle: 0, length: 0 },
  ];
  const world = compileBuild(session, { grounds: groundsForTrial(trial), windTarget: 0 }, 1);
  const beamStart = world.beams[0].a;
  check('wheel shares the beam joint (not a disconnected point)', world.wheels.length === 1 && world.wheels[0].point === beamStart);
  check('rocket shares the beam joint', world.rockets.length === 1 && world.rockets[0].point === world.beams[0].b);
  check('no orphan points (2 points total)', world.points.length === 2);
  // The wheel drives the structure: run 60 ticks, the beam must move.
  const x0 = world.beams[0].a.x;
  world.wheels[0].motor = 260;
  for (let i = 0; i < 60; i++) stepWorld(world, 1 / 60);
  check('a welded wheel actually moves the structure', Math.abs(world.beams[0].a.x - x0) > 5);
}

// --- 5. Loaners are free and counted ---
{
  const trial = trialById('trial-07'); // loaners: piston, piston
  // The save owns piston, so after the 2 free loaners the 3rd places as
  // a PAID part (48 bolts). With a save that does not own it, the 3rd
  // is refused ("loaners exhausted") — that is the correct behaviour.
  const loanerSave = blankSave();
  loanerSave.owned.push('piston');
  const session = createBuildSession(trial, loanerSave);
  const piston = { id: 'piston', kind: 'beam', material: 'piston', length: 96, breakStrain: 0.1, mass: 24, build: 48 };
  // A beam needs two clicks: first sets the pending end, second places it.
  const click = (x, y) => placePart(session, piston, x, y);
  click(400, 500); // pending
  const r1 = click(480, 500); // places beam 1 (loaner)
  click(480, 500); // pending
  const r2 = click(560, 500); // places beam 2 (loaner)
  check('first loaner piston places free', r1.ok && session.placed[0].loaner === true);
  check('second loaner piston places free', r2.ok && session.placed[1].loaner === true);
  check('two loaner pistons cost 0 build bolts', buildCost(session) === 0);
  click(560, 500); // pending
  const r3 = click(640, 500); // places beam 3 (no loaners left)
  check('third piston is NOT a loaner (only 2)', r3.ok && session.placed[2].loaner === false);
  check('third piston costs 48 (allowance 480)', buildCost(session) === 48);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
