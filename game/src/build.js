// SCRAPFORGE — build.js
//
// The construction bench: everything the player builds before a run.
// A build session holds the list of placed parts (the blueprint), the
// sandbox props staged alongside it, the undo/redo history, and the
// free-loaner inventory the current trial grants. Nothing here steps
// the simulation; it only turns a blueprint into a physics world
// (compileBuild) and back into JSON (serializeBuild / loadBuild).
//
// The rules that matter, in one place:
//  - Parts snap to the 16 px grid. Beams are placed with two clicks
//    (the first click arms a pending end); point parts place at once.
//  - A part is free while a loaner of its kind remains, otherwise it
//    must be owned (researched) and paid for from the trial allowance.
//  - Beam ends weld to the nearest existing joint within 14 px, so a
//    structure built joint-to-joint is one connected machine. An
//    anchor foot pins the joint it lands on, but only on a real
//    foundation: a ground segment within 8 px vertically.
//  - Welded joints share mass: each beam feeds half its mass into
//    each endpoint, each point part feeds its whole mass in. A pinned
//    joint stays immovable whatever is welded onto it.
//  - Every edit is validated by trial-compiling the result first, so
//    a bad placement, copy, mirror or delete is refused cleanly and
//    the blueprint and its history are left exactly as they were.
//
// Coordinates are canvas pixels (1280 x 800, y down, ground y = 600).

import {
  CANVAS_WIDTH,
  CANVAS_HEIGHT,
  GRID,
  WELD_RADIUS,
  UNDO_DEPTH,
  GROUND_Y,
} from './config.js';
import { createWorld, addPoint, addBeam } from './physics.js';
import { partById, beamKindForPart } from './parts.js';
import { groundsForTrial } from './yards.js';
import { closestOnSegment } from './math.js';

// Schema stamped on every saved layout. Older placement-only arrays
// (no schema wrapper) still load; anything with a different schema
// string is refused outright.
export const LAYOUT_SCHEMA = 'scrapforge-build/2';

// Sandbox props are loose balls and crates, not structure. The cap
// keeps a sandbox session from spawning an unbounded pile.
export const SANDBOX_PROP_CAP = 64;

// How far a copied part jumps from its original (one nudge right).
const COPY_SHIFT_X = 32;

// How close the mouse must be to a beam's centreline to grab it.
const BEAM_GRAB_PX = 10;

// How close the mouse must be to a balloon's string to grab it.
const STRING_GRAB_PX = 6;

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

// The ground a session builds on: the trial's cliffs/apron, or the
// full apron when there is no trial (sandbox, or a bare probe object).
function sessionGrounds(session) {
  if (session && Array.isArray(session.grounds)) return session.grounds;
  if (session && session.trial) return groundsForTrial(session.trial);
  return [{ x1: 0, y: GROUND_Y, x2: CANVAS_WIDTH }];
}

// Fresh build session for a trial, or for the sandbox when trial is
// null. The save may be null in headless tests; ownership then simply
// finds nothing owned. Loaners are derived from the placements right
// away, so a new session already knows what is free.
export function createBuildSession(trial, save) {
  const session = {
    trial: trial || null,
    save: save || null,
    placed: [],
    sandboxProps: [],
    nextUid: 1,
    // First toolbar slot selected, so the yard is usable immediately.
    selectedPartId: 'scrap-beam',
    selectedUid: null,
    // Current rotation for point parts (Q/E step it, R jumps 90 deg).
    angle: 0,
    // Armed first end of a two-click beam, { x, y, partId }, or null.
    pending: null,
    allowance: trial ? trial.allowance : 4000,
    partsCap: trial ? trial.partsCap : 96,
    loanerRemaining: {},
    loanerTypes: new Set(),
    undoStack: [],
    redoStack: [],
    lastBuildError: null,
    // Last serialized form, so the app can persist only on change.
    layoutSnapshot: null,
    // Seed the world should run with when set (screenshot staging);
    // null means "use the seed the caller passes to compileBuild".
    simSeed: null,
    grounds: trial
      ? groundsForTrial(trial)
      : [{ x1: 0, y: GROUND_Y, x2: CANVAS_WIDTH }],
  };
  syncLoaners(session);
  return session;
}

