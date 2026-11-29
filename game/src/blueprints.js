// SCRAPFORGE — blueprints.js
// Reference blueprints: immutable recipes the game ships for its own
// staging and for players to study. A blueprint is a list of placements
// { partId, x, y, x2, y2, angle, length } in the same shape build.js
// writes. Nothing here is loaded from the network; the four recipes
// below are the deterministic starting points for the screenshot shots
// (see shots.js).
//
// The span bridge recipe is the tuned 24 m crossing for trial 3 / trial 12:
// twelve deck bays, a triangulated bottom chord, anchor feet on both
// abutments. It is a STARTING point — the player is expected to improve it.

export const BLUEPRINT_SCHEMA = 'scrapforge-blueprint/1';

// Small builder that stamps placements with running uids, so each
// blueprint function reads as a parts list instead of uid bookkeeping.
function placementList() {
  const placed = [];
  let nextUid = 1;
  const beam = (partId, x, y, x2, y2) => {
    placed.push({
      uid: nextUid++,
      partId,
      x,
      y,
      x2,
      y2,
      angle: Math.atan2(y2 - y, x2 - x),
      length: Math.hypot(x2 - x, y2 - y),
    });
  };
  const point = (partId, x, y, angle = 0) => {
    placed.push({ uid: nextUid++, partId, x, y, angle, length: 0 });
  };
  return { placed, beam, point };
}

// Twelve-bay deck bridge for a 24 m span (gap x 400–880, deck y ~592).
// Bays are 40 px wide; the deck sits AT cliff-top level (ground y=600,
// deck beam centre 592) so the cart rolls straight on from the apron,
// and the truss hangs below into the pit.
export function spanBridgeBlueprint() {
  const { placed, beam, point } = placementList();
  const deckY = 592;
  const bayW = 40;
  const x0 = 400;
  for (let i = 0; i < 12; i++) {
    const x = x0 + i * bayW;
    // Deck panel across the bay.
    beam('deck-panel', x, deckY, x + bayW, deckY);
    // Bottom chord: girders, not scrap — the bottom chord carries the
    // whole span in tension, and scrap (breakStrain 0.08) snapped under
    // the 720 kg truck once the mass model was fixed (v1.2 aggregates
    // joint mass, so the bridge is heavier than the v1.1 sky-hook
    // version). Girders (0.12) hold with integrity 1.00.
    beam('girder', x, deckY + 48, x + bayW, deckY + 48);
    // Verticals at each bay edge.
    beam('cross-brace', x, deckY, x, deckY + 48);
    // Diagonal (alternating direction for a Warren-ish truss).
    if (i % 2 === 0) {
      beam('cross-brace', x, deckY, x + bayW, deckY + 48);
    } else {
      beam('cross-brace', x + bayW, deckY, x, deckY + 48);
    }
  }
  // Right-edge vertical.
  beam('cross-brace', 880, deckY, 880, deckY + 48);
  // Anchor feet on both abutments — ONLY at the cliff edges (400 and
  // 880). v1.1 also pinned 440 and 840, but the gap is [400, 880], so
  // those two sat over the pit with no ground under them: sky hooks
  // holding the deck up mid-span. Anchors must sit on a real foundation
  // (build.js enforces it); the truss ends are pinned to the cliffs.
  for (const ax of [400, 880]) {
    point('anchor-foot', ax, 600);
  }
  return placed;
}

// The grand span: the span bridge (already a girder bottom chord) with
// armored-plate deck bays at mid-span — built to survive trial 12's
// 1,440 kg truck AND the wrecking ball.
export function grandSpanBlueprint() {
  const placed = spanBridgeBlueprint().map((p) => ({ ...p }));
  // Armored deck plates on the four central bays.
  for (const member of placed) {
    if (member.partId === 'deck-panel' && member.x >= 560 && member.x < 720) {
      member.partId = 'armored-plate';
    }
  }
  return placed;
}

