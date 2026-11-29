// SCRAPFORGE — build.js
// Build mode: placing, welding, deleting, copying, mirroring, undo/redo.
// The player works with a `placed` list (plain data: part id, x, y, angle);
// the physics world is COMPILED from that list whenever it changes, so
// undo is just "restore the previous list and recompile". Nothing here
// runs the simulation — build and run are separate phases.
//
// Welding: when a new part's endpoint lands within WELD_RADIUS of an
// existing point, the two merge into one shared point mass, so force
// flows through the joint. Triangles hold; rectangles fold.
//
// Loaners derive from placements (syncLoaners): the remaining free count
// is the trial's loaner count minus the loaners already placed, so undo,
// redo and delete can never leave the inventory out of sync (v1.1 kept a
// separate counter that only placePart decremented).

import {
  GRID, WELD_RADIUS, UNDO_DEPTH, GROUND_Y, CANVAS_WIDTH, CANVAS_HEIGHT,
} from './config.js';
import { partById, instantiatePart, beamKindForPart } from './parts.js';
import { createWorld, addPoint, addBeam, removePoint } from './physics.js';
import { clamp, closestOnSegment } from './math.js';
import { groundsForTrial } from './yards.js';

export function createBuildSession(trial, save) {
  const session = {
    trial,
    save,
    placed: [], // { uid, partId, x, y, angle, loaner? }
    nextUid: 1,
    selectedPartId: 'scrap-beam',
    angle: 0, // beam angle in radians (Q/E rotate by 15°, R by 90°)
    pending: null, // { x, y } first endpoint of a beam being placed
    ghost: null, // { x, y } current ghost endpoint for preview
    undoStack: [],
    redoStack: [],
    allowance: trial ? trial.allowance : 4000,
    spent: 0,
    partsCap: trial ? trial.partsCap : 128,
    selectedUid: null, // placed part selected for delete/copy
    // Loaners: free parts the trial includes (trial.loaners, e.g. two
    // pistons on trial 7). loanerRemaining counts how many of each part
    // id are still free to place; placed loaners cost 0 build bolts.
    // Derived from `placed` by syncLoaners — never edited directly.
    loanerRemaining: {},
    loanerTypes: new Set(trial ? trial.loaners || [] : []),
    // Sandbox props (balls/crates) staged during sandbox building; they
    // survive a recompile so a run actually tests them (v1.1 dropped
    // them when startRun recompiled the world).
    sandboxProps: [],
    // Explanation for a rejected boolean edit operation (deletePlaced
    // sets it when the remaining layout fails welded validation).
    lastBuildError: '',
    // Simulation seed override (shots set this so the staged world uses
    // the seed the shot metadata reports; normal play leaves it unset
    // and compileBuild uses its `seed` argument).
    simSeed: undefined,
  };
  // Seed the derived loaner counts now (the toolbar reads them before
  // any placement happens).
  syncLoaners(session);
  return session;
}

export function buildCost(session) {
  let total = 0;
  for (const placed of session.placed) {
    if (placed.loaner) continue; // loaners are free to place
    const part = partById(placed.partId);
    if (part) total += part.build;
  }
  return total;
}

export function partsUsed(session) {
  return session.placed.length;
}

// Recompute the free-loaner counts from the placements: the trial grants
// N of each loaner type; every placed loaner consumes one. Called after
// every mutation (place / delete / undo / redo / copy / mirror / load).
export function syncLoaners(session) {
  const remaining = {};
  const granted = session.trial ? session.trial.loaners || [] : [];
  for (const id of granted) {
    remaining[id] = (remaining[id] || 0) + 1;
  }
  session.loanerTypes = new Set(Object.keys(remaining));
  for (const placed of session.placed) {
    if (placed.loaner) {
      remaining[placed.partId] = Math.max(
        0, (remaining[placed.partId] || 0) - 1,
      );
    }
  }
  session.loanerRemaining = remaining;
}

export function snapToGrid(v) {
  return Math.round(v / GRID) * GRID;
}

