// SCRAPFORGE — boot.js
// Application orchestration: the fixed-step loop, the screen state
// machine, trial runs (cart driving, wrecking ball, payload tracking),
// sandbox tools, input wiring, sounds and particles. The simulation
// itself lives in physics.js; this file only drives it and draws the
// result. Nothing in here touches the network.
//
// Screens: TITLE → CONTRACTS → BRIEF → BUILD → RUN → RESULTS, with
// PAUSED and HELP overlaid on top. Shot mode (?shot=…) bypasses the
// menu and stages a deterministic scene for screenshots (see shots.js).

import { TICK_HZ, GROUND_Y, CANVAS_WIDTH, CANVAS_HEIGHT } from './config.js';
import { createWorld, stepWorld, integrity, hasRollingSupport } from './physics.js';
import { createBuildSession, placePart, undoBuild, redoBuild, deletePlaced, copySelection, mirrorSelection, compileBuild, buildCost, partUnderMouse, serializeBuild, loadBuild, stageSandboxProp, deleteSandboxPropAt } from './build.js';
import { createTrialRun, checkGoal, checkHold, finishTrial, canFinishTrial, recordWreckHit, PHASE_BUILD, PHASE_RUNNING, PHASE_HELD, PHASE_DONE } from './trials.js';
import { trialById, groundsForTrial, cartSpec } from './yards.js';
import { loadSave, storeSave, getLocalStorage } from './save.js';
import { deriveCareer, awardTrialResult, purchasePartLicense, getTrialAccess, bankBolts } from './progression.js';
import { partById, PARTS_14 } from './parts.js';
import { createInput } from './input.js';
import { createSynthAudio } from './audio.js';
import { createUiModel, contractsHitRects, hitList, hitToolbar, partIndexForKey, truckMassChips } from './ui.js';
import {
  drawWorld, drawHeader, drawTrialHud, drawToolbar, drawStatusStrip,
  drawTitleScreen, drawContractsScreen, drawBriefPanel, drawResultsScreen,
  drawPausePanel, drawHelpPanel, createParticles, updateParticles,
  spawnSparks, spawnDust,
  drawBall, drawWrecker,
} from './render.js';
import { stageShot } from './shots.js';
import { clamp } from './math.js';
import { spanBridgeBlueprint } from './blueprints.js';

// Screen ids. The paused/help overlays reuse the underlying screen via
// returnScreen; every other transition sets app.screen directly.
export const SCREEN_TITLE = 'title';
export const SCREEN_CONTRACTS = 'contracts';
export const SCREEN_BRIEF = 'brief';
export const SCREEN_BUILD = 'build';
export const SCREEN_RUN = 'run';
export const SCREEN_RESULTS = 'results';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_HELP = 'help';
export const SCREEN_SANDBOX = 'sandbox';

// Wind presets cycled by W in the sandbox (Tier 6 unlock).
const SANDBOX_WIND_PRESETS = [0, 200, 320];

// How often the stress creak may repeat (seconds of app time).
const CREAK_MIN_GAP_S = 2;

// Wrecker release angle, ~-55 degrees from straight down.
const WRECKER_RELEASE_ANGLE = -0.96;

