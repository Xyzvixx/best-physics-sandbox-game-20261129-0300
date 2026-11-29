// Progression test (re-authored for repo-v2): the v1 deadlock (medalCount
// max 12, Tier 3 needs 6 medals but trials 4-6 need Tier 3) must be gone,
// and the bank must be derived (earned - spent), not stored.
import { blankSave } from '../game/src/save.js';
import { medalCount, deriveCareer, awardTrialResult, getTrialAccess, bankBolts, boltsEarned } from '../game/src/progression.js';
import { TRIAL_CONTRACTS_12 } from '../game/src/yards.js';

function fakeRun(trialId, medal, score) {
  const trial = TRIAL_CONTRACTS_12.find((t) => t.id === trialId);
  return { trial, medal, score, metricValue: trial.metric.gold };
}

const save = blankSave();
console.log('blank: medals', medalCount(save), 'bank', bankBolts(save), 'tier', deriveCareer(save).tier.tier);

// Gold trials 1-3: 9 medals, score 121,250 -> Tier 3 must open (needs 6
// medals + 70,000). v1: medalCount was 3 -> stuck at Tier 1.
for (const [id, score] of [['trial-01', 38250], ['trial-02', 41000], ['trial-03', 42000]]) {
  const award = awardTrialResult(save, fakeRun(id, 'gold', score));
  console.log(`award ${id} gold: +${award.bolts} bolts, newMedal=${award.newMedal}`);
}
console.log('after T1-3 gold: medals', medalCount(save), '(expect 9), bank', bankBolts(save), '(expect 240), tier', deriveCareer(save).tier.tier, '(expect 3)');
console.log('open trials include 4-6:', getTrialAccess(save).has('trial-04'), getTrialAccess(save).has('trial-05'), getTrialAccess(save).has('trial-06'));

// Silver on trial-01 (a replay after gold) must pay 0 (already earned).
const replay = awardTrialResult(save, fakeRun('trial-01', 'silver', 25000));
console.log('replay T1 silver after gold: +', replay.bolts, 'bolts (expect 0), medal stays', save.medals['trial-01']);

// Full career: gold everything -> 36 medals, 1,240 earned, Tier 9.
for (const t of TRIAL_CONTRACTS_12) {
  if (!save.medals[t.id]) awardTrialResult(save, fakeRun(t.id, 'gold', 40000));
}
console.log('full gold: medals', medalCount(save), '(expect 36), earned', boltsEarned(save), '(expect 1240), bank', bankBolts(save), '(expect 1240, starters only), tier', deriveCareer(save).tier.tier, '(expect 9), rank', deriveCareer(save).rank.name);
console.log('trial-12 open:', getTrialAccess(save).has('trial-12'));

// Research spending reduces the derived bank.
import { purchasePartLicense } from '../game/src/progression.js';
const bought = purchasePartLicense(save, 'girder');
console.log('buy girder (40):', bought, 'bank now', bankBolts(save), '(expect 1200)');
console.log('save has no stored bolts field:', !('bolts' in save));
