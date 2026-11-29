// SCRAPFORGE — trials.js
//
// One trial run: the state machine that turns a compiled world into a
// score, a medal and a verdict. A run is plain data — no DOM, no audio,
// no storage — so the same code drives the live game, the screenshot
// staging and the Node regression harnesses.
//
// Phases:
//   build    — the run exists but the clock has not started.
//   running  — the sim is live; goals are checked every tick.
//   held     — a height hold or a wreck settle is being judged.
//   done     — the hold finished (height) or the timer/Enter ended it.
//
// Goals:
//   span     — the cart must cross the gap (and stay out of the pit).
//   height   — a point of the supported structure must sit above the
//              bronze line for the whole hold; the medal is set by the
//              lowest height seen during that hold, not the peak.
//   distance — only the payload ball counts; a long static arm is not
//              a launch. Bronze makes the run bankable, it does not end
//              it — the player keeps flying for silver/gold and banks
//              with Enter (or lets the timer end it).
//   survive  — wrecking-ball contacts are judged one settle at a time.
//              A contact is pending until its 2 s settle completes;
//              a failed settle throws its contacts away, a completed
//              one banks them. Nothing is ever scored twice.
//
// Scoring (see config.js for the weights):
//   score = round(30,000Q + 10,000I + 5,000E + 5,000T)
//   Q = measured metric / gold metric, capped at 1.25
//   I = worst integrity seen during the run
//   E = 1 - build bolts used / trial allowance
//   T = 1 - elapsed / time limit
// The medal is the lower of the score medal and the metric medal, so a
// fast, cheap, intact run cannot out-medal its own measurement. A run
// that never reached its goal scores 0.

import {
  TICK_HZ,
  GROUND_Y,
  SCORE_Q_WEIGHT,
  SCORE_I_WEIGHT,
  SCORE_E_WEIGHT,
  SCORE_T_WEIGHT,
  SCORE_MEDAL_BRONZE_FLOOR,
  SCORE_MEDAL_SILVER_FLOOR,
  SCORE_MEDAL_GOLD_FLOOR,
  SCORE_S_FLOOR,
  SCORE_S_INTEGRITY,
} from './config.js';
import { integrity, structureTop, payloadReach } from './physics.js';

export const PHASE_BUILD = 'build';
export const PHASE_RUNNING = 'running';
export const PHASE_HELD = 'held';
export const PHASE_DONE = 'done';

// How long a wreck settle lasts, and how intact the world must stay for
// a settle to count. Both are in the open: the HUD shows the countdown.
const SETTLE_SECONDS = 2;
const SETTLE_INTEGRITY_FLOOR = 0.5;

// A cart counts as across once its centre is one-and-a-half radii past
// the far cliff edge — the whole truck clear of the gap, with half a
// radius to spare. Rolling onto the lip is not crossing it.
const CROSS_CLEARANCE_RADII = 1.5;

const MEDAL_RANK = { bronze: 1, silver: 2, gold: 3 };

// ---------------------------------------------------------------------------
// Run construction
// ---------------------------------------------------------------------------

// A fresh run. The save is accepted for signature compatibility with the
// boot flow; nothing about the career leaks into a run — every field
// starts at its neutral value so a restart can never inherit the last
// attempt's hits, height, reach or crossing.
export function createTrialRun(trial, save) {
  void save;
  return {
    trial,
    phase: PHASE_BUILD,
    elapsed: 0,
    finished: false,
    goalReached: false,

    // Span: the truck mass the player picked in the build HUD.
    cartMassKg: trial.metric.silver,
    partsUsed: 0,
    buildBoltsUsed: 0,
    cartCrossed: false,
    cartProgress: 0,

    // Height: the peak, and the lowest height that survived a hold.
    maxHeight: 0,
    heldMinHeight: Infinity,

    // Distance: the furthest the payload ball has flown.
    maxReach: 0,

    // Survive: contacts arrive as pending hits, become settled hits
    // only when their settle completes. hitsTaken is the HUD total.
    hitsTaken: 0,
    pendingHits: 0,
    settledHits: 0,
    holdLeft: 0,
    settleTarget: 0,
    struckComponent: null,

    // Worst integrity seen at any check (the score's I term).
    minIntegrity: 1,
    brokeAny: false,
    ballContact: false,

    // Results, filled in by finishTrial.
    score: 0,
    scoreParts: { Q: 0, I: 0, E: 0, T: 0 },
    medal: null,
    grade: null,
    verdict: '',
    metricValue: 0,
    boltsEarned: 0,
  };
}

// ---------------------------------------------------------------------------
// Goal checks — called once per tick while the run is live
// ---------------------------------------------------------------------------

// The worst integrity so far, refreshed at every check. Both goal checks
// and the hold judge feed it, so a break at any moment counts.
function noteIntegrity(run, world) {
  const now = integrity(world);
  if (now < run.minIntegrity) run.minIntegrity = now;
}

