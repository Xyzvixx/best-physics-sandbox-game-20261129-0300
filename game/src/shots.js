// SCRAPFORGE — shots.js
// Deterministic screenshot staging. Each shot replays the real game —
// real physics, real scoring, real medals — from a fixed seed and a fixed
// command script, then freezes. A shot that cannot reach its acceptance
// state FAILS (readiness stays false); the result is never patched to
// make the screenshot pass.
//
// Routes (query ?shot=):
//   span    -> 00-cover-span.jpg     (trial 3 bridge, truck mid-span)
//   wreck   -> 01-wreck-collapse.jpg (trial 11 tower mid-collapse)
//   build   -> 02-build-toolbar.jpg  (trial 9 launcher, build mode)
//   trial12 -> 03-trial12-results.jpg (trial 12 S-rank results)
//
// Shot mode ignores localStorage writes, disables audio and user commands,
// and uses simulation seed 0x53435250 XOR trial number.

import { GROUND_Y } from './config.js';
import { trialById, groundsForTrial } from './yards.js';
import { compileBuild } from './build.js';
import {
  spanBridgeBlueprint,
  wreckTowerBlueprint,
  launcherBlueprint,
  grandSpanBlueprint,
} from './blueprints.js';
import { startBuild, startRun, advanceGameTick, setStatus } from './boot.js';
import { deriveCareer, awardTrialResult, getTrialAccess } from './progression.js';
import { hashSeed } from './rng.js';

export const SHOT_SCENES = {
  span: { file: '00-cover-span.jpg', trial: 'trial-03' },
  wreck: { file: '01-wreck-collapse.jpg', trial: 'trial-11' },
  build: { file: '02-build-toolbar.jpg', trial: 'trial-09' },
  trial12: { file: '03-trial12-results.jpg', trial: 'trial-12' },
};

const SHOT_SEED_BASE = 0x53435250;
const MAX_TICKS = 1800;
const MAX_TICKS_TRIAL12 = 3600;
const YIELD_EVERY = 240;

function shotSeed(trialId) {
  return (SHOT_SEED_BASE ^ hashSeed(trialId)) >>> 0;
}

