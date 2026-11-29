// SCRAPFORGE — yards.js
//
// The twelve trial contracts: what each yard asks the player to build,
// what it pays, and the ground it is built on. Everything here is data —
// no simulation runs in this file. The physics in physics.js and the
// scoring in trials.js read these numbers, so a wrong number here is a
// wrong medal, a wrong truck, or a bridge over the wrong gap.
//
// Units: the yard is drawn in canvas pixels, Y-down, with the apron at
// y = 600. Distances the player reads in metres are converted at
// 20 px per metre; tower heights use 28 px per metre, because a tower
// that only has to reach 6 m still has to look tall next to a 600 px
// yard. Truck masses are plain kilograms, wreck hits are plain counts.
//
// A trial object carries every field the rest of the game needs:
//   id, num        — 'trial-04', 4; the id is the save key.
//   name, yard     — display name; one of span / tower / launch / wreck.
//   brief          — one line shown on the brief panel.
//   goal           — 'span' | 'height' | 'distance' | 'survive'.
//   metric         — { bronze, silver, gold } in the goal's own unit:
//                    kilograms of truck, pixels of height, pixels of
//                    payload range, or survived wrecking-ball hits.
//   allowance      — build bolts the trial lends for parts.
//   partsCap       — most parts the trial allows.
//   timeLimit      — seconds on the clock once the run starts.
//   gap, gap2      — span trials only: [x1, x2] of each pit in the
//                    apron. The cart must cross every gap.
//   heightTarget   — height trials only: the world y of the bronze
//                    height (GROUND_Y minus the bronze metric).
//   holdSeconds    — height trials only: how long the flag must hold.
//   flagHeight     — survive trials only: how high the struck tower's
//                    top must stay, in pixels above the apron.
//   payloadX       — distance trials only: where the payload ball
//                    starts, in world x.
//   wind           — gust amplitude in px/s^2 (0 = still air). The
//                    gusts alternate with a sine over the run clock.
//   loaners        — part ids the trial lends for free, in order.
//   wrecker        — { ax, ay, chain, mass }: the wrecking ball's
//                    pivot, chain length and mass in kilograms.
//   cartStartX     — span trials only: where the truck starts.
//   heavyTruck     — the grand span offers the 1,440 kg overload.

import { GROUND_Y } from './config.js';

// Metres the player reads, in pixels the sim measures. Launch ranges
// are read at 20 px/m; tower heights at 28 px/m.
const PX_PER_METRE = 20;
const HEIGHT_PX_PER_METRE = 28;

// One contract, written out in full. The fields a goal does not use
// are simply left off — trials.js only reads the ones its goal needs.
function contract(def) {
  return { wind: 0, ...def };
}