// The top of the structure that actually took the hit. While no hit has
// been recorded the whole supported structure counts (fixtures and
// hand-built towers); once a component is struck, only that component
// can carry the flag — a second tower standing elsewhere cannot rescue
// a settle, and a low decoy cannot borrow a tall tower's flag.
function flagTop(run, world) {
  const struck = run.struckComponent;
  if (struck && struck.length > 0) {
    return structureTop(world, new Set(struck));
  }
  return structureTop(world);
}

function spanGoal(run, world, cartBall) {
  const trial = run.trial;
  const ball = cartBall || world.balls.find((b) => b.isCart);
  if (!ball) return false;
  const farEnd = trial.gap2 ? trial.gap2[1] : trial.gap[1];
  const span = farEnd - trial.gap[0];
  run.cartProgress = Math.min(
    1,
    Math.max(0, (ball.x - trial.gap[0]) / span),
  );
  if (ball.x > farEnd + (ball.r || 18) * CROSS_CLEARANCE_RADII) {
    run.cartCrossed = true;
    run.goalReached = true;
    return true;
  }
  return false;
}

function heightGoal(run, world) {
  const trial = run.trial;
  const height = GROUND_Y - structureTop(world);
  if (height > run.maxHeight) run.maxHeight = height;
  if (height < trial.metric.bronze) return false;
  // Bronze reached: the hold begins. The medal will be set by the
  // lowest height seen during the hold, so remember where it started.
  run.phase = PHASE_HELD;
  run.holdLeft = trial.holdSeconds || 8;
  run.heldMinHeight = height;
  run.goalReached = true;
  return true;
}

function distanceGoal(run, world) {
  const trial = run.trial;
  const reach = payloadReach(world, trial.payloadX);
  if (reach > run.maxReach) run.maxReach = reach;
  if (reach >= trial.metric.bronze) run.goalReached = true;
  // Bronze only makes the run bankable — it keeps flying for more.
  return false;
}

function surviveGoal(run, world) {
  const trial = run.trial;
  if (run.pendingHits <= 0) return false;
  const height = GROUND_Y - flagTop(run, world);
  if (height < trial.flagHeight) return false;
  // The flag is up and there are unjudged contacts: open a settle for
  // exactly the contacts waiting now. Contacts that arrive mid-settle
  // belong to the next one.
  run.phase = PHASE_HELD;
  run.holdLeft = SETTLE_SECONDS;
  run.settleTarget = run.pendingHits;
  return true;
}

export function checkGoal(run, world, cartBall) {
  if (!run || run.phase !== PHASE_RUNNING) return false;
  if (world) noteIntegrity(run, world);
  switch (run.trial.goal) {
    case 'span': return spanGoal(run, world, cartBall);
    case 'height': return heightGoal(run, world);
    case 'distance': return distanceGoal(run, world);
    case 'survive': return surviveGoal(run, world);
    default: return false;
  }
}

// ---------------------------------------------------------------------------
// Holds and settles — judged once per tick while the run is held
// ---------------------------------------------------------------------------

export function checkHold(run, world) {
  if (!run || run.phase !== PHASE_HELD) return false;
  if (world) noteIntegrity(run, world);
  const trial = run.trial;

  if (trial.goal === 'height') {
    const height = GROUND_Y - structureTop(world);
    if (height > run.maxHeight) run.maxHeight = height;
    if (height < run.heldMinHeight) run.heldMinHeight = height;
    if (height < trial.metric.bronze) {
      // Sagged below bronze mid-hold: the hold is void, try again.
      run.phase = PHASE_RUNNING;
      run.goalReached = false;
      return false;
    }
  } else if (trial.goal === 'survive') {
    const height = GROUND_Y - flagTop(run, world);
    if (height < trial.flagHeight || integrity(world) < SETTLE_INTEGRITY_FLOOR) {
      // The settle failed: its contacts are discarded, never banked.
      // Hits settled by earlier settles stay banked.
      run.pendingHits = Math.max(0, run.pendingHits - run.settleTarget);
      run.settleTarget = 0;
      run.phase = PHASE_RUNNING;
      run.goalReached = run.settledHits >= trial.metric.bronze;
      return false;
    }
  } else {
    return false;
  }

  run.holdLeft -= 1 / TICK_HZ;
  if (run.holdLeft > 0) return false;

  if (trial.goal === 'height') {
    run.phase = PHASE_DONE;
    run.goalReached = true;
    return true;
  }

  // Survive: the settle held — bank the contacts it was judging and go
  // back to running, so the player can chase the next medal or bank.
  run.settledHits += run.settleTarget;
  run.pendingHits = Math.max(0, run.pendingHits - run.settleTarget);
  run.settleTarget = 0;
  run.phase = PHASE_RUNNING;
  run.goalReached = run.settledHits >= trial.metric.bronze;
  return true;
}

// ---------------------------------------------------------------------------
// Banking — can the player end the run now with Enter?
// ---------------------------------------------------------------------------

export function canFinishTrial(run) {
  if (!run || run.finished || run.phase === PHASE_DONE) return false;
  const trial = run.trial;
  if (trial.goal === 'distance') {
    return run.goalReached && run.phase === PHASE_RUNNING;
  }
  if (trial.goal === 'survive') {
    // Banked hits stay bankable even while a later settle is running.
    return (
      run.settledHits >= trial.metric.bronze &&
      (run.phase === PHASE_RUNNING || run.phase === PHASE_HELD)
    );
  }
  // Span ends on the crossing, height ends on its hold.
  return false;
}

