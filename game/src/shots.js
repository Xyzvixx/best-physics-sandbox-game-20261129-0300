// SCRAPFORGE — shots.js
// Deterministic screenshot staging for the four ?shot= routes
// (span, wreck, build, trial12). Shot mode bypasses the menu: it
// builds a fixed scene from a reference blueprint, replays the real
// simulation tick by tick — the same stepWorld, the same cart drive,
// the same wrecking-ball release and the same goal checks the live
// game uses, only driven by hand instead of by requestAnimationFrame
// — and freezes it at the frame the screenshot wants.
//
// Nothing is fabricated. The trial-12 results screen shows the score
// the game's own finishTrial computed from the replayed run, and the
// bolts come from the real awardTrialResult run against an in-memory
// fixture save that is never written to storage. Every shot reports
// a shotMeta object: the seed the world actually ran on and a real
// FNV-1a hash of the frozen world state, so the capture script can
// prove the frame it photographed is the frame the sim produced.
//
// Seeds are 0x53435250 XOR the trial number, so each trial replays on
// its own stream. Fixture careers below are the staged headlines the
// screenshots were composed around (bank bolts, medals, tier and
// career score all derive from the medal/best/owned maps, never from
// a typed-in total).

import { TICK_HZ } from './config.js';
import { stepWorld, hasRollingSupport } from './physics.js';
import {
  createBuildSession, compileBuild, buildCost,
} from './build.js';
import {
  createTrialRun, checkGoal, checkHold, finishTrial, recordWreckHit,
  PHASE_RUNNING, PHASE_HELD, PHASE_DONE,
} from './trials.js';
import { trialById, groundsForTrial, cartSpec } from './yards.js';
import { blankSave } from './save.js';
import { deriveCareer, awardTrialResult } from './progression.js';
import {
  spanBridgeBlueprint, grandSpanBlueprint, wreckTowerBlueprint,
  launcherBlueprint,
} from './blueprints.js';
import { spawnSparks, spawnDust, updateParticles } from './render.js';
import { clamp } from './math.js';

const SEED_BASE = 0x53435250;
const DT = 1 / TICK_HZ;
const RELEASE_ANGLE = -0.96;
const WRECK_FREEZE_TICK = 307;
const SPAN_FREEZE_PROGRESS = 0.48;
const MAX_STAGE_TICKS = 3600;
// Impact feedback is coalesced to ~10 thuds a second.
const FX_THROTTLE_TICKS = Math.max(1, Math.round(TICK_HZ / 10));

// --- small helpers ---------------------------------------------------------

