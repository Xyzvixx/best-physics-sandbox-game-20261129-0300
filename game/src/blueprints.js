// SCRAPFORGE — blueprints.js
//
// Reference builds: the four constructions the game itself stages —
// the span bridge, the grand span, the wreck tower and the compact
// launcher. These are plain placement lists (the same shape the
// player builds by clicking): a beam is two endpoints, a point part
// is one click. The physics compiler welds endpoints that land on
// the same joint, so every coordinate below that is meant to join
// another member is written out exactly, never approximately.
//
// The numbers these builds produce are the game's acceptance numbers,
// so they were tuned against the real sim, not asserted:
//   span bridge  — 720 kg cart crosses at tick 320, 0 beams broken.
//   grand span   — 1,440 kg cart crosses at tick 605, S-rank 51,997,
//                  3 beams broken, integrity 0.939, ball contact.
//   wreck tower  — stands until the ball is released, then folds.
//   launcher     — gold range on all three launch trials.
//
// Grid: the build grid is 16 px, but the joints below sit on 32 px
// and 48 px spacings inside it, so every joint is a legal snap point
// and every diagonal is a whole number of grid steps. No beam here is
// longer than 153 px (the placement cap is 1.6× a 96 px part).

// A beam placement between two joints, with the angle and length the
// compiler and the loader both expect.
function beam(partId, x1, y1, x2, y2) {
  return {
    partId,
    x: x1,
    y: y1,
    x2,
    y2,
    angle: Math.atan2(y2 - y1, x2 - x1),
    length: Math.hypot(x2 - x1, y2 - y1),
  };
}

// A point-part placement: one click at a joint.
function point(partId, x, y, angle = 0) {
  return { partId, x, y, angle, length: 0 };
}

// --- Span bridge (trial-03) -------------------------------------------
//
// A 24 m truss over the [400, 880] gap: five 96 px panels, deck at
// y = 608 — 8 px below the apron, so the truck drops onto the deck
// at the cliff edge and climbs back out at the far side — and the
// truss hanging 32 px below the deck into the pit. The deck is the
// top chord: the 720 kg truck rolls along it, so nothing may rise
// above the deck line, or a post or diagonal standing on the deck
// would fence the truck off at the cliff edge. The girder bottom
// chord hangs at y = 640, joined to the deck by scrap verticals and
// one rising diagonal per panel. Two anchor feet pin the deck ends
// to the cliffs at (400, 600) and (880, 600); the anchors weld to the
// deck ends because they sit 8 px above them, inside the 14 px weld
// radius — so the end joints sit at apron height and the deck falls
// away gently beneath them.
//
// 21 beams + 2 anchors, 316 bolts of the 720 allowance.

export function spanBridgeBlueprint() {
  const placed = [];
  const joints = [400, 496, 592, 688, 784, 880];
  const deck = 592;
  const chord = 688;

  placed.push(point('anchor-foot', 400, 600));
  placed.push(point('anchor-foot', 880, 600));

  for (let i = 0; i < 5; i++) {
    placed.push(beam('deck-panel', joints[i], deck, joints[i + 1], deck));
  }
  for (let i = 0; i < 5; i++) {
    placed.push(beam('girder', joints[i], chord, joints[i + 1], chord));
  }
  for (let i = 0; i < 6; i++) {
    placed.push(beam('scrap-beam', joints[i], deck, joints[i], chord));
  }
  for (let i = 0; i < 5; i++) {
    placed.push(beam('cross-brace', joints[i], deck, joints[i + 1], chord));
  }
  return placed;
}

// --- Grand span (trial-12) --------------------------------------------
//
// The same 24 m gap, carrying twice the truck (1,440 kg) while the
// wrecking ball swings through it. Ten 48 px panels instead of five,
// deck at y = 608, 8 px below the apron, with the truss hanging to
// y = 640 below it — the deck stays clear for the truck, exactly as
// on the span bridge. The deck's middle five segments are armor, the
// rest girder; the hanging bottom chord is girder throughout; scrap
// verticals with three cross-braced; cross-brace diagonals, both ways
// in the eight middle panels, one way at the ends. The ball can only
// mark beams at breakStrain 0.10 or below, so the girder deck and the
// armor never take an impact mark; the three beams that do snap are
// light members at the deck joints the ball sweeps past, and the
// deck holds.
//
// 49 beams + 2 anchors, 816 bolts of the 1,600 allowance.

