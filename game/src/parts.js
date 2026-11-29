// SCRAPFORGE — parts.js
// The 14-part catalog. Two economies share these numbers:
//  - research (bank bolts): a license bought ONCE, forever, from medal
//    earnings. The four Tier I licenses are granted free. The ten paid
//    licenses cost exactly 1,240 bank bolts combined — the same 1,240 a
//    perfect career earns, so a player who golds everything can own all.
//  - build bolts: a refundable per-trial allowance. Placing a part spends
//    build bolts; deleting it refunds them in full.
//
// What each part becomes in the physics world:
//  - beam parts create two points + a beam (welded to nearby points)
//  - wheel parts create a point + a rolling circle (optional motor)
//  - rocket / balloon parts attach to the nearest point of the structure
//  - anchor parts pin one joint to permitted foundation (invMass 0)
//
// breakStrain: the strain at which a beam snaps (see physics.js).
// mass: heavier parts make heavier points (inverse mass = 1/mass).
// length: the beam length in px at placement (rotatable with Q/E).

export const PARTS_14 = [
  {
    id: 'scrap-beam', name: 'Scrap Beam', tier: 1, research: 0, build: 6,
    kind: 'beam', material: 'girder', length: 96, breakStrain: 0.08, mass: 12,
    blurb: 'Inexpensive general member. Triangles hold — rectangles fold.',
  },
  {
    id: 'cross-brace', name: 'Cross Brace', tier: 1, research: 0, build: 8,
    kind: 'beam', material: 'steel', length: 96, breakStrain: 0.1, mass: 6,
    blurb: 'Lightweight triangulation. The cheapest way to stop a shear.',
  },
  {
    id: 'deck-panel', name: 'Deck Panel', tier: 1, research: 0, build: 16,
    kind: 'beam', material: 'deck', length: 96, breakStrain: 0.1, mass: 30,
    blurb: 'A rolling surface: carts drive across it. Weld it flat.',
  },
  {
    id: 'wheel', name: 'Wheel', tier: 1, research: 0, build: 24,
    kind: 'wheel', material: 'steel', radius: 22, motor: 0, mass: 24,
    blurb: 'Free-rolling circle with an axle port. Bolt it under anything.',
  },
  {
    id: 'girder', name: 'Reinforced Girder', tier: 2, research: 40, build: 24,
    kind: 'beam', material: 'girder', length: 96, breakStrain: 0.12, mass: 22,
    blurb: 'High-load member for the spans that matter.',
  },
  {
    id: 'anchor-foot', name: 'Anchor Foot', tier: 2, research: 60, build: 20,
    kind: 'anchor', material: 'steel', mass: 30,
    blurb: 'Pins one joint to permitted foundation. Foundations start here.',
  },
  {
    id: 'motor-hub', name: 'Motor Hub', tier: 2, research: 80, build: 20,
    kind: 'wheel', material: 'steel', radius: 24, motor: 260, mass: 8,
    blurb: 'A salvaged motor in a hub. Drives its wheel forward on its own.',
  },
  {
    id: 'piston', name: 'Piston', tier: 2, research: 100, build: 48,
    kind: 'beam', material: 'piston', length: 96, breakStrain: 0.1, mass: 24,
    blurb: 'Breathes in and out on a cycle. Legs, launchers, jaws.',
  },
  {
    id: 'coil-spring', name: 'Coil Spring', tier: 3, research: 100, build: 20,
    kind: 'beam', material: 'spring', length: 96, breakStrain: 0.8, mass: 8,
    blurb: 'Stores elastic energy. Stretches far before it ever snaps.',
  },
  {
    id: 'rocket', name: 'Rocket', tier: 3, research: 120, build: 60,
    kind: 'rocket', material: 'brass', thrust: 5200, fuelTicks: 180, mass: 18,
    blurb: '5,200 thrust for 3 s. Point it wisely — it fires once per run.',
  },
  {
    id: 'lift-balloon', name: 'Lift Balloon', tier: 3, research: 160, build: 32,
    kind: 'balloon', material: 'cloth', lift: 26000, mass: 4,
    // Lift is a force: the point's lift acceleration is lift / mass.
    // 2,600 / 4 = 650 px/s^2, below gravity 1,500 — v1.1 balloons could
    // not even lift THEMSELVES, let alone a structure. 26,000 / 4 =
    // 6,500 lifts a lone balloon briskly; welded to a joint carrying one
    // Scrap Beam (~12 kg total) it is 26,000 / 12 = 2,167, still above
    // gravity — a balloon supports itself and one beam's worth.
    blurb: '26,000 of lift. Supports itself and one Scrap Beam.',
  },
  {
    id: 'ballast-keel', name: 'Ballast Keel', tier: 4, research: 100, build: 36,
    kind: 'beam', material: 'steel', length: 96, breakStrain: 0.16, mass: 180,
    blurb: 'A 2 m weighted member. Counterweight and stability in one weld.',
  },
  {
    id: 'armored-plate', name: 'Armored Plate', tier: 4, research: 160, build: 40,
    kind: 'beam', material: 'plate', length: 96, breakStrain: 0.18, mass: 80,
    blurb: 'Impact protection. The wrecking ball meets its match.',
  },
  {
    id: 'servo-piston', name: 'Servo Piston', tier: 4, research: 320, build: 72,
    kind: 'beam', material: 'piston', length: 128, breakStrain: 0.12, mass: 32,
    blurb: 'Masterwork: heavy controlled machinery. Hold any length you set.',
  },
];

