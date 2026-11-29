// SCRAPFORGE — progression.js
// Career progression: medals, bank bolts, research licenses, foundry tiers
// and career ranks. Everything derives from the save's per-trial records —
// never from separately saved totals, so a tampered total cannot lie.
//
// Bank bolts: sum of incremental medal rewards (see trials.js
// boltsForMedal) minus research spent. Licenses: the four Tier I parts are
// granted; the ten paid licenses cost exactly 1,240 — the same 1,240 a
// perfect career earns.

import { FOUNDRY_TIERS, CAREER_RANKS, MEDAL_REWARDS } from './config.js';
import { PARTS_14, PART_TIERS } from './parts.js';
import { TRIAL_CONTRACTS_12 } from './yards.js';
import { boltsForMedal } from './trials.js';

export const MEDAL_REWARDS_TABLE = MEDAL_REWARDS;
export const FOUNDRY_TIERS_9 = FOUNDRY_TIERS;
export const CAREER_RANKS_5 = CAREER_RANKS;

const MEDAL_ORDER = ['bronze', 'silver', 'gold'];

// Medals earned so far: bronze = 1, silver = 2, gold = 3 per trial —
// 36 medals in total (12 trials x 3). Tier gates and the "36 medals"
// headline count achievements, not merely cleared trials: a player who
// only ever earns bronze on trials 1-3 holds 3 medals, not 3 trials'
// worth of progress. (v1 counted one medal per cleared trial — max 12 —
// which deadlocked progression: Tier 3 needs 6 medals, trials 4-6 need
// Tier 3, so the game was unwinnable past trial 3.)
export function medalCount(save) {
  let count = 0;
  for (const medal of Object.values(save.medals)) {
    if (medal === 'bronze') count += 1;
    else if (medal === 'silver') count += 2;
    else if (medal === 'gold') count += 3;
  }
  return count;
}

// Career score = sum of the twelve personal-best trial scores.
export function careerScore(save) {
  let total = 0;
  for (const score of Object.values(save.best)) total += score;
  return total;
}

// Bank bolts earned from medals, before research spending.
export function boltsEarned(save) {
  let total = 0;
  for (const trial of TRIAL_CONTRACTS_12) {
    const medal = save.medals[trial.id];
    if (!medal) continue;
    total += boltsForMedal(trial.id, medal, null);
  }
  return total;
}

// Bank bolts currently held = earned - spent on research.
export function bankBolts(save) {
  let spent = 0;
  for (const id of save.owned) {
    const part = PARTS_14.find((p) => p.id === id);
    if (part) spent += part.research;
  }
  return Math.max(0, boltsEarned(save) - spent);
}

// Highest foundry tier whose medals AND score thresholds are both met.
export function deriveCareer(save) {
  const medals = medalCount(save);
  const score = careerScore(save);
  let tier = FOUNDRY_TIERS[0];
  for (const candidate of FOUNDRY_TIERS) {
    if (medals >= candidate.medals && score >= candidate.score) tier = candidate;
  }
  let rank = CAREER_RANKS[0];
  for (const candidate of CAREER_RANKS) {
    if (medals >= candidate.medals && score >= candidate.score) rank = candidate;
  }
  return { tier, rank, medals, score, bank: bankBolts(save) };
}

// Award a finished trial to the save. Returns { bolts, newBest, newMedal }.
// Bolts pay only the INCREMENT over the previous best medal. The bank is
// DERIVED (bankBolts: earned - spent), never stored — awarding only
// records the medal/best, so a tampered bolt total cannot lie.
export function awardTrialResult(save, run) {
  const trialId = run.trial.id;
  const prevMedal = save.medals[trialId] || null;
  const prevBest = save.best[trialId] || 0;
  const bolts = boltsForMedal(trialId, run.medal, prevMedal);
  let newMedal = prevMedal;
  if (run.medal && (prevMedal === null || MEDAL_ORDER.indexOf(run.medal) > MEDAL_ORDER.indexOf(prevMedal))) {
    newMedal = run.medal;
  }
  if (newMedal) save.medals[trialId] = newMedal;
  const newBest = run.score > prevBest;
  if (newBest) {
    save.best[trialId] = run.score;
    save.bestMetric[trialId] = run.metricValue || 0;
  }
  // A trial only counts as cleared when the goal was actually reached
  // with a medal — a timed-out or collapsed run must not mark it (v1.1
  // cleared it for any finished run, so a failed attempt unlocked the
  // "first clear" bolt bonus on the next attempt).
  if (run.goalReached && run.medal) {
    save.trialsCleared[trialId] = true;
  }
  return { bolts, newBest, newMedal };
}

// Buy a research license with bank bolts. Returns true on success.
export function purchasePartLicense(save, partId) {
  const part = PARTS_14.find((p) => p.id === partId);
  if (!part) return false;
  if (save.owned.includes(partId)) return true; // already owned
  const career = deriveCareer(save);
  const tierDef = PART_TIERS[part.tier - 1];
  if (career.tier.tier < tierDef.minFoundryTier) return false;
  if (bankBolts(save) < part.research) return false;
  save.owned.push(partId);
  return true;
}

// Which trials are open at this foundry tier?
// T1: 1–3; T3: 4–6; T5: 7–9; T7: 10–11; T8: 12.
export function getTrialAccess(save) {
  const tier = deriveCareer(save).tier.tier;
  const open = new Set(['trial-01', 'trial-02', 'trial-03']);
  const unlock = (minTier, ids) => {
    if (tier >= minTier) ids.forEach((id) => open.add(id));
  };
  unlock(3, ['trial-04', 'trial-05', 'trial-06']);
  unlock(5, ['trial-07', 'trial-08', 'trial-09']);
  unlock(7, ['trial-10', 'trial-11']);
  unlock(8, ['trial-12']);
  return open;
}