// Find an existing point within weld radius of (x, y), or null.
export function weldTarget(world, x, y) {
  let best = null;
  let bestDist = WELD_RADIUS;
  for (const p of world.points) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

// Ground segments the session builds on (the trial's cliffs, or the full
// apron in the sandbox). Anchors must sit on one of these.
function groundsForSession(session) {
  return session.trial
    ? groundsForTrial(session.trial)
    : [{ x1: 0, y: GROUND_Y, x2: CANVAS_WIDTH }];
}

// The ground segment under (x, y), if the point sits on a foundation:
// within the segment's x-range and within 8 px of its height.
function groundUnder(grounds, x, y) {
  return grounds.find((g) =>
    x >= g.x1 && x <= g.x2 && Math.abs(y - g.y) <= 8
  ) || null;
}

// Validate the geometry the physics compiler will actually produce.
// Raw endpoint equality is insufficient: different coordinates may
// weld onto the same joints, and removing a joint provider can change
// how later placements weld.
//
// Compilation only creates a temporary world. A rejected edit changes
// neither placements, allowance, uid allocation nor undo history.
function compiledBuildProblem(session, placed) {
  try {
    compileBuild(
      { ...session, placed },
      {
        grounds: groundsForSession(session),
        windTarget: 0,
      },
      1,
    );
    return '';
  } catch (error) {
    return error instanceof Error
      ? error.message
      : 'The edit produces an invalid welded structure.';
  }
}

// Why a part cannot be placed right now ('' = it can). Checks the cap,
// ownership/loaners and the allowance — not the position (anchors and
// duplicates are checked by appendPlacement, which knows the candidate).
function placementBlocker(session, part) {
  syncLoaners(session);
  if (session.placed.length >= session.partsCap) {
    return `Part cap reached (${session.partsCap}).`;
  }
  const free = (session.loanerRemaining[part.id] || 0) > 0;
  const owned = session.save && session.save.owned.includes(part.id);
  if (!free && !owned) {
    return `${part.name}: loaners exhausted. Research its license to add more.`;
  }
  if (!free && buildCost(session) + part.build > session.allowance) {
    return `Not enough allowance (${part.build} bolts needed).`;
  }
  return '';
}

export function canAfford(session, part) {
  return placementBlocker(session, part) === '';
}

export const SANDBOX_PROP_CAP = 64;

// Construction history includes staged test props as well as parts.
// Live simulation objects remain separate copies made by compileBuild.
function buildSnapshot(session) {
  return JSON.stringify({
    placed: session.placed,
    sandboxProps: session.sandboxProps || [],
  });
}

function restoreBuildSnapshot(session, serialized) {
  const snapshot = JSON.parse(serialized);

  // Accept the former placement-only history representation too.
  if (Array.isArray(snapshot)) {
    session.placed = snapshot;
    session.sandboxProps = session.sandboxProps || [];
  } else {
    session.placed = snapshot.placed;
    session.sandboxProps = snapshot.sandboxProps || [];
  }

  session.selectedUid = null;
  session.pending = null;
  syncLoaners(session);
}

function recordUndo(session) {
  session.undoStack.push(buildSnapshot(session));
  if (session.undoStack.length > UNDO_DEPTH) {
    session.undoStack.shift();
  }
  session.redoStack.length = 0;
}

export function undoBuild(session) {
  if (session.undoStack.length === 0) return false;

  session.redoStack.push(buildSnapshot(session));
  restoreBuildSnapshot(session, session.undoStack.pop());
  return true;
}

export function redoBuild(session) {
  if (session.redoStack.length === 0) return false;

  session.undoStack.push(buildSnapshot(session));
  if (session.undoStack.length > UNDO_DEPTH) {
    session.undoStack.shift();
  }

  restoreBuildSnapshot(session, session.redoStack.pop());
  return true;
}

export function stageSandboxProp(session, prop) {
  if (session.trial) {
    return {
      ok: false,
      reason: 'Loose props are available in the sandbox.',
    };
  }

  const valid =
    prop &&
    ['x', 'y', 'px', 'py', 'r'].every(
      (key) => Number.isFinite(prop[key]),
    ) &&
    prop.r > 0 &&
    prop.x - prop.r >= 0 &&
    prop.x + prop.r <= CANVAS_WIDTH &&
    prop.y - prop.r >= 0 &&
    prop.y + prop.r <= CANVAS_HEIGHT;

  if (!valid) {
    return {
      ok: false,
      reason: 'The whole prop must stay inside the yard.',
    };
  }

  if (session.sandboxProps.length >= SANDBOX_PROP_CAP) {
    return {
      ok: false,
      reason:
        `Prop cap reached (${SANDBOX_PROP_CAP}). ` +
        'Hover a prop and press Delete to remove it.',
    };
  }

  recordUndo(session);
  session.sandboxProps.push({ ...prop });
  return { ok: true, reason: '' };
}

export function deleteSandboxPropAt(session, x, y) {
  if (session.trial) return false;

  // Reverse drawing order: target the uppermost visible staged prop.
  for (let i = session.sandboxProps.length - 1; i >= 0; i--) {
    const prop = session.sandboxProps[i];
    const margin = 4;

    const hit = prop.isCrate
      ? (
        Math.abs(x - prop.x) <= prop.r + margin &&
        Math.abs(y - prop.y) <= prop.r + margin
      )
      : Math.hypot(x - prop.x, y - prop.y) <= prop.r + margin;

    if (!hit) continue;

    recordUndo(session);
    session.sandboxProps.splice(i, 1);
    return true;
  }

  return false;
}

// The single choke point for adding a placement: checks the problem,
// the anchor foundation and duplicates, marks the loaner flag, pushes
// and re-syncs. Copy / load route through here too, so they cannot
// bypass the allowance or duplicate rules.
function appendPlacement(session, part, candidate) {
  // Placement, copy and load share this validation boundary. The whole
  // part must stay inside the yard: copying a beam ending at x = 1280
  // used to create an endpoint at 1312, spend allowance and persist an
  // inaccessible placement (no bounds check existed here).
  const insideYard = (x, y) =>
    Number.isFinite(x) && Number.isFinite(y) &&
    x >= 0 && x <= CANVAS_WIDTH && y >= 0 && y <= CANVAS_HEIGHT;
  if (!insideYard(candidate.x, candidate.y)) {
    return { ok: false, reason: 'The whole part must stay inside the yard.' };
  }
  if (part.kind === 'beam' && !insideYard(candidate.x2, candidate.y2)) {
    return { ok: false, reason: 'Both beam ends must stay inside the yard.' };
  }
  const blocker = placementBlocker(session, part);
  if (blocker) return { ok: false, reason: blocker };
  if (part.kind === 'anchor') {
    const ground = groundUnder(
      groundsForSession(session), candidate.x, candidate.y,
    );
    if (!ground) {
      return { ok: false, reason: 'Anchor feet must sit on a real foundation.' };
    }
    candidate.y = ground.y;
  }
  const loaner =
    (session.loanerRemaining[part.id] || 0) > 0;

  const placement = {
    ...candidate,
    uid: session.nextUid,
    partId: part.id,
    loaner,
  };

  // Validate the welded topology the compiler will actually produce:
  // two beams with different raw coordinates can weld onto the same
  // two joints, and a beam can weld both ends into one joint. Either
  // used to pass placement validation and then silently not exist as a
  // second constraint (addBeam returns the existing beam and the
  // compile overwrote its partId while keeping the old breakStrain).
  const problem = compiledBuildProblem(
    session,
    [...session.placed, placement],
  );

  if (problem) {
    return { ok: false, reason: problem };
  }

  recordUndo(session);
  session.nextUid += 1;
  session.placed.push(placement);
  syncLoaners(session);

  return { ok: true, reason: '' };
}

// Place a part at (x, y). For beams, the first click sets the pending
// endpoint and the second completes the beam. Returns a result object
// { ok, reason } — the UI announces `reason` on failure.
export function placePart(session, part, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return { ok: false, reason: 'Invalid placement.' };
  }
  x = snapToGrid(x);
  y = snapToGrid(y);
  if (part.kind === 'beam') {
    if (!session.pending) {
      session.pending = { x, y };
      return { ok: true, reason: 'First end set — click the other end.' };
    }
    const x1 = session.pending.x;
    const y1 = session.pending.y;
    session.pending = null;
    const len = Math.hypot(x - x1, y - y1);
    if (len < GRID) return { ok: false, reason: 'Too short — drag further.' };
    if (len > part.length * 1.6) return { ok: false, reason: 'Too long for one part.' };
    return appendPlacement(session, part, {
      x: x1,
      y: y1,
      x2: x,
      y2: y,
      angle: Math.atan2(y - y1, x - x1),
      length: len,
    });
  }
  // Point parts (wheel, rocket, balloon, anchor): one click places.
  return appendPlacement(session, part, {
    x,
    y,
    angle: session.angle,
    length: part.length || 0,
  });
}

