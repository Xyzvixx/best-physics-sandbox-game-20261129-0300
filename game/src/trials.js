// SCRAPFORGE — trials.js
// Trial state machine + scoring. One trial run has four phases:
//   BUILD (player welds, allowance + parts cap enforced)
//   RUNNING (the sim runs; the goal is checked every tick)
//   HELD (goal reached; hold timer counts down while the structure stands)
//   DONE (verdict: score, medal, bolts earned, grade letter)
//
// Scoring, once, at completion:
//   score = round(30,000Q + 10,000I + 5,000E + 5,000T), max 57,500.
//   Q = measured metric / gold metric, clamped to [0, 1.25].
//   I = unbroken original parts / original parts at Run.
//   E = 1 - buildBoltsUsed / buildAllowance.
//   T = clamp(1 - completionTime / timeLimit, 0, 1).
// Medal floors: bronze 12,000 / silver 24,000 / gold 36,000.
// Grades: C bronze, B silver, A gold; S = gold + score >= 45,000 +
// integrity >= 90%. A run below bronze scores 0 for career purposes.
// A result must come from measured physics state — never from elapsed
// time alone.

import {
  SCORE_Q_WEIGHT,
  SCORE_I_WEIGHT,
  SCORE_E_WEIGHT,
  SCORE_T_WEIGHT,
  SCORE_MEDAL_BRONZE_FLOOR,
  SCORE_MEDAL_SILVER_FLOOR,
  SCORE_MEDAL_GOLD_FLOOR,
  SCORE_S_FLOOR,
  SCORE_S_INTEGRITY,
  MEDAL_REWARDS,
} from './config.js';
import { integrity, structureTop, payloadReach } from './physics.js';
import { GROUND_Y } from './config.js';
import { clamp } from './math.js';

export const PHASE_BUILD = 'build';
export const PHASE_RUNNING = 'running';
export const PHASE_HELD = 'held';
export const PHASE_DONE = 'done';

const MEDAL_ORDER = [null, 'bronze', 'silver', 'gold'];

export function createTrialRun(trial, save) {
  return {
    trial,
    phase: PHASE_BUILD,
    elapsed: 0, // seconds in RUNNING/HELD
    holdLeft: 0, // seconds of holding still to go
    goalReached: false,
    goalReachedAt: 0,
    brokeAny: false,
    maxHeight: 0, // px above ground reached (tower)
    maxReach: 0, // px past the launch line (launch)
    minIntegrity: 1,
    hitsTaken: 0,
    partsUsed: 0,
    buildBoltsUsed: 0,
    cartMassKg: trial.metric ? trial.metric.silver : 0,
    cartProgress: 0, // 0..1 across the gap (span)
    score: 0,
    scoreParts: { Q: 0, I: 0, E: 0, T: 0 },
    medal: null, // 'bronze' | 'silver' | 'gold'
    grade: null, // 'C' | 'B' | 'A' | 'S' | 'D'
    boltsEarned: 0,
    firstClear: !save.trialsCleared[trial.id],
    cartCrossed: false,
    ballContact: false, // trial 12: the wrecking ball touched the bridge
    heldMinHeight: 0, // tower: lowest height held during the whole hold
    settledHits: 0, // survive: contacts whose settle completed successfully
    pendingHits: 0, // survive: accepted contacts still awaiting judgment
    settleTarget: 0, // snapshot of pendingHits when this settle last restarted
    survivalPoints: null, // survive: joints of the struck flag structure
    verdict: '',
  };
}

export function medalForScore(score) {
  if (score >= SCORE_MEDAL_GOLD_FLOOR) return 'gold';
  if (score >= SCORE_MEDAL_SILVER_FLOOR) return 'silver';
  if (score >= SCORE_MEDAL_BRONZE_FLOOR) return 'bronze';
  return null;
}

export function gradeForResult(score, medal, minIntegrity) {
  if (medal === 'gold' && score >= SCORE_S_FLOOR && minIntegrity >= SCORE_S_INTEGRITY) return 'S';
  if (medal === 'gold') return 'A';
  if (medal === 'silver') return 'B';
  if (medal === 'bronze') return 'C';
  return 'D';
}

// Incremental first-time medal bolts: reaching a medal pays that tier's
// reward plus every lower tier's (bronze 20, then silver +25, gold +35
// for trials 1–3). Replays pay nothing already earned.
export function boltsForMedal(trialId, medal, alreadyMedal) {
  if (!medal) return 0;
  const table = MEDAL_REWARDS[trialId];
  if (!table) return 0;
  const order = ['bronze', 'silver', 'gold'];
  const have = order.indexOf(alreadyMedal || '');
  let bolts = 0;
  for (let i = 0; i < order.length; i++) {
    if (i <= order.indexOf(medal) && i > have) bolts += table[order[i]];
  }
  return bolts;
}