export function bootScrapforge(canvas, statusEl) {
  const ctx = canvas.getContext('2d');
  const storage = getLocalStorage();
  const save = loadSave(storage);
  const audio = createSynthAudio();
  audio.setMuted(save.muted);

  const app = {
    canvas,
    ctx,
    statusEl,
    storage,
    save,
    career: deriveCareer(save),
    screen: SCREEN_TITLE,
    prevScreen: SCREEN_TITLE,
    returnScreen: SCREEN_TITLE,
    trial: null,
    run: null,
    session: null,
    world: null,
    cartBall: null,
    payloadBall: null,
    particles: createParticles(),
    audio,
    input: createInput(canvas),
    ui: createUiModel(),
    openTrials: getTrialAccess(save),
    time: 0,
    tickCount: 0,
    statusText: 'SCRAPFORGE loaded. Press Enter to start.',
    paused: false,
    shotMode: null,
    shotFrozen: false, // set once a shot stages: the sim never advances
    stressView: true,
    sandboxWrecker: false,
    windLevel: 0,
    lastSnapTick: -1,
    lastHitTick: -999,
    lastCreakTick: -999,
  };

  app.input.attach();
  wireInput(app);
  wrapInputWithLayoutPersistence(app);

  // Shot mode: ?shot=span|wreck|build|trial12 stages a frozen scene.
  const params = new URLSearchParams(window.location.search);
  const shot = params.get('shot');
  if (shot) {
    app.shotMode = shot;
    document.documentElement.dataset.shotReady = 'false';
    stageShot(app, shot).then((meta) => {
      app.shotMeta = meta;
      app.shotFrozen = true; // freeze the sim: no more ticks, no input
      document.documentElement.dataset.shotMeta = JSON.stringify(meta);
      render(app);
      render(app); // render the frozen state twice (readiness contract)
      document.documentElement.dataset.shotReady = 'true';
    }).catch((err) => {
      app.shotError = String(err && err.message ? err.message : err);
      document.documentElement.dataset.shotError = app.shotError;
    });
  }

  // Fixed-step loop: at most 8 ticks per frame, excess debt dropped so
  // a slow frame can never spiral into a catch-up storm.
  let last = performance.now();
  let acc = 0;
  function frame(now) {
    const dtMs = Math.min(250, now - last);
    last = now;
    if (!app.shotMode) {
      acc += dtMs / 1000;
      let steps = 0;
      while (acc >= 1 / TICK_HZ && steps < 8) {
        tick(app, 1 / TICK_HZ);
        acc -= 1 / TICK_HZ;
        steps += 1;
      }
      if (steps === 8) acc = 0;
    }
    render(app);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // Exposed for the capture script and for debugging.
  window.__scrapforge = app;
  return app;
}

export function setStatus(app, text) {
  app.statusText = text;
  if (app.statusEl) app.statusEl.textContent = text;
}

// --- layout persistence ----------------------------------------------------

// Career progress and construction layouts have independent, versioned
// storage keys. loadBuild validates ownership, loaners, geometry and
// cost. (v1.3 gap: the save kept career records and licenses but never
// placements — reloading lost the construction and revisiting a contract
// started empty.)
function storageKeyForLayout(session) {
  return `scrapforge-layout-v1:${session.trial?.id || 'sandbox'}`;
}

function restoreSavedLayout(app) {
  if (app.shotMode || !app.storage || !app.session) return;

  const session = app.session;

  try {
    const json = app.storage.getItem(storageKeyForLayout(session));
    if (json && loadBuild(session, json)) {
      session.undoStack.length = 0;
      session.redoStack.length = 0;
    }
  } catch {
    // Missing, unavailable or corrupt layout storage never blocks play.
  }

  session.layoutSnapshot = serializeBuild(session);
}

function persistLayoutIfChanged(app) {
  if (app.shotMode || !app.storage || !app.session) return;

  const session = app.session;
  const json = serializeBuild(session);
  if (json === session.layoutSnapshot) return;

  try {
    app.storage.setItem(storageKeyForLayout(session), json);
    session.layoutSnapshot = json;
  } catch {
    // Keep the current in-memory build when storage is unavailable.
  }
}

// All normal placement, copy, mirror, delete and undo/redo actions finish
// through these handlers. Compare serialized placements to avoid writes
// for navigation, rotation or selection alone.
function wrapInputWithLayoutPersistence(app) {
  for (const name of ['onMouseDown', 'onKey']) {
    const handler = app.input[name];
    app.input[name] = (...args) => {
      try {
        return handler?.(...args);
      } finally {
        persistLayoutIfChanged(app);
      }
    };
  }
}

// --- trial lifecycle -------------------------------------------------------

export function startBuild(app, trial) {
  app.trial = trial;
  app.run = createTrialRun(trial, app.save);
  app.session = createBuildSession(trial, app.save);
  restoreSavedLayout(app);
  // Loaners derive from the trial via syncLoaners (called inside
  // createBuildSession) — no manual counter here.
  app.world = compileBuild(app.session, { grounds: groundsForTrial(trial), windTarget: trial.wind || 0 }, 1);
  app.screen = SCREEN_BUILD;
  app.cartBall = null;
  app.payloadBall = null;
  setStatus(app, `${trial.name}: build with ${trial.allowance} bolts. Space runs the trial.`);
}

// Back to the build screen WITHOUT losing the blueprint: RETRY and
// pause→build both used startBuild (a fresh empty session) in v1.1, so
// retrying a trial wiped the player's whole build. returnToBuild keeps
// the session (placed parts, loaners, sandbox props), recompiles the
// world and restores the chosen truck mass.
function returnToBuild(app) {
  if (!app.session) return;
  if (app.trial) {
    const mass = app.run ? app.run.cartMassKg : app.trial.metric.silver;
    app.run = createTrialRun(app.trial, app.save);
    app.run.cartMassKg = mass;
  } else {
    app.run = null;
  }
  app.cartBall = null;
  app.payloadBall = null;
  app.particles.length = 0;
  app.session.pending = null;
  app.world = compileBuild(app.session, {
    grounds: app.trial
      ? groundsForTrial(app.trial)
      : [{ x1: 0, y: GROUND_Y, x2: CANVAS_WIDTH }],
    windTarget: app.trial ? app.trial.wind || 0 : app.windLevel,
  }, 1);
  app.screen = app.trial ? SCREEN_BUILD : SCREEN_SANDBOX;
  setStatus(app, 'Blueprint restored. Edit it, then press Space to run.');
}

function startSandbox(app) {
  app.trial = null;
  app.run = null;
  app.session = createBuildSession(null, app.save);
  app.session.allowance = app.career.tier.tier >= 9 ? 100000 : 4000;
  restoreSavedLayout(app);
  app.windLevel = 0;
  app.world = compileBuild(app.session, { grounds: [{ x1: 0, y: GROUND_Y, x2: CANVAS_WIDTH }], windTarget: 0 }, 7);
  app.screen = SCREEN_SANDBOX;
  app.sandboxWrecker = false;
  app.cartBall = null;
  app.payloadBall = null;
  app.particles.length = 0;
  setStatus(app, 'Sandbox: Space runs. 1/2/3 stage ball/crate/wrecker. W: wind presets at Tier 6.');
}

export function startRun(app) {
  // Fresh run state: a restarted run must not inherit the previous
  // run's balls, particles, hit throttle or creak throttle.
  app.cartBall = null;
  app.payloadBall = null;
  app.particles.length = 0;
  app.lastHitTick = -Infinity;
  app.lastCreakTick = -Infinity;
  app.lastImpactFxTick = -Infinity;
  if (!app.session || !app.trial) {
    // Sandbox run (no trial, no scoring).
    app.world = compileBuild(app.session, { grounds: [{ x1: 0, y: GROUND_Y, x2: CANVAS_WIDTH }], windTarget: app.windLevel }, 7);
    if (app.sandboxWrecker) spawnWrecker(app, app.world, 300);
    app.screen = SCREEN_RUN;
    setStatus(app, 'Sandbox running. R restarts, Esc pauses.');
    return;
  }
  const trial = app.trial;
  // Fresh run every time: a restarted run must not inherit the previous
  // run's hits, height, reach, cart-crossed or finished flag. v1 reused
  // app.run, so a restart kept prior hits and could never finish if
  // `finished` was already set. The chosen truck mass survives (the
  // player picked it in the build HUD).
  const mass = app.run ? app.run.cartMassKg : trial.metric.silver;
  app.run = createTrialRun(trial, app.save);
  const run = app.run;
  run.cartMassKg = mass || trial.metric.silver;
  run.partsUsed = app.session.placed.length;
  run.buildBoltsUsed = buildCost(app.session);
  run.phase = PHASE_RUNNING;
  run.elapsed = 0;
  const world = compileBuild(app.session, { grounds: groundsForTrial(trial), windTarget: trial.wind || 0 }, 1);
  app.world = world;
  // Trial props.
  if (trial.goal === 'span') {
    const spec = cartSpec(trial, run.cartMassKg);
    const ball = {
      x: spec.x, y: spec.y, px: spec.x, py: spec.y,
      r: spec.radius, color: '#F47728', isCart: true, massKg: spec.massKg,
    };
    world.balls.push(ball);
    app.cartBall = ball;
  }
  if (trial.goal === 'distance') {
    const ball = {
      x: trial.payloadX, y: GROUND_Y - 40, px: trial.payloadX, py: GROUND_Y - 40,
      r: 14, color: '#238F89', isPayload: true,
    };
    world.balls.push(ball);
    app.payloadBall = ball;
  }
  if (trial.wrecker) {
    spawnWrecker(app, world, trial.wrecker.mass);
  }
  if (trial.goal === 'height' || trial.goal === 'survive') {
    // Flag marker: the structure's top point is the flag (see checkGoal).
  }
  app.screen = SCREEN_RUN;
  app.audio.ensure();
  setStatus(app, trial.goal === 'distance' || trial.goal === 'survive'
    ? `${trial.name} running. Enter banks a cleared run; the timer also finishes it.`
    : `${trial.name} running — ${trial.timeLimit}s on the clock.`);
}

function spawnWrecker(app, world, mass) {
  const spec = app.trial ? app.trial.wrecker : { ax: 640, ay: 100, chain: 460 };
  const px = spec.ax + Math.sin(WRECKER_RELEASE_ANGLE) * spec.chain;
  const py = spec.ay + Math.cos(WRECKER_RELEASE_ANGLE) * spec.chain;
  const point = { x: px, y: py, px, py, invMass: 1 / 60, radius: 26, pinned: false };
  world.wrecker = {
    ax: spec.ax, ay: spec.ay, chain: spec.chain,
    radius: 26, mass, point, released: false, releaseAt: 2,
  };
}

// --- cart driving ----------------------------------------------------------

// Round-6 fix: grounding is decided by the physics module's capsule
// contact test (hasRollingSupport), not by a rectangle around each beam
// midpoint — the old test granted traction across empty space near short
// beams. The ball must actually rest on a ground segment or on top of a
// beam (within contact tolerance) to receive propulsion.
function driveCart(app, dt) {
  const ball = app.cartBall;
  const run = app.run;
  if (!ball || !run || run.phase !== PHASE_RUNNING) return;
  const trial = app.trial;
  const grounded = hasRollingSupport(app.world, ball);
  if (grounded) {
    // Heavier truck = slower: 160 px/s at 120 kg down to 60 px/s at 1,440 kg.
    const speed = clamp(170 - run.cartMassKg * 0.075, 60, 170);
    ball.px = ball.x - speed * dt;
  }
  // Fell into a gap: the run fails. Check EVERY gap (trial-02 has two).
  const gaps = [trial.gap];
  if (trial.gap2) gaps.push(trial.gap2);
  for (const [gx1, gx2] of gaps) {
    const inGap = ball.x > gx1 && ball.x < gx2;
    if (inGap && ball.y > GROUND_Y + 60 && !run.cartCrossed) {
      run.goalReached = false;
      finishTrialRun(app); // sets PHASE_DONE itself; do not pre-set it
      return;
    }
  }
}

function finishTrialRun(app) {
  const run = app.run;
  if (!run || run.finished) return;
  run.finished = true;
  run.phase = PHASE_DONE;
  finishTrial(run, app.world);
  run.metricValue = run.trial.goal === 'span'
    ? (run.cartCrossed ? run.cartMassKg : Math.round(run.cartProgress * run.cartMassKg))
    : run.trial.goal === 'height'
      ? Math.round(run.maxHeight)
      : run.trial.goal === 'distance'
        ? Math.round(run.maxReach)
        : (run.settledHits || 0);
  // Shot mode stages a frozen scene: never write the fixture career to
  // the real save, and never let the fixture pollute the live career.
  // The results screen still shows the run's real score/medal/grade.
  if (!app.shotMode) {
    const award = awardTrialResult(app.save, run);
    run.boltsEarned = award.bolts;
    storeSave(app.storage, app.save);
    app.career = deriveCareer(app.save);
    app.openTrials = getTrialAccess(app.save);
  }
  app.screen = SCREEN_RESULTS;
  if (run.medal === 'gold') app.audio.playMedalFanfare();
  else if (run.medal) app.audio.playCoin();
  else app.audio.playAlarm();
  setStatus(app, `${run.trial.name}: ${run.verdict} Score ${run.score}.`);
}

// Advance one fixed tick from outside the rAF loop (shot staging replays
// the same function the live game uses — no separate sim path).
export function advanceGameTick(app) {
  tick(app, 1 / TICK_HZ);
}

// One fixed tick (1/60 s). Only RUN advances the sim; BUILD stays still.
function tick(app, dt) {
  // A staged shot is frozen: the sim never advances after staging (the
  // capture script reads a fixed frame).
  if (app.shotFrozen) return;
  app.time += dt;
  app.tickCount += 1;
  if (app.screen !== SCREEN_RUN || !app.world) return;
  const run = app.run;
  const world = app.world;
  // Gusts: trials with wind alternate it sinusoidally (the briefs promise
  // "gusts from both sides" — v1 held a constant wind). Period ~10 s.
  // The phase runs on RUN age (world.tick), not application age — v1.1
  // used app.time, so time spent in menus shifted the gust phase.
  // Trials keep their existing gusts. Sandbox presets repeat on the
  // same simulation clock and pause with the simulation.
  const windAmplitude = run
    ? (run.trial.wind || 0)
    : (app.windLevel || 0);

  if (windAmplitude !== 0 || !run) {
    world.windTarget =
      windAmplitude * Math.sin((world.tick / TICK_HZ) * 0.6);
  }
  // Wrecker release on the RUN clock (world.tick), not application age —
  // v1.1 used app.time for the sandbox, so the ball could release the
  // instant a sandbox run started if the app had been open a while.
  if (world.wrecker) {
    const w = world.wrecker;
    const clock = world.tick / TICK_HZ;
    if (!w.released && clock >= w.releaseAt) {
      w.released = true;
    }
    if (!w.released) {
      w.point.x = w.ax + Math.sin(WRECKER_RELEASE_ANGLE) * w.chain;
      w.point.y = w.ay + Math.cos(WRECKER_RELEASE_ANGLE) * w.chain;
      w.point.px = w.point.x;
      w.point.py = w.point.y;
    }
  }
  const snapped = stepWorld(world, dt);

  // Particles age on the simulation clock and pause with the sim; the
  // fresh effects below are created after this tick's aging, so they get
  // a full life. (Drawing no longer advances them — see render.js.)
  updateParticles(app.particles, dt);

  // Physics feedback belongs to trials AND sandbox: a beam snapping in
  // sandbox used to be silent and sparkless, because this whole block
  // sat inside `if (run)` and sandbox runs deliberately have run === null.
  if (snapped.length > 0) {
    if (run) run.brokeAny = true;
    for (const beam of snapped) {
      spawnSparks(app.particles, (beam.a.x + beam.b.x) / 2, (beam.a.y + beam.b.y) / 2, 8);
    }
    if (app.tickCount !== app.lastSnapTick) {
      app.audio.playBeamSnap();
      app.lastSnapTick = app.tickCount;
    }
  }

  // One physical impact can produce several joint/capsule events in a
  // single tick. Coalesce the audiovisual feedback on its own throttle
  // (at most ~10 thuds a second), independent of the scoring throttle —
  // the old code played a thud per event, so a hard hit overlapped
  // several. Sandbox gets the dust and thud too; only the scoring below
  // needs a run.
  for (const ev of world.events) {
    const structuralHit = ev.type === 'wreck-hit';
    const propHit = ev.type === 'wreck-prop-hit';

    if (!structuralHit && !propHit) continue;

    if (
      world.tick - (app.lastImpactFxTick ?? -Infinity) >=
      Math.max(1, Math.round(TICK_HZ / 10))
    ) {
      spawnDust(app.particles, ev.x, ev.y, 10);
      app.audio.playImpactThud();
      app.lastImpactFxTick = world.tick;
    }

    // Only contacts with structural geometry qualify for contracts.
    if (!run || !structuralHit) continue;

    if (
      world.tick - app.lastHitTick > TICK_HZ &&
      recordWreckHit(run, ev)
    ) {
      app.lastHitTick = world.tick;
    }

    if (app.trial && app.trial.id === 'trial-12') {
      run.ballContact = true;
    }
  }

  if (run) {
    run.elapsed += dt;
    driveCart(app, dt);
    if (run.phase === PHASE_RUNNING) {
      if (checkGoal(run, world, app.cartBall)) {
        // Instant goals finish at once; held goals (height, survive)
        // move to PHASE_HELD and are judged by checkHold below.
        // Distance does NOT finish here: reaching bronze only makes the
        // run bankable — it ends on Enter or the timer (see canFinishTrial).
        if (run.phase === PHASE_RUNNING && run.trial.goal === 'span') {
          finishTrialRun(app);
          return;
        }
      }
    }
    if (run.phase === PHASE_HELD) checkHold(run, world);
    if (run.phase === PHASE_DONE) {
      finishTrialRun(app);
      return;
    }
    if (run.elapsed >= run.trial.timeLimit) {
      // Height must complete its entire hold before expiry.
      if (
        run.trial.goal === 'height' &&
        run.phase === PHASE_HELD
      ) {
        run.goalReached = false;
      }

      // A later unfinished settle cannot revoke hits already survived.
      // Scoring and medals still use settledHits, never the pending hit.
      if (run.trial.goal === 'survive') {
        run.goalReached =
          (run.settledHits || 0) >= run.trial.metric.bronze;
      }

      finishTrialRun(app);
      return;
    }
  }
  // Stress creak: one quiet creak at most every 2 s while highly stressed.
  let maxStress = 0;
  for (const beam of world.beams) if (!beam.broken) maxStress = Math.max(maxStress, beam.stress);
  if (maxStress > 0.7 && app.time - app.lastCreakTick > CREAK_MIN_GAP_S) {
    app.audio.playStressCreak();
    app.lastCreakTick = app.time;
  }
}

// --- view + render ---------------------------------------------------------

function yardView(app) {
  // Keep the complete result construction visible beside the card.
  if (app.screen === SCREEN_RESULTS && app.world) {
    const bounds = [];

    for (const point of app.world.points) {
      bounds.push({ x: point.x, y: point.y });
    }

    for (const ball of app.world.balls) {
      bounds.push(
        { x: ball.x - ball.r, y: ball.y - ball.r },
        { x: ball.x + ball.r, y: ball.y + ball.r },
      );
    }

    for (const balloon of app.world.balloons) {
      if (balloon.popped) continue;
      bounds.push({
        x: balloon.point.x,
        y: balloon.point.y - 86,
      });
    }

    const wrecker = app.world.wrecker;
    if (wrecker) {
      bounds.push(
        { x: wrecker.ax, y: wrecker.ay - 72 },
        {
          x: wrecker.point.x - wrecker.radius,
          y: wrecker.point.y - wrecker.radius,
        },
        {
          x: wrecker.point.x + wrecker.radius,
          y: wrecker.point.y + wrecker.radius + 26,
        },
      );
    }

    if (bounds.length) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;

      for (const point of bounds) {
        minX = Math.min(minX, point.x);
        maxX = Math.max(maxX, point.x);
        minY = Math.min(minY, point.y);
        maxY = Math.max(maxY, point.y);
      }

      const scale = Math.min(
        1,
        440 / Math.max(1, maxX - minX + 64),
        480 / Math.max(1, maxY - minY + 64),
      );

      return {
        scale,
        x: 236 - ((minX + maxX) / 2) * scale,
        y: 388 - ((minY + maxY) / 2) * scale,
      };
    }
  }

  // The whole 600 px tower height fits below the HUD. The apron remains
  // at screen y=600, and world-space physics and medal targets stay exact.
  // (v1.3 bug: trial-06 gold needs a point at y=40, behind the header/HUD
  // — the player could place it but never see it.)
  if (app.trial?.goal === 'height') {
    const scale = (GROUND_Y - 132) / GROUND_Y;
    return {
      scale,
      x: (CANVAS_WIDTH - CANVAS_WIDTH * scale) / 2,
      y: 132,
    };
  }

  return { scale: 1, x: 0, y: 0 };
}