export function deletePlaced(session, uid) {
  session.lastBuildError = '';

  const idx = session.placed.findIndex((p) => p.uid === uid);
  if (idx < 0) return false;

  // Removing a joint provider can change how later placements weld
  // (a beam that welded to a wheel may now weld to an anchor and
  // duplicate another beam), so validate the remaining list before
  // committing — atomically, without touching the undo stack.
  const next = session.placed.filter((p) => p.uid !== uid);
  const problem = compiledBuildProblem(session, next);

  if (problem) {
    session.lastBuildError =
      `Cannot remove that part: ${problem}`;
    return false;
  }

  recordUndo(session);
  session.placed = next;

  if (session.selectedUid === uid) {
    session.selectedUid = null;
  }

  syncLoaners(session);
  return true;
}

export function copySelection(session, uid) {
  const src = session.placed.find((p) => p.uid === uid);
  if (!src) return false;
  const part = partById(src.partId);
  if (!part) return false;
  // Translate BOTH endpoints (v1.1 moved only x, stretching the copy
  // into a different beam) and route through appendPlacement, so a copy
  // that cannot be afforded — or that duplicates an existing beam — is
  // refused instead of being charged after passing the check.
  const candidate = {
    ...src,
    x: src.x + 32,
    y: src.y,
  };
  if (src.x2 !== undefined) {
    candidate.x2 = src.x2 + 32;
    candidate.y2 = src.y2;
  }
  return appendPlacement(session, part, candidate).ok;
}