// Q: measured metric over the gold metric, clamped to [0, 1.25].
export function metricQuality(run) {
  const t = run.trial;
  const gold = t.metric.gold;
  if (t.goal === 'span') {
    if (run.cartCrossed) {
      // Heavier truck = higher Q; crossing with the gold mass = 1.0,
      // crossing heavier (up to 1,440 kg) reaches the 1.25 cap.
      return clamp((run.cartMassKg / gold) * 1.0, 0, 1.25);
    }
    // Partial credit: progress across the gap times the mass ratio.
    return clamp(run.cartProgress * (run.cartMassKg / gold), 0, 1);
  }
  if (t.goal === 'height') {
    return clamp(run.maxHeight / gold, 0, 1.25);
  }
  if (t.goal === 'distance') {
    return clamp(run.maxReach / gold, 0, 1.25);
  }
  if (t.goal === 'survive') {
    // Q is the hits the tower STOOD THROUGH (settled), not the hits it
    // took — a hit that collapsed the tower during its settle earns no
    // credit (v1.1 used hitsTaken, so a collapsing tower scored for the
    // hit that destroyed it).
    const base = (run.settledHits || 0) / gold;
    // Surviving with zero breaks earns the 1.25 cap.
    return clamp(base + (run.minIntegrity >= 1 ? 0.25 : 0), 0, 1.25);
  }
  return 0;
}

// Called after the game's contact throttle permits another hit.
// A wreck trial requires contact with a supported, flag-height component;
// separate low decoys cannot supply hits for an untouched tower.
// (v1.3 bug: every wreck-hit incremented hitsTaken, while structureTop
// found the highest supported structure anywhere — a low sacrificial
// structure could take the hits while a separate tower held the flag.)
export function recordWreckHit(run, event) {
  if (run.trial.goal === 'survive') {
    const component = event.component;
    if (
      !event.supported ||
      !Array.isArray(component) ||
      component.length === 0 ||
      !Number.isFinite(event.componentTop) ||
      GROUND_Y - event.componentTop < run.trial.flagHeight
    ) {
      return false;
    }
    if (
      run.survivalPoints &&
      !component.some((point) => run.survivalPoints.has(point))
    ) {
      return false;
    }
    if (!run.survivalPoints) {
      run.survivalPoints = new Set(component);
    }

    // Total contacts and successfully survived contacts are different
    // measurements. A failed settle must not remain eligible for a
    // later award merely because hitsTaken is cumulative.
    run.pendingHits = (run.pendingHits || 0) + 1;
  }

  run.hitsTaken += 1;
  return true;
}

// Goal check, called every tick while RUNNING. Returns true when the goal
// is met (moves the run into HELD with a hold timer, or straight to DONE
// for instant goals like distance).
//
// COMPLETION IS BRONZE, the medal is performance: a bronze-level
// performance must complete the run (a silver/gold performance completes
// it too, and earns the higher medal from the measured metric). v1
// required the GOLD threshold to complete anything, so a bronze/silver
// run timed out and scored 0 — the goal was unreachable for most players.
//
// DISTANCE / SURVIVE DO NOT AUTO-FINISH at bronze (v1.1 did, so a player
// could never reach silver/gold in one run — the run ended the moment
// bronze was touched). Reaching bronze makes the run BANKABLE; the run
// keeps going until the timer expires or the player presses Enter
// (canFinishTrial), so the payload can fly further and the tower can
// take more hits. Span still finishes at once on crossing; height /
// survive still use the HELD settle.
export function checkGoal(run, world, cart) {
  const t = run.trial;
  if (run.phase !== PHASE_RUNNING) return false;
  run.minIntegrity = Math.min(run.minIntegrity, integrity(world));
  const top = structureTop(
    world,
    t.goal === 'survive' ? run.survivalPoints : null,
  );
  run.maxHeight = Math.max(run.maxHeight, GROUND_Y - top);
  // Launch distance measures the PAYLOAD BALL only — a long static arm
  // reaching across the yard is not a launch (v1 measured every point
  // and ball, so a static arm counted as "distance").
  run.maxReach = Math.max(run.maxReach, payloadReach(world, t.payloadX || 0));

  if (t.goal === 'span') {
    // The cart must reach the far cliff (past the gap's far edge).
    const farEdge = t.gap2 ? t.gap2[1] : t.gap[1];
    const gapStart = t.gap[0];
    if (cart) {
      run.cartProgress = clamp((cart.x - gapStart) / (farEdge - gapStart), 0, 1);
      if (cart.x > farEdge + 20) {
        run.cartCrossed = true;
        run.goalReached = true;
        run.holdLeft = 0;
        return true;
      }
    }
    return false;
  }
  if (t.goal === 'height') {
    // heightTarget is the BRONZE height (see yards.js). The medal is set
    // by the height that SURVIVES the hold (see checkHold), so a taller
    // tower still earns silver/gold.
    if (top <= t.heightTarget) {
      run.goalReached = true;
      run.heldMinHeight = GROUND_Y - top;
      run.holdLeft = t.holdSeconds || 8;
      run.phase = PHASE_HELD;
      return true;
    }
    return false;
  }
  if (t.goal === 'distance') {
    // Bronze makes the run bankable; it does NOT stop the payload.
    // The run ends on Enter (canFinishTrial) or the timer.
    run.goalReached = run.maxReach >= t.metric.bronze;
    return false;
  }
  if (t.goal === 'survive') {
    run.goalReached =
      (run.settledHits || 0) >= t.metric.bronze;

    const flagUp =
      top <= GROUND_Y - (t.flagHeight || 0);

    // Judge every new contact, including contacts below the bronze
    // count. Otherwise an early failed contact could wait unjudged
    // until a later contact reaches the medal threshold.
    if ((run.pendingHits || 0) > 0 && flagUp) {
      run.settleTarget = run.pendingHits;
      run.holdLeft = 2;
      run.phase = PHASE_HELD;
      return true;
    }

    return false;
  }
  return false;
}