export const TRIAL_CONTRACTS_12 = [
  contract({
    id: 'trial-01',
    num: 1,
    name: 'FIRST WELD',
    yard: 'span',
    brief: 'Weld a bridge across a 12 m gap and drive the truck over it.',
    goal: 'span',
    metric: { bronze: 120, silver: 240, gold: 360 },
    allowance: 320,
    partsCap: 28,
    timeLimit: 35,
    gap: [480, 720],
    cartStartX: 380,
  }),
  contract({
    id: 'trial-02',
    num: 2,
    name: 'LONG LOAD',
    yard: 'span',
    brief: 'Two 10 m gaps. One bridge has to cross both.',
    goal: 'span',
    metric: { bronze: 240, silver: 480, gold: 720 },
    allowance: 480,
    partsCap: 42,
    timeLimit: 40,
    gap: [360, 560],
    gap2: [720, 920],
    cartStartX: 260,
  }),
  contract({
    id: 'trial-03',
    num: 3,
    name: 'SUNLINE CROSSING',
    yard: 'span',
    brief: 'A 24 m span. Carry the truck across without dropping it.',
    goal: 'span',
    metric: { bronze: 480, silver: 720, gold: 960 },
    allowance: 720,
    partsCap: 60,
    timeLimit: 45,
    gap: [400, 880],
    cartStartX: 300,
  }),
  contract({
    id: 'trial-04',
    num: 4,
    name: 'UPWARDLY MOBILE',
    yard: 'tower',
    brief: 'Raise a flag 8 m above the yard and hold it steady for 8 s.',
    goal: 'height',
    metric: {
      bronze: 6 * HEIGHT_PX_PER_METRE,
      silver: 10 * HEIGHT_PX_PER_METRE,
      gold: 14 * HEIGHT_PX_PER_METRE,
    },
    allowance: 360,
    partsCap: 36,
    timeLimit: 30,
    heightTarget: GROUND_Y - 6 * HEIGHT_PX_PER_METRE,
    holdSeconds: 8,
  }),
  contract({
    id: 'trial-05',
    num: 5,
    name: 'HIGH IRON',
    yard: 'tower',
    brief: 'Raise a flag 14 m and hold it while the gusts come through.',
    goal: 'height',
    metric: {
      bronze: 10 * HEIGHT_PX_PER_METRE,
      silver: 14 * HEIGHT_PX_PER_METRE,
      gold: 18 * HEIGHT_PX_PER_METRE,
    },
    allowance: 540,
    partsCap: 52,
    timeLimit: 35,
    heightTarget: GROUND_Y - 10 * HEIGHT_PX_PER_METRE,
    holdSeconds: 12,
    wind: 120,
  }),
  contract({
    id: 'trial-06',
    num: 6,
    name: 'NEEDLE IN THE WIND',
    yard: 'tower',
    brief: 'Raise a flag 20 m in a hard crosswind and hold it.',
    goal: 'height',
    metric: {
      bronze: 14 * HEIGHT_PX_PER_METRE,
      silver: 18 * HEIGHT_PX_PER_METRE,
      // Gold is 20 m, not 22: at 22 m the gold line sits above the
      // world top and no tower could ever reach it.
      gold: 20 * HEIGHT_PX_PER_METRE,
    },
    allowance: 800,
    partsCap: 72,
    timeLimit: 40,
    heightTarget: GROUND_Y - 14 * HEIGHT_PX_PER_METRE,
    holdSeconds: 16,
    wind: 200,
  }),
  contract({
    id: 'trial-07',
    num: 7,
    name: 'COIL COURIER',
    yard: 'launch',
    brief: 'Shove the payload 28 m down the yard. Two pistons on loan.',
    goal: 'distance',
    metric: {
      bronze: 12 * PX_PER_METRE,
      silver: 20 * PX_PER_METRE,
      gold: 28 * PX_PER_METRE,
    },
    allowance: 480,
    partsCap: 42,
    timeLimit: 35,
    payloadX: 200,
    loaners: ['piston', 'piston'],
  }),
  contract({
    id: 'trial-08',
    num: 8,
    name: 'ROCKET POST',
    yard: 'launch',
    brief: 'Send the payload 40 m. A rocket is on loan — light it with F.',
    goal: 'distance',
    metric: {
      bronze: 20 * PX_PER_METRE,
      silver: 30 * PX_PER_METRE,
      gold: 40 * PX_PER_METRE,
    },
    allowance: 720,
    partsCap: 58,
    timeLimit: 45,
    payloadX: 200,
    loaners: ['rocket'],
  }),
  contract({
    id: 'trial-09',
    num: 9,
    name: 'SKY FREIGHT',
    yard: 'launch',
    brief: 'Send the payload 52 m. Two balloons on loan to lighten the load.',
    goal: 'distance',
    metric: {
      bronze: 28 * PX_PER_METRE,
      silver: 40 * PX_PER_METRE,
      gold: 52 * PX_PER_METRE,
    },
    allowance: 960,
    partsCap: 72,
    timeLimit: 60,
    payloadX: 200,
    loaners: ['lift-balloon', 'lift-balloon'],
    wind: 100,
  }),
  contract({
    id: 'trial-10',
    num: 10,
    name: 'BELL RINGER',
    yard: 'wreck',
    brief: 'Build a tower that stands through the wrecking ball’s hits.',
    goal: 'survive',
    metric: { bronze: 1, silver: 2, gold: 3 },
    allowance: 720,
    partsCap: 58,
    timeLimit: 24,
    flagHeight: 6 * HEIGHT_PX_PER_METRE,
    wrecker: { ax: 640, ay: 100, chain: 460, mass: 180 },
  }),
  contract({
    id: 'trial-11',
    num: 11,
    name: 'STORM COLUMN',
    yard: 'wreck',
    brief: 'A taller tower, a heavier ball, and gusts from both sides.',
    goal: 'survive',
    metric: { bronze: 2, silver: 3, gold: 4 },
    allowance: 960,
    partsCap: 72,
    timeLimit: 32,
    flagHeight: 8 * HEIGHT_PX_PER_METRE,
    wrecker: { ax: 640, ay: 100, chain: 460, mass: 300 },
    wind: 160,
  }),
  contract({
    id: 'trial-12',
    num: 12,
    name: 'THE GRAND SPAN',
    yard: 'span',
    brief: 'A 24 m bridge, a 1,440 kg truck, and the wrecking ball overhead.',
    goal: 'span',
    metric: { bronze: 600, silver: 900, gold: 1200 },
    allowance: 1600,
    partsCap: 96,
    timeLimit: 60,
    gap: [400, 880],
    cartStartX: 300,
    heavyTruck: true,
    wrecker: { ax: 640, ay: 100, chain: 475, mass: 300 },
    wind: 120,
  }),
];

