// SCRAPFORGE — ui.js
// The UI model: every clickable rectangle the renderer draws, in the same
// coordinates, so clicks land where the eye expects. Boot.js asks this
// module "what did the player click?" and acts on the answer; no drawing
// happens here. Buttons mirror the canvas art 1:1, and the aria-live status
// line announces every result for keyboard players.

import { toolbarRects, truckMassChips } from './render.js';

// Re-exported for boot.js: the click handler hit-tests the same rects
// the renderer draws.
export { truckMassChips };

// Contract cards grouped by YARD, not by number — matches
// drawContractsScreen. v1 grouped by number (4 cols x 3 rows), so trial
// 12 (a span trial) showed under the WRECK YARD heading.
const CONTRACTS_BY_YARD = {
  span: ['trial-01', 'trial-02', 'trial-03', 'trial-12'],
  tower: ['trial-04', 'trial-05', 'trial-06'],
  launch: ['trial-07', 'trial-08', 'trial-09'],
  wreck: ['trial-10', 'trial-11'],
};
const YARD_ORDER = ['span', 'tower', 'launch', 'wreck'];
const CARD_W = 250;
const CARD_H = 96;
const CARD_X0 = 110;
const CARD_Y0 = 244;
const CARD_DX = 280;
const CARD_DY = 104;

export function createUiModel() {
  return {
    toolbar: toolbarRects(),
    titleButtons: [
      { id: 'continue', x: 440, y: 392, w: 400, h: 40 },
      { id: 'contracts', x: 440, y: 444, w: 400, h: 40 },
      { id: 'sandbox', x: 440, y: 496, w: 400, h: 40 },
      { id: 'help', x: 440, y: 548, w: 400, h: 40 },
    ],
    contractCards: [], // filled by contractsHitRects()
    briefButtons: [{ id: 'build', x: 440, y: 520, w: 400, h: 48 }],
    resultsButtons: [
      { id: 'retry', x: 512, y: 580, w: 236, h: 40 },
      { id: 'sandbox', x: 764, y: 580, w: 236, h: 40 },
      { id: 'contracts', x: 1016, y: 580, w: 236, h: 40 },
    ],
    pauseButtons: [
      { id: 'resume', x: 490, y: 344, w: 300, h: 40 },
      { id: 'build', x: 490, y: 396, w: 300, h: 40 },
      { id: 'restart', x: 490, y: 448, w: 300, h: 40 },
      { id: 'contracts', x: 490, y: 500, w: 300, h: 40 },
    ],
    helpButtons: [{ id: 'close', x: 490, y: 580, w: 300, h: 40 }],
  };
}

// Cards are 250x96 at y 244 + row*104, one column per yard.
export function contractsHitRects() {
  const rects = [];
  YARD_ORDER.forEach((yard, yi) => {
    CONTRACTS_BY_YARD[yard].forEach((id, i) => {
      rects.push({
        id,
        x: CARD_X0 + yi * CARD_DX,
        y: CARD_Y0 + i * CARD_DY,
        w: CARD_W,
        h: CARD_H,
      });
    });
  });
  return rects;
}

export function hitRect(x, y, rect) {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

export function hitList(x, y, rects) {
  for (const r of rects) {
    if (hitRect(x, y, r)) return r;
  }
  return null;
}

// Toolbar slot for a click: index 0..13, or null when outside the toolbar.
export function hitToolbar(x, y, model) {
  return hitList(x, y, model.toolbar);
}

// Keyboard map (also documented in the help panel). Only keys the game
// actually handles — v1 listed B build / S screenshot / F slow-mo / M
// mirror, none of which exist (F lights rockets, M mutes).
export const SHORTCUTS = {
  ' ': 'run-pause',
  z: 'undo',
  y: 'redo',
  m: 'mute',
  h: 'help',
  escape: 'pause',
  p: 'pause',
  delete: 'delete',
  backspace: 'delete',
  c: 'copy',
  v: 'mirror',
  f: 'rockets',
  q: 'rotate-left',
  e: 'rotate-right',
  r: 'rotate-90',
};

// Shifted digit characters some layouts send ("!", "@", "#", "$").
const SHIFTED_SLOT_KEYS = { '!': 10, '@': 11, '#': 12, $: 13 };

export function partIndexForKey(key, shift) {
  // Shift+1..4 select slots 11-14. A real browser sends the shifted
  // character ("!"), but some automation / layouts send the plain digit
  // with the modifier held — accept both, shift first.
  if (shift && key >= '1' && key <= '4') return 9 + Number(key);
  if (key >= '1' && key <= '9') return Number(key) - 1;
  if (key === '0') return 9;
  if (shift && key in SHIFTED_SLOT_KEYS) return SHIFTED_SLOT_KEYS[key];
  return -1;
}