// Screen (canvas pixel) coordinates → world coordinates through the
// current yard view, so clicks track the pointer on scaled tower views.
function screenToWorld(app, x, y) {
  const view = yardView(app);
  return {
    x: (x - view.x) / view.scale,
    y: (y - view.y) / view.scale,
  };
}

// Construction guides are previews only. startRun still creates every
// real payload and wrecker through the existing lifecycle.
// (v1.3 gap: the launch payload and the wrecker appeared only when the
// run started, so the player designed a launcher without seeing where
// the payload sits, and a tower without seeing the ball's swing arc.)
function drawBuildGuides(app) {
  if (
    app.screen !== SCREEN_BUILD &&
    app.screen !== SCREEN_SANDBOX
  ) return;

  const ctx = app.ctx;
  const trial = app.trial;

  ctx.save();
  ctx.font = 'bold 14px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'left';

  if (trial?.goal === 'height') {
    const labels = ['BRONZE', 'SILVER', 'GOLD'];
    const values = [
      trial.metric.bronze,
      trial.metric.silver,
      trial.metric.gold,
    ];

    values.forEach((value, index) => {
      const y = GROUND_Y - value;
      ctx.strokeStyle = '#238F89';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(CANVAS_WIDTH, y);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#283333';
      ctx.fillText(
        `${labels[index]} ${(value / 20).toFixed(1).replace(/\.0$/, '')} m`,
        12,
        y - 8,
      );
    });
  }

  if (trial?.goal === 'distance') {
    ctx.globalAlpha = 0.65;
    drawBall(ctx, {
      x: trial.payloadX,
      y: GROUND_Y - 40,
      r: 14,
      isPayload: true,
    });
    ctx.globalAlpha = 1;

    ctx.fillStyle = '#283333';
    ctx.textAlign = 'center';
    ctx.fillText('PAYLOAD START', trial.payloadX, GROUND_Y - 70);

    const labels = ['B', 'S', 'G'];
    const values = [
      trial.metric.bronze,
      trial.metric.silver,
      trial.metric.gold,
    ];

    values.forEach((value, index) => {
      const x = trial.payloadX + value;
      ctx.strokeStyle = '#238F89';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, GROUND_Y - 26);
      ctx.lineTo(x, GROUND_Y);
      ctx.stroke();

      ctx.fillStyle = '#283333';
      ctx.fillText(
        `${labels[index]} ${(value / 20).toFixed(1).replace(/\.0$/, '')} m`,
        x,
        GROUND_Y - 34,
      );
    });
  }

  const spec = trial?.wrecker ||
    (!trial && app.sandboxWrecker
      ? { ax: 640, ay: 100, chain: 460, mass: 300 }
      : null);

  if (spec) {
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = '#283333';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.arc(
      spec.ax,
      spec.ay,
      spec.chain,
      Math.PI / 2 + WRECKER_RELEASE_ANGLE,
      Math.PI / 2 - WRECKER_RELEASE_ANGLE,
    );
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.globalAlpha = 0.65;
    drawWrecker(ctx, {
      ...spec,
      radius: 26,
      point: {
        x: spec.ax + Math.sin(WRECKER_RELEASE_ANGLE) * spec.chain,
        y: spec.ay + Math.cos(WRECKER_RELEASE_ANGLE) * spec.chain,
      },
    });
  }

  ctx.restore();
}

