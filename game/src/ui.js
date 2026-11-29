// SCRAPFORGE — ui.js
// Pure hit-testing and keyboard mapping for the canvas screens. This
// module never draws anything and never touches the simulation: it only
// answers "what is under this point?" and "which toolbar slot does this
// key mean?" so boot.js can route clicks and keys. Every rectangle here
// mirrors the geometry render.js paints, so a button that looks clickable
// is clickable in exactly the same place.
//
// Rectangles are plain objects { id, x, y, w, h } (toolbar slots use
// { index, x, y, w, h }). Hit tests use half-open bounds: the left and
// top edges belong to the rect, the right and bottom edges belong to the
// neighbour, so two adjacent rects never both claim one pixel.

import { CANVAS_WIDTH } from './config.js';
import { TRIAL_CONTRACTS_12 } from './yards.js';

// --- layout numbers (kept in step with render.js) --------------------------

// The toolbar holds 14 slots of 80x88 px with an 8 px gap, centred.
const SLOT_W = 80;
const SLOT_H = 88;
const SLOT_GAP = 8;
const SLOT_Y = 664;
const SLOT_COUNT = 14;

// Truck-mass chips live in the second HUD row: 144 px wide on a 156 px
// pitch, starting at x 180, so the longest label ("OVERLOAD 1440 kg")
// fits inside its chip instead of spilling over the next one.
const CHIP_X0 = 180;
const CHIP_PITCH = 156;
const CHIP_W = 144;
const CHIP_H = 20;
const CHIP_Y = 104;
const OVERLOAD_MAX_KG = 1440;

// Title-screen buttons: a centred 400x40 column starting at y 392.
const TITLE_X = 440;
const TITLE_Y0 = 392;
const TITLE_STEP = 52;
const TITLE_W = 400;
const TITLE_H = 40;

// Results buttons sit in a row under the results card.
const RESULTS_Y = 580;
const RESULTS_W = 236;
const RESULTS_H = 40;

// Pause buttons: a centred 300x40 column.
const PAUSE_X = 490;
const PAUSE_Y0 = 344;
const PAUSE_STEP = 52;
const PAUSE_W = 300;
const PAUSE_H = 40;

function buttonRow(ids, x0, y0, step, w, h, horizontal) {
  return ids.map((id, i) => ({
    id,
    x: horizontal ? x0 + i * step : x0,
    y: horizontal ? y0 : y0 + i * step,
    w,
    h,
  }));
}

function toolbarSlots() {
  const total = SLOT_COUNT * SLOT_W + (SLOT_COUNT - 1) * SLOT_GAP;
  const x0 = Math.round((CANVAS_WIDTH - total) / 2);
  const slots = [];
  for (let i = 0; i < SLOT_COUNT; i++) {
    slots.push({
      index: i,
      x: x0 + i * (SLOT_W + SLOT_GAP),
      y: SLOT_Y,
      w: SLOT_W,
      h: SLOT_H,
    });
  }
  return slots;
}

// The button model for one app: every clickable control on every
// full-screen panel, plus the toolbar slots. boot.js reads these lists
// through hitList / hitToolbar; render.js paints the same rectangles.
export function createUiModel() {
  return {
    titleButtons: buttonRow(
      ['continue', 'contracts', 'sandbox', 'help'],
      TITLE_X, TITLE_Y0, TITLE_STEP, TITLE_W, TITLE_H, false,
    ),
    briefButtons: [{ id: 'build', x: 440, y: 520, w: 400, h: 48 }],
    resultsButtons: buttonRow(
      ['retry', 'sandbox', 'contracts'],
      512, RESULTS_Y, 252, RESULTS_W, RESULTS_H, true,
    ),
    pauseButtons: buttonRow(
      ['resume', 'build', 'restart', 'contracts'],
      PAUSE_X, PAUSE_Y0, PAUSE_STEP, PAUSE_W, PAUSE_H, false,
    ),
    helpButtons: [{ id: 'close', x: 490, y: 580, w: 300, h: 40 }],
    toolbarSlots: toolbarSlots(),
  };
}

