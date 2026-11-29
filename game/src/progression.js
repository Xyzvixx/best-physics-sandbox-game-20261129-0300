// SCRAPFORGE — progression.js
//
// The career: medals, the bolt bank, foundry tiers, career ranks and
// trial access. Everything here derives from the save — the save never
// stores a bolt total, so a hand-edited number cannot lie about what
// the player earned or spent.
//
//   medals: bronze = 1, silver = 2, gold = 3 per trial, 36 in all.
//   bolts:  medal rewards are incremental per trial (bronze, then
//           silver, then gold on top), 1,240 earnable across the
//           twelve contracts — exactly the price of every license.
//   bank:   bolts earned minus research spent on owned licenses.
//   tiers:  1–9, each needing BOTH a medal count and a career score
//           (the sum of the twelve personal-best trial scores).
//   ranks:  1–5, same two-threshold shape, shown on results screens.
//   access: trials open by tier — 1–3 always, 4–6 at Tier 3, 7–9 at
//           Tier 5, 10–11 at Tier 7, 12 at Tier 8.

import { MEDAL_REWARDS, FOUNDRY_TIERS, CAREER_RANKS } from './config.js';
import { partById } from './parts.js';

const MEDAL_POINTS = { bronze: 1, silver: 2, gold: 3 };
const MEDAL_STEPS = ['bronze', 'silver', 'gold'];

// The lowest foundry tier that may open each contract. Mirrors the
// unlock lines in config.js: Tier 3 opens the tower yard, Tier 5 the
// launch yard, Tier 7 the wreck yard, Tier 8 the grand span.
const TRIAL_MIN_TIER = {
  'trial-01': 1,
  'trial-02': 1,
  'trial-03': 1,
  'trial-04': 3,
  'trial-05': 3,
  'trial-06': 3,
  'trial-07': 5,
  'trial-08': 5,
  'trial-09': 5,
  'trial-10': 7,
  'trial-11': 7,
  'trial-12': 8,
};

// ---------------------------------------------------------------------------
// Medal count and bolt earnings — both pure sums over the save
// ---------------------------------------------------------------------------

export function medalCount(save) {
  let total = 0;
  for (const medal of Object.values(save.medals || {})) {
    total += MEDAL_POINTS[medal] || 0;
  }
  return total;
}

// Bolts earned from medals so far. A gold trial pays its bronze reward,
// then its silver, then its gold — so improving a medal pays only the
// steps above the one already held.
export function boltsEarned(save) {
  let total = 0;
  for (const [trialId, medal] of Object.entries(save.medals || {})) {
    const rewards = MEDAL_REWARDS[trialId];
    if (!rewards) continue;
    const steps = MEDAL_POINTS[medal] || 0;
    for (let i = 0; i < steps; i++) {
      total += rewards[MEDAL_STEPS[i]] || 0;
    }
  }
  return total;
}

// The bank is derived, never stored: earnings minus the research cost
// of every license the save owns. Starter parts cost nothing, so a
// fresh save banks exactly 0. Owned ids are deduplicated first — a
// hand-edited save that lists a license twice must not be charged
// twice for it.
export function bankBolts(save) {
  let spent = 0;
  for (const id of new Set(save.owned || [])) {
    const part = partById(id);
    if (part) spent += part.research || 0;
  }
  return boltsEarned(save) - spent;
}

// ---------------------------------------------------------------------------
// Career — tier and rank are the highest rows whose BOTH thresholds
// the player meets (medals and career score together)
// ---------------------------------------------------------------------------

function highestTier(medals, score) {
  let tier = FOUNDRY_TIERS[0];
  for (const candidate of FOUNDRY_TIERS) {
    if (medals >= candidate.medals && score >= candidate.score) {
      tier = candidate;
    }
  }
  return tier;
}

function highestRank(medals, score) {
  let rank = CAREER_RANKS[0];
  for (const candidate of CAREER_RANKS) {
    if (medals >= candidate.medals && score >= candidate.score) {
      rank = candidate;
    }
  }
  return rank;
}

export function deriveCareer(save) {
  const medals = medalCount(save);
  let score = 0;
  for (const value of Object.values(save.best || {})) {
    if (typeof value === 'number' && Number.isFinite(value)) score += value;
  }
  return {
    medals,
    score,
    bank: bankBolts(save),
    tier: highestTier(medals, score),
    rank: highestRank(medals, score),
  };
}

// ---------------------------------------------------------------------------
// Trial results — pay only for improvement, never twice for the same medal
// ---------------------------------------------------------------------------

export function awardTrialResult(save, run) {
  const trialId = run.trial.id;
  const medal = run.medal;
  if (!medal) return { bolts: 0, newMedal: false };

  const previousRank = MEDAL_POINTS[save.medals[trialId]] || 0;
  const newRank = MEDAL_POINTS[medal] || 0;

  // A replay at or below the standing medal earns nothing. A better
  // score still counts toward the career total, and so does a better
  // measured metric.
  if (newRank <= previousRank) {
    if (typeof run.score === 'number' && run.score > (save.best[trialId] || 0)) {
      save.best[trialId] = run.score;
    }
    if (
      typeof run.metricValue === 'number' &&
      run.metricValue > (save.bestMetric[trialId] || 0)
    ) {
      save.bestMetric[trialId] = run.metricValue;
    }
    return { bolts: 0, newMedal: false };
  }

  // Pay the incremental steps above the medal already held: bronze
  // after nothing pays bronze; gold after silver pays gold only.
  const rewards = MEDAL_REWARDS[trialId] || {};
  let bolts = 0;
  for (let i = previousRank; i < newRank; i++) {
    bolts += rewards[MEDAL_STEPS[i]] || 0;
  }

  save.medals[trialId] = medal;
  save.trialsCleared[trialId] = true;
  if (typeof run.score === 'number') {
    save.best[trialId] = Math.max(save.best[trialId] || 0, run.score);
  }
  if (typeof run.metricValue === 'number') {
    save.bestMetric[trialId] = Math.max(
      save.bestMetric[trialId] || 0,
      run.metricValue,
    );
  }
  return { bolts, newMedal: true };
}

// ---------------------------------------------------------------------------
// Licenses and access
// ---------------------------------------------------------------------------

// Buy a part license once, forever. Already owned costs nothing and
// charges nothing; an unknown part or an unaffordable one buys nothing.
export function purchasePartLicense(save, partId) {
  if (save.owned.includes(partId)) return false;
  const part = partById(partId);
  if (!part) return false;
  if (bankBolts(save) < (part.research || 0)) return false;
  save.owned.push(partId);
  return true;
}

// The contracts the player's tier has opened, as a set of trial ids.
export function getTrialAccess(save) {
  const tier = deriveCareer(save).tier.tier;
  const open = new Set();
  for (const [trialId, needed] of Object.entries(TRIAL_MIN_TIER)) {
    if (tier >= needed) open.add(trialId);
  }
  return open;
}
