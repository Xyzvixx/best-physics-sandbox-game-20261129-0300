// SCRAPFORGE — main.js
// Entry point: the page loads this module, which boots the game. All
// real work lives in boot.js; this file exists so index.html has one
// obvious module to load (and so the dossier lists a clean entry point).

import { bootScrapforge } from './boot.js';

function mountGame() {
  const canvas = document.getElementById('game');
  const statusEl = document.getElementById('status');
  return bootScrapforge(canvas, statusEl);
}

mountGame();