function render(app) {
  const { ctx } = app;
  const world = app.world || titleDemoWorld(app);
  const gap = app.trial && app.trial.gap ? app.trial.gap : null;
  const frozen = app.shotMode || app.screen === SCREEN_RESULTS || app.screen === SCREEN_PAUSED || app.screen === SCREEN_HELP;
  const view = yardView(app);

  // Cream behind the world: a scaled view (tower trials, results) does
  // not cover the whole canvas, and the sky is drawn inside the transform.
  ctx.fillStyle = '#FFF4DC';
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  ctx.save();
  ctx.translate(view.x, view.y);
  ctx.scale(view.scale, view.scale);

  drawWorld(ctx, world, {
    time: frozen ? 0 : app.time,
    gap,
    stressView: app.stressView,
    particles: app.particles,
  });

  drawBuildGuides(app);
  ctx.restore();
  drawHeader(ctx, app.career);
  switch (app.screen) {
    case SCREEN_TITLE:
      drawTitleScreen(ctx, app.career, app.time);
      break;
    case SCREEN_CONTRACTS:
      drawContractsScreen(ctx, app.career, app.openTrials, app.save);
      break;
    case SCREEN_BRIEF:
      drawBriefPanel(ctx, app.run, app.career);
      break;
    case SCREEN_BUILD:
    case SCREEN_SANDBOX:
      if (app.run) drawTrialHud(ctx, app.run, app.session, app.career);
      drawToolbar(ctx, app.session, app.save, app.career, app.run);
      drawPendingBeamGhost(app);
      break;
    case SCREEN_RUN:
      if (app.run) drawTrialHud(ctx, app.run, app.session, app.career);
      drawToolbar(ctx, app.session, app.save, app.career, app.run);
      break;
    case SCREEN_RESULTS:
      if (app.run) drawResultsScreen(ctx, app.run, app.career);
      break;
    case SCREEN_PAUSED:
      drawPausePanel(ctx, app.run);
      break;
    case SCREEN_HELP:
      drawHelpPanel(ctx);
      break;
    default:
      break;
  }
  drawStatusStrip(ctx, app.statusText);
}