// ---------------------------------------------------------------------------
// Loaners
// ---------------------------------------------------------------------------

// Recompute the free inventory from the trial grant minus the loaner
// parts actually placed. Counting loaner-flagged placements (not all
// placements of that kind) matters: deleting a paid copy must not
// refund a loaner, and deleting a loaner must free exactly one.
function syncLoaners(session) {
  const grants = {};
  const types = new Set();
  const loaners = (session.trial && session.trial.loaners) || [];
  for (const id of loaners) {
    grants[id] = (grants[id] || 0) + 1;
    types.add(id);
  }
  const remaining = { ...grants };
  for (const entry of session.placed || []) {
    if (!entry.loaner) continue;
    if (remaining[entry.partId] === undefined) continue;
    remaining[entry.partId] = Math.max(0, remaining[entry.partId] - 1);
  }
  session.loanerRemaining = remaining;
  session.loanerTypes = types;
}

// Does the session's save own this part outright?
function ownsPart(session, partId) {
  const owned = session && session.save && session.save.owned;
  return Array.isArray(owned) && owned.includes(partId);
}

// Refundable build bolts spent by the current blueprint. Loaner parts
// cost nothing; everything else costs its catalog build price.
export function buildCost(session) {
  let total = 0;
  for (const entry of (session && session.placed) || []) {
    if (entry.loaner) continue;
    const part = partById(entry.partId);
    if (part) total += part.build || 0;
  }
  return total;
}

// ---------------------------------------------------------------------------
// History (undo / redo)
// ---------------------------------------------------------------------------

// A history entry is a plain-JSON snapshot of both editable lists, so
// part edits and prop edits share one chronological timeline and an
// undo never resurrects a stale object reference.
function snapshotOf(session) {
  return JSON.parse(JSON.stringify({
    placed: session.placed || [],
    sandboxProps: session.sandboxProps || [],
  }));
}

// Accept both the current { placed, sandboxProps } snapshot and a bare
// placement array (the legacy shape), so old history still restores.
function restoreSnapshot(session, snap) {
  if (Array.isArray(snap)) {
    session.placed = JSON.parse(JSON.stringify(snap));
    session.sandboxProps = [];
  } else {
    session.placed = JSON.parse(JSON.stringify(snap.placed || []));
    session.sandboxProps = JSON.parse(
      JSON.stringify(snap.sandboxProps || []),
    );
  }
  session.pending = null;
  syncLoaners(session);
}

// Record the pre-edit state and clear the redo trail. Called only by
// edits that are about to succeed — a refused edit must not touch
// either stack.
function pushHistory(session) {
  session.undoStack.push(snapshotOf(session));
  if (session.undoStack.length > UNDO_DEPTH) session.undoStack.shift();
  session.redoStack.length = 0;
}

export function undoBuild(session) {
  if (!session.undoStack.length) return false;
  session.redoStack.push(snapshotOf(session));
  restoreSnapshot(session, session.undoStack.pop());
  return true;
}

export function redoBuild(session) {
  if (!session.redoStack.length) return false;
  session.undoStack.push(snapshotOf(session));
  restoreSnapshot(session, session.redoStack.pop());
  return true;
}

// ---------------------------------------------------------------------------
// Compiling a blueprint into a physics world
// ---------------------------------------------------------------------------

// Is (x, y) on a permitted foundation — a ground segment whose line is
// within 8 px vertically? The x range is inclusive, so an anchor on a
// cliff edge (the segment's own endpoint) still counts.
function onFoundation(grounds, x, y) {
  for (const g of grounds || []) {
    if (x >= g.x1 && x <= g.x2 && Math.abs(y - g.y) <= 8) return true;
  }
  return false;
}

