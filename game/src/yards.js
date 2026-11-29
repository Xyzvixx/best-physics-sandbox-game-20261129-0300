// SCRAPFORGE — yards.js
// The four yards and the twelve trial contracts. All values are data —
// the sim reads them, never the other way round. Coordinates are canvas
// pixels (1280x800, ground y=600).
//
// Yards:
//  SPAN YARD   — two anchor cliffs with a gap to bridge.
//  TOWER YARD  — flat apron; build up, wind gusts at higher trials.
//  LAUNCH YARD — flat apron with a launch rail; distance is measured in px.
//  WRECK YARD  — flat apron with a crane; the wrecking ball swings in.
//
// Metric triples are the bronze / silver / gold targets:
//  span: truck mass in kg the bridge must carry across (the player picks
//    the mass in the build HUD; default = silver).
//  height: flag height in px above the ground (20 px/m scale — the briefs
//    quote metres, the medal list quotes the same metres, rounded).
//  distance: payload range in px past the launch line.
//  survive: wrecking-ball impacts survived with the flag still standing.
// Goal types: 'span' | 'height' | 'distance' | 'survive'.
// heightTarget: the BRONZE height that completes a tower trial (the
// medal is set by the max height reached, so a taller tower still earns
// silver/gold). allowance: refundable build bolts for this trial.
// partsCap: max parts. timeLimit: seconds of run time before expiry.

import { GROUND_Y } from './config.js';

export const YARDS_4 = {
  span: {
    id: 'span', name: 'SPAN YARD', tagline: 'Mind the gap.',
  },
  tower: {
    id: 'tower', name: 'TOWER YARD', tagline: 'Up, and then up some more.',
  },
  launch: {
    id: 'launch', name: 'LAUNCH YARD', tagline: 'Throw it further than yesterday.',
  },
  wreck: {
    id: 'wreck', name: 'WRECK YARD', tagline: 'Build it. Then try to break it.',
  },
};

// Backwards-compatible alias.
export const YARDS = YARDS_4;

export const TRIAL_CONTRACTS_12 = [
  {
    id: 'trial-01', yard: 'span', name: 'FIRST WELD', num: 1,
    brief: 'Bridge the 12 m gap. Pick a truck mass — heavier pays more.',
    goal: 'span', gap: [480, 720], cartStartX: 380,
    metric: { bronze: 120, silver: 240, gold: 360 },
    allowance: 320, partsCap: 28, timeLimit: 35,
  },
  {
    id: 'trial-02', yard: 'span', name: 'LONG LOAD', num: 2,
    brief: 'Two 10 m gaps. The cart crosses both cliffs or it counts for nothing.',
    goal: 'span', gap: [360, 560], gap2: [720, 920], cartStartX: 260,
    metric: { bronze: 240, silver: 480, gold: 720 },
    allowance: 480, partsCap: 42, timeLimit: 40,
  },
  {
    id: 'trial-03', yard: 'span', name: 'SUNLINE CROSSING', num: 3,
    brief: '24 m of nothing and a truck that trusts your welds.',
    goal: 'span', gap: [400, 880], cartStartX: 300,
    metric: { bronze: 480, silver: 720, gold: 960 },
    allowance: 720, partsCap: 60, timeLimit: 45,
  },
  {
    id: 'trial-04', yard: 'tower', name: 'UPWARDLY MOBILE', num: 4,
    brief: 'Raise a flag 8 / 14 / 20 m high and hold it steady for 8 s.',
    goal: 'height', heightTarget: GROUND_Y - 168, wind: 0,
    metric: { bronze: 168, silver: 280, gold: 392 },
    allowance: 360, partsCap: 36, timeLimit: 30, holdSeconds: 8,
  },
  {
    id: 'trial-05', yard: 'tower', name: 'HIGH IRON', num: 5,
    brief: '14 / 20 / 25 m, in a crosswind. The wind does not negotiate.',
    goal: 'height', heightTarget: GROUND_Y - 280, wind: 260,
    metric: { bronze: 280, silver: 392, gold: 504 },
    allowance: 540, partsCap: 52, timeLimit: 35, holdSeconds: 12,
  },
  {
    id: 'trial-06', yard: 'tower', name: 'NEEDLE IN THE WIND', num: 6,
    brief: '20 / 25 / 28 m. Gusts from both sides, 6 s apart.',
    goal: 'height', heightTarget: GROUND_Y - 392, wind: 320,
    metric: { bronze: 392, silver: 504, gold: 560 },
    allowance: 800, partsCap: 72, timeLimit: 40, holdSeconds: 16,
  },
  {
    id: 'trial-07', yard: 'launch', name: 'COIL COURIER', num: 7,
    brief: 'Launch the payload crate 12 / 20 / 28 m. Two loaner pistons included.',
    goal: 'distance', distanceTarget: 560, payloadX: 200, loaners: ['piston', 'piston'],
    metric: { bronze: 240, silver: 400, gold: 560 },
    allowance: 480, partsCap: 42, timeLimit: 35,
  },
  {
    id: 'trial-08', yard: 'launch', name: 'ROCKET POST', num: 8,
    brief: '20 / 30 / 40 m. One loaner rocket included.',
    goal: 'distance', distanceTarget: 800, payloadX: 200, loaners: ['rocket'],
    metric: { bronze: 400, silver: 600, gold: 800 },
    allowance: 720, partsCap: 58, timeLimit: 45,
  },
  {
    id: 'trial-09', yard: 'launch', name: 'SKY FREIGHT', num: 9,
    brief: '28 / 40 / 52 m in gusting wind. Two loaner balloons included.',
    goal: 'distance', distanceTarget: 1040, payloadX: 200, wind: 200,
    loaners: ['lift-balloon', 'lift-balloon'],
    metric: { bronze: 560, silver: 800, gold: 1040 },
    allowance: 960, partsCap: 72, timeLimit: 60,
  },
  {
    id: 'trial-10', yard: 'wreck', name: 'BELL RINGER', num: 10,
    brief: 'A 180 kg ball swings at your tower. Survive 1 / 2 / 3 hits, flag up.',
    goal: 'survive', hits: 3, flagHeight: 168,
    wrecker: { ax: 640, ay: 120, chain: 420, mass: 180 },
    metric: { bronze: 1, silver: 2, gold: 3 },
    allowance: 720, partsCap: 58, timeLimit: 24,
  },
  {
    id: 'trial-11', yard: 'wreck', name: 'STORM COLUMN', num: 11,
    brief: 'A 300 kg ball, alternating gusts, 2 / 3 / 4 hits. Hold the flag.',
    goal: 'survive', hits: 4, flagHeight: 224, wind: 300,
    wrecker: { ax: 640, ay: 100, chain: 460, mass: 300 },
    metric: { bronze: 2, silver: 3, gold: 4 },
    allowance: 960, partsCap: 72, timeLimit: 32,
  },
  {
    id: 'trial-12', yard: 'span', name: 'THE GRAND SPAN', num: 12,
    brief: '24 m of nothing, a 1,200 kg truck, and a wrecking ball for company.',
    goal: 'span', gap: [400, 880], cartStartX: 300, heavyTruck: true,
    wind: 200,
    // Chain 475 (not 470): the ball's lowest point is y=575, so its
    // bottom (y=601) dips 9 px into the deck zone and genuinely
    // threatens the bridge. At 470 the bottom (y=596) grazed the deck
    // (y=592) by 4 px, and once the v1.2 mass fix stiffened the bridge
    // the deck stopped sagging into the ball — 0 hits in the sim. At
    // 480 the ball hit 42 times and broke 6 beams (integrity 0.88,
    // below the 0.90 S-rank floor); 475 gives 6 hits, 3 breaks, 0.94.
    wrecker: { ax: 640, ay: 100, chain: 475, mass: 300 },
    metric: { bronze: 600, silver: 900, gold: 1200 },
    allowance: 1600, partsCap: 96, timeLimit: 60,
  },
];

