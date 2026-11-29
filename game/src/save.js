// SCRAPFORGE — save.js
//
// Career persistence: medals, best scores, owned research licenses and a
// few counters, kept in localStorage as one versioned JSON document.
//
// Two rules shape this file. First, the bank is DERIVED, never stored:
// bank bolts are medal earnings minus research spent (see bankBolts in
// progression.js), so this document carries no `bolts` field at all and a
// tampered total cannot lie. Second, loading never trusts the stored
// document: anything unknown, malformed or out of range is dropped (or
// capped, for scores) and the rest of the career survives — a corrupt
// save starts the player over instead of crashing the game.

import { SCORE_MAX } from './config.js';
import { TRIAL_CONTRACTS_12 } from './yards.js';
import { PARTS_14 } from './parts.js';

// The single localStorage key for the career document, and the schema
// version it must carry. Bump the version when the shape changes; an old
// document is then treated as foreign and replaced by a blank save.
export const SAVE_KEY = 'scrapforge-save-v1';
export const SAVE_VERSION = 1;

// The four Tier I licenses every player starts with — the parts whose
// research cost is zero. Everything else is bought with bank bolts.
const STARTER_LICENSES = ['scrap-beam', 'cross-brace', 'deck-panel', 'wheel'];

// Valid ids, taken from the live catalogs so validation can never drift
// out of sync with the trials and parts the game actually ships.
const KNOWN_TRIALS = new Set(TRIAL_CONTRACTS_12.map((trial) => trial.id));
const KNOWN_PARTS = new Set(PARTS_14.map((part) => part.id));
const KNOWN_MEDALS = new Set(['bronze', 'silver', 'gold']);

// Guarded access to window.localStorage. Reading the property itself can
// throw (private mode, a blocked origin, a host that forbids storage),
// and in Node there is no window at all — so every caller goes through
// here and gets null instead of an exception. A null storage means "play
// without persisting": the game runs fine and simply never saves.
export function getLocalStorage() {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage || null;
  } catch {
    return null;
  }
}

// A fresh career: no medals, no records, starter licenses only.
export function blankSave() {
  return {
    version: SAVE_VERSION,
    medals: {},
    best: {},
    bestMetric: {},
    trialsCleared: {},
    owned: [...STARTER_LICENSES],
    muted: false,
    totalSnaps: 0,
    sandboxBuilds: 0,
  };
}

// --- validation helpers (loadSave only) ------------------------------------

// Copy the entries of a stored map that survive validation, dropping
// anything keyed by an id the game does not know.
function keepKnownEntries(stored, checkValue) {
  const kept = {};
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return kept;
  for (const [id, value] of Object.entries(stored)) {
    if (!KNOWN_TRIALS.has(id)) continue;
    const cleaned = checkValue(value);
    if (cleaned !== undefined) kept[id] = cleaned;
  }
  return kept;
}

function asMedal(value) {
  return KNOWN_MEDALS.has(value) ? value : undefined;
}

function asBestScore(value) {
  // A best score must be a real, non-negative number. An impossible one
  // (above anything the scorer can produce) is capped at SCORE_MAX
  // rather than thrown away — the run behind it still happened.
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return Math.min(value, SCORE_MAX);
}

function asMetric(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return value;
}

function asCleared(value) {
  return value === true ? true : undefined;
}

// Load the career document from storage (or return a blank save when
// there is nothing valid to load). Every failure mode lands on a blank
// save: no storage, no stored document, unparseable JSON, a wrong type,
// or a version from another schema — never an exception, never a
// half-loaded career.
export function loadSave(storage) {
  if (!storage) return blankSave();
  let raw;
  try {
    raw = storage.getItem(SAVE_KEY);
  } catch {
    return blankSave();
  }
  if (!raw) return blankSave();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return blankSave();
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return blankSave();
  if (data.version !== SAVE_VERSION) return blankSave();

  const save = blankSave();
  save.medals = keepKnownEntries(data.medals, asMedal);
  save.best = keepKnownEntries(data.best, asBestScore);
  save.bestMetric = keepKnownEntries(data.bestMetric, asMetric);
  save.trialsCleared = keepKnownEntries(data.trialsCleared, asCleared);

  if (Array.isArray(data.owned)) {
    const owned = [];
    for (const id of data.owned) {
      if (typeof id === 'string' && KNOWN_PARTS.has(id) && !owned.includes(id)) {
        owned.push(id);
      }
    }
    // The starters are always owned, even if an old or edited document
    // dropped them — the toolbar assumes they are there. They go first,
    // in catalog order, ahead of anything else the document stored.
    save.owned = [...STARTER_LICENSES, ...owned.filter((id) => !STARTER_LICENSES.includes(id))];
  }

  if (typeof data.muted === 'boolean') save.muted = data.muted;
  if (typeof data.totalSnaps === 'number' && Number.isFinite(data.totalSnaps)) {
    save.totalSnaps = Math.max(0, Math.floor(data.totalSnaps));
  }
  if (typeof data.sandboxBuilds === 'number' && Number.isFinite(data.sandboxBuilds)) {
    save.sandboxBuilds = Math.max(0, Math.floor(data.sandboxBuilds));
  }

  // Anything else in the document — a stored `bolts` total from an old
  // schema, a foreign field, a typo — is deliberately not copied over.
  return save;
}

// Write the career document to storage. Storage may be absent or may
// refuse the write; either way the game keeps running in memory.
export function storeSave(storage, save) {
  if (!storage) return;
  try {
    storage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    // A full or forbidden store must not interrupt play.
  }
}