// Can the player bank this run with Enter? Distance banks its achieved
// range while RUNNING. Survive banks only previously settled hits,
// including while a later hit is still settling — unsettled hits never
// increase the banked metric. Span finishes on crossing and height on its
// hold, so Enter does nothing there. (v1.2 bug: this required goalReached,
// which a new unsettled hit clears — so a survive run with earlier
// settled hits could not be banked during a later settle, and the
// timeout then revoked them.)
export function canFinishTrial(run) {
  if (!run || run.finished) return false;

  if (run.trial.goal === 'distance') {
    return run.phase === PHASE_RUNNING && run.goalReached;
  }

  if (run.trial.goal === 'survive') {
    const active = run.phase === PHASE_RUNNING || run.phase === PHASE_HELD;
    return active && (run.settledHits || 0) >= run.trial.metric.bronze;
  }

  return false;
}

// Hold timer: while HELD, the structure must keep the goal true; if it
// falls apart, the run drops back to RUNNING (the goal must be re-earned).
// minIntegrity is tracked during the hold too — a tower that sheds beams
// while holding must not keep a perfect integrity score.
//
// HEIGHT: the awarded height is the LOWEST height held during the whole
// hold (heldMinHeight), not the peak before it — a tower that spikes to
// gold height and then sags to bronze during the hold earns bronze.
// SURVIVE: a completed settle banks the hits (settledHits) and returns
// to RUNNING so the player can pursue more hits; a failed settle keeps
// the previously banked hits (the collapse is punished by integrity,
// not by wiping the hits already survived).
export function checkHold(run, world) {
  const t = run.trial;
  if (run.phase !== PHASE_HELD) return;

  run.minIntegrity = Math.min(
    run.minIntegrity,
    integrity(world),
  );

  const top = structureTop(
    world,
    t.goal === 'survive' ? run.survivalPoints : null,
  );

  let stillHolding = false;

  if (t.goal === 'height') {
    stillHolding = top <= t.heightTarget + 12;
  } else if (t.goal === 'survive') {
    // Settle: the flag must still be up (12 px of sway allowed) and the
    // structure at least half intact after the qualifying hit.
    stillHolding =
      top <= GROUND_Y - (t.flagHeight || 0) + 12 &&
      run.minIntegrity >= 0.5;
  }

  if (!stillHolding) {
    run.phase = PHASE_RUNNING;
    run.holdLeft = 0;

    if (t.goal === 'survive') {
      // These contacts failed their judgment. Preserve previously
      // settled hits, but never allow failed contacts to be awarded
      // by a later recovery or a later successful contact.
      run.pendingHits = 0;
      run.settleTarget = 0;
      run.goalReached =
        (run.settledHits || 0) >= t.metric.bronze;
    } else {
      // A failed height hold re-earns from scratch.
      run.goalReached = false;
    }

    return;
  }

  if (t.goal === 'height') {
    run.heldMinHeight = Math.min(
      run.heldMinHeight,
      GROUND_Y - top,
    );
  }

  if (
    t.goal === 'survive' &&
    run.pendingHits !== run.settleTarget
  ) {
    // Another accepted contact requires a fresh uninterrupted settle.
    run.settleTarget = run.pendingHits;
    run.holdLeft = 2;
  }

  run.holdLeft -= 1 / 60;
  if (run.holdLeft > 0) return;

  if (t.goal === 'height') {
    // Award the height that survived the entire hold.
    run.maxHeight = run.heldMinHeight;
    run.phase = PHASE_DONE;
    return;
  }

  if (t.goal === 'survive') {
    run.settledHits =
      (run.settledHits || 0) + (run.pendingHits || 0);

    run.pendingHits = 0;
    run.settleTarget = 0;
    run.holdLeft = 0;

    run.goalReached =
      run.settledHits >= t.metric.bronze;

    // Below-bronze contacts may settle successfully, but canFinishTrial
    // still requires the contract's bronze count before banking.
    // Back to RUNNING: the player may bank with Enter or keep going
    // for more hits until the timer expires.
    run.phase = PHASE_RUNNING;
  }
}

