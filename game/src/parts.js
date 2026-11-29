// SCRAPFORGE — parts.js
//
// The fourteen-part catalog: everything the player can weld. Each part
// is one row of data — the build screen, the wallet and the physics
// compiler all read the same row, so a part can never cost one thing
// in the toolbar and weigh another in the sim.
//
// A part row:
//   id, name       — 'scrap-beam', 'Scrap Beam'; the id is the save key.
//   kind           — 'beam' (two clicks, a constraint between two
//                    joints), 'wheel', 'rocket', 'balloon' or 'anchor'
//                    (one click, attached to a joint).
//   material       — what it is made of; the toolbar icon tints steel
//                    grey and everything else safety orange.
//   tier           — research tier 1–4; see PART_TIERS for the
//                    foundry tier each catalog tier needs.
//   research       — bank bolts to own the license forever. The four
//                    tier-1 parts are granted free; the other ten cost
//                    1,240 between them — exactly what a perfect career
//                    earns, so nothing is left over and nothing is
//                    short.
//   build          — bolts a placement costs from the trial allowance
//                    (refunded on delete; loaners cost 0).
//   mass           — kilograms. A beam splits its mass half-and-half
//                    over its two endpoint joints; a point part puts
//                    its whole mass on the joint it hangs from.
//   length         — longest beam the part can be placed as, in pixels
//                    (a placement may stretch to 1.6× this). Point
//                    parts use 0.
//   breakStrain    — stretch past rest length that snaps the beam.
//                    The wrecking ball can only mark beams at 0.10 or
//                    below, so girders and armor hold against it.
//   radius         — wheel / attachment radius in pixels.
//   motor          — wheel drive speed in px/s (0 = free-rolling).
//   thrust         — rocket push in force units while lit.
//   fuelTicks      — rocket burn time, in 1/60 s ticks.
//   lift           — balloon upward pull in force units.
//
// Solver kinds (beamKindForPart): most beams are plain 'girder'
// constraints. A piston breathes (its rest length cycles), a coil
// spring is an XPBD-compliant constraint that stretches far before
// it snaps, and a servo piston holds exactly the length it was
// placed at.

const PART_ROWS = [
  {
    id: 'scrap-beam', name: 'Scrap Beam', kind: 'beam', material: 'scrap',
    tier: 1, research: 0, build: 6, mass: 12, length: 96,
    breakStrain: 0.08,
  },
  {
    id: 'cross-brace', name: 'Cross Brace', kind: 'beam', material: 'scrap',
    tier: 1, research: 0, build: 8, mass: 6, length: 96,
    breakStrain: 0.10,
  },
  {
    id: 'deck-panel', name: 'Deck Panel', kind: 'beam', material: 'wood',
    tier: 1, research: 0, build: 16, mass: 30, length: 96,
    breakStrain: 0.10,
  },
  {
    id: 'wheel', name: 'Wheel', kind: 'wheel', material: 'scrap',
    tier: 1, research: 0, build: 24, mass: 24, length: 0,
    breakStrain: 0.10, radius: 22, motor: 0,
  },
  {
    id: 'girder', name: 'Reinforced Girder', kind: 'beam', material: 'steel',
    tier: 2, research: 40, build: 24, mass: 22, length: 96,
    breakStrain: 0.12,
  },
  {
    id: 'anchor-foot', name: 'Anchor Foot', kind: 'anchor', material: 'steel',
    tier: 2, research: 60, build: 20, mass: 30, length: 0,
    breakStrain: 0.16, radius: 5,
  },
  {
    id: 'motor-hub', name: 'Motor Hub', kind: 'wheel', material: 'steel',
    tier: 2, research: 80, build: 20, mass: 8, length: 0,
    breakStrain: 0.10, radius: 22, motor: 260,
  },
  {
    id: 'piston', name: 'Piston', kind: 'beam', material: 'steel',
    tier: 2, research: 100, build: 48, mass: 24, length: 96,
    breakStrain: 0.10,
  },
  {
    id: 'coil-spring', name: 'Coil Spring', kind: 'beam', material: 'steel',
    tier: 3, research: 100, build: 20, mass: 8, length: 96,
    breakStrain: 0.80,
  },
  {
    id: 'rocket', name: 'Rocket', kind: 'rocket', material: 'steel',
    tier: 3, research: 120, build: 60, mass: 18, length: 0,
    breakStrain: 0.10, radius: 5, thrust: 5200, fuelTicks: 180,
  },
  {
    id: 'lift-balloon', name: 'Lift Balloon', kind: 'balloon', material: 'fabric',
    tier: 3, research: 160, build: 32, mass: 4, length: 0,
    breakStrain: 0.18, radius: 5, lift: 26000,
  },
  {
    id: 'ballast-keel', name: 'Ballast Keel', kind: 'beam', material: 'steel',
    tier: 4, research: 100, build: 36, mass: 180, length: 96,
    breakStrain: 0.16,
  },
  {
    id: 'armored-plate', name: 'Armored Plate', kind: 'beam', material: 'steel',
    tier: 4, research: 160, build: 40, mass: 80, length: 96,
    breakStrain: 0.18,
  },
  {
    id: 'servo-piston', name: 'Servo Piston', kind: 'beam', material: 'steel',
    tier: 4, research: 320, build: 72, mass: 32, length: 96,
    breakStrain: 0.12,
  },
];