// Compile the session's placements into a fresh world. Throws on the
// first structural problem it meets — an unknown part, a beam whose
// ends weld to one joint, a beam duplicating an existing welded pair,
// or an anchor off its foundation — so callers can validate a layout
// by trial-compiling it and refusing the edit when it throws.
//
// Welding: each endpoint looks for the nearest existing joint within
// the weld radius and reuses it; otherwise a new joint is born there.
// Mass is tallied per joint as placements land, then applied once at
// the end, so a joint shared by several members gets exactly one
// inverse mass. Pinned joints keep inverse mass zero no matter what
// is welded onto them.
export function compileBuild(session, options, seedArg) {
  const opts = options || {};
  const grounds = opts.grounds || sessionGrounds(session);
  const seed = session && session.simSeed !== undefined && session.simSeed !== null
    ? session.simSeed
    : (seedArg ?? 1);
  const world = createWorld(seed);
  world.grounds = grounds;
  world.windTarget = opts.windTarget || 0;

  // Joint -> total kilograms welded into it.
  const jointMass = new Map();

  function nearestJoint(x, y) {
    let best = null;
    let bestDist = WELD_RADIUS;
    for (const p of world.points) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d <= bestDist) {
        best = p;
        bestDist = d;
      }
    }
    return best;
  }

  // Find the joint for a new member end, or create one. `kg` is what
  // this member contributes to the joint's mass; `radius` is the joint
  // radius when the joint is brand new (a welded-to joint keeps the
  // radius it already has).
  function takeJoint(x, y, kg, radius) {
    const found = nearestJoint(x, y);
    if (found) {
      jointMass.set(found, (jointMass.get(found) || 0) + kg);
      return found;
    }
    const p = addPoint(world, x, y, 1, radius);
    if (!p) throw new Error('World point capacity reached');
    jointMass.set(p, kg);
    return p;
  }

  const placed = (session && Array.isArray(session.placed))
    ? session.placed
    : [];
  for (const entry of placed) {
    const part = partById(entry.partId);
    if (!part) throw new Error(`Unknown part ${entry.partId}`);
    // A corrupt placement (NaN coordinates from a bad save) must
    // fail the compile loudly instead of silently building a world
    // with a joint at nowhere — the trial compile in the edit path
    // turns this into a clean refusal.
    if (!Number.isFinite(entry.x) || !Number.isFinite(entry.y)) {
      throw new Error(`Placement ${entry.partId} has no valid position`);
    }
    const x = entry.x;
    const y = entry.y;

    if (part.kind === 'beam') {
      if (!Number.isFinite(entry.x2) || !Number.isFinite(entry.y2)) {
        throw new Error('Beam placement needs both ends');
      }
      const a = takeJoint(x, y, part.mass / 2, 4);
      const b = takeJoint(entry.x2, entry.y2, part.mass / 2, 4);
      if (a === b) {
        throw new Error('Both beam ends weld to the same joint');
      }
      for (const old of world.beams) {
        const samePair = (old.a === a && old.b === b) ||
          (old.a === b && old.b === a);
        if (samePair) {
          throw new Error('A beam already joins those welded joints');
        }
      }
      const beam = addBeam(
        world, a, b, beamKindForPart(part), part.breakStrain,
      );
      if (!beam) throw new Error('World beam capacity reached');
      beam.partId = part.id;
      // A servo holds the length it was placed at, never breathing.
      if (part.id === 'servo-piston') {
        beam.pistonMin = beam.rest;
        beam.pistonMax = beam.rest;
      }
    } else if (part.kind === 'wheel') {
      const p = takeJoint(x, y, part.mass, part.radius);
      world.wheels.push({
        point: p,
        radius: part.radius,
        motor: part.motor || 0,
        spin: 0,
        grip: 0.9,
      });
    } else if (part.kind === 'rocket') {
      const p = takeJoint(x, y, part.mass, 5);
      world.rockets.push({
        point: p,
        angle: entry.angle || 0,
        thrust: part.thrust,
        fuel: part.fuelTicks,
        fuelMax: part.fuelTicks,
        lit: false,
      });
    } else if (part.kind === 'balloon') {
      const p = takeJoint(x, y, part.mass, 5);
      world.balloons.push({ point: p, lift: part.lift, popped: false });
    } else if (part.kind === 'anchor') {
      if (!onFoundation(grounds, x, y)) {
        throw new Error(
          `Anchor at (${x}, ${y}) is not on a permitted foundation`,
        );
      }
      const p = takeJoint(x, y, part.mass, 5);
      p.pinned = true;
      p.invMass = 0;
    } else {
      throw new Error(`Unknown part kind ${part.kind}`);
    }
  }

  // One inverse mass per joint from the tallied total. Pinned wins:
  // a foundation joint never moves, however heavy its welds are.
  for (const [point, kg] of jointMass) {
    point.invMass = point.pinned ? 0 : (kg > 0 ? 1 / kg : 1);
  }

  // Staged sandbox props become loose balls/crates in the world. They
  // are copied, never shared: the sim may fling them around without
  // rewriting the staged session underneath.
  const props = (session && Array.isArray(session.sandboxProps))
    ? session.sandboxProps
    : [];
  for (const prop of props) {
    world.balls.push({
      ...prop,
      px: prop.px ?? prop.x,
      py: prop.py ?? prop.y,
    });
  }

  return world;
}