// A quiet demo bridge behind the title screen (compiled once, never run).
function titleDemoWorld(app) {
  if (app._demoWorld) return app._demoWorld;
  const trial = trialById('trial-03');
  const session = { placed: spanBridgeBlueprint(), allowance: 720, partsCap: 60 };
  app._demoWorld = compileBuild(session, { grounds: groundsForTrial(trial), windTarget: 0 }, 3);
  return app._demoWorld;
}

// Ghost preview: the beam being placed, from its pending end to the mouse.
// Converted through yardView so the ghost tracks the pointer on a scaled
// tower view (world coords, not screen coords).
function drawPendingBeamGhost(app) {
  const session = app.session;
  if (!session?.pending) return;

  const ctx = app.ctx;
  const view = yardView(app);
  const mouse = screenToWorld(
    app,
    app.input.mouse.x,
    app.input.mouse.y,
  );

  ctx.save();
  ctx.translate(view.x, view.y);
  ctx.scale(view.scale, view.scale);
  ctx.strokeStyle = 'rgba(35,143,137,0.9)';
  ctx.lineWidth = 4;
  ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.moveTo(session.pending.x, session.pending.y);
  ctx.lineTo(mouse.x, mouse.y);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#238F89';
  ctx.beginPath();
  ctx.arc(
    session.pending.x,
    session.pending.y,
    6,
    0,
    Math.PI * 2,
  );
  ctx.fill();
  ctx.restore();
}

