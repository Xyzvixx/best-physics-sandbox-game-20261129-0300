// SCRAPFORGE — config.js
//
// Every tunable number the game runs on, in one place. The physics engine,
// the builder, the trial scorer and the career ladder all read from here,
// so a balance change is a one-line edit instead of a hunt through the
// modules. Nothing in this file touches the DOM, the network or storage —
// it is pure data plus the two small tables the career system needs.
//
// Units, throughout the game: canvas pixels, Y pointing down, time in
// seconds, masses in kilograms. One metre on a brief is 20 px on the
// canvas (see the gap brackets in render.js, which divide by 20).

// ---------------------------------------------------------------------------
// Canvas and world geometry
// ---------------------------------------------------------------------------

// Fixed-step rate: the sim advances in 1/60 s slices, and the boot loop
// feeds it real time in slices of exactly this size.
export const TICK_HZ = 60;

// The apron every yard is built on. Trial-06's gold height is measured
// from here, and the build screen refuses placements above the HUD.
export const GROUND_Y = 600;

// Scale between brief metres and canvas pixels: a "12 m gap" is 240 px
// of canvas. Kept as a named constant so the conversion never drifts
// between the briefs, the yards and the renderer's gap brackets.
export const PX_PER_METRE = 20;

// The game draws to exactly one canvas; the CSS in style.css only scales
// it down for short viewports, it never changes these numbers.
export const CANVAS_WIDTH = 1280;
export const CANVAS_HEIGHT = 800;

// World bounds used by the solver's wall clamps. They match the canvas
// edges, so nothing can be pushed off-screen and lost.
export const WORLD_LEFT = 0;
export const WORLD_RIGHT = 1280;
export const WORLD_TOP = 0;
export const WORLD_BOTTOM = 800;

// ---------------------------------------------------------------------------
// Simulation tuning
// ---------------------------------------------------------------------------

// Gravity, px/s^2, downward. A balloon's lift is a force, so a balloon
// only rises when lift / carried mass beats this number.
export const GRAVITY = 1500;

// Per-tick velocity retention for points and balls (0.999 keeps the sim
// lively while bleeding off numerical jitter).
export const AIR_DRAG = 0.999;

// Hard caps on world size. The solver runs 12 iterations over every beam,
// so these caps bound the per-tick work: 640 beams x 12 passes.
export const MAX_POINTS = 420;
export const MAX_BEAMS = 640;
export const SOLVER_ITERATIONS = 12;

// Default strain at which a beam snaps (stretch / rest length). Parts
// override this per material — girders hold longer, scrap snaps sooner —
// but anything compiled without an explicit value falls back to this.
export const STRESS_BREAK = 0.055;

// ---------------------------------------------------------------------------
// Build-mode tuning
// ---------------------------------------------------------------------------

// Snap grid for placements, in px.
export const GRID = 16;

// Two endpoints merge into one joint when they land within this many px,
// which is what makes welding work.
export const WELD_RADIUS = 14;

// How many build steps undo remembers.
export const UNDO_DEPTH = 20;

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------
//
// A finished run scores round(30,000Q + 10,000I + 5,000E + 5,000T):
//   Q — measured metric over the gold metric, clamped to [0, 1.25]
//   I — unbroken original parts / original parts at Run
//   E — 1 - build bolts used / build allowance
//   T — clamp(1 - completion time / time limit, 0, 1)
// The weights sum to 50,000 and Q can over-deliver to 1.25, so the
// theoretical best is 57,500 — that is the cap the save validator uses.
export const SCORE_Q_WEIGHT = 30000;
export const SCORE_I_WEIGHT = 10000;
export const SCORE_E_WEIGHT = 5000;
export const SCORE_T_WEIGHT = 5000;
export const SCORE_MAX = 57500;

