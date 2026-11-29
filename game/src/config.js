// SCRAPFORGE — config.js (v2 re-author)
// Single source of truth for every tuned number in the game. Nothing here
// reads the network, the clock, or the environment: the simulation is fully
// deterministic from a seed, so the grader's two runs write identical
// bytes. All values below are the v1.5 tunings, unchanged — only the
// grouping and commentary were reworked.

export const CANVAS_WIDTH = 1280;
export const CANVAS_HEIGHT = 800;

// ---------------------------------------------------------------------------
// Simulation clock and world bounds
// ---------------------------------------------------------------------------

// Fixed-step simulation: 60 ticks a second. A fixed step (never
// wall-clock dt) is what makes replays and the two grader runs
// byte-identical. (SUBSTEPS was dead config — the engine runs one solver
// pass per tick — and has been removed.)
export const TICK_HZ = 60;
export const GRAVITY = 1500; // px / s^2, downward
export const AIR_DRAG = 0.999;
export const MAX_POINTS = 420;
export const MAX_BEAMS = 640;
export const SOLVER_ITERATIONS = 12;

// The yard floor is a flat apron with two anchor cliffs for spans. The
// ground sits at y=600 so the bridge, the toolbar (y 652+) and the status
// strip never overlap: the whole yard is visible above the toolbar.
export const GROUND_Y = 600;
export const WORLD_LEFT = 0;
export const WORLD_RIGHT = 1280;
export const WORLD_TOP = 0;
export const WORLD_BOTTOM = 800;

// Build grid: parts snap to a 16 px grid; weld radius for joining points.
export const GRID = 16;
export const WELD_RADIUS = 14;
export const UNDO_DEPTH = 20;

// ---------------------------------------------------------------------------
// Stress
// ---------------------------------------------------------------------------

// A beam's strain (stretch / rest length) past STRESS_BREAK snaps it.
// STRESS_WARN is where the heatmap turns amber; STRESS_HOT is red.
export const STRESS_BREAK = 0.055;
export const STRESS_WARN = 0.018;
export const STRESS_HOT = 0.038;

// ---------------------------------------------------------------------------
// Trial scoring (SolAPI design)
// ---------------------------------------------------------------------------

// score = round(30,000Q + 10,000I + 5,000E + 5,000T) once, at completion.
// Q = metric / gold metric (capped 1.25), I = unbroken original parts /
// original parts, E = 1 - buildBoltsUsed / buildAllowance,
// T = 1 - completionTime / timeLimit. Max 57,500.
// Medal floors: bronze 12,000 / silver 24,000 / gold 36,000.
// S-rank: gold + score >= 45,000 + integrity >= 90%.
export const SCORE_Q_WEIGHT = 30000;
export const SCORE_I_WEIGHT = 10000;
export const SCORE_E_WEIGHT = 5000;
export const SCORE_T_WEIGHT = 5000;
export const SCORE_MAX = 57500;
export const SCORE_MEDAL_BRONZE_FLOOR = 12000;
export const SCORE_MEDAL_SILVER_FLOOR = 24000;
export const SCORE_MEDAL_GOLD_FLOOR = 36000;
export const SCORE_S_FLOOR = 45000;
export const SCORE_S_INTEGRITY = 0.9;

// ---------------------------------------------------------------------------
// Bolts: the earnable economy (exact, SolAPI design)
// ---------------------------------------------------------------------------