// --- input -----------------------------------------------------------------

// Rebuild the live world from the current session after an edit action
// (undo, redo, mirror, copy, delete). Build edits never carry wind.
function recompileBuildWorld(app) {
  app.world = compileBuild(app.session, {
    grounds: app.trial
      ? groundsForTrial(app.trial)
      : [{ x1: 0, y: GROUND_Y, x2: CANVAS_WIDTH }],
    windTarget: 0,
  }, 1);
}

function buyOrSelectPart(app, part) {
  const owned = new Set(app.save.owned);
  // Loaners are free and need no research — but only while any REMAIN.
  // v1.1 checked the loaner TYPE, so an exhausted loaner stayed
  // selectable forever without a license.
  const isLoaner = app.session &&
    (app.session.loanerRemaining[part.id] || 0) > 0;
  if (owned.has(part.id) || isLoaner) {
    app.session.selectedPartId = part.id;
    app.session.pending = null;
    setStatus(app, isLoaner ? `${part.name} selected (LOANER — free). Click to place.` : `${part.name} selected. Click to place.`);
    return;
  }
  const career = app.career;
  const tierNeeded = { 1: 1, 2: 2, 3: 4, 4: 7 }[part.tier];
  if (career.tier.tier < tierNeeded) {
    setStatus(app, `${part.name} needs Foundry Tier ${tierNeeded} (you are Tier ${career.tier.tier}).`);
    app.audio.playAlarm();
    return;
  }
  // The bank is derived (medal earnings - research spent), never a
  // stored total — see progression.js bankBolts.
  const bank = bankBolts(app.save);
  if (bank < part.research) {
    setStatus(app, `${part.name} costs ${part.research} bank bolts — you have ${bank}. Win medals to earn more.`);
    app.audio.playAlarm();
    return;
  }
  if (purchasePartLicense(app.save, part.id)) {
    storeSave(app.storage, app.save);
    app.career = deriveCareer(app.save);
    app.session.selectedPartId = part.id;
    app.session.pending = null;
    app.audio.playCoin();
    setStatus(app, `${part.name} researched for ${part.research} bolts. Click to place.`);
  }
}

// Sandbox wind presets (Tier 6 unlock: "Repeating wind presets").
// W cycles 0 → 200 → 320 px/s² of gust amplitude. Before Tier 6 the key
// explains the lock instead of silently doing nothing (v1.2 bug: the
// tier promised presets that did not exist — windLevel was never changed
// by any input).
function cycleSandboxWind(app) {
  if (app.career.tier.tier < 6) {
    setStatus(app, 'Sandbox wind presets unlock at Foundry Tier 6.');
    app.audio.playAlarm();
    return;
  }

  const current = SANDBOX_WIND_PRESETS.indexOf(app.windLevel);
  app.windLevel = SANDBOX_WIND_PRESETS[(current + 1) % SANDBOX_WIND_PRESETS.length];

  if (app.world) {
    const clock = app.world.tick / TICK_HZ;
    app.world.windTarget =
      app.windLevel * Math.sin(clock * 0.6);
  }

  setStatus(
    app,
    app.windLevel === 0
      ? 'Sandbox wind: OFF. W cycles presets.'
      : `Sandbox gusts: ±${app.windLevel} px/s². W cycles presets.`,
  );
}