// Trial-compile a candidate blueprint against this session's ground.
// Returns the compiled world on success; throws the same errors
// compileBuild throws, so the caller can refuse the edit.
function probeCompile(session, placed, props) {
  const probe = {
    trial: (session && session.trial) || null,
    save: (session && session.save) || null,
    placed,
    sandboxProps: props || [],
    simSeed: (session && session.simSeed) ?? null,
  };
  return compileBuild(
    probe,
    { grounds: sessionGrounds(session), windTarget: 0 },
    1,
  );
}

// Is the whole part inside the yard? Beams need both ends inside;
// point parts need their single position inside.
function fitsInWorld(candidate) {
  const inside = (x, y) =>
    x >= 0 && x <= CANVAS_WIDTH && y >= 0 && y <= CANVAS_HEIGHT;
  if (!inside(candidate.x, candidate.y)) return false;
  if (typeof candidate.x2 === 'number') {
    if (!inside(candidate.x2, candidate.y2)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Placing parts
// ---------------------------------------------------------------------------

// The shared commit path for a finished placement (a completed beam
// or a point part) and for copies: ownership / loaner, part cap,
// allowance, bounds, foundation, then a trial compile. Anything that
// fails returns { ok: false, reason } with the blueprint, the undo
// stack and the uid counter untouched; only a fully valid placement
// records history and takes a uid.
function appendPlacement(session, candidate) {
  const part = partById(candidate.partId);
  if (!part) {
    return { ok: false, reason: `Unknown part ${candidate.partId}.` };
  }
  if (!fitsInWorld(candidate)) {
    return { ok: false, reason: 'The whole part must fit inside the yard.' };
  }
  const free = (session.loanerRemaining[part.id] || 0) > 0;
  if (!free && !ownsPart(session, part.id)) {
    return {
      ok: false,
      reason: `${part.name} is not researched and no loaner remains.`,
    };
  }
  if ((session.placed || []).length >= session.partsCap) {
    return { ok: false, reason: 'Part limit reached for this trial.' };
  }
  const price = free ? 0 : (part.build || 0);
  if (buildCost(session) + price > session.allowance) {
    return { ok: false, reason: 'Not enough build bolts left.' };
  }
  if (
    part.kind === 'anchor' &&
    !onFoundation(sessionGrounds(session), candidate.x, candidate.y)
  ) {
    return {
      ok: false,
      reason: 'Anchors need a foundation — place on a ground segment.',
    };
  }
  candidate.loaner = free;
  const next = [...(session.placed || []), candidate];
  try {
    probeCompile(session, next, session.sandboxProps || []);
  } catch (err) {
    return {
      ok: false,
      reason: err && err.message
        ? err.message
        : 'That placement does not fit.',
    };
  }
  pushHistory(session);
  session.placed = next;
  session.nextUid = Math.max(session.nextUid, candidate.uid + 1);
  session.lastBuildError = null;
  syncLoaners(session);
  return { ok: true };
}

// Place a part at (x, y), snapped to the grid. Beams take two clicks:
// the first arms the pending end and returns ok (the beam is not
// placed yet, and no history or uid is spent); the second completes
// it. Point parts place immediately. The pending click is never
// refused for ownership — the completing click is where the part is
// paid for and validated.
export function placePart(session, part, x, y) {
  if (!part) return { ok: false, reason: 'No part selected.' };
  // Snap horizontally to the 16 px grid, but never vertically: the
  // ground line (y = 600) sits half a grid cell off the 16 px
  // lattice, and rounding it would lift every anchor foot off its
  // foundation (600 rounds to 608) so beams could no longer weld to
  // the pinned joints. The yard's vertical positions stay exact.
  const sx = Math.round(x / GRID) * GRID;
  const sy = y;
  if (sx < 0 || sx > CANVAS_WIDTH || sy < 0 || sy > CANVAS_HEIGHT) {
    return { ok: false, reason: 'Place the part inside the yard.' };
  }

  if (part.kind === 'beam') {
    const pending = session.pending;
    if (!pending || pending.partId !== part.id) {
      session.pending = { x: sx, y: sy, partId: part.id };
      return { ok: true, reason: 'First end set — click the other end.' };
    }
    const candidate = {
      uid: session.nextUid,
      partId: part.id,
      x: pending.x,
      y: pending.y,
      x2: sx,
      y2: sy,
      angle: Math.atan2(sy - pending.y, sx - pending.x),
      length: Math.hypot(sx - pending.x, sy - pending.y),
    };
    const result = appendPlacement(session, candidate);
    // A refused second end leaves the first end armed, so the player
    // can try a different spot without re-clicking the start.
    if (result.ok) session.pending = null;
    return result;
  }

  // A point part abandons any armed beam end.
  session.pending = null;
  return appendPlacement(session, {
    uid: session.nextUid,
    partId: part.id,
    x: sx,
    y: sy,
    angle: session.angle || 0,
    length: 0,
  });
}

// ---------------------------------------------------------------------------
// Deleting, copying, mirroring
// ---------------------------------------------------------------------------

// Remove a placed part by uid. The removal is validated atomically:
// if the remaining blueprint no longer compiles (removing a point
// can re-weld its neighbours into a duplicate beam), the part stays
// put, the history is untouched, and the refusal is reported through
// session.lastBuildError for the UI to show.
export function deletePlaced(session, uid) {
  const list = session.placed || [];
  if (!list.some((p) => p.uid === uid)) {
    session.lastBuildError = 'No such part.';
    return false;
  }
  const next = list.filter((p) => p.uid !== uid);
  try {
    probeCompile(session, next, session.sandboxProps || []);
  } catch (err) {
    session.lastBuildError = err && err.message
      ? err.message
      : 'That part cannot be removed.';
    return false;
  }
  pushHistory(session);
  session.placed = next;
  if (session.selectedUid === uid) session.selectedUid = null;
  session.lastBuildError = null;
  syncLoaners(session);
  return true;
}

// Copy a placed part one nudge to the right. The copy goes through
// the same commit path as a fresh placement, so a loaner is only free
// while one remains and a paid copy is charged; a copy whose far end
// would leave the yard is refused with nothing changed at all.
export function copySelection(session, uid) {
  const source = (session.placed || []).find((p) => p.uid === uid);
  if (!source) return false;
  const copy = JSON.parse(JSON.stringify(source));
  copy.uid = session.nextUid;
  copy.x = source.x + COPY_SHIFT_X;
  if (typeof source.x2 === 'number') {
    copy.x2 = source.x2 + COPY_SHIFT_X;
    copy.angle = Math.atan2(copy.y2 - copy.y, copy.x2 - copy.x);
    copy.length = Math.hypot(copy.x2 - copy.x, copy.y2 - copy.y);
  } else if (typeof source.angle === 'number') {
    copy.angle = source.angle;
  }
  delete copy.loaner;
  return appendPlacement(session, copy).ok;
}

// Mirror one part across the yard's vertical centreline (x = 640).
// With no uid it mirrors the selected part, or the most recently
// placed one when nothing is selected — that is how the keyboard
// calls it. A mirror that would not compile (a duplicate weld, an
// anchor off its foundation) is refused with nothing changed.
export function mirrorSelection(session, uid) {
  const list = session.placed || [];
  let target = null;
  if (uid !== undefined && uid !== null) {
    target = list.find((p) => p.uid === uid) || null;
  } else if (
    session.selectedUid !== undefined &&
    session.selectedUid !== null
  ) {
    target = list.find((p) => p.uid === session.selectedUid) || null;
  } else {
    target = list.length ? list[list.length - 1] : null;
  }
  if (!target) return false;

  const mirrored = JSON.parse(JSON.stringify(target));
  mirrored.x = CANVAS_WIDTH - target.x;
  if (typeof target.x2 === 'number') {
    mirrored.x2 = CANVAS_WIDTH - target.x2;
    mirrored.angle = Math.atan2(
      mirrored.y2 - mirrored.y,
      mirrored.x2 - mirrored.x,
    );
  } else if (typeof target.angle === 'number') {
    mirrored.angle = Math.PI - target.angle;
  }

  const next = list.map((p) => (p.uid === target.uid ? mirrored : p));
  try {
    probeCompile(session, next, session.sandboxProps || []);
  } catch {
    return false;
  }
  pushHistory(session);
  session.placed = next;
  syncLoaners(session);
  return true;
}

// ---------------------------------------------------------------------------
// Picking (the part under the mouse)
// ---------------------------------------------------------------------------

// Does (x, y) hit a point part? Each kind is tested against the shape
// the player actually sees: a wheel by its circle, a rocket by the
// 44x20 box along its angle, a balloon by its envelope ellipse (or the
// string hanging below it), an anchor by its small foot box.
function hitsPointPart(part, entry, x, y) {
  const dx = x - entry.x;
  const dy = y - entry.y;
  if (part.kind === 'wheel') {
    return Math.hypot(dx, dy) <= (part.radius || 0) + 5;
  }
  if (part.kind === 'rocket') {
    const a = entry.angle || 0;
    const along = dx * Math.cos(a) + dy * Math.sin(a);
    const across = -dx * Math.sin(a) + dy * Math.cos(a);
    return Math.abs(along) <= 22 && Math.abs(across) <= 10;
  }
  if (part.kind === 'balloon') {
    // Envelope: an ellipse centred 62 px above the attachment.
    const ex = dx;
    const ey = dy + 62;
    if ((ex / 20) ** 2 + (ey / 24) ** 2 <= 1) return true;
    // String: the vertical line from the attachment to the envelope.
    const near = { x: 0, y: 0 };
    return closestOnSegment(
      x, y, entry.x, entry.y, entry.x, entry.y - 62, near,
    ) <= STRING_GRAB_PX;
  }
  if (part.kind === 'anchor') {
    return Math.abs(dx) <= 15 && Math.abs(dy) <= 12;
  }
  return Math.hypot(dx, dy) <= 10;
}

// The placed part under (x, y), or null. Two passes, newest first:
// point parts first, so a wheel sitting exactly on a beam endpoint
// wins the tie at distance zero; then beams, measured to the segment
// itself (a long beam's midpoint is far from both ends but still
// grabbable). Within the beam pass the nearest segment wins.
export function partUnderMouse(session, x, y) {
  const list = session.placed || [];
  for (let i = list.length - 1; i >= 0; i--) {
    const entry = list[i];
    const part = partById(entry.partId);
    if (!part || part.kind === 'beam') continue;
    if (hitsPointPart(part, entry, x, y)) return entry;
  }
  let best = null;
  let bestDist = Infinity;
  const near = { x: 0, y: 0 };
  for (let i = list.length - 1; i >= 0; i--) {
    const entry = list[i];
    const part = partById(entry.partId);
    if (!part || part.kind !== 'beam') continue;
    if (typeof entry.x2 !== 'number') continue;
    const d = closestOnSegment(
      x, y, entry.x, entry.y, entry.x2, entry.y2, near,
    );
    if (d < bestDist) {
      bestDist = d;
      best = entry;
    }
  }
  return bestDist <= BEAM_GRAB_PX ? best : null;
}

// ---------------------------------------------------------------------------
// Layout persistence (serialize / load)
// ---------------------------------------------------------------------------

export function serializeBuild(session) {
  return JSON.stringify({
    schema: LAYOUT_SCHEMA,
    placed: session.placed || [],
    sandboxProps: session.sandboxProps || [],
  });
}

// Normalize one staged prop the way stageSandboxProp does, or null
// when it is not a storable prop at all.
function normalizeProp(prop) {
  if (
    !prop ||
    !Number.isFinite(prop.x) ||
    !Number.isFinite(prop.y) ||
    prop.x < 0 || prop.x > CANVAS_WIDTH ||
    prop.y < 0 || prop.y > CANVAS_HEIGHT
  ) return null;
  if (prop.r !== undefined && (!Number.isFinite(prop.r) || prop.r <= 0)) {
    return null;
  }
  const staged = {
    x: prop.x,
    y: prop.y,
    px: Number.isFinite(prop.px) ? prop.px : prop.x,
    py: Number.isFinite(prop.py) ? prop.py : prop.y,
    r: Number.isFinite(prop.r) && prop.r > 0 ? prop.r : 18,
    color: prop.color || (prop.isCrate ? '#B07A45' : '#238F89'),
    isCrate: !!prop.isCrate,
  };
  if (Number.isFinite(prop.massKg)) staged.massKg = prop.massKg;
  return staged;
}

// Load a layout into the session, replacing its blueprint and props.
// The whole load is atomic: the JSON is parsed, the schema checked,
// every placement validated (known part, in-bounds geometry, owned
// or loaner, within allowance and part cap) and the result
// trial-compiled in a probe first. Any failure returns false and the
// session is left exactly as it was. Legacy placement-only arrays
// load as a layout with no props; trial sessions refuse props.
export function loadBuild(session, json) {
  let data;
  try {
    data = JSON.parse(json);
  } catch {
    return false;
  }
  let rawPlaced;
  let rawProps;
  if (Array.isArray(data)) {
    rawPlaced = data;
    rawProps = [];
  } else if (data && typeof data === 'object') {
    if (data.schema !== LAYOUT_SCHEMA) return false;
    if (!Array.isArray(data.placed)) return false;
    rawPlaced = data.placed;
    if (data.sandboxProps === undefined) rawProps = [];
    else if (Array.isArray(data.sandboxProps)) rawProps = data.sandboxProps;
    else return false;
  } else {
    return false;
  }

  if (session.trial && rawProps.length > 0) return false;
  if (rawProps.length > SANDBOX_PROP_CAP) return false;
  const props = [];
  for (const raw of rawProps) {
    const staged = normalizeProp(raw);
    if (!staged) return false;
    props.push(staged);
  }

  // Loaner flags are re-derived from the trial grant in placement
  // order, exactly as a live session would have marked them: the
  // first N placements of a granted kind are free, the rest are paid.
  // That also keeps the cost check honest for saved layouts.
  const grants = {};
  for (const id of (session.trial && session.trial.loaners) || []) {
    grants[id] = (grants[id] || 0) + 1;
  }
  const owned = new Set(
    (session.save && session.save.owned) || [],
  );
  const placed = [];
  const seenUids = new Set();
  let maxUid = 0;
  for (const raw of rawPlaced) {
    if (!raw || typeof raw.partId !== 'string') return false;
    const part = partById(raw.partId);
    if (!part) return false;
    if (
      !Number.isFinite(raw.x) || !Number.isFinite(raw.y) ||
      raw.x < 0 || raw.x > CANVAS_WIDTH ||
      raw.y < 0 || raw.y > CANVAS_HEIGHT
    ) return false;
    const entry = { ...raw };
    if (part.kind === 'beam') {
      if (
        !Number.isFinite(raw.x2) || !Number.isFinite(raw.y2) ||
        raw.x2 < 0 || raw.x2 > CANVAS_WIDTH ||
        raw.y2 < 0 || raw.y2 > CANVAS_HEIGHT
      ) return false;
      entry.angle = Number.isFinite(raw.angle)
        ? raw.angle
        : Math.atan2(raw.y2 - raw.y, raw.x2 - raw.x);
      entry.length = Number.isFinite(raw.length)
        ? raw.length
        : Math.hypot(raw.x2 - raw.x, raw.y2 - raw.y);
    } else {
      entry.angle = Number.isFinite(raw.angle) ? raw.angle : 0;
      entry.length = 0;
      delete entry.x2;
      delete entry.y2;
    }
    const free = (grants[raw.partId] || 0) > 0;
    if (!free && !owned.has(raw.partId)) return false;
    entry.loaner = free;
    if (free) grants[raw.partId] -= 1;
    if (Number.isInteger(raw.uid) && raw.uid > 0 && !seenUids.has(raw.uid)) {
      seenUids.add(raw.uid);
      entry.uid = raw.uid;
      maxUid = Math.max(maxUid, raw.uid);
    } else {
      entry.uid = null;
    }
    placed.push(entry);
  }
  if (placed.length > session.partsCap) return false;

  let cost = 0;
  for (const entry of placed) {
    if (entry.loaner) continue;
    const part = partById(entry.partId);
    cost += part ? part.build || 0 : 0;
  }
  if (cost > session.allowance) return false;

  try {
    probeCompile(session, placed, props);
  } catch {
    return false;
  }

  // Commit: hand out uids to entries that arrived without one.
  let next = maxUid + 1;
  for (const entry of placed) {
    if (entry.uid === null) {
      entry.uid = next;
      next += 1;
    }
  }
  session.placed = placed;
  session.sandboxProps = props;
  session.nextUid = next;
  session.pending = null;
  session.lastBuildError = null;
  syncLoaners(session);
  return true;
}

// ---------------------------------------------------------------------------
// Sandbox props
// ---------------------------------------------------------------------------

// Stage one loose ball or crate in the sandbox. Bounds and the cap
// are checked first; a rejected prop changes neither the props nor
// the history. A staged prop is undoable like any other edit.
export function stageSandboxProp(session, prop) {
  const staged = normalizeProp(prop);
  if (!staged) {
    return { ok: false, reason: 'Prop is outside the yard.' };
  }
  if ((session.sandboxProps || []).length >= SANDBOX_PROP_CAP) {
    return {
      ok: false,
      reason: `Sandbox holds at most ${SANDBOX_PROP_CAP} props.`,
    };
  }
  pushHistory(session);
  session.sandboxProps = [...(session.sandboxProps || []), staged];
  return { ok: true };
}

// Remove the prop under (x, y), newest staged first (reverse draw
// order, so the topmost prop is the one grabbed). Balls are circles;
// crates are picked by their visible square corners. Returns false
// when nothing is there, with nothing changed.
export function deleteSandboxPropAt(session, x, y) {
  const props = session.sandboxProps || [];
  for (let i = props.length - 1; i >= 0; i--) {
    const prop = props[i];
    const dx = x - prop.x;
    const dy = y - prop.y;
    const hit = prop.isCrate
      ? Math.abs(dx) <= prop.r && Math.abs(dy) <= prop.r
      : Math.hypot(dx, dy) <= prop.r;
    if (!hit) continue;
    pushHistory(session);
    session.sandboxProps = props.filter((_, j) => j !== i);
    return true;
  }
  return false;
}