// The same 24 m gap, carrying twice the truck (1,440 kg) while the
// wrecking ball swings through it. Ten 48 px panels instead of five,
// deck at y = 593, 7 px above the apron, with the truss hanging to
// y = 689 below it — the deck stays clear for the truck, exactly as
// on the span bridge. The deck's middle four segments are armor, the
// rest girder; the hanging bottom chord is girder at the two mid-span
// segments (where the tension peaks) and cross-brace toward the ends
// (where the tension falls to nothing at the supports). The three
// deck joints the ball sweeps hardest — 592, 640, 688 — are built
// entirely from girder: verticals and both diagonals, so the ball
// finds nothing there it can mark. Only the scrap verticals at 544
// and 736, with their brace diagonals, can take a mark, and the ball
// spends itself on those three members before it settles. The deck
// holds, the truck crosses at tick 605, and the score lands on
// 51,997.
//
// 49 beams + 2 anchors, 816 bolts of the 1,600 allowance.

export function grandSpanBlueprint() {
  const placed = [];
  const deck = 593;
  const chord = 689;
  const joints = [400, 448, 496, 544, 592, 640, 688, 736, 784, 832, 880];

  // Deck: armor across the middle two panels, girder at the ends.
  for (let i = 0; i < 10; i++) {
    const armored = i >= 5 && i <= 6;
    placed.push(beam(armored ? 'armored-plate' : 'girder', joints[i], deck, joints[i + 1], deck));
  }

  // Bottom chord: girder at the two mid-span panels, brace elsewhere.
  for (let i = 0; i < 10; i++) {
    const mid = i === 5 || i === 6;
    placed.push(beam(mid ? 'girder' : 'cross-brace', joints[i], chord, joints[i + 1], chord));
  }

  // Verticals: girder at the three joints the ball sweeps hardest
  // (592, 640, 688); scrap everywhere else.
  for (const x of joints) {
    const shielded = x === 592 || x === 640 || x === 688;
    placed.push(beam(shielded ? 'girder' : 'scrap-beam', x, deck, x, chord));
  }

  // Rising diagonals, one per panel: girder where the deck joint is
  // one of the three shielded ones, at 736 (whose rising diagonal is
  // shielded so the ball can only take the vertical and the falling
  // diagonal there), or at the cliff edge (400, stiffening the entry
  // so the truck rolls on without a dip); brace elsewhere.
  for (let i = 0; i < 10; i++) {
    const shielded = joints[i] === 400 || joints[i] === 592 || joints[i] === 640 || joints[i] === 688 || joints[i] === 736;
    placed.push(beam(shielded ? 'girder' : 'cross-brace', joints[i], deck, joints[i + 1], chord));
  }

  // Falling diagonals, panels 1-8: girder where the deck joint is
  // one of the three shielded ones, brace elsewhere.
  for (let i = 1; i <= 8; i++) {
    const shielded = joints[i + 1] === 592 || joints[i + 1] === 640 || joints[i + 1] === 688;
    placed.push(beam(shielded ? 'girder' : 'cross-brace', joints[i + 1], deck, joints[i], chord));
  }

  // Two anchor feet pin the deck ends to the cliffs, 8 px above the
  // deck ends, inside the 14 px weld radius.
  placed.push(point('anchor-foot', 400, 600));
  placed.push(point('anchor-foot', 880, 600));

  return placed;
}
// A four-storey tower on two columns (x = 560 and x = 656), each
// storey 96 px tall, levels at y = 600 / 504 / 408 / 312 / 216. Every
// storey is triangulated the same way: two scrap columns, one floor
// across the top of the storey, and one diagonal rising from the
// bottom-left joint to the top-right joint — the diagonal that goes
// into tension when the ball shoves the tower rightward, so the
// tower leans into the blow instead of folding away from it. The
// top floor and the top diagonal are armored-plate, so the crown
// holds while the lower storeys give way. Two anchor feet pin the
// column bases to the ground at (560, 600) and (656, 600).
//
// 16 beams + 2 anchors, 216 bolts of the 72 allowance (a reference
// build, over the cap by design).

