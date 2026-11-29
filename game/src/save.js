// SCRAPFORGE — save.js
// localStorage persistence for career progress: medals, owned parts,
// best scores and best builds per trial. Versioned, with a corruption
// fallback (a bad save is discarded, never crashes the game). The save
// holds player progress only — the simulation never reads it.

import { partById } from './parts.js';
import { TRIAL_CONTRACTS_12 } from './yards.js';
import { SCORE_MAX } from './config.js';

export const SAVE_KEY = 'scrapforge-save-v1';
export const SAVE_VERSION = 1;

const TRIAL_IDS = new Set(TRIAL_CONTRACTS_12.map((t) => t.id));
const STARTER_PARTS = ['scrap-beam', 'cross-brace', 'deck-panel', 'wheel'];
const VALID_MEDALS = new Set(['bronze', 'silver', 'gold']);

// Accessing window.localStorage itself can throw (disabled storage,
// some embedded contexts) — guard it before any guarded save function
// runs, so boot.js never crashes on the load line (v1.1 called
// loadSave(window.localStorage) directly).
export function getLocalStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function blankSave() {
  return {
    version: SAVE_VERSION,
    // No stored bolt total: the bank is DERIVED (bankBolts in
    // progression.js = medal earnings - research spent), so a tampered
    // total cannot lie. Old saves that carry a `bolts` field are read
    // with it ignored.
    owned: [...STARTER_PARTS],
    medals: {}, // trialId -> 'bronze' | 'silver' | 'gold' (best)
    best: {}, // trialId -> best score (number)
    bestMetric: {}, // trialId -> best measured metric
    trialsCleared: {},
    sandboxBuilds: 0,
    totalSnaps: 0,
    muted: false,
  };
}

function isValidScore(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= SCORE_MAX;
}

function isValidMetric(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

// Load: returns a blank save when nothing is stored, storage is missing,
// or the stored JSON is corrupt / the wrong version. Every field is
// validated — a hand-edited save with a fake medal, an infinite score or
// an unknown part id is sanitised, never trusted.
export function loadSave(storage) {
  try {
    if (!storage) return blankSave();
    const raw = storage.getItem(SAVE_KEY);
    if (!raw) return blankSave();
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || data.version !== SAVE_VERSION) {
      return blankSave();
    }
    const save = blankSave();
    if (Array.isArray(data.owned)) {
      save.owned = data.owned.filter((id) => typeof id === 'string' && partById(id));
      for (const starter of STARTER_PARTS) {
        if (!save.owned.includes(starter)) save.owned.push(starter);
      }
    }
    if (data.medals && typeof data.medals === 'object') {
      for (const [id, medal] of Object.entries(data.medals)) {
        // Unknown trial ids are dropped (a hand-edited save cannot
        // invent a trial-13 medal that unlocks tiers).
        if (TRIAL_IDS.has(id) && VALID_MEDALS.has(medal)) {
          save.medals[id] = medal;
          save.trialsCleared[id] = true;
        }
      }
    }
    if (data.best && typeof data.best === 'object') {
      for (const [id, score] of Object.entries(data.best)) {
        // Best scores are capped at SCORE_MAX (a finite but impossible
        // 999,999 passed validation in v1.1).
        if (TRIAL_IDS.has(id) && isValidScore(score)) {
          save.best[id] = Math.round(score);
        }
      }
    }
    if (data.bestMetric && typeof data.bestMetric === 'object') {
      for (const [id, metric] of Object.entries(data.bestMetric)) {
        if (TRIAL_IDS.has(id) && isValidMetric(metric)) save.bestMetric[id] = metric;
      }
    }
    if (data.trialsCleared && typeof data.trialsCleared === 'object') {
      for (const [id, value] of Object.entries(data.trialsCleared)) {
        if (TRIAL_IDS.has(id) && value === true) save.trialsCleared[id] = true;
      }
    }
    if (typeof data.sandboxBuilds === 'number' && Number.isFinite(data.sandboxBuilds)) {
      save.sandboxBuilds = Math.max(0, Math.floor(data.sandboxBuilds));
    }
    if (typeof data.totalSnaps === 'number' && Number.isFinite(data.totalSnaps)) {
      save.totalSnaps = Math.max(0, Math.floor(data.totalSnaps));
    }
    if (typeof data.muted === 'boolean') save.muted = data.muted;
    return save;
  } catch {
    return blankSave();
  }
}

// Save: best-effort only (private mode / full storage must never break play).
export function storeSave(storage, save) {
  try {
    if (!storage) return false;
    storage.setItem(SAVE_KEY, JSON.stringify(save));
    return true;
  } catch {
    return false;
  }
}