function wireInput(app) {
  const input = app.input;
  input.onMouseMove = () => {
    if (app.session && app.session.pending) {
      // Ghost follows the mouse; render() draws it.
    }
  };
  input.onMouseDown = (p, e) => {
    // A staged shot is frozen: no mouse input reaches the scene.
    if (app.shotMode) return;
    app.audio.ensure();
    const x = p.x;
    const y = p.y;
    if (app.screen === SCREEN_TITLE) {
      const hit = hitList(x, y, app.ui.titleButtons);
      if (!hit) return;
      app.audio.playClick();
      if (hit.id === 'continue' || hit.id === 'contracts') app.screen = SCREEN_CONTRACTS;
      else if (hit.id === 'sandbox') startSandbox(app);
      else if (hit.id === 'help') {
        app.returnScreen = SCREEN_TITLE;
        app.screen = SCREEN_HELP;
      }
      return;
    }
    if (app.screen === SCREEN_CONTRACTS) {
      const hit = hitList(x, y, contractsHitRects());
      if (!hit) return;
      app.audio.playClick();
      if (!app.openTrials.has(hit.id)) {
        setStatus(app, `${hit.id} is locked. Earn medals to open it.`);
        return;
      }
      const trial = trialById(hit.id);
      app.trial = trial;
      app.run = createTrialRun(trial, app.save);
      app.screen = SCREEN_BRIEF;
      setStatus(app, `${trial.name}: read the brief, then build.`);
      return;
    }
    if (app.screen === SCREEN_BRIEF) {
      const hit = hitList(x, y, app.ui.briefButtons);
      if (hit) {
        app.audio.playClick();
        startBuild(app, app.trial);
      }
      return;
    }
    if (app.screen === SCREEN_BUILD || app.screen === SCREEN_SANDBOX) {
      if (e.button === 2) {
        app.session.pending = null;
        app.session.selectedUid = null;
        return;
      }
      // Truck-mass chips (span trials, build screen): pick the mass the
      // bridge must carry before placing parts.
      if (app.screen === SCREEN_BUILD && app.trial && app.trial.goal === 'span') {
        const chip = hitList(x, y, truckMassChips(app.trial));
        if (chip) {
          app.audio.playClick();
          app.run.cartMassKg = chip.mass;
          setStatus(app, `Truck mass set to ${chip.mass} kg — heavier pays more (higher Q).`);
          return;
        }
      }
      // Toolbar click?
      if (y >= 652) {
        const slot = hitToolbar(x, y, app.ui);
        if (slot) {
          const part = PARTS_14[slot.index];
          app.audio.playClick();
          buyOrSelectPart(app, part);
        }
        return;
      }
      const part = partById(app.session.selectedPartId);
      if (!part) return;
      // The HUD covers the top of the screen: parts belong in the yard
      // below it. On a scaled tower view the click converts to world
      // coordinates through yardView.
      if (y < 128) {
        setStatus(app, 'Build in the yard below the HUD.');
        return;
      }

      const position = screenToWorld(app, x, y);
      if (
        position.x < 0 ||
        position.x > CANVAS_WIDTH ||
        position.y < 0 ||
        position.y > CANVAS_HEIGHT
      ) {
        setStatus(app, 'Place the part inside the yard.');
        return;
      }

      const res = placePart(
        app.session,
        part,
        position.x,
        position.y,
      );
      if (res.ok) {
        app.audio.playWeldClink();
        app.world = compileBuild(app.session, {
          grounds: app.trial ? groundsForTrial(app.trial) : [{ x1: 0, y: GROUND_Y, x2: CANVAS_WIDTH }],
          windTarget: app.trial ? app.trial.wind || 0 : 0,
        }, 1);
        if (res.reason) setStatus(app, res.reason);
        else setStatus(app, `${part.name} placed. ${buildCost(app.session)}/${app.session.allowance} bolts used.`);
      } else {
        app.audio.playAlarm();
        setStatus(app, res.reason);
      }
      return;
    }
    if (app.screen === SCREEN_RESULTS) {
      const hit = hitList(x, y, app.ui.resultsButtons);
      if (!hit) return;
      app.audio.playClick();
      if (hit.id === 'retry') returnToBuild(app);
      else if (hit.id === 'sandbox') startSandbox(app);
      else if (hit.id === 'contracts') app.screen = SCREEN_CONTRACTS;
      return;
    }
    if (app.screen === SCREEN_PAUSED) {
      const hit = hitList(x, y, app.ui.pauseButtons);
      if (!hit) return;
      app.audio.playClick();
      if (hit.id === 'resume') app.screen = SCREEN_RUN;
      else if (hit.id === 'build') {
        // Return to the build screen with the blueprint intact (see
        // returnToBuild). v1.1 rebuilt an empty session here for trials
        // and crashed on a null trial in the sandbox.
        returnToBuild(app);
      } else if (hit.id === 'restart') startRun(app);
      else if (hit.id === 'contracts') app.screen = SCREEN_CONTRACTS;
      return;
    }
    if (app.screen === SCREEN_HELP) {
      const hit = hitList(x, y, app.ui.helpButtons);
      if (hit) {
        app.audio.playClick();
        app.screen = app.returnScreen || SCREEN_TITLE;
      }
      return;
    }
  };
  input.onKey = (key) => {
    // A staged shot is frozen: no keyboard input reaches the scene.
    if (app.shotMode) return;
    // Lowercase EVERYTHING (v1 only lowercased single chars, so Enter /
    // Escape / Delete / Backspace never matched their lowercase compares
    // and the keys did nothing).
    const k = key.toLowerCase();
    if (app.screen === SCREEN_TITLE && (k === 'enter' || k === ' ')) {
      app.screen = SCREEN_CONTRACTS;
      return;
    }
    if (app.screen === SCREEN_HELP && (k === 'escape' || k === 'h')) {
      app.screen = app.returnScreen || SCREEN_TITLE;
      return;
    }
    if (k === 'h') {
      app.returnScreen = app.screen;
      app.screen = SCREEN_HELP;
      return;
    }
    if (k === 'm') {
      app.save.muted = !app.save.muted;
      app.audio.setMuted(app.save.muted);
      storeSave(app.storage, app.save);
      setStatus(app, app.save.muted ? 'Sound off.' : 'Sound on.');
      return;
    }
    // Navigation BEFORE the build-mode branch: the BUILD/SANDBOX block
    // below returns unconditionally, so Escape handled after it could
    // never leave BUILD or SANDBOX (v1.2 bug — Esc did nothing there).
    if (k === 'escape') {
      if (
        app.screen === SCREEN_CONTRACTS ||
        app.screen === SCREEN_SANDBOX
      ) {
        app.screen = SCREEN_TITLE;
        return;
      }

      if (
        app.screen === SCREEN_BUILD ||
        app.screen === SCREEN_BRIEF ||
        app.screen === SCREEN_RESULTS
      ) {
        app.screen = SCREEN_CONTRACTS;
        return;
      }
    }

    if (
      k === 'w' &&
      (
        app.screen === SCREEN_SANDBOX ||
        (app.screen === SCREEN_RUN && !app.trial)
      )
    ) {
      cycleSandboxWind(app);
      return;
    }

    if (app.screen === SCREEN_BUILD || app.screen === SCREEN_SANDBOX) {
      handleBuildScreenKey(app, k);
      return;
    }
    if (app.screen === SCREEN_RUN) {
      handleRunScreenKey(app, k);
      return;
    }
    if (app.screen === SCREEN_PAUSED && (k === 'escape' || k === ' ')) {
      app.screen = SCREEN_RUN;
      return;
    }
    if (app.screen === SCREEN_RESULTS && k === 'enter') {
      app.screen = SCREEN_CONTRACTS;
      return;
    }
  };
}