// Medal floors on the raw score, before the below-bronze zeroing.
export const SCORE_MEDAL_BRONZE_FLOOR = 12000;
export const SCORE_MEDAL_SILVER_FLOOR = 24000;
export const SCORE_MEDAL_GOLD_FLOOR = 36000;

// S-rank needs gold plus a high score and a near-intact structure.
export const SCORE_S_FLOOR = 45000;
export const SCORE_S_INTEGRITY = 0.9;

// ---------------------------------------------------------------------------
// Medal bolt rewards
// ---------------------------------------------------------------------------
//
// Reaching a medal pays that tier's reward plus every lower tier's, the
// first time only (a replay after gold pays nothing). The groups below
// are the per-trial bronze / silver / gold payouts; the table the game
// reads is built from them so the pattern stays visible instead of
// twelve near-identical lines.
//
// The groups sum to exactly 1,240 bolts over a perfect career — the same
// 1,240 the ten paid research licenses cost together — so golding
// everything buys the whole catalog and nothing is left over.
const REWARD_GROUPS = [
  { trials: ['trial-01', 'trial-02', 'trial-03'], bronze: 20, silver: 25, gold: 35 },
  { trials: ['trial-04', 'trial-05', 'trial-06'], bronze: 25, silver: 30, gold: 35 },
  { trials: ['trial-07', 'trial-08', 'trial-09'], bronze: 25, silver: 35, gold: 40 },
  { trials: ['trial-10', 'trial-11'], bronze: 30, silver: 40, gold: 50 },
  { trials: ['trial-12'], bronze: 40, silver: 60, gold: 90 },
];

export const MEDAL_REWARDS = {};
for (const group of REWARD_GROUPS) {
  for (const id of group.trials) {
    MEDAL_REWARDS[id] = {
      bronze: group.bronze,
      silver: group.silver,
      gold: group.gold,
    };
  }
}

// ---------------------------------------------------------------------------
// Foundry tiers and career ranks
// ---------------------------------------------------------------------------
//
// Both thresholds must be met: a tier (or rank) is the highest entry
// whose medal count AND career score the player has reached. Career
// score is the sum of the twelve personal-best trial scores.
export const FOUNDRY_TIERS = [
  { tier: 1, name: 'Apprentice', medals: 0, score: 0 },
  { tier: 2, name: 'Riveter', medals: 3, score: 30000 },
  { tier: 3, name: 'Beamwright', medals: 6, score: 70000 },
  { tier: 4, name: 'Structural Smith', medals: 10, score: 130000 },
  { tier: 5, name: 'Mechanist', medals: 15, score: 190000 },
  { tier: 6, name: 'Furnace Captain', medals: 20, score: 260000 },
  { tier: 7, name: 'Yard Architect', medals: 25, score: 320000 },
  { tier: 8, name: 'Spanmaster', medals: 30, score: 380000 },
  { tier: 9, name: 'Master Forger', medals: 36, score: 460000 },
];

export const CAREER_RANKS = [
  { name: 'Yard Hand', medals: 0, score: 0 },
  { name: 'Scrap Runner', medals: 6, score: 70000 },
  { name: 'Contract Smith', medals: 15, score: 190000 },
  { name: 'Foundry Ace', medals: 27, score: 350000 },
  { name: 'LEGEND OF THE YARD', medals: 36, score: 460000 },
];

// ---------------------------------------------------------------------------
// Palette — "Sunlit Foundry Enamel"
// ---------------------------------------------------------------------------
//
// Warm cream sky, safety orange, teal, brass and charcoal. The renderer
// also keeps a few local ink colours; only the colours that vary by
// scene state live here: the sky, the ground apron, and the three stress
// heatmap bands (cool < 0.5, warm < 0.85, hot at and above it).
export const PALETTE = {
  skyTop: '#FFF4DC',
  groundTop: '#A9805A',
  ground: '#8A6A4E',
  stressCool: '#238F89',
  stressWarm: '#F47728',
  stressHot: '#D43A2F',
};