// One hit rectangle per trial contract, grouped by yard in columns:
// span, tower, launch, wreck. A card is 250x96 px; cards in a column
// start at y 244 and step 104 px. The trial's own id is the rect id, so
// the click handler can look the contract straight up.
export function contractsHitRects() {
  const yards = ['span', 'tower', 'launch', 'wreck'];
  const rects = [];
  for (let yi = 0; yi < yards.length; yi++) {
    const x = 110 + yi * 280;
    const trials = TRIAL_CONTRACTS_12.filter((t) => t.yard === yards[yi]);
    trials.forEach((trial, i) => {
      rects.push({
        id: trial.id,
        x,
        y: 244 + i * 104,
        w: 250,
        h: 96,
      });
    });
  }
  return rects;
}

// First rectangle containing (x, y), or null. The caller decides what a
// hit means; this only does the geometry.
export function hitList(x, y, rects) {
  if (!Array.isArray(rects)) return null;
  for (const r of rects) {
    if (!r) continue;
    // Accept { w, h } or { width, height } so callers can pass either shape.
    const w = r.w ?? r.width;
    const h = r.h ?? r.height;
    if (w == null || h == null) continue;
    if (x >= r.x && x < r.x + w && y >= r.y && y < r.y + h) return r;
  }
  return null;
}

// Which toolbar slot (if any) sits under (x, y). The model carries the
// slot list, but the standard centred layout is the fallback so a bare
// call still works. Returns the slot object (with .index) or null.
export function hitToolbar(x, y, ui) {
  const slots = ui && Array.isArray(ui.toolbarSlots)
    ? ui.toolbarSlots
    : toolbarSlots();
  return hitList(x, y, slots);
}

// Keyboard → toolbar slot index (0-based), or -1 for anything else.
// Digits 1-9 pick slots 1-9, 0 picks slot 10. The last four slots are
// reached with Shift held: either by the shifted symbols (! @ # $) that
// some layouts report as the key, or by the plain digit together with
// the Shift state the caller passes in.
export function partIndexForKey(key, shifted) {
  if (typeof key !== 'string' || key.length === 0) return -1;
  const shiftedSymbols = { '!': 10, '@': 11, '#': 12, '$': 13 };
  if (Object.prototype.hasOwnProperty.call(shiftedSymbols, key)) {
    return shiftedSymbols[key];
  }
  if (shifted) {
    const shiftedDigits = { 1: 10, 2: 11, 3: 12, 4: 13 };
    if (Object.prototype.hasOwnProperty.call(shiftedDigits, key)) {
      return shiftedDigits[key];
    }
    return -1;
  }
  if (key >= '1' && key <= '9') return key.charCodeAt(0) - '1'.charCodeAt(0);
  if (key === '0') return 9;
  return -1;
}

// Truck-mass chips for a span trial's build screen: bronze, silver and
// gold masses, plus an overload chip when gold x 1.25 is heavier than
// gold (capped at 1,440 kg, the heaviest truck the game offers) — the
// 1,440 kg trial-12 truck is a live build-screen choice, not a hidden
// preset. Each chip carries its mass so the click handler can apply it
// directly.
export function truckMassChips(trial) {
  const masses = [
    trial.metric.bronze,
    trial.metric.silver,
    trial.metric.gold,
  ];
  const ids = ['bronze', 'silver', 'gold'];
  const overload = Math.min(
    OVERLOAD_MAX_KG,
    Math.round(trial.metric.gold * 1.25),
  );
  if (overload > trial.metric.gold) {
    masses.push(overload);
    ids.push('overload');
  }
  return masses.map((mass, i) => ({
    id: ids[i],
    mass,
    x: CHIP_X0 + i * CHIP_PITCH,
    y: CHIP_Y,
    w: CHIP_W,
    h: CHIP_H,
  }));
}