// FNV-1a over a string, as 8 lowercase hex digits.
function fnv1aHex(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

// Short hash of the frozen world: tick, every joint position (rounded),
// every beam's broken flag, every ball and the wrecker point. Two runs
// that staged the same frame hash the same; any drift changes it.
export function stateHash(world) {
  const chunks = [`tick=${world.tick}`];
  for (const p of world.points) {
    chunks.push(`${Math.round(p.x)},${Math.round(p.y)}`);
  }
  for (const b of world.beams) chunks.push(b.broken ? 'x' : 'o');
  for (const ball of world.balls) {
    chunks.push(`ball${Math.round(ball.x)},${Math.round(ball.y)}`);
  }
  if (world.wrecker) {
    chunks.push(`wreck${Math.round(world.wrecker.point.x)},${Math.round(world.wrecker.point.y)}`);
  }
  return fnv1aHex(chunks.join('|'));
}

function countBroken(world) {
  let n = 0;
  for (const b of world.beams) if (b.broken) n += 1;
  return n;
}

// Recompute the session's free-loaner counts from its placements: the
// trial grants N of each loaner kind, and every loaner-flagged placed
// part consumes one. build.js derives the same numbers on every edit,
// but staging assigns a whole blueprint at once, so the counts need
// one explicit refresh before the toolbar reads them.
function resyncLoaners(session) {
  const remaining = {};
  const granted = (session.trial && session.trial.loaners) || [];
  for (const id of granted) {
    remaining[id] = (remaining[id] || 0) + 1;
  }
  for (const entry of session.placed || []) {
    if (!entry.loaner) continue;
    if (remaining[entry.partId] === undefined) continue;
    remaining[entry.partId] = Math.max(0, remaining[entry.partId] - 1);
  }
  session.loanerRemaining = remaining;
}

function seedForTrial(trial) {
  return (SEED_BASE ^ trial.num) >>> 0;
}

// --- fixture careers (in-memory only, never persisted) ----------------------

// Build a fixture save: the listed trials hold gold with the given best
// scores, the listed extra licenses are owned (bank = medal earnings
// minus research spent, derived by progression.js, never typed in).
function fixtureSave(goldIds, bestScores, extraOwned) {
  const save = blankSave();
  save.owned = [...save.owned, ...extraOwned];
  for (const id of goldIds) {
    const trial = trialById(id);
    save.medals[id] = 'gold';
    save.trialsCleared[id] = true;
    save.best[id] = bestScores[id];
    save.bestMetric[id] = trial ? trial.metric.gold : 0;
  }
  return save;
}

// Cover: 6 golds, 18 medals, bank 410 (510 earned - 100 research),
// Tier 5, career 238,250.
function coverFixture() {
  return fixtureSave(
    ['trial-01', 'trial-02', 'trial-03', 'trial-04', 'trial-05', 'trial-06'],
    {
      'trial-01': 38500, 'trial-02': 37200, 'trial-03': 42100,
      'trial-04': 36800, 'trial-05': 39400, 'trial-06': 44250,
    },
    ['girder', 'anchor-foot'],
  );
}

// Wreck: 9 golds, 27 medals, bank 590 (810 - 220), Tier 7, career 360,000.
function wreckFixture() {
  return fixtureSave(
    ['trial-01', 'trial-02', 'trial-03', 'trial-04', 'trial-05', 'trial-06',
      'trial-07', 'trial-08', 'trial-09'],
    {
      'trial-01': 38500, 'trial-02': 37200, 'trial-03': 42100,
      'trial-04': 36800, 'trial-05': 39400, 'trial-06': 44250,
      'trial-07': 40800, 'trial-08': 37100, 'trial-09': 43850,
    },
    ['girder', 'anchor-foot', 'rocket'],
  );
}

// Build: 8 golds, 24 medals, bank 250 (710 - 460), Tier 6, career 316,150.
function buildFixture() {
  return fixtureSave(
    ['trial-01', 'trial-02', 'trial-03', 'trial-04', 'trial-05', 'trial-06',
      'trial-07', 'trial-08'],
    {
      'trial-01': 38500, 'trial-02': 37200, 'trial-03': 42100,
      'trial-04': 36800, 'trial-05': 39400, 'trial-06': 44250,
      'trial-07': 40800, 'trial-08': 37100,
    },
    ['motor-hub', 'piston', 'rocket', 'lift-balloon'],
  );
}

// Trial 12: 11 golds, 33 medals, bank 790 before the award. The replay
// adds trial-12 gold (+190 bolts, score 51,997) for 36 medals, bank 980,
// Tier 9, career 486,247 — all derived, none typed in.
function trial12Fixture() {
  return fixtureSave(
    ['trial-01', 'trial-02', 'trial-03', 'trial-04', 'trial-05', 'trial-06',
      'trial-07', 'trial-08', 'trial-09', 'trial-10', 'trial-11'],
    {
      'trial-01': 38500, 'trial-02': 37200, 'trial-03': 42100,
      'trial-04': 36800, 'trial-05': 39400, 'trial-06': 38900,
      'trial-07': 40800, 'trial-08': 37100, 'trial-09': 39600,
      'trial-10': 38100, 'trial-11': 45750,
    },
    ['girder', 'anchor-foot', 'lift-balloon'],
  );
}

// --- staging pieces (mirrors boot.js startRun / tick, by hand) --------------

// The test cart: a heavy rolling ball, as startRun builds it.
function makeCart(trial, massKg) {
  const spec = cartSpec(trial, massKg);
  return {
    x: spec.x, y: spec.y, px: spec.x, py: spec.y,
    r: spec.radius, color: '#F47728', isCart: true, massKg: spec.massKg,
  };
}

// The wrecking ball at its release angle, held until releaseAt seconds
// of sim time, exactly as boot.js spawnWrecker places it.
function makeWrecker(trial) {
  const spec = trial.wrecker;
  const x = spec.ax + Math.sin(RELEASE_ANGLE) * spec.chain;
  const y = spec.ay + Math.cos(RELEASE_ANGLE) * spec.chain;
  return {
    ax: spec.ax, ay: spec.ay, chain: spec.chain,
    radius: 26, mass: spec.mass,
    point: {
      x, y, px: x, py: y, invMass: 1 / 60, radius: 26, pinned: false,
    },
    released: false, releaseAt: 2,
  };
}

// One cart-driving step, as boot.js driveCart does it: propulsion only
// while the ball genuinely rests on ground or on a beam (the physics
// capsule test), heavier truck = slower, 60-170 px/s.
function driveCartStep(world, run, cart) {
  if (!cart || run.phase !== PHASE_RUNNING) return;
  if (!hasRollingSupport(world, cart)) return;
  const speed = clamp(170 - run.cartMassKg * 0.075, 60, 170);
  cart.px = cart.x - speed * DT;
}

// One staged tick: the same order boot.js tick() uses — gusts and the
// wrecker release on the sim clock, step the world, age particles,
// spark the snapped beams, coalesce the wreck-hit feedback, score
// qualifying contacts, then drive the cart and judge the goal.
function advanceStagedTick(app, run, cart) {
  const world = app.world;
  const trial = run.trial;
  const wind = trial.wind || 0;
  if (wind !== 0) {
    world.windTarget = wind * Math.sin((world.tick / TICK_HZ) * 0.6);
  }
  if (world.wrecker) {
    const w = world.wrecker;
    if (!w.released && world.tick / TICK_HZ >= w.releaseAt) w.released = true;
    if (!w.released) {
      w.point.x = w.ax + Math.sin(RELEASE_ANGLE) * w.chain;
      w.point.y = w.ay + Math.cos(RELEASE_ANGLE) * w.chain;
      w.point.px = w.point.x;
      w.point.py = w.point.y;
    }
  }
  const snapped = stepWorld(world, DT);
  if (app.particles) updateParticles(app.particles, DT);
  if (snapped.length > 0) {
    run.brokeAny = true;
    if (app.particles) {
      for (const beam of snapped) {
        spawnSparks(
          app.particles,
          (beam.a.x + beam.b.x) / 2, (beam.a.y + beam.b.y) / 2, 8,
        );
      }
    }
  }
  for (const ev of world.events) {
    if (ev.type !== 'wreck-hit' && ev.type !== 'wreck-prop-hit') continue;
    if (
      app.particles &&
      world.tick - app.lastImpactFxTick >= FX_THROTTLE_TICKS
    ) {
      spawnDust(app.particles, ev.x, ev.y, 10);
      app.lastImpactFxTick = world.tick;
    }
    if (!run || ev.type !== 'wreck-hit') continue;
    if (
      world.tick - app.lastHitTick > TICK_HZ &&
      recordWreckHit(run, ev)
    ) {
      app.lastHitTick = world.tick;
    }
    if (trial.id === 'trial-12') run.ballContact = true;
  }
  run.elapsed += DT;
  driveCartStep(world, run, cart);
  if (run.phase === PHASE_RUNNING) checkGoal(run, world, cart);
  if (run.phase === PHASE_HELD) checkHold(run, world);
}

// Shared setup for the run shots: build session from a blueprint on the
// trial's seed, compile the world, create a fresh run with the chosen
// truck mass, and point the app at the running screen.
function stageRun(app, trial, save, placed, cartMassKg) {
  const seed = seedForTrial(trial);
  const session = createBuildSession(trial, save);
  session.placed = placed;
  session.simSeed = seed;
  resyncLoaners(session);
  app.session = session;
  app.trial = trial;
  app.run = createTrialRun(trial, save);
  const run = app.run;
  run.cartMassKg = cartMassKg;
  run.phase = PHASE_RUNNING;
  run.partsUsed = session.placed.length;
  run.buildBoltsUsed = buildCost(session);
  app.world = compileBuild(session, {
    grounds: groundsForTrial(trial),
    windTarget: trial.wind || 0,
  }, seed);
  app.cartBall = null;
  app.payloadBall = null;
  app.career = deriveCareer(save);
  app.screen = 'run';
  return run;
}

// --- the four shots ---------------------------------------------------------

async function stageSpan(app) {
  const trial = trialById('trial-03');
  const run = stageRun(app, trial, coverFixture(), spanBridgeBlueprint(), 720);
  const cart = makeCart(trial, 720);
  app.world.balls.push(cart);
  app.cartBall = cart;
  let ticks = 0;
  while (
    ticks < MAX_STAGE_TICKS &&
    run.cartProgress < SPAN_FREEZE_PROGRESS &&
    !run.cartCrossed
  ) {
    advanceStagedTick(app, run, cart);
    ticks += 1;
  }
  if (run.cartProgress < SPAN_FREEZE_PROGRESS && !run.cartCrossed) {
    throw new Error('span shot: the truck never reached mid-span');
  }
  return {
    shot: 'span',
    trialId: trial.id,
    tick: app.world.tick,
    cartX: Math.round(cart.x),
    progress: Number(run.cartProgress.toFixed(3)),
    broken: countBroken(app.world),
  };
}

async function stageWreck(app) {
  const trial = trialById('trial-11');
  const run = stageRun(app, trial, wreckFixture(), wreckTowerBlueprint(), trial.metric.silver);
  app.world.wrecker = makeWrecker(trial);
  const topBefore = Math.min(...app.world.points.map((p) => p.y));
  // Freeze mid-collapse: the tower stands until the ball is released
  // (tick 120) and folds over the next few seconds; tick 307 catches
  // it leaning hard with the ball at its base.
  for (let i = 0; i < WRECK_FREEZE_TICK; i++) {
    advanceStagedTick(app, run, null);
  }
  const topAfter = Math.min(...app.world.points.map((p) => p.y));
  return {
    shot: 'wreck',
    trialId: trial.id,
    tick: app.world.tick,
    hits: run.hitsTaken,
    settled: run.settledHits || 0,
    broken: countBroken(app.world),
    topFall: Math.round(topAfter - topBefore),
  };
}

async function stageBuild(app) {
  const trial = trialById('trial-09');
  const save = buildFixture();
  const seed = seedForTrial(trial);
  const placed = launcherBlueprint();
  // The launcher's two balloons ride on the trial's loaners: free to
  // place, so the build readout shows 442/960, not 506/960.
  for (const part of placed) {
    if (part.partId === 'lift-balloon') part.loaner = true;
  }
  const session = createBuildSession(trial, save);
  session.placed = placed;
  session.simSeed = seed;
  session.selectedPartId = 'cross-brace';
  // Ghost the missing launch-arm diagonal: its first end is pinned at
  // (160, 528) and the pointer rests at the far end (176, 496).
  session.pending = { x: 160, y: 528, partId: 'cross-brace' };
  resyncLoaners(session);
  app.session = session;
  app.trial = trial;
  app.run = createTrialRun(trial, save);
  app.world = compileBuild(session, {
    grounds: groundsForTrial(trial),
    windTarget: trial.wind || 0,
  }, seed);
  app.cartBall = null;
  app.payloadBall = null;
  app.career = deriveCareer(save);
  app.screen = 'build';
  if (app.input && app.input.mouse) {
    app.input.mouse.x = 176;
    app.input.mouse.y = 496;
  }
  return {
    shot: 'build',
    trialId: trial.id,
    tick: app.world.tick,
    parts: session.placed.length,
    buildBolts: buildCost(session),
  };
}

async function stageTrial12(app) {
  const trial = trialById('trial-12');
  const save = trial12Fixture();
  const run = stageRun(app, trial, save, grandSpanBlueprint(), 1440);
  const cart = makeCart(trial, 1440);
  app.world.balls.push(cart);
  app.cartBall = cart;
  app.world.wrecker = makeWrecker(trial);
  let ticks = 0;
  while (ticks < MAX_STAGE_TICKS && !run.cartCrossed) {
    advanceStagedTick(app, run, cart);
    ticks += 1;
  }
  if (!run.cartCrossed) {
    throw new Error('trial12 shot: the 1,440 kg truck never crossed');
  }
  // Finish exactly as boot.js finishTrialRun does, but against the
  // in-memory fixture save: the score, medal and grade are the sim's
  // own verdict, the bolts are the real incremental award, and the
  // career shown is the fixture career after that award. Nothing here
  // is stored — the live save is never touched.
  run.finished = true;
  run.phase = PHASE_DONE;
  finishTrial(run, app.world);
  run.metricValue = run.cartCrossed
    ? run.cartMassKg
    : Math.round(run.cartProgress * run.cartMassKg);
  const award = awardTrialResult(save, run);
  run.boltsEarned = award.bolts;
  app.career = deriveCareer(save);
  app.screen = 'results';
  return {
    shot: 'trial12',
    trialId: trial.id,
    tick: app.world.tick,
    score: run.score,
    medal: run.medal,
    grade: run.grade,
    boltsEarned: run.boltsEarned,
    integrity: Number((run.minIntegrity ?? 1).toFixed(3)),
    broken: countBroken(app.world),
  };
}

// Stage one shot and report its metadata. boot.js freezes the app once
// this resolves; the sim itself never advances again after staging.
export async function stageShot(app, shot) {
  const name = String(shot || '').trim().toLowerCase();
  app.lastHitTick = -999;
  app.lastImpactFxTick = -Infinity;
  app.lastSnapTick = -1;
  let meta;
  if (name === 'span') meta = await stageSpan(app);
  else if (name === 'wreck') meta = await stageWreck(app);
  else if (name === 'build') meta = await stageBuild(app);
  else if (name === 'trial12' || name === 'trial-12') meta = await stageTrial12(app);
  else throw new Error(`Unknown shot: ${shot}`);
  // The seed and hash describe the world that actually ran, read back
  // from it rather than from the values staging asked for.
  meta.seed = app.world.seed;
  meta.stateHash = stateHash(app.world);
  return meta;
}