// FNV-1a 32-bit hash of a string — a real hash of the sim state, not a
// length. (v1 recorded the positions string's LENGTH as the "hash".)
function fnv1a(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

function fixtureMedals(ids, medal) {
  const out = {};
  for (const id of ids) out[id] = medal;
  return out;
}

function trialIds(count) {
  return Array.from({ length: count }, (_, i) => `trial-${String(i + 1).padStart(2, '0')}`);
}

// Reference career fixtures (in-memory ONLY — shot mode never writes the
// save): the career the screenshots show the player having. The bank is
// DERIVED (bankBolts = medal earnings - research spent on `owned`), never
// a hand-set number — the fixtures must be economically consistent: the
// medals, the best scores and the owned licenses together determine the
// bank and the tier the header shows. v1 hand-set the bank (40/120/50/
// 130), which contradicted the medals it also set.
function applyCareerFixture(app, medals, bestScores, owned) {
  const save = app.save;
  save.medals = { ...medals };
  save.best = { ...bestScores };
  save.bestMetric = {};
  save.owned = ['scrap-beam', 'cross-brace', 'deck-panel', 'wheel', ...owned];
  save.trialsCleared = {};
  for (const id of Object.keys(medals)) save.trialsCleared[id] = true;
  app.career = deriveCareer(save);
  // Open trials derive from the career tier, not from the medal list —
  // v1.1 set openTrials to the medal keys, so the wreck shot (trial 11)
  // ran with trial 11 itself not "open".
  app.openTrials = getTrialAccess(save);
}

// Install a reference blueprint into the session with the loaner flags
// the trial grants (a build that uses a loaner part must mark it, or
// buildCost charges for it and the allowance display lies).
function installShotBlueprint(app, placements) {
  const remaining = {};
  for (const id of app.trial.loaners || []) {
    remaining[id] = (remaining[id] || 0) + 1;
  }
  app.session.placed = placements.map((placed, index) => {
    const isLoaner = (remaining[placed.partId] || 0) > 0;
    if (isLoaner) remaining[placed.partId] -= 1;
    return { ...placed, uid: index + 1, loaner: isLoaner };
  });
  app.session.nextUid = app.session.placed.length + 1;
  app.session.loanerRemaining = remaining;
  app.session.loanerTypes = new Set(app.trial.loaners || []);
}

// Advance the sim until stopWhen fires or maxTicks runs out, yielding to
// the browser every 240 ticks so the tab stays alive. Returns the tick
// index where it stopped (maxTicks when it never fired).
async function runTicks(app, maxTicks, stopWhen) {
  for (let i = 0; i < maxTicks; i++) {
    advanceGameTick(app);
    if (stopWhen && stopWhen(app, i)) return i;
    if (i % YIELD_EVERY === YIELD_EVERY - 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  return maxTicks;
}

function shotMeta(app, name, seed, tick) {
  const scene = SHOT_SCENES[name];
  const run = app.run;
  const meta = {
    name,
    file: scene.file,
    // The seed the world ACTUALLY ran with (session.simSeed), not the
    // computed shot seed — v1.1 reported the computed seed while the
    // world ran on seed 1.
    seed: app.world ? app.world.seed : seed,
    tick,
    score: run ? run.score : null,
    grade: run ? run.grade : null,
    medal: run ? run.medal : null,
    careerScore:
      app.career.score +
      (run && run.score > (app.save.best[run.trial.id] || 0)
        ? run.score - (app.save.best[run.trial.id] || 0)
        : 0),
    stateHash: '',
  };
  // State hash: FNV-1a over the positions of the first 64 points,
  // rounded — proves the frozen frame is a real sim state.
  if (app.world) {
    const positions = app.world.points
      .slice(0, 64)
      .map((p) => `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)}`);
    meta.stateHash = fnv1a(positions.join('|')).toString(16);
  }
  app.shotMeta = meta;
  return meta;
}

// --- per-shot staging ------------------------------------------------------

async function stageSpanShot(app, trial, seed) {
  // Cover: trial 3 bridge, 720 kg truck mid-span, toolbar visible.
  // HUD career (computed): 6 golds = 18 medals, Tier 5 MECHANIST,
  // bank 410 bolts (510 earned - 100 anchor-foot + girder research).
  applyCareerFixture(
    app,
    fixtureMedals(trialIds(6), 'gold'),
    {
      'trial-01': 38250, 'trial-02': 41000, 'trial-03': 42000,
      'trial-04': 38000, 'trial-05': 39000, 'trial-06': 40000,
    },
    ['anchor-foot', 'girder'],
  );
  startBuild(app, trial);
  app.session.simSeed = seed;
  installShotBlueprint(app, spanBridgeBlueprint());
  app.run.cartMassKg = 720;
  startRun(app);
  const tick = await runTicks(app, MAX_TICKS, (a) => {
    const cart = a.cartBall;
    return cart && cart.x >= 630 && cart.x <= 650 && cart.y < GROUND_Y;
  });
  if (tick >= MAX_TICKS) throw new Error('span shot: truck never reached mid-span');
  return shotMeta(app, 'span', seed, tick);
}

async function stageWreckShot(app, trial, seed) {
  // Mid-collapse: trial 11 tower after the ball's counted hit, with at
  // least 3 snapped beams and the top fallen.
  // HUD career (computed): 9 golds = 27 medals, Tier 7 YARD ARCHITECT,
  // bank 590 bolts (810 earned — bronze+silver+gold on trials 1–9 —
  // minus 220 anchor-foot + armored-plate research).
  // v1.1 showed Tier 5 (20 medals) running trial 11, a Tier 7 contract
  // — a Tier 5 player cannot open it.
  const ids = trialIds(9);
  const bestScores = Object.fromEntries(ids.map((id) => [id, 40000]));
  applyCareerFixture(app, fixtureMedals(ids, 'gold'), bestScores, [
    'anchor-foot',
    'armored-plate',
  ]);
  startBuild(app, trial);
  app.session.simSeed = seed;
  installShotBlueprint(app, wreckTowerBlueprint());
  startRun(app);
  const initialTop = app.world.points.reduce((m, p) => Math.min(m, p.y), Infinity);
  const tick = await runTicks(app, MAX_TICKS, (a) => {
    const snapped = a.world.beams.filter((b) => b.broken).length;
    const top = a.world.points.reduce((m, p) => Math.min(m, p.y), Infinity);
    return a.run.hitsTaken >= 1 && snapped >= 3 && top > initialTop + 28;
  });
  if (tick >= MAX_TICKS) {
    throw new Error('wreck shot: no qualifying collapse in 1800 ticks');
  }
  return shotMeta(app, 'wreck', seed, tick);
}

function stageBuildShot(app, trial, seed) {
  // Build mode: trial 9 launcher, half-built, toolbar with all 14 parts.
  // HUD career (computed): 8 golds = 24 medals, Tier 6 FURNACE CAPTAIN,
  // bank 250 bolts (710 earned - 460 launcher research).
  applyCareerFixture(
    app,
    fixtureMedals(trialIds(8), 'gold'),
    {
      'trial-01': 38250, 'trial-02': 41000, 'trial-03': 42000, 'trial-04': 38000,
      'trial-05': 39000, 'trial-06': 40000, 'trial-07': 40500, 'trial-08': 39500,
    },
    ['lift-balloon', 'motor-hub', 'piston', 'rocket'],
  );
  startBuild(app, trial);
  app.session.simSeed = seed;
  installShotBlueprint(app, launcherBlueprint());
  // The build screen renders app.world, so re-compile after placing the
  // reference launcher (startBuild compiled an empty world).
  app.world = compileBuild(
    app.session,
    { grounds: groundsForTrial(trial), windTarget: trial.wind || 0 },
    1,
  );
  app.session.selectedPartId = 'cross-brace';

  // Preview a legal, missing diagonal on the compact launch arm.
  app.session.pending = { x: 160, y: 528 };
  app.input.mouse.x = 176;
  app.input.mouse.y = 496;
  app.screen = 'build';

  setStatus(
    app,
    'Finish the launch-arm diagonal. Space tests the courier; F fires rockets.',
  );
  return shotMeta(app, 'build', seed, 0);
}

async function stageTrial12Shot(app, trial, seed) {
  // Deepest moment: trial 12, 1,440 kg truck, reinforced grand span,
  // S-rank results with the real computed score.
  // HUD career (computed): 11 golds = 33 medals, Tier 8 SPANMASTER,
  // bank 790 bolts (1,050 earned - 260 girder + anchor + armor).
  const prevGold = {
    'trial-01': 36000, 'trial-02': 37500, 'trial-03': 39000,
    'trial-04': 38000, 'trial-05': 39250, 'trial-06': 40500,
    'trial-07': 40000, 'trial-08': 40750, 'trial-09': 41750,
    'trial-10': 41000, 'trial-11': 40500,
  };
  const medals = fixtureMedals(Object.keys(prevGold), 'gold');
  applyCareerFixture(app, medals, prevGold, [
    'anchor-foot',
    'girder',
    'armored-plate',
  ]);
  startBuild(app, trial);
  app.session.simSeed = seed;
  installShotBlueprint(app, grandSpanBlueprint());
  app.run.cartMassKg = 1440;
  startRun(app);
  const tick = await runTicks(app, MAX_TICKS_TRIAL12, (a) => a.screen === 'results');
  if (tick >= MAX_TICKS_TRIAL12) throw new Error('trial12 shot: run never finished');
  const run = app.run;
  if (!run.cartCrossed || !run.ballContact) {
    throw new Error(
      `trial12 shot: crossing=${run.cartCrossed} ballContact=${run.ballContact}`,
    );
  }
  if (run.grade !== 'S') {
    throw new Error(`trial12 shot: grade ${run.grade} (score ${run.score}), need S`);
  }
  // The results card reads the live career: award this run's gold through
  // the REAL award path (in-memory; shot mode never persists it) so the
  // card shows 36/36 medals and the updated bank, exactly as normal play
  // does. v1 hand-set boltsEarned = 190 and patched the save by hand —
  // the award computes the same 190 (gold on trial 12 pays 40+60+90
  // first-time), honestly.
  const award = awardTrialResult(app.save, run);
  run.boltsEarned = award.bolts;
  app.career = deriveCareer(app.save);
  return shotMeta(app, 'trial12', seed, tick);
}

export async function stageShot(app, name) {
  const scene = SHOT_SCENES[name];
  if (!scene) throw new Error(`Unknown shot: ${name}`);
  const seed = shotSeed(scene.trial);
  app.audio.setMuted(true);
  const trial = trialById(scene.trial);

  if (name === 'span') return stageSpanShot(app, trial, seed);
  if (name === 'wreck') return stageWreckShot(app, trial, seed);
  if (name === 'build') return stageBuildShot(app, trial, seed);
  if (name === 'trial12') return stageTrial12Shot(app, trial, seed);

  throw new Error(`No staging for shot: ${name}`);
}

// Re-export for the capture script.
export function markShotReady(app) {
  document.documentElement.dataset.shotReady = 'true';
}