// Build / sandbox keyboard: spawn props, pick toolbar parts, run, undo /
// redo, rotate, mirror, delete and copy. Split out of wireInput so the
// navigation keys above stay readable.
function handleBuildScreenKey(app, k) {
  const input = app.input;
  const shifted = input.isDown('Shift');

  // Sandbox digits are reserved for prop spawning. Give the first three
  // toolbar slots alternate keys so every part remains keyboard-selectable.
  if (app.screen === SCREEN_SANDBOX) {
    const sandboxPartSlot =
      k === 'a' ? 0 :
      k === 's' ? 1 :
      k === 'd' ? 2 :
      -1;

    if (sandboxPartSlot >= 0) {
      buyOrSelectPart(app, PARTS_14[sandboxPartSlot]);
      return;
    }
  }

  // Unmodified sandbox digits stage props. Shifted digits must reach
  // the toolbar mapping, including layouts that supply plain digits.
  if (app.screen === SCREEN_SANDBOX && !shifted) {
    if (k === '1' || k === '2') {
      const crate = k === '2';
      const prop = {
        x: 640,
        y: 200,
        px: 640,
        py: 200,
        r: crate ? 22 : 18,
        color: crate ? '#B07A45' : '#238F89',
        isCrate: crate,
      };

      const result = stageSandboxProp(app.session, prop);

      if (!result.ok) {
        app.audio.playAlarm();
        setStatus(app, result.reason);
        return;
      }

      recompileBuildWorld(app);
      setStatus(
        app,
        `${crate ? 'Crate' : 'Ball'} staged. ` +
        'Z undoes; hover + Delete removes.',
      );
      return;
    }

    if (k === '3') {
      app.sandboxWrecker = !app.sandboxWrecker;
      setStatus(
        app,
        app.sandboxWrecker
          ? 'Wrecking ball armed for the next run.'
          : 'Wrecking ball off.',
      );
      return;
    }
  }

  const idx = partIndexForKey(k, input.isDown('Shift'));
  if (idx >= 0 && idx < PARTS_14.length) {
    buyOrSelectPart(app, PARTS_14[idx]);
    return;
  }
  if (k === ' ') {
    startRun(app);
    return;
  }
  // Plain Z undoes and plain Y redoes (the help panel and README
  // promise it; v1 required Ctrl/Cmd+Z, which no player discovers).
  if (k === 'z') {
    if (undoBuild(app.session)) {
      recompileBuildWorld(app);
      setStatus(app, 'Undone.');
    }
    return;
  }
  if (k === 'y') {
    if (redoBuild(app.session)) {
      recompileBuildWorld(app);
      setStatus(app, 'Redone.');
    }
    return;
  }
  if (k === 'q') {
    app.session.angle -= Math.PI / 12;
    return;
  }
  if (k === 'e') {
    app.session.angle += Math.PI / 12;
    return;
  }
  if (k === 'r') {
    app.session.angle += Math.PI / 2;
    return;
  }
  if (k === 'v') {
    if (mirrorSelection(app.session)) {
      recompileBuildWorld(app);
      setStatus(app, 'Mirrored.');
    }
    return;
  }
  // Delete / Copy act on the part under the mouse when nothing is
  // explicitly selected — selectedUid is only ever set to null, so
  // without the hover target these keys could never work (v1 bug).
  const hoverUid = () => {
    if (app.session.selectedUid) return app.session.selectedUid;
    const position = screenToWorld(
      app,
      app.input.mouse.x,
      app.input.mouse.y,
    );
    const under = partUnderMouse(
      app.session,
      position.x,
      position.y,
    );
    return under ? under.uid : null;
  };
  if (k === 'delete' || k === 'backspace') {
    if (app.screen === SCREEN_SANDBOX) {
      const position = screenToWorld(
        app,
        app.input.mouse.x,
        app.input.mouse.y,
      );

      if (
        deleteSandboxPropAt(
          app.session,
          position.x,
          position.y,
        )
      ) {
        recompileBuildWorld(app);
        setStatus(app, 'Prop removed. Z undoes.');
        return;
      }
    }

    const target = hoverUid();
    if (target) {
      if (deletePlaced(app.session, target)) {
        recompileBuildWorld(app);
        setStatus(app, 'Part removed (refunded).');
      } else if (app.session.lastBuildError) {
        app.audio.playAlarm();
        setStatus(app, app.session.lastBuildError);
      }
    }
    return;
  }
  if (k === 'c') {
    const target = hoverUid();
    if (target && copySelection(app.session, target)) {
      recompileBuildWorld(app);
      setStatus(app, 'Copied.');
    }
    return;
  }
}

// Run-screen keyboard: pause, bank a bankable run, light rockets, restart.
function handleRunScreenKey(app, k) {
  if (k === ' ' || k === 'escape' || k === 'p') {
    app.screen = SCREEN_PAUSED;
    return;
  }
  // Enter banks a bankable launch / wreck run (the run keeps going
  // after bronze so the player can chase silver/gold — see trials.js
  // canFinishTrial). Span finishes on crossing; height on its hold.
  if (k === 'enter' && app.run) {
    if (canFinishTrial(app.run)) {
      finishTrialRun(app);
    } else {
      setStatus(app, 'Meet the launch target or complete the wreck settle before finishing.');
    }
    return;
  }
  if (k === 'f') {
    for (const r of app.world.rockets) r.lit = true;
    setStatus(app, 'Rockets lit!');
    return;
  }
  if (k === 'r') {
    startRun(app);
    return;
  }
}