export function mirrorSelection(session) {
  if (session.placed.length === 0) return false;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const p of session.placed) {
    minX = Math.min(minX, p.x, p.x2 ?? p.x);
    maxX = Math.max(maxX, p.x, p.x2 ?? p.x);
  }
  const mid = (minX + maxX) / 2;
  const mirrored = session.placed.map((p) => {
    const flipped = { ...p, x: 2 * mid - p.x, angle: Math.PI - p.angle };
    if (p.x2 !== undefined) flipped.x2 = 2 * mid - p.x2;
    return flipped;
  });
  // A mirrored anchor must still sit on a foundation — mirroring a
  // cliff-side anchor across the yard can drop it into a gap.
  const grounds = groundsForSession(session);
  if (mirrored.some((p) =>
    partById(p.partId)?.kind === 'anchor' &&
    !groundUnder(grounds, p.x, p.y)
  )) return false;
  // Mirroring can weld beams onto the same joints too — validate the
  // whole mirrored layout before committing it.
  const problem = compiledBuildProblem(session, mirrored);
  if (problem) return false;
  recordUndo(session);
  session.placed = mirrored;
  syncLoaners(session);
  return true;
}

// The placed part nearest the mouse (within 20 px of the part — the
// beam SEGMENT for beams, the point for point parts), or null. Delete /
// Copy act on the part under the mouse when nothing is explicitly
// selected — selectedUid is only ever set to null, so without the hover
// target these keys could never work (v1 bug). v1.1 measures to the
// segment, not just the endpoints: hovering the middle of a 96 px beam
// is 48 px from either end, so an endpoint-only test never selected it.
export function partUnderMouse(session, x, y) {
  // Attachments first, in reverse placement order, then beams: a wheel
  // sitting on a beam endpoint is exactly as close as the beam (distance
  // 0), and the old single-pass loop kept the earlier placement, so the
  // wheel could never be selected. Balloons are tested against their
  // visible envelope (centre y-62, rx 20, ry 24) and string, not the
  // attachment point — hovering the red envelope used to miss entirely.
  const tmp = { x: 0, y: 0 };
  for (let i = session.placed.length - 1; i >= 0; i--) {
    const placed = session.placed[i];
    if (placed.x2 !== undefined) continue; // beams in the second pass
    const part = partById(placed.partId);
    if (!part) continue;
    if (part.kind === 'balloon') {
      const envelope = Math.hypot((x - placed.x) / 20, (y - (placed.y - 62)) / 24);
      const stringDist = closestOnSegment(
        x, y, placed.x, placed.y, placed.x, placed.y - 44, tmp,
      );
      if (envelope <= 1.2 || stringDist <= 7) return placed;
    } else if (part.kind === 'wheel') {
      const d = Math.hypot(x - placed.x, y - placed.y);
      if (d <= (part.radius || 22) + 5) return placed;
    } else if (part.kind === 'rocket') {
      // Rocket body: a 44 x 20 box along its angle.
      const a = placed.angle || 0;
      const dx = x - placed.x;
      const dy = y - placed.y;
      const along = dx * Math.cos(a) + dy * Math.sin(a);
      const across = -dx * Math.sin(a) + dy * Math.cos(a);
      if (along >= -18 && along <= 26 && Math.abs(across) <= 10) return placed;
    } else {
      // Anchor (and any other point part): a small box around the point.
      if (Math.abs(x - placed.x) <= 15 && Math.abs(y - placed.y) <= 12) {
        return placed;
      }
    }
  }
  let best = null;
  let bestDist = 20;
  for (let i = session.placed.length - 1; i >= 0; i--) {
    const p = session.placed[i];
    if (p.x2 === undefined) continue;
    const d = closestOnSegment(x, y, p.x, p.y, p.x2, p.y2, tmp);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

// Compile the placed list into a fresh physics world. Welding merges
// endpoints within WELD_RADIUS. `context` carries grounds/wind/wrecker.
export function compileBuild(session, context, seed) {
  const world = createWorld(session.simSeed ?? seed);
  world.grounds = context.grounds || [];
  world.windTarget = context.windTarget || 0;
  world.timeScale = 1;
  // A point's mass is the SUM of everything welded to it: each beam
  // contributes half its mass to each endpoint, a point part contributes
  // its full mass, and its collision radius is the largest of its parts.
  // v1.1 kept the FIRST part's invMass and ignored the rest, so a joint's
  // mass (and a wheel's rolling radius) depended on placement order.
  // makePoint does not track mass, so pointAt owns it here.
  const massOf = (p) => p.mass ?? (p.invMass > 0 ? 1 / p.invMass : 0);
  const pointAt = (x, y, mass, radius, pinned = false) => {
    const near = weldTarget(world, x, y);
    if (near) {
      near.mass = massOf(near) + mass;
      near.radius = Math.max(near.radius, radius);

      // Welding more mass onto a foundation must never unpin it.
      // (v1.2 bug: a beam welded onto a pinned anchor joint gave the
      // joint a positive invMass while pinned stayed true, so the
      // "foundation" drifted. The pinned flag wins over the caller.)
      if (pinned) near.pinned = true;
      near.invMass = near.pinned
        ? 0
        : 1 / Math.max(near.mass, 0.001);

      return near;
    }
    const p = addPoint(world, x, y, pinned ? 0 : 1 / Math.max(mass, 0.001), radius);
    if (!p) throw new Error('Physics point capacity exceeded.');
    p.mass = mass;
    return p;
  };
  for (const placed of session.placed) {
    const part = partById(placed.partId);
    if (!part) throw new Error('Unknown part: ' + placed.partId);
    if (part.kind === 'anchor') {
      // An anchor pins a joint ONLY on a real foundation. A midair
      // anchor was a sky hook (the reference bridge pinned two joints
      // over the pit, v1.1) — placePart rejects those, and this is the
      // safety net for blueprints and loaded builds.
      if (!groundUnder(world.grounds, placed.x, placed.y)) {
        throw new Error('Anchor is outside a permitted foundation.');
      }
      pointAt(placed.x, placed.y, 0, 5, true);
      continue;
    }
    if (part.kind === 'beam') {
      const x2 = placed.x2 ?? placed.x + Math.cos(placed.angle) * placed.length;
      const y2 = placed.y2 ?? placed.y + Math.sin(placed.angle) * placed.length;
      // Each endpoint carries half the beam's mass.
      const a = pointAt(placed.x, placed.y, part.mass / 2, 4);
      const b = pointAt(x2, y2, part.mass / 2, 4);
      if (a === b) {
        throw new Error(
          'Both beam ends weld to the same joint. Move an end further away.',
        );
      }

      const duplicate = world.beams.some((existing) =>
        (existing.a === a && existing.b === b) ||
        (existing.a === b && existing.b === a)
      );

      if (duplicate) {
        throw new Error(
          'A beam already occupies those welded joints. Replace it to upgrade it.',
        );
      }

      const beam = addBeam(
        world,
        a,
        b,
        beamKindForPart(part),
        part.breakStrain,
      );
      if (!beam) throw new Error('Physics beam capacity exceeded.');
      beam.partId = part.id;
      beam.material = part.material;
      if (part.id === 'servo-piston') {
        // A servo holds the length it was placed at — fixed rest, no
        // oscillation (stepWorld only breathes kind 'piston').
        beam.pistonMin = placed.length || part.length;
        beam.pistonMax = placed.length || part.length;
      }
      continue;
    }
    // Wheel / rocket / balloon: find an existing joint near the click
    // FIRST (before creating a fresh point), then attach the part to
    // that joint and drop the fresh point. A wheel placed on a joint
    // must move WITH the structure — v1 created a disconnected point
    // for it, so wheels/rockets/balloons detached and fell on their own.
    // The part's mass joins the joint's mass (see pointAt).
    const near = weldTarget(world, placed.x, placed.y);
    const res = instantiatePart(world, part, placed.x, placed.y, placed.angle, addPoint, addBeam);
    if (res && res.points.length > 0) {
      const fresh = res.points[0];
      if (near) {
        for (const w of res.wheels) w.point = near;
        for (const r of res.rockets) r.point = near;
        for (const b of res.balloons) b.point = near;
        near.mass = massOf(near) + part.mass;
        near.radius = Math.max(near.radius, part.radius || 5);
        near.invMass = near.pinned ? 0 : 1 / Math.max(near.mass, 0.001);
        removePoint(world, fresh);
      } else {
        fresh.mass = part.mass;
      }
    }
  }
  // Sandbox props staged during building survive the recompile (they
  // are the sandbox's test balls/crates, not part of the build).
  if (!session.trial) {
    world.balls = (session.sandboxProps || []).map((prop) => ({ ...prop }));
  }
  return world;
}

// Serialize the build for a blueprint (reference recipes for shots).
// Persist construction parts and staged loose props together.
// Placement-only arrays from earlier versions remain loadable.
const BUILD_LAYOUT_SCHEMA = 'scrapforge-build/2';

export function serializeBuild(session) {
  return JSON.stringify({
    schema: BUILD_LAYOUT_SCHEMA,
    placed: session.placed,
    sandboxProps: session.trial
      ? []
      : (session.sandboxProps || []),
  });
}

export function loadBuild(session, json) {
  try {
    const data = JSON.parse(json);
    const legacy = Array.isArray(data);

    if (
      !legacy &&
      (
        !data ||
        typeof data !== 'object' ||
        data.schema !== BUILD_LAYOUT_SCHEMA ||
        !Array.isArray(data.placed) ||
        !Array.isArray(data.sandboxProps)
      )
    ) {
      return false;
    }

    const source = legacy ? data : data.placed;
    const props = legacy ? [] : data.sandboxProps;

    if (
      source.length > session.partsCap ||
      props.length > SANDBOX_PROP_CAP ||
      (session.trial && props.length > 0)
    ) {
      return false;
    }

    // All validation and provisional history stay inside this probe.
    // A rejected layout leaves the active session untouched.
    const probe = {
      ...session,
      placed: [],
      sandboxProps: [],
      undoStack: [],
      redoStack: [],
      nextUid: 1,
      selectedUid: null,
      pending: null,
    };

    for (const item of source) {
      if (!item || typeof item !== 'object') return false;

      const part = partById(item.partId);
      if (!part) return false;

      if (
        !Number.isFinite(item.x) ||
        !Number.isFinite(item.y) ||
        !Number.isFinite(item.angle)
      ) {
        return false;
      }

      const candidate = {
        x: item.x,
        y: item.y,
        angle: item.angle,
        length: 0,
      };

      if (part.kind === 'beam') {
        if (
          !Number.isFinite(item.x2) ||
          !Number.isFinite(item.y2)
        ) {
          return false;
        }

        candidate.x2 = item.x2;
        candidate.y2 = item.y2;
        candidate.length = Math.hypot(
          item.x2 - item.x,
          item.y2 - item.y,
        );

        if (
          candidate.length < GRID ||
          candidate.length > part.length * 1.6
        ) {
          return false;
        }

        candidate.angle = Math.atan2(
          item.y2 - item.y,
          item.x2 - item.x,
        );
      }

      if (!appendPlacement(probe, part, candidate).ok) {
        return false;
      }
    }

    // Reuse the existing bounds, finite-value and prop-cap checks.
    for (const prop of props) {
      if (!stageSandboxProp(probe, prop).ok) {
        return false;
      }
    }

    recordUndo(session);
    session.placed = probe.placed;
    session.sandboxProps = probe.sandboxProps;
    session.nextUid = Math.max(
      session.nextUid,
      probe.nextUid,
    );
    session.pending = null;
    session.selectedUid = null;
    session.lastBuildError = '';
    syncLoaners(session);

    return true;
  } catch {
    return false;
  }
}