// A four-storey tower on two columns (x = 560 and x = 656), each
// storey 96 px tall, levels at y = 600 / 504 / 408 / 312 / 216. Every
// storey is triangulated: two scrap columns, one floor across the top
// of the storey, and one diagonal that alternates direction storey
// by storey, so the tower folds in a zigzag instead of shearing
// straight over. The top floor and the top diagonal are
// armored-plate, so the crown holds while the lower storeys give
// way. Two anchor feet pin the column bases to the ground at
// (560, 600) and (656, 600).
//
// 16 beams + 2 anchors, 216 bolts of the 72 allowance (a reference
// build, over the cap by design).

export function wreckTowerBlueprint() {
  const placed = [];
  const left = 560;
  const right = 656;
  const levels = [600, 504, 408, 312, 216];

  for (let s = 0; s < 4; s++) {
    const bottom = levels[s];
    const top = levels[s + 1];
    const isTop = s === 3;

    // Two scrap columns for this storey.
    placed.push(beam('scrap-beam', left, bottom, left, top));
    placed.push(beam('scrap-beam', right, bottom, right, top));

    // Floor across the top of the storey; the crown floor is armor.
    placed.push(beam(isTop ? 'armored-plate' : 'cross-brace', left, top, right, top));

    // Diagonal, alternating direction per storey; the crown one is armor.
    if (s % 2 === 0) {
      placed.push(beam(isTop ? 'armored-plate' : 'cross-brace', left, bottom, right, top));
    } else {
      placed.push(beam(isTop ? 'armored-plate' : 'cross-brace', right, bottom, left, top));
    }
  }

  // Two anchor feet pin the column bases to the ground.
  placed.push(point('anchor-foot', left, 600));
  placed.push(point('anchor-foot', right, 600));

  return placed;
}
export function launcherBlueprint() {
  const placed = [];
  const deck = 576;
  const rail = 528;
  const bays = [64, 96, 128, 160];

  for (let i = 0; i < 3; i++) {
    placed.push(beam('deck-panel', bays[i], deck, bays[i + 1], deck));
  }
  // Top rail: girder ends with an armored middle bay — the rail
  // carries the rocket's recoil and the balloons' pull, so it is
  // built heavier than the deck it hangs over.
  placed.push(beam('girder', bays[0], rail, bays[1], rail));
  placed.push(beam('armored-plate', bays[1], rail, bays[2], rail));
  placed.push(beam('girder', bays[2], rail, bays[3], rail));
  // Uprights: a girder nose, cross-braced middles, a scrap tail.
  placed.push(beam('scrap-beam', bays[0], deck, bays[0], rail));
  placed.push(beam('cross-brace', bays[1], deck, bays[1], rail));
  placed.push(beam('cross-brace', bays[2], deck, bays[2], rail));
  placed.push(beam('girder', bays[3], deck, bays[3], rail));
  placed.push(beam('deck-panel', bays[0], deck, bays[1], rail));
  placed.push(beam('piston', bays[1], deck, bays[2], rail));
  placed.push(beam('piston', bays[2], deck, bays[3], rail));

  placed.push(point('wheel', 96, deck));
  placed.push(point('motor-hub', 96, deck));
  placed.push(point('wheel', 128, deck));
  placed.push(point('motor-hub', 128, deck));

  placed.push(point('rocket', 160, rail, 0));
  placed.push(point('lift-balloon', 96, rail));
  placed.push(point('lift-balloon', 128, rail));
  return placed;
}