// ---------------------------------------------------------------------------
// Wreck hits — only survive trials score them, and only on the structure
// that was actually struck
// ---------------------------------------------------------------------------

export function recordWreckHit(run, ev) {
  if (!run || run.trial.goal !== 'survive') return false;
  if (!ev || !Array.isArray(ev.component) || ev.component.length === 0) {
    return false;
  }
  if (!ev.supported) return false;
  if (typeof ev.componentTop !== 'number') return false;
  // The struck component's top must reach the flag line: a hit on a
  // stump that never held the flag is not a survived hit.
  if (ev.componentTop > GROUND_Y - run.trial.flagHeight) return false;
  // After the first hit, every later hit must touch the same structure.
  // A second tower cannot lend its hits to the first.
  if (run.struckComponent && run.struckComponent.length > 0) {
    const first = run.struckComponent;
    if (!ev.component.some((p) => first.includes(p))) return false;
  } else {
    run.struckComponent = ev.component;
  }
  run.hitsTaken += 1;
  run.pendingHits += 1;
  return true;
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

// The measured metric the score and the medal are both built from.
// Span pays the truck mass only when it crossed; height pays the height
// that survived the whole hold; distance pays the furthest the payload
// flew; survive pays the hits that settled.
function completedMetric(run) {
  switch (run.trial.goal) {
    case 'span':
      return run.cartCrossed ? run.cartMassKg : 0;
    case 'height':
      return Number.isFinite(run.heldMinHeight) ? run.heldMinHeight : 0;
    case 'distance':
      return run.maxReach;
    case 'survive':
      return run.settledHits;
    default:
      return 0;
  }
}

function metricMedal(run, metric) {
  const m = run.trial.metric;
  if (metric >= m.gold) return 'gold';
  if (metric >= m.silver) return 'silver';
  if (metric >= m.bronze) return 'bronze';
  return null;
}

function lowerMedal(a, b) {
  if (!a) return null;
  if (!b) return null;
  return MEDAL_RANK[a] <= MEDAL_RANK[b] ? a : b;
}

export function gradeForResult(score, medal, minIntegrity) {
  if (!medal) return 'D';
  if (
    medal === 'gold' &&
    score >= SCORE_S_FLOOR &&
    minIntegrity >= SCORE_S_INTEGRITY
  ) {
    return 'S';
  }
  if (medal === 'gold') return 'A';
  if (medal === 'silver') return 'B';
  return 'C';
}

function metres(px) {
  return (Math.max(0, px || 0) / 20).toFixed(1).replace(/\.0$/, '');
}

function successVerdict(run) {
  switch (run.trial.goal) {
    case 'span':
      return `The ${run.cartMassKg} kg truck crossed the gap.`;
    case 'height':
      return `Held ${metres(run.heldMinHeight)} m through the full count.`;
    case 'distance':
      return `Payload flew ${metres(run.maxReach)} m.`;
    case 'survive':
      return `Survived ${run.settledHits} hits with the flag still up.`;
    default:
      return 'Trial complete.';
  }
}

function failedVerdict(run) {
  switch (run.trial.goal) {
    case 'span':
      return 'The truck never crossed the gap.';
    case 'height':
      return 'The flag never held.';
    case 'distance':
      return 'The payload fell short of bronze range.';
    case 'survive':
      return 'The flag came down.';
    default:
      return 'Trial failed.';
  }
}

export function finishTrial(run, world) {
  void world;
  const trial = run.trial;
  const metric = completedMetric(run);
  run.metricValue = metric;
  const cap = metricMedal(run, metric);
  if (!run.goalReached || !cap) {
    run.score = 0;
    run.scoreParts = { Q: 0, I: 0, E: 0, T: 0 };
    run.medal = null;
    run.grade = 'D';
    run.verdict = failedVerdict(run);
    return run;
  }
  const q = Math.min(metric / trial.metric.gold, 1.25);
  const parts = {
    Q: SCORE_Q_WEIGHT * q,
    I: SCORE_I_WEIGHT * run.minIntegrity,
    E: SCORE_E_WEIGHT * (1 - run.buildBoltsUsed / trial.allowance),
    T: SCORE_T_WEIGHT * (1 - run.elapsed / trial.timeLimit),
  };
  const score = Math.round(parts.Q + parts.I + parts.E + parts.T);
  run.scoreParts = parts;
  run.score = score;
  const scoreMedal =
    score >= SCORE_MEDAL_GOLD_FLOOR
      ? 'gold'
      : score >= SCORE_MEDAL_SILVER_FLOOR
        ? 'silver'
        : score >= SCORE_MEDAL_BRONZE_FLOOR
          ? 'bronze'
          : null;
  run.medal = lowerMedal(scoreMedal, cap);
  run.grade = gradeForResult(score, run.medal, run.minIntegrity);
  run.verdict = run.medal ? successVerdict(run) : failedVerdict(run);
  return run;
}