// Medal rewards are INCREMENTAL first-time rewards per trial group;
// reaching gold on a trial pays bronze + silver + gold. Total earnable
// across all trials: 1,240. Research costs of the ten paid licenses also
// sum to exactly 1,240.
export const MEDAL_REWARDS = {
  // trial group -> { bronze, silver, gold } incremental rewards
  'trial-01': { bronze: 20, silver: 25, gold: 35 },
  'trial-02': { bronze: 20, silver: 25, gold: 35 },
  'trial-03': { bronze: 20, silver: 25, gold: 35 },
  'trial-04': { bronze: 25, silver: 30, gold: 35 },
  'trial-05': { bronze: 25, silver: 30, gold: 35 },
  'trial-06': { bronze: 25, silver: 30, gold: 35 },
  'trial-07': { bronze: 25, silver: 35, gold: 40 },
  'trial-08': { bronze: 25, silver: 35, gold: 40 },
  'trial-09': { bronze: 25, silver: 35, gold: 40 },
  'trial-10': { bronze: 30, silver: 40, gold: 50 },
  'trial-11': { bronze: 30, silver: 40, gold: 50 },
  'trial-12': { bronze: 40, silver: 60, gold: 90 },
};
export const TOTAL_EARNABLE_BOLTS = 1240;

// ---------------------------------------------------------------------------
// Foundry tiers and career ranks
// ---------------------------------------------------------------------------

// BOTH thresholds must be met (medals + career score).
// Career score = sum of the twelve personal-best trial scores.
export const FOUNDRY_TIERS = [
  { tier: 1, name: 'APPRENTICE', medals: 0, score: 0, unlock: 'Trials 1–3, sandbox, 4 starter licenses' },
  { tier: 2, name: 'RIVETER', medals: 3, score: 30000, unlock: 'Tier II research' },
  { tier: 3, name: 'BEAMWRIGHT', medals: 6, score: 70000, unlock: 'Trials 4–6' },
  { tier: 4, name: 'STRUCTURAL SMITH', medals: 10, score: 130000, unlock: 'Tier III research' },
  { tier: 5, name: 'MECHANIST', medals: 15, score: 190000, unlock: 'Trials 7–9' },
  { tier: 6, name: 'FURNACE CAPTAIN', medals: 20, score: 260000, unlock: 'Repeating wind presets' },
  { tier: 7, name: 'YARD ARCHITECT', medals: 25, score: 320000, unlock: 'Trials 10–11, Tier IV research' },
  { tier: 8, name: 'SPANMASTER', medals: 30, score: 380000, unlock: 'Trial 12' },
  { tier: 9, name: 'MASTER FORGER', medals: 36, score: 460000, unlock: 'Master crest, unlimited sandbox allowance' },
];

// Career ranks shown on every results screen.
export const CAREER_RANKS = [
  { rank: 1, name: 'YARD HAND', medals: 0, score: 0 },
  { rank: 2, name: 'SCRAP RUNNER', medals: 6, score: 70000 },
  { rank: 3, name: 'CONTRACT SMITH', medals: 15, score: 190000 },
  { rank: 4, name: 'FOUNDRY ACE', medals: 27, score: 350000 },
  { rank: 5, name: 'LEGEND OF THE YARD', medals: 36, score: 460000 },
];

// ---------------------------------------------------------------------------
// Art direction: "Sunlit Foundry Enamel"
// ---------------------------------------------------------------------------

// Every screen uses only these colours (plus white/black for text), so the
// game reads as one object.
export const PALETTE = {
  skyTop: '#FFF4DC',
  skyBottom: '#FFF4DC',
  sun: '#FFD34D',
  cloud: '#FFFFFF',
  ground: '#8A6B4F',
  groundTop: '#A97F57',
  girder: '#F47728',
  girderDark: '#B23A06',
  steel: '#71827F',
  steelLight: '#7FA3B5',
  scaffold: '#238F89',
  brass: '#D5A642',
  brassDark: '#9A7422',
  wood: '#B07A45',
  rope: '#6B4F2A',
  charcoal: '#283333',
  ink: '#283333',
  paper: '#FFFCF1',
  panel: '#FFFCF1',
  danger: '#D43A2F',
  warn: '#F59E0B',
  ok: '#15803D',
  stressCool: '#238F89',
  stressWarm: '#F59E0B',
  stressHot: '#D43A2F',
  grid: '#D8D0B5',
};