// Backwards-compatible alias: the catalog is the same array.
export const PARTS = PARTS_14;

export const PART_TIERS = [
  { tier: 1, name: 'SCRAP', minFoundryTier: 1 },
  { tier: 2, name: 'RIVETED', minFoundryTier: 2 },
  { tier: 3, name: 'FORGED', minFoundryTier: 4 },
  { tier: 4, name: 'MASTERWORK', minFoundryTier: 7 },
];

export function partById(id) {
  return PARTS_14.find((p) => p.id === id) || null;
}

export function isPartOwned(owned, id) {
  return owned.has(id);
}

// Total research cost of the ten paid licenses: exactly 1,240.
export function totalResearchCost() {
  return PARTS_14.reduce((sum, p) => sum + p.research, 0);
}

// The physics kind a part compiles to. Servo pistons are 'servo' (fixed
// rest length), coil springs are 'spring' (a COMPLIANT elastic
// constraint — XPBD, see physics.js solveBeam — it stretches visibly
// under load instead of holding rigid), plain pistons are 'piston'
// (breathing rest length), everything else a 'girder' (rigid distance
// constraint).
export function beamKindForPart(part) {
  if (part.id === 'servo-piston') return 'servo';
  if (part.material === 'piston') return 'piston';
  if (part.material === 'spring') return 'spring';
  return 'girder';
}

// Parts whose research the player's foundry tier unlocks (licenses still
// need buying with bank bolts, except Tier I which is granted).
export function partsForTier(foundryTier) {
  return PARTS_14.filter((p) => {
    const tierDef = PART_TIERS[p.tier - 1];
    return foundryTier >= tierDef.minFoundryTier;
  });
}

function emptyResult() {
  return { points: [], beams: [], wheels: [], rockets: [], balloons: [] };
}

function makeBeamPart(world, part, x, y, angle, addPoint, addBeam) {
  const endX = x + Math.cos(angle) * part.length;
  const endY = y + Math.sin(angle) * part.length;
  const invMass = 1 / Math.max(1, part.mass);
  const first = addPoint(world, x, y, invMass, 4);
  const second = addPoint(world, endX, endY, invMass, 4);
  if (!first || !second) return null;
  const beam = addBeam(world, first, second, beamKindForPart(part), part.breakStrain);
  if (!beam) return null;
  if (part.id === 'servo-piston') {
    // A servo holds its placed length: rest is fixed, not oscillating.
    beam.pistonMin = part.length;
    beam.pistonMax = part.length;
  }
  const out = emptyResult();
  out.points = [first, second];
  out.beams = [beam];
  return out;
}

function makeWheelPart(world, part, x, y, addPoint) {
  const p = addPoint(world, x, y, 1 / Math.max(1, part.mass), part.radius);
  if (!p) return null;
  const wheel = { point: p, radius: part.radius, motor: part.motor || 0, spin: 0, grip: 0.9 };
  world.wheels.push(wheel);
  const out = emptyResult();
  out.points = [p];
  out.wheels = [wheel];
  return out;
}

function makeRocketPart(world, part, x, y, angle, addPoint) {
  const p = addPoint(world, x, y, 1 / Math.max(1, part.mass), 5);
  if (!p) return null;
  const rocket = {
    point: p, angle, thrust: part.thrust,
    fuel: part.fuelTicks, fuelMax: part.fuelTicks, lit: false,
  };
  world.rockets.push(rocket);
  const out = emptyResult();
  out.points = [p];
  out.rockets = [rocket];
  return out;
}

function makeBalloonPart(world, part, x, y, addPoint) {
  const p = addPoint(world, x, y, 1 / Math.max(1, part.mass), 5);
  if (!p) return null;
  const balloon = { point: p, lift: part.lift, popped: false };
  world.balloons.push(balloon);
  const out = emptyResult();
  out.points = [p];
  out.balloons = [balloon];
  return out;
}

function makeAnchorPart(world, x, y, addPoint) {
  const p = addPoint(world, x, y, 0, 5);
  if (!p) return null;
  const out = emptyResult();
  out.points = [p];
  return out;
}

// Instantiate a part's physics in a world at (x, y) with an angle (for
// beams: the beam runs from (x, y) at `angle` for `length` px). Returns
// { points, beams, wheels, rockets, balloons } created, or null when the
// world is at capacity. The build layer handles welding to nearby points.
// Beam kinds: piston breathes (rest length oscillates), spring is a full
// constraint that stretches far before snapping (NOT a tension-only
// rope), servo holds the length it was placed at (a piston that does not
// breathe — its blurb promises "hold any length you set").
export function instantiatePart(world, part, x, y, angle, addPoint, addBeam) {
  switch (part.kind) {
    case 'beam':
      return makeBeamPart(world, part, x, y, angle, addPoint, addBeam);
    case 'wheel':
      return makeWheelPart(world, part, x, y, addPoint);
    case 'rocket':
      return makeRocketPart(world, part, x, y, angle, addPoint);
    case 'balloon':
      return makeBalloonPart(world, part, x, y, addPoint);
    case 'anchor':
      return makeAnchorPart(world, x, y, addPoint);
    default:
      return null;
  }
}