// The catalog in toolbar order. Freezing it keeps a stray caller from
// reordering the toolbar by mutating the array.
export const PARTS_14 = Object.freeze(PART_ROWS.map((row) => Object.freeze({ ...row })));

// What each catalog tier needs before its licenses can be bought:
// tier 1 is open from the start, tier 2 needs Foundry Tier 2,
// tier 3 needs Tier 4, tier 4 needs Tier 7.
export const PART_TIERS = Object.freeze([
  Object.freeze({ tier: 1, name: 'Tier I — Scrap', minFoundryTier: 1 }),
  Object.freeze({ tier: 2, name: 'Tier II — Riveted', minFoundryTier: 2 }),
  Object.freeze({ tier: 3, name: 'Tier III — Powered', minFoundryTier: 4 }),
  Object.freeze({ tier: 4, name: 'Tier IV — Heavy', minFoundryTier: 7 }),
]);

// The licenses a new player already owns: the four tier-1 parts.
// The save module grants exactly these; deriving them here keeps the
// two lists from drifting apart.
export const STARTER_PART_IDS = Object.freeze(
  PARTS_14.filter((part) => part.tier === 1).map((part) => part.id),
);

// The catalog row for an id, or undefined when the id is not a part.
// Callers that need a hard failure (save validation, the compiler)
// check the result themselves.
export function partById(id) {
  return PARTS_14.find((part) => part.id === id);
}

// The solver constraint a beam part becomes. Pistons breathe, springs
// comply, servos hold still; every other beam is a plain rigid girder
// constraint whose only personality is its breaking strain.
export function beamKindForPart(part) {
  if (part.id === 'piston') return 'piston';
  if (part.id === 'coil-spring') return 'spring';
  if (part.id === 'servo-piston') return 'servo';
  return 'girder';
}

// Bolt a point part (wheel, rocket, balloon) onto a fresh joint in the
// world and return the pieces the compiler needs to finish the job:
// the new point, and whichever attachment list the part joined. The
// compiler welds the fresh point onto an existing joint when one is
// nearby, so a wheel placed on a beam endpoint rolls with the beam
// instead of falling off on its own.
//
// `addPoint` / `addBeam` arrive as arguments (rather than imports) so
// this stays a pure data-to-world translation with no import cycle
// back into physics.js.
export function instantiatePart(world, part, x, y, angle, addPoint, addBeam) {
  const out = { points: [], wheels: [], rockets: [], balloons: [] };
  if (part.kind !== 'wheel' && part.kind !== 'rocket' && part.kind !== 'balloon') {
    return out;
  }
  const point = addPoint(world, x, y, 1 / Math.max(part.mass, 0.001), part.radius || 5);
  if (!point) return out;
  point.mass = part.mass;
  out.points.push(point);
  if (part.kind === 'wheel') {
    const wheel = {
      point,
      radius: part.radius || 22,
      motor: part.motor || 0,
      spin: 0,
      grip: 0.9,
    };
    world.wheels.push(wheel);
    out.wheels.push(wheel);
  } else if (part.kind === 'rocket') {
    const rocket = {
      point,
      angle: angle || 0,
      thrust: part.thrust || 0,
      fuel: part.fuelTicks || 0,
      fuelMax: part.fuelTicks || 0,
      lit: false,
    };
    world.rockets.push(rocket);
    out.rockets.push(rocket);
  } else {
    const balloon = { point, lift: part.lift || 0, popped: false };
    world.balloons.push(balloon);
    out.balloons.push(balloon);
  }
  return out;
}