// Six-storey tower for the wreck yard (columns at x 560/640/720).
export function wreckTowerBlueprint() {
  const { placed, beam, point } = placementList();
  const cols = [560, 640, 720];
  const storeyH = 64;
  const baseY = 600;
  const topY = baseY - 6 * storeyH;
  for (let s = 0; s < 6; s++) {
    const y = baseY - s * storeyH;
    for (const cx of cols) {
      beam('scrap-beam', cx, y, cx, y - storeyH);
    }
    for (let c = 0; c < cols.length - 1; c++) {
      beam('scrap-beam', cols[c], y - storeyH, cols[c + 1], y - storeyH);
    }
    // One diagonal per storey, alternating direction: every storey is
    // triangulated, so the tower stands on its own until the ball arrives.
    // (Unbraced storeys shear and the tower folds under its own weight.)
    if (s % 2 === 0) {
      beam('cross-brace', cols[0], y, cols[1], y - storeyH);
      beam('cross-brace', cols[2], y, cols[1], y - storeyH);
    } else {
      beam('cross-brace', cols[1], y, cols[0], y - storeyH);
      beam('cross-brace', cols[1], y, cols[2], y - storeyH);
    }
  }
  // Armored plates on the top storey (the ball's first target): UPGRADE
  // the two horizontal members that are already there, instead of adding
  // parallel beams on the same joints — addBeam discards a duplicate
  // beam between the same two points, so the added plates (v1.1) were
  // silently dropped and the top storey stayed scrap.
  for (const member of placed) {
    if (member.partId === 'scrap-beam' && member.y === topY && member.y2 === member.y) {
      member.partId = 'armored-plate';
    }
  }
  // Anchor feet.
  for (const cx of cols) {
    point('anchor-foot', cx, 600);
  }
  return placed;
}

// Half-built launcher vehicle for the build shot: a three-cell chassis
// with an unfinished launch arm (two missing diagonals are shown as
// ghosts by shots.js, not as parts).
export function launcherBlueprint() {
  const { placed, beam, point } = placementList();

  // Compact three-bay courier with an unfinished launch-arm brace.
  // The payload starts at x=200, clear of the chassis at x=64..160.
  // Wheels share the bottom chassis joints; balloons have real supports.
  // All endpoints lie on the same 16 px grid available to the player.
  // (v1.2 bug: the old launcher, shifted -160, had wheels at (200,578) /
  // (360,578) — ~40 px from the nearest chassis joint, outside the 14 px
  // weld radius — and balloons 40 px above their joints, so wheels and
  // balloons were disconnected orphans. The payload also started inside
  // the chassis footprint. This rebuild attaches everything.)

  const left = 64;
  const bayWidth = 32;
  const top = 528;
  const bottom = 576;

  // A triangulated chassis, entirely behind the payload.
  for (let i = 0; i < 3; i++) {
    const x = left + i * bayWidth;
    beam('deck-panel', x, top, x + bayWidth, top);
    beam('scrap-beam', x, bottom, x + bayWidth, bottom);
    beam('cross-brace', x, top, x, bottom);
    beam('cross-brace', x, top, x + bayWidth, bottom);
  }
  beam('cross-brace', 160, top, 160, bottom);

  // Balloon attachments join the chassis instead of floating separately.
  for (const x of [96, 128]) {
    beam('cross-brace', x, top, x, 496);
  }

  // The motor hubs and wheels share the same chassis points.
  for (const x of [64, 160]) {
    point('wheel', x, bottom);
  }

  // Two independently moving arm members. The screenshot previews
  // the missing diagonal from (160,528) to (176,496).
  beam('piston', 160, top, 176, 448);
  beam('piston', 160, bottom, 176, 496);

  point('rocket', 176, 448, -Math.PI / 4);
  point('rocket', 176, 496, -Math.PI / 4);

  point('lift-balloon', 96, 496);
  point('lift-balloon', 128, 496);

  for (const x of [64, 160]) {
    point('motor-hub', x, bottom);
  }

  return placed;
}

export function serializeBlueprint(placed) {
  return JSON.stringify({ schema: BLUEPRINT_SCHEMA, placed });
}

export function validateBlueprint(json) {
  try {
    const data = JSON.parse(json);
    if (!data || data.schema !== BLUEPRINT_SCHEMA) return null;
    if (!Array.isArray(data.placed)) return null;
    if (data.placed.length > 128) return null;
    for (const entry of data.placed) {
      if (typeof entry.partId !== 'string' || typeof entry.x !== 'number' || typeof entry.y !== 'number') return null;
    }
    return data.placed;
  } catch {
    return null;
  }
}

export function cloneBlueprint(placed) {
  return JSON.parse(JSON.stringify(placed));
}