// The measured metric that decides the medal: the truck mass that
// crossed, the height that survived the hold, the payload's reach, or
// the hits the tower stood through. The score alone never decides the
// medal (v1.1 let a silver-mass crossing take gold on integrity +
// efficiency + time bonuses, so the advertised numbers meant nothing).
function completedMetric(run) {
  switch (run.trial.goal) {
    case 'span':
      return run.cartCrossed ? run.cartMassKg : 0;
    case 'height':
      return run.maxHeight;
    case 'distance':
      return run.maxReach;
    case 'survive':
      return run.settledHits || 0;
    default:
      return 0;
  }
}

function metricMedal(run) {
  const value = completedMetric(run);
  const metric = run.trial.metric;
  if (value >= metric.gold) return 'gold';
  if (value >= metric.silver) return 'silver';
  if (value >= metric.bronze) return 'bronze';
  return null;
}

// Finish a run: score it from measured state, award the medal + bolts,
// write the verdict line the results screen shows. Called once, when the
// phase becomes DONE or the timer expires.
export function finishTrial(run, world) {
  const t = run.trial;
  const Q = metricQuality(run);
  const I = run.minIntegrity;
  const E = clamp(1 - run.buildBoltsUsed / Math.max(1, t.allowance), 0, 1);
  const T = clamp(1 - run.elapsed / t.timeLimit, 0, 1);
  // The medal is the LOWER of the score medal and the metric medal: a
  // run that never met the advertised metric cannot take a higher medal
  // on bonuses alone.
  const allowedMedal = metricMedal(run);
  let score = 0;
  if (run.goalReached && allowedMedal) {
    score = Math.round(
      SCORE_Q_WEIGHT * Q + SCORE_I_WEIGHT * I + SCORE_E_WEIGHT * E + SCORE_T_WEIGHT * T,
    );
  }
  // Below bronze scores 0 for career purposes.
  if (score < SCORE_MEDAL_BRONZE_FLOOR) score = 0;
  run.score = score;
  run.scoreParts = {
    Q: Math.round(SCORE_Q_WEIGHT * Q),
    I: Math.round(SCORE_I_WEIGHT * I),
    E: Math.round(SCORE_E_WEIGHT * E),
    T: Math.round(SCORE_T_WEIGHT * T),
  };
  const scoreMedal = medalForScore(score);
  const medalIndex = Math.min(
    MEDAL_ORDER.indexOf(scoreMedal),
    MEDAL_ORDER.indexOf(allowedMedal),
  );
  run.medal = score ? MEDAL_ORDER[medalIndex] : null;
  run.grade = gradeForResult(score, run.medal, run.minIntegrity);
  run.boltsEarned = 0; // awarded by progression.js against the save
  if (run.goalReached && run.medal) {
    run.verdict =
      run.medal === 'gold'
        ? 'GOLD — the yard applauds. Nothing broke that mattered.'
        : run.medal === 'silver'
          ? 'SILVER — solid work. Faster or leaner would make it gold.'
          : 'BRONZE — it held. Now make it hold beautifully.';
  } else if (run.goalReached) {
    run.verdict = 'GOAL REACHED — but below bronze. Faster, leaner, stronger.';
  } else {
    run.verdict =
      run.minIntegrity < 0.5
        ? 'COLLAPSED — the yard swept up the pieces. Weld stronger.'
        : 'NOT CLEARED — the goal is still standing there. Try again.';
  }
  return run;
}

// Backwards-compatible alias.
export const finishRun = finishTrial;