// The contracts of one yard, in number order — the grouping the
// contracts screen shows (span 1, 2, 3, 12; tower 4, 5, 6; launch
// 7, 8, 9; wreck 10, 11), not the numeric order.
export function trialsByYard(yard) {
  return TRIAL_CONTRACTS_12.filter((t) => t.yard === yard);
}

// The contract for an id, or an error naming the id. Every caller in
// the game passes an id that exists; a typo should fail loudly here
// instead of producing a trial with undefined fields halfway through
// a run.
export function trialById(id) {
  const trial = TRIAL_CONTRACTS_12.find((t) => t.id === id);
  if (!trial) throw new Error(`Unknown trial: ${id}`);
  return trial;
}

// The ground a trial builds on: the full apron, cut by the trial's
// gaps. A span gap is simply missing ground — nothing invisible holds
// the cart up over it, so a bridge has to do the work. Trials without
// gaps get the one flat apron segment.
export function groundsForTrial(trial) {
  const gaps = [trial.gap, trial.gap2].filter(Boolean);
  if (gaps.length === 0) {
    return [{ x1: 0, y: GROUND_Y, x2: 1280 }];
  }
  const cuts = [...gaps].sort((a, b) => a[0] - b[0]);
  const grounds = [];
  let left = 0;
  for (const [gx1, gx2] of cuts) {
    if (gx1 > left) grounds.push({ x1: left, y: GROUND_Y, x2: gx1 });
    left = Math.max(left, gx2);
  }
  if (left < 1280) grounds.push({ x1: left, y: GROUND_Y, x2: 1280 });
  return grounds;
}

// The truck a span trial drives: a heavy rolling ball that starts on
// the apron left of the gap, at the mass the player picked (default:
// the trial's silver mass). The radius is fixed — the ball is the
// same truck at every mass; only its weight changes.
export function cartSpec(trial, massKg) {
  return {
    x: trial.cartStartX ?? 300,
    y: GROUND_Y - 18,
    radius: 18,
    massKg: massKg ?? trial.metric.silver,
    heavy: !!trial.heavyTruck,
  };
}