// Backwards-compatible alias.
export const TRIALS = TRIAL_CONTRACTS_12;

export function trialById(id) {
  return TRIAL_CONTRACTS_12.find((t) => t.id === id) || null;
}

export function trialsForYard(yardId) {
  return TRIAL_CONTRACTS_12.filter((t) => t.yard === yardId);
}

// Ground segments for a trial: span trials get two cliffs (three when a
// second gap splits the middle island), others the full apron.
// Returns [{x1, y, x2}] in canvas pixels.
export function groundsForTrial(trial) {
  if (trial.goal !== 'span') {
    return [{ x1: 0, y: GROUND_Y, x2: 1280 }];
  }
  const [gapStart, gapEnd] = trial.gap;
  if (trial.gap2) {
    const [gap2Start, gap2End] = trial.gap2;
    return [
      { x1: 0, y: GROUND_Y, x2: gapStart },
      { x1: gapEnd, y: GROUND_Y, x2: gap2Start },
      { x1: gap2End, y: GROUND_Y, x2: 1280 },
    ];
  }
  return [
    { x1: 0, y: GROUND_Y, x2: gapStart },
    { x1: gapEnd, y: GROUND_Y, x2: 1280 },
  ];
}

// The test cart: a heavy ball that drives across a span trial (radius 18,
// motor-driven; see physics.js circle-vs-segment collision). Mass scales
// its radius slightly and its push on the deck.
export function cartSpec(trial, massKg) {
  return {
    x: trial.cartStartX ?? 300,
    y: GROUND_Y - 30,
    heavy: !!trial.heavyTruck,
    massKg: massKg ?? trial.metric.silver,
    radius: 18,
  };
}

// Build a fresh trial world: grounds + wind + wrecker anchor, no parts yet.
export function createTrialWorld(trial, seed) {
  return {
    seed,
    trialId: trial.id,
    grounds: groundsForTrial(trial),
    windTarget: trial.wind || 0,
  };
}

// A sandbox world: full apron, no trial, 4,000 build allowance.
export function createSandboxWorld(seed) {
  return {
    seed,
    trialId: null,
    grounds: [{ x1: 0, y: GROUND_Y, x2: 1280 }],
    windTarget: 0,
  };
}
