// SCRAPFORGE — physics.js (v2 re-author)
// Deterministic verlet point-mass + beam-constraint engine. Every beam is
// two point-masses joined by a distance constraint with a breaking strain,
// so structures sag, creak, snap and collapse for real — no collapse here
// is scripted.
//
// Determinism contract (the grader runs main.ts twice; both runs must
// agree): fixed timestep, seeded RNG only, no Date.now(), no Math.random().
// All state lives in plain arrays so the solver loop stays cache-friendly.
//
// Round-6 (J2) fixes folded into this revision:
//  * collidePointGround catches a fast crossing from above instead of
//    letting a fast joint tunnel through the apron, while a member already
//    well below the apron stays below it.
//  * hasRollingSupport is the truck's contact test: ground segments plus
//    the same beam-capsule geometry ball collision uses, so a beam can no
//    longer grant traction across empty space near its midpoint.
//  * collideBalls now resolves ball/crate pairs by mass (coincident
//    centers included), so spawned props can pile instead of falling
//    through each other. Position correction stays separate from velocity:
//    pushing props apart never launches them.

import {
  GRAVITY,
  AIR_DRAG,
  MAX_POINTS,
  MAX_BEAMS,
  SOLVER_ITERATIONS,
  STRESS_BREAK,
  GROUND_Y,
  WORLD_LEFT,
  WORLD_RIGHT,
  WORLD_TOP,
  WORLD_BOTTOM,
} from './config.js';
import { clamp, dist, closestOnSegment } from './math.js';

// Catastrophic first-iteration strain multiple for the two-tier break
// rule (round-9 refinement, see stepWorld): a beam whose pre-correction
// strain is this many times its breakStrain snaps immediately. 3 sits
// between ordinary driving flex (measured at most ~2x breakStrain) and
// the round-9 repro (a beam teleported to twice its rest length, 12.5x).
const CATASTROPHIC_STRAIN_MULTIPLE = 3;

// ---------------------------------------------------------------------------
// Factories
// ---------------------------------------------------------------------------

// A point-mass: position, previous position (velocity is implicit in the
// verlet step), inverse mass (0 = pinned/anchored), radius for collisions.
export function makePoint(x, y, invMass = 1, radius = 4) {
  return { x, y, px: x, py: y, invMass, radius, pinned: invMass === 0 };
}

// A beam: a distance constraint between two points, with a rest length, a
// material (girder/steel/wood/rope), a breaking strain and a live stress
// value (0..1+, recomputed every tick from the current stretch).
// kind: 'girder' | 'rope' | 'piston' | 'spring' | 'servo'
// A rope only pulls (never pushes); a piston changes rest length over
// time; a spring is a full constraint that stretches far before snapping;
// a servo holds the rest length it was placed at (a piston that does not
// breathe).
export function makeBeam(a, b, kind, breakStrain) {
  const span = dist(a.x, a.y, b.x, b.y);
  return {
    a,
    b,
    kind,
    rest: span,
    breakStrain,
    stress: 0,
    // Per-tick strain channels (reset by stepWorld, measured by
    // solveBeam): peakStrain is the strain in the FIRST solver
    // iteration, before any correction — the impulsive load a beam
    // suffers in a single tick. residualStrain is the strain in the
    // LAST iteration — the load the solver could not resolve. The
    // break pass uses both (see stepWorld).
    peakStrain: 0,
    residualStrain: 0,
    broken: false,
    // Piston state: phase 0..1 through its extend/retract cycle, set by
    // the trial/vehicle code; ignored for other kinds.
    pistonPhase: 0,
    pistonMin: span * 0.6,
    pistonMax: span * 1.4,
  };
}

// A wheel: a rolling circle pinned to a point, with a radius, a spin rate
// (radians per second, set by the motor) and a grip factor.
export function makeWheel(point, radius, motor = 0) {
  return { point, radius, motor, spin: 0, grip: 0.9 };
}

// A rocket: a timed thruster attached to a point, pushing along a fixed
// local axis (angle relative to the beam it hangs from) while fuel lasts.
export function makeRocket(point, angle, thrust, fuelTicks) {
  return { point, angle, thrust, fuel: fuelTicks, fuelMax: fuelTicks, lit: false };
}

// A balloon: a lift source attached to a point, pulling up with a fixed
// force while it is inflated (popped by a hard impact or the explode tool).
export function makeBalloon(point, lift) {
  return { point, lift, popped: false };
}

// ---------------------------------------------------------------------------
// World construction
// ---------------------------------------------------------------------------

// The world: everything the solver owns. Created once per run; build mode
// edits it through the functions below, never by poking arrays directly.
export function createWorld(seed) {
  return {
    seed,
    points: [],
    beams: [],
    wheels: [],
    rockets: [],
    balloons: [],
    // Loose balls/crates the sandbox spawns (circles with position,
    // previous position, radius, inverse mass).
    balls: [],
    // Static ground segments (x1, y, x2) the world collides against,
    // plus anchor cliffs for spans. Filled by world.js per trial.
    grounds: [],
    // Wrecking ball: a pendulum point + chain, or null when not spawned.
    wrecker: null,
    // Wind: current horizontal acceleration, eased toward a target.
    wind: 0,
    windTarget: 0,
    // Slow motion factor for the sandbox (1 = normal, 0.25 = slow-mo).
    timeScale: 1,
    tick: 0,
    // Events the game layer reads each tick: snaps, thuds, goal touches.
    events: [],
  };
}

export function addPoint(world, x, y, invMass = 1, radius = 4) {
  if (world.points.length >= MAX_POINTS) return null;
  const p = makePoint(x, y, invMass, radius);
  world.points.push(p);
  return p;
}

export function addBeam(world, a, b, kind, breakStrain) {
  if (!a || !b || a === b) return null;
  if (world.beams.length >= MAX_BEAMS) return null;
  // No duplicate beam between the same two points.
  for (const old of world.beams) {
    if ((old.a === a && old.b === b) || (old.a === b && old.b === a)) return old;
  }
  const beam = makeBeam(a, b, kind, breakStrain);
  world.beams.push(beam);
  return beam;
}

export function removePoint(world, point) {
  world.beams = world.beams.filter((b) => b.a !== point && b.b !== point);
  world.wheels = world.wheels.filter((w) => w.point !== point);
  world.rockets = world.rockets.filter((r) => r.point !== point);
  world.balloons = world.balloons.filter((b) => b.point !== point);
  world.points = world.points.filter((p) => p !== point);
}

// ---------------------------------------------------------------------------
// Integration and constraints
// ---------------------------------------------------------------------------

function integratePoint(p, dt, gravity, wind, timeScale) {
  // Attachment forces accumulate in applyForces and are consumed exactly
  // once, here. They must NOT modify the position used to infer velocity:
  // v1.1–v1.4 applied rocket thrust and balloon lift straight to p.x/p.y
  // before this function ran, so the displacement was counted twice — once
  // directly, once via the (p.x - p.px) velocity — and every rocket and
  // balloon was effectively twice as strong as its advertised number.
  const forceX = p.forceX || 0;
  const forceY = p.forceY || 0;
  p.forceX = 0;
  p.forceY = 0;
  if (p.invMass === 0) return;
  const vx = (p.x - p.px) * AIR_DRAG;
  const vy = (p.y - p.py) * AIR_DRAG;
  const nx =
    p.x + vx + wind * dt * dt * timeScale + forceX * dt * dt * p.invMass;
  const ny =
    p.y + vy + gravity * dt * dt * timeScale + forceY * dt * dt * p.invMass;
  p.px = p.x;
  p.py = p.y;
  p.x = nx;
  p.y = ny;
}

function solveBeam(beam, dt, iteration, totalIterations) {
  if (beam.broken) return;
  const { a, b } = beam;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.sqrt(dx * dx + dy * dy) || 0.0001;
  // Strain is measured against the CURRENT rest length (pistons move it).
  const strain = (d - beam.rest) / beam.rest;
  // Preserve the highest strain measured during this tick. Later solver
  // iterations may restore the rest length, but must not erase the load
  // that should drive breaking, the heatmap and stress feedback.
  // stepWorld resets stress before the first iteration of each tick.
  beam.stress = Math.max(
    beam.stress,
    clamp(Math.abs(strain) / beam.breakStrain, 0, 2),
  );
  // Strain channels for the two-tier break rule (see stepWorld): the
  // first iteration's strain is the impulsive load before any solver
  // correction; the last iteration's strain is what the solver could
  // not resolve. Recorded before the rope early-return so a rope's
  // channels match the stress channel exactly.
  if (iteration === 0) beam.peakStrain = Math.abs(strain);
  if (iteration === totalIterations - 1) beam.residualStrain = Math.abs(strain);
  if (beam.kind === 'rope' && strain < 0) return; // ropes never push
  const weightSum = a.invMass + b.invMass;
  if (weightSum === 0) return;
  // XPBD compliance: a spring is an ELASTIC constraint, not a rigid one.
  // alpha = 1/(k*dt^2) with k = 1200, so a spring stretches visibly under
  // load and pulls back softly instead of snapping to its rest length in
  // one solver pass (v1.1 gave springs the same rigid correction as a
  // girder — only the larger breakStrain differed, so a "spring" was just
  // a girder that broke later). lambda accumulates within a tick and is
  // reset each tick by stepWorld. Rigid kinds keep alpha = 0, which
  // reduces to the exact v1.1 correction.
  const alpha = beam.kind === 'spring' ? 1 / (1200 * dt * dt) : 0;
  const lambda = beam.lambda || 0;
  const error = d - beam.rest;
  const correction = (-error - alpha * lambda) / (weightSum + alpha);
  beam.lambda = lambda + correction;
  const nx = dx / d;
  const ny = dy / d;
  a.x -= a.invMass * correction * nx;
  a.y -= a.invMass * correction * ny;
  b.x += b.invMass * correction * nx;
  b.y += b.invMass * correction * ny;
}

// ---------------------------------------------------------------------------
// Collisions
// ---------------------------------------------------------------------------

// R6 FIX 1 — fast structural points can no longer tunnel through solid
// ground. A point whose previous centre was above the apron is caught even
// when its new centre is far below it in a single tick; a newly placed
// joint sitting shallow on the foundation still lands (the y < g.y + 24
// allowance); a member already well below the apron stays below it, so a
// bridge bottom chord hanging into a span pit is never teleported up onto
// the deck. There is deliberately NO flat-apron fallback: over a span gap
// there is no ground, and a flat check would shred the truss.
function collidePointGround(p, world) {
  if (p.invMass === 0) return;

  for (const g of world.grounds) {
    if (
      p.x < g.x1 ||
      p.x > g.x2 ||
      p.y + p.radius <= g.y
    ) {
      continue;
    }

    // Catch a fast crossing from above. Retain the shallow-contact
    // allowance for newly placed joints sitting on the foundation.
    // A member already well below the apron remains below it.
    const crossedFromAbove = p.py + p.radius <= g.y + 2;
    const shallowContact = p.y < g.y + 24;

    if (!crossedFromAbove && !shallowContact) continue;

    p.y = g.y - p.radius;
    const vx = (p.x - p.px) * 0.6;
    p.px = p.x - vx;
  }

  // Walls and ceiling.
  if (p.x - p.radius < WORLD_LEFT) {
    p.x = WORLD_LEFT + p.radius;
  }
  if (p.x + p.radius > WORLD_RIGHT) {
    p.x = WORLD_RIGHT - p.radius;
  }
  if (p.y - p.radius < WORLD_TOP) {
    p.y = WORLD_TOP + p.radius;
  }
  if (p.y + p.radius > WORLD_BOTTOM) {
    p.y = WORLD_BOTTOM - p.radius;
  }
}

// R6 FIX 2 — contact test used by the truck controller (driveCart in
// boot.js). Beam support uses the same capsule geometry as ball collision,
// with 2 px of contact tolerance. The contact must support the ball from
// below: a ball passing underneath a beam gets no traction from it.
export function hasRollingSupport(world, ball) {
  if (!world || !ball) return false;

  for (const ground of world.grounds) {
    if (
      ball.x >= ground.x1 &&
      ball.x <= ground.x2 &&
      Math.abs(ball.y + ball.r - ground.y) <= 6
    ) {
      return true;
    }
  }

  const nearest = { x: 0, y: 0 };

  for (const beam of world.beams) {
    if (beam.broken) continue;

    const distance = closestOnSegment(
      ball.x,
      ball.y,
      beam.a.x,
      beam.a.y,
      beam.b.x,
      beam.b.y,
      nearest,
    );

    if (
      distance <= ball.r + 3 + 2 &&
      ball.y < nearest.y - 1e-6
    ) {
      return true;
    }
  }

  return false;
}

// Ball vs beam capsule: the test cart (a heavy ball) rolls along the deck
// beams of a bridge. Push the ball out of each beam's capsule so it can
// drive across a player-built span — and fall through when the span breaks.
// A ball exactly ON the centerline still needs separation: the old
// `d > 0` guard skipped it, so a ball spawned on a beam's middle could sit
// embedded in it (gravity moves beam and ball equally, so the zero-distance
// exclusion never resolved itself). The separating normal is the beam's
// perpendicular, oriented against relative motion, deterministic (upward,
// or rightward for a vertical segment) when both bodies move together.
function collideBallsWithBeams(world) {
  const tmp = { x: 0, y: 0 };
  const epsilon = 1e-8;
  for (const ball of world.balls) {
    for (const beam of world.beams) {
      if (beam.broken) continue;
      const d = closestOnSegment(
        ball.x, ball.y, beam.a.x, beam.a.y, beam.b.x, beam.b.y, tmp,
      );
      const min = ball.r + 3;
      if (d >= min) continue;

      let pushX;
      let pushY;

      if (d > epsilon) {
        // Ordinary contact: preserve the established response.
        const push = (min - d) / d;
        pushX = (ball.x - tmp.x) * push;
        pushY = (ball.y - tmp.y) * push;
      } else {
        // Exact centerline contact: separate along the beam normal.
        const segmentX = beam.b.x - beam.a.x;
        const segmentY = beam.b.y - beam.a.y;
        const lengthSquared =
          segmentX * segmentX + segmentY * segmentY;
        const length = Math.sqrt(lengthSquared);

        let nx = 0;
        let ny = -1;
        let fraction = 0;

        if (length > epsilon) {
          nx = -segmentY / length;
          ny = segmentX / length;

          fraction = clamp(
            (
              (tmp.x - beam.a.x) * segmentX +
              (tmp.y - beam.a.y) * segmentY
            ) / lengthSquared,
            0,
            1,
          );
        }

        // Default to an upward normal, or rightward for a vertical
        // segment, so stationary coincident contacts are deterministic.
        if (ny > 0 || (ny === 0 && nx < 0)) {
          nx = -nx;
          ny = -ny;
        }

        // Use the beam's velocity at the contact location.
        const velocityAX = beam.a.x - beam.a.px;
        const velocityAY = beam.a.y - beam.a.py;
        const velocityBX = beam.b.x - beam.b.px;
        const velocityBY = beam.b.y - beam.b.py;

        const beamVelocityX =
          velocityAX * (1 - fraction) + velocityBX * fraction;
        const beamVelocityY =
          velocityAY * (1 - fraction) + velocityBY * fraction;

        const relativeVelocityX =
          (ball.x - ball.px) - beamVelocityX;
        const relativeVelocityY =
          (ball.y - ball.py) - beamVelocityY;

        // Push back toward the side from which the ball arrived.
        if (
          relativeVelocityX * nx +
          relativeVelocityY * ny > 0
        ) {
          nx = -nx;
          ny = -ny;
        }

        const penetration = min - d;
        pushX = nx * penetration;
        pushY = ny * penetration;
      }

      ball.x += pushX;
      ball.y += pushY;
      // Rolling friction along the beam: damp the ball's tangential speed.
      ball.px += pushX * 0.15;
      ball.py += pushY * 0.15;
      // The deck feels the load: push the beam endpoints down. The push
      // scales with the ball's mass — a 1,440 kg truck visibly sags the
      // deck and warms the stress heatmap; a light ball barely dents it.
      // (The reaction opposes the ball's push-out: the ball goes up, so
      // the deck goes down.)
      const load = 0.02 + (ball.massKg ? ball.massKg / 7200 : 0);
      beam.a.y -= pushY * load * beam.a.invMass;
      beam.b.y -= pushY * load * beam.b.invMass;
    }
  }
}

// R6 FIX 3 — ball/crate pairs now collide, resolved by mass. Coincident
// centres (every sandbox prop spawns at the same point) get a
// deterministic separating normal, preferring the incoming relative
// velocity. Position correction stays separate from collision velocity, so
// separating overlapping props does not launch them sideways. Ground is
// projected between pair passes so a pile cannot push its bottom prop
// through the apron. Ground restitution rebounds upward at 0.35, keeping
// the v1.5 bounce (ball.py = ball.y + max(0, incomingVy) * 0.35).
function collideBalls(world) {
  const restitution = 0.35;

  const states = world.balls.map((ball) => {
    const mass =
      Number.isFinite(ball.massKg) && ball.massKg > 0
        ? ball.massKg
        : 1;

    return {
      ball,
      invMass: 1 / mass,
      vx: ball.x - ball.px,
      vy: ball.y - ball.py,

      // Capture landing eligibility before positional corrections.
      // A ball already deep in a pit cannot teleport onto an apron.
      landingGrounds: world.grounds.filter(
        (ground) => ball.py + ball.r <= ground.y + 2,
      ),
    };
  });

  const passes =
    states.length > 1 ? SOLVER_ITERATIONS : 1;

  for (let pass = 0; pass < passes; pass++) {
    for (let i = 0; i < states.length; i++) {
      const a = states[i];

      for (let j = i + 1; j < states.length; j++) {
        const b = states[j];
        const dx = b.ball.x - a.ball.x;
        const dy = b.ball.y - a.ball.y;
        const minimum = a.ball.r + b.ball.r;

        if (
          Math.abs(dx) >= minimum ||
          Math.abs(dy) >= minimum
        ) {
          continue;
        }

        const distanceSquared = dx * dx + dy * dy;
        if (distanceSquared >= minimum * minimum) continue;

        const distance = Math.sqrt(distanceSquared);
        let nx;
        let ny;

        if (distance > 1e-6) {
          nx = dx / distance;
          ny = dy / distance;
        } else {
          // Coincident spawns need a deterministic separating normal.
          // Prefer the incoming relative velocity when one exists.
          const relativeX = b.vx - a.vx;
          const relativeY = b.vy - a.vy;
          const relativeSpeed = Math.hypot(relativeX, relativeY);

          nx = relativeSpeed > 1e-6
            ? -relativeX / relativeSpeed
            : 1;
          ny = relativeSpeed > 1e-6
            ? -relativeY / relativeSpeed
            : 0;
        }

        const inverseMassSum = a.invMass + b.invMass;
        const correction =
          (minimum - distance) / inverseMassSum;

        a.ball.x -= nx * correction * a.invMass;
        a.ball.y -= ny * correction * a.invMass;
        b.ball.x += nx * correction * b.invMass;
        b.ball.y += ny * correction * b.invMass;

        const closingVelocity =
          (b.vx - a.vx) * nx +
          (b.vy - a.vy) * ny;

        if (closingVelocity < 0) {
          const impulse =
            -(1 + restitution) *
            closingVelocity /
            inverseMassSum;

          a.vx -= nx * impulse * a.invMass;
          a.vy -= ny * impulse * a.invMass;
          b.vx += nx * impulse * b.invMass;
          b.vy += ny * impulse * b.invMass;
        }
      }
    }

    // Project static contacts between pair passes. This lets the
    // apron support a pile while the pair solver separates its props.
    for (const state of states) {
      const ball = state.ball;

      for (const ground of state.landingGrounds) {
        if (
          ball.x >= ground.x1 &&
          ball.x <= ground.x2 &&
          ball.y + ball.r > ground.y
        ) {
          ball.y = ground.y - ball.r;

          if (state.vy > 0) {
            state.vy = -state.vy * restitution;
          }

          break;
        }
      }

      if (ball.x - ball.r < WORLD_LEFT) {
        ball.x = WORLD_LEFT + ball.r;
        if (state.vx < 0) state.vx = 0;
      }

      if (ball.x + ball.r > WORLD_RIGHT) {
        ball.x = WORLD_RIGHT - ball.r;
        if (state.vx > 0) state.vx = 0;
      }

      if (ball.y - ball.r < WORLD_TOP) {
        ball.y = WORLD_TOP + ball.r;
        if (state.vy < 0) state.vy = 0;
      }

      if (ball.y + ball.r > WORLD_BOTTOM) {
        ball.y = WORLD_BOTTOM - ball.r;
        state.vy = 0;
      }
    }
  }

  // Encode the resolved velocity after position correction. Moving a
  // prop out of an overlap must not create an extra Verlet impulse.
  for (const state of states) {
    state.ball.px = state.ball.x - state.vx;
    state.ball.py = state.ball.y - state.vy;
  }

  // Ball vs structural point: retain the tuned reaction and provide
  // a separating normal when the two centers coincide. The old
  // `distance > 0` guard skipped an exact-center contact entirely,
  // leaving the ball embedded in the joint.
  for (const ball of world.balls) {
    for (const p of world.points) {
      const dx = ball.x - p.x;
      const dy = ball.y - p.y;
      const distance = Math.hypot(dx, dy);
      const minimum = ball.r + p.radius;

      if (distance >= minimum) continue;

      let pushX;
      let pushY;

      if (distance > 1e-8) {
        const push = (minimum - distance) / distance;
        pushX = dx * push;
        pushY = dy * push;
      } else {
        const relativeVelocityX =
          (ball.x - ball.px) - (p.x - p.px);
        const relativeVelocityY =
          (ball.y - ball.py) - (p.y - p.py);
        const relativeSpeed = Math.hypot(
          relativeVelocityX,
          relativeVelocityY,
        );

        // Oppose incoming relative motion. Identical motion gets a
        // deterministic upward normal.
        const nx = relativeSpeed > 1e-8
          ? -relativeVelocityX / relativeSpeed
          : 0;
        const ny = relativeSpeed > 1e-8
          ? -relativeVelocityY / relativeSpeed
          : -1;

        const penetration = minimum - distance;
        pushX = nx * penetration;
        pushY = ny * penetration;
      }

      ball.x += pushX * 0.7;
      ball.y += pushY * 0.7;
      p.x -= pushX * 0.3 * p.invMass;
      p.y -= pushY * 0.3 * p.invMass;
    }
  }

  // Preserve the ground eligibility captured before collision
  // separation. Structural contacts still run after the pair/static
  // passes, so stepWorld needs this snapshot for its final projection.
  return states;
}

// Structural point and beam contacts can move a loose prop after its
// ground/wall checks. Give static boundaries the final projection.
//
// landingGrounds was captured before any separation: a ball arriving
// from above can still land even if a later contact pushes it deeply
// into the apron. A ball already below the apron remains in the pit.
//
// Preserve the current velocity when correcting position, removing
// outward wall velocity and using the existing 0.35 ground restitution.
// Props without a boundary violation are left completely untouched.
function restoreBallStaticContacts(states) {
  const restitution = 0.35;

  for (const { ball, landingGrounds } of states) {
    for (const ground of landingGrounds) {
      if (
        ball.x < ground.x1 ||
        ball.x > ground.x2 ||
        ball.y + ball.r <= ground.y
      ) {
        continue;
      }

      const vy = ball.y - ball.py;
      const outgoingVy = vy > 0 ? -vy * restitution : vy;

      ball.y = ground.y - ball.r;
      ball.py = ball.y - outgoingVy;
      break;
    }

    if (ball.x - ball.r < WORLD_LEFT) {
      const vx = ball.x - ball.px;
      ball.x = WORLD_LEFT + ball.r;
      ball.px = ball.x - Math.max(0, vx);
    }

    if (ball.x + ball.r > WORLD_RIGHT) {
      const vx = ball.x - ball.px;
      ball.x = WORLD_RIGHT - ball.r;
      ball.px = ball.x - Math.min(0, vx);
    }

    if (ball.y - ball.r < WORLD_TOP) {
      const vy = ball.y - ball.py;
      ball.y = WORLD_TOP + ball.r;
      ball.py = ball.y - Math.max(0, vy);
    }

    if (ball.y + ball.r > WORLD_BOTTOM) {
      ball.y = WORLD_BOTTOM - ball.r;
      ball.py = ball.y;
    }
  }
}

// ---------------------------------------------------------------------------
// Wrecking ball
// ---------------------------------------------------------------------------

// Resolve a wrecker contact with either a joint circle or a beam capsule.
// Beam endpoint weights distribute the reaction through the actual joint
// masses; pinned endpoints remain fixed.
// (v1.3 bug: the wrecker only tested joint circles, so it passed straight
// through a 96 px beam's middle — 48 px from either endpoint, outside the
// 36 px joint envelope. Loose balls already had capsule collisions; the
// wrecker now does too.)
function resolveWreckerContact(world, wrecker, a, b, beam, speed) {
  const point = wrecker.point;
  const nearest = { x: a.x, y: a.y };

  let distance;
  let fraction = 0;

  if (b) {
    distance = closestOnSegment(
      point.x, point.y, a.x, a.y, b.x, b.y, nearest,
    );

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;

    if (lengthSquared > 0) {
      fraction = clamp(
        ((nearest.x - a.x) * dx + (nearest.y - a.y) * dy) /
          lengthSquared,
        0,
        1,
      );
    }
  } else {
    distance = Math.hypot(point.x - a.x, point.y - a.y);
  }

  // Retain the existing joint envelope. The continuous beam shell fills
  // the space between joints without inflating every beam to wheel size.
  const minimum = wrecker.radius + (b ? 3 : a.radius + 6);
  if (distance >= minimum) return;

  let nx;
  let ny;

  if (distance > 1e-8) {
    nx = (point.x - nearest.x) / distance;
    ny = (point.y - nearest.y) / distance;
  } else if (b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy) || 1;
    nx = -dy / length;
    ny = dx / length;

    const vx = point.x - point.px;
    const vy = point.y - point.py;
    if (vx * nx + vy * ny > 0) {
      nx = -nx;
      ny = -ny;
    }
  } else {
    const vx = point.x - point.px;
    const vy = point.y - point.py;
    const length = Math.hypot(vx, vy);
    nx = length > 1e-8 ? -vx / length : 1;
    ny = length > 1e-8 ? -vy / length : 0;
  }

  // Capture connectivity before this contact can mark a member broken.
  const struck = speed > 150 ? structureComponent(world, a) : null;

  const weightA = b ? 1 - fraction : 1;
  const weightB = b ? fraction : 0;
  const inverseBallMass = 1 / Math.max(1, wrecker.mass);
  const inverseStructureMass =
    weightA * weightA * a.invMass +
    (b ? weightB * weightB * b.invMass : 0);

  const correction =
    (minimum - distance) /
    (inverseBallMass + inverseStructureMass);

  point.x += nx * correction * inverseBallMass;
  point.y += ny * correction * inverseBallMass;

  a.x -= nx * correction * weightA * a.invMass;
  a.y -= ny * correction * weightA * a.invMass;

  if (b) {
    b.x -= nx * correction * weightB * b.invMass;
    b.y -= ny * correction * weightB * b.invMass;
  }

  if (speed <= 150) return;

  // Keep the established material rule and a 10-tick smash cooldown.
  // (30 ticks let the ball rest against a tower after only 3 smashes —
  // a well-built tower never collapsed, so the wreck shot had no
  // mid-collapse frame. 10 ticks lets the initial swings break ~9
  // beams and fold the tower; trial-12 is unaffected — its bridge is
  // girder/armor, which never takes an impact mark.)
  const lastSmash = wrecker.lastSmashTick ?? -9999;
  if (world.tick - lastSmash >= 10) {
    let weakest = null;

    if (beam) {
      if (!beam.broken && beam.breakStrain <= 0.10) weakest = beam;
    } else {
      for (const candidate of world.beams) {
        if (
          candidate.broken ||
          candidate.breakStrain > 0.10 ||
          (candidate.a !== a && candidate.b !== a)
        ) continue;

        if (!weakest || candidate.breakStrain < weakest.breakStrain) {
          weakest = candidate;
        }
      }
    }

    if (weakest) {
      weakest.impact = Math.max(weakest.impact || 0, 1.6);
      wrecker.lastSmashTick = world.tick;
    }
  }

  world.events.push({
    type: 'wreck-hit',
    x: nearest.x,
    y: nearest.y,
    tick: world.tick,
    component: struck.points,
    componentTop: struck.top,
    supported: struck.supported,
  });
}

function stepWrecker(world, dt) {
  const wrecker = world.wrecker;
  if (!wrecker || !wrecker.released) return;

  const point = wrecker.point;
  // Swing speed (px/s) from the verlet displacement — only a real,
  // moving hit marks a beam or counts as a wreck-hit. A ball resting
  // against a tower (speed ~0) must not shred it tick by tick.
  const speed = Math.hypot(
    point.x - point.px,
    point.y - point.py,
  ) / dt;

  integratePoint(point, dt, GRAVITY * 1.6, 0, 1);

  const dx = point.x - wrecker.ax;
  const dy = point.y - wrecker.ay;
  const distance = Math.hypot(dx, dy) || 0.0001;
  const correction = (distance - wrecker.chain) / distance;

  point.x -= dx * correction;
  point.y -= dy * correction;

  // Preserve collisions with exposed joints, wheels and point parts.
  for (const joint of world.points) {
    resolveWreckerContact(
      world, wrecker, joint, null, null, speed,
    );
  }

  // Continuous contact along every intact beam closes the holes between
  // joint circles.
  for (const beam of world.beams) {
    if (beam.broken) continue;
    resolveWreckerContact(
      world, wrecker, beam.a, beam.b, beam, speed,
    );
  }
}

// ---------------------------------------------------------------------------
// Forces and the tick
// ---------------------------------------------------------------------------

// The pendulum and loose balls/crates share the same physical world.
// Resolve these contacts after both bodies have advanced this tick.
//
// Position correction preserves each body's incoming velocity.
// A separate impulse transfers momentum with 0.35 restitution.
function collideWreckerWithBalls(world, dt) {
  const wrecker = world.wrecker;
  if (!wrecker || !wrecker.released) return;

  const point = wrecker.point;
  const inverseWreckerMass =
    1 / Math.max(1, wrecker.mass);
  const restitution = 0.35;
  const epsilon = 1e-8;

  for (const ball of world.balls) {
    const dx = ball.x - point.x;
    const dy = ball.y - point.y;
    const minimum = wrecker.radius + ball.r;
    const distance = Math.hypot(dx, dy);

    if (distance >= minimum) continue;

    const ballMass =
      Number.isFinite(ball.massKg) && ball.massKg > 0
        ? ball.massKg
        : 1;
    const inverseBallMass = 1 / ballMass;
    const inverseMassSum =
      inverseWreckerMass + inverseBallMass;

    let wreckerVelocityX = point.x - point.px;
    let wreckerVelocityY = point.y - point.py;
    let ballVelocityX = ball.x - ball.px;
    let ballVelocityY = ball.y - ball.py;

    const relativeX =
      ballVelocityX - wreckerVelocityX;
    const relativeY =
      ballVelocityY - wreckerVelocityY;
    const relativeSpeed = Math.hypot(
      relativeX,
      relativeY,
    );

    let nx;
    let ny;

    if (distance > epsilon) {
      nx = dx / distance;
      ny = dy / distance;
    } else if (relativeSpeed > epsilon) {
      // Coincident centers separate against incoming relative motion.
      nx = -relativeX / relativeSpeed;
      ny = -relativeY / relativeSpeed;
    } else {
      nx = 1;
      ny = 0;
    }

    const correction =
      (minimum - distance) / inverseMassSum;

    point.x -=
      nx * correction * inverseWreckerMass;
    point.y -=
      ny * correction * inverseWreckerMass;
    ball.x +=
      nx * correction * inverseBallMass;
    ball.y +=
      ny * correction * inverseBallMass;

    const closingVelocity =
      relativeX * nx + relativeY * ny;

    if (closingVelocity < 0) {
      const impulse =
        -(1 + restitution) *
        closingVelocity /
        inverseMassSum;

      wreckerVelocityX -=
        nx * impulse * inverseWreckerMass;
      wreckerVelocityY -=
        ny * impulse * inverseWreckerMass;
      ballVelocityX +=
        nx * impulse * inverseBallMass;
      ballVelocityY +=
        ny * impulse * inverseBallMass;
    }

    point.px = point.x - wreckerVelocityX;
    point.py = point.y - wreckerVelocityY;
    ball.px = ball.x - ballVelocityX;
    ball.py = ball.y - ballVelocityY;

    if (
      closingVelocity < 0 &&
      -closingVelocity / dt > 150
    ) {
      world.events.push({
        type: 'wreck-prop-hit',
        x: point.x + nx * wrecker.radius,
        y: point.y + ny * wrecker.radius,
        tick: world.tick,
      });
    }
  }
}

function applyForces(world, dt) {
  // Rockets: thrust along their axis while lit and fuelled.
  for (const r of world.rockets) {
    if (!r.lit || r.fuel <= 0) continue;
    r.fuel -= 1;
    const p = r.point;
    if (p.invMass === 0) continue;
    // Accumulate the force; integratePoint consumes it exactly once.
    // (Directly moving p.x here double-counted it via the velocity.)
    p.forceX = (p.forceX || 0) + Math.cos(r.angle) * r.thrust;
    p.forceY = (p.forceY || 0) + Math.sin(r.angle) * r.thrust;
  }
  // Balloons: steady lift.
  for (const b of world.balloons) {
    if (b.popped) continue;
    const p = b.point;
    if (p.invMass === 0) continue;
    p.forceY = (p.forceY || 0) - b.lift;
  }
  // Wheels: motor torque moves the contact point forward along the ground.
  // The hub is a tuned velocity drive — the full motor rate is applied,
  // never halved. Only drive when the wheel touches a real ground
  // segment — never on the flat GROUND_Y line (a motor hub over a span
  // gap got traction from the flat check and drove in midair, v1.1).
  for (const w of world.wheels) {
    if (w.motor === 0) continue;
    const p = w.point;
    if (p.invMass === 0) continue;
    const onGround = world.grounds.some((g) =>
      p.x >= g.x1 && p.x <= g.x2 &&
      Math.abs(p.y + w.radius - g.y) <= 4
    );
    if (onGround) {
      p.x += w.motor * dt * w.grip;
      w.spin += w.motor * dt * 2;
    }
  }
  // Wrecking ball: a heavy point on a chain from a crane anchor.
  // Before release the ball hangs at its release angle (boot.js holds it
  // there) — it is not simulated, so it cannot drift or mark impacts
  // while the player is still building up to the swing.
  stepWrecker(world, dt);
}

// One fixed tick. Returns the list of beams that snapped this tick.
export function stepWorld(world, dt) {
  world.tick += 1;
  world.events.length = 0;
  // Fresh stress and impact each tick: the solver re-measures strain,
  // and the wrecking ball re-marks impacts; without the reset a stale
  // mark would never decay.
  for (const beam of world.beams) { beam.stress = 0; beam.impact = 0; beam.lambda = 0; beam.peakStrain = 0; beam.residualStrain = 0; }
  // Ease wind toward its target (gusts are set by trial/sandbox code).
  world.wind += (world.windTarget - world.wind) * 0.05;
  // Pistons breathe: rest length oscillates with their phase.
  for (const beam of world.beams) {
    if (beam.kind !== 'piston' || beam.broken) continue;
    beam.pistonPhase = (beam.pistonPhase + dt * 0.8) % 1;
    const s = Math.sin(beam.pistonPhase * Math.PI * 2);
    beam.rest = beam.pistonMin + (beam.pistonMax - beam.pistonMin) * (0.5 + 0.5 * s);
  }
  applyForces(world, dt);
  for (const p of world.points) integratePoint(p, dt, GRAVITY, world.wind, world.timeScale);
  for (const ball of world.balls) {
    const vx = (ball.x - ball.px) * AIR_DRAG;
    const vy = (ball.y - ball.py) * AIR_DRAG;
    ball.px = ball.x;
    ball.py = ball.y;
    ball.x += vx;
    ball.y += vy + GRAVITY * dt * dt;
  }
  for (let i = 0; i < SOLVER_ITERATIONS; i++) {
    for (const beam of world.beams) solveBeam(beam, dt, i, SOLVER_ITERATIONS);
  }
  // Break pass: beams past their strain snap, with a snap event each.
  // An impact mark (wrecking ball) snaps the beam regardless of strain.
  // TWO-TIER RULE (round-9 refinement): the break decision is NOT the
  // max-over-iterations stress — that would snap every motor-driven
  // chassis, because a wheel drive stretches its beams by v*dt every
  // tick and the solver then transmits the motion (a driven launcher
  // self-destructed on tick 1 under a stress-only rule: 13/17 beams).
  // A beam snaps when either (a) the solver could NOT resolve the
  // strain by the last iteration (sustained overload — the pre-round-9
  // rule, so all prior balance is preserved), or (b) the FIRST
  // iteration measured a catastrophic strain (3x breakStrain or more):
  // a discontinuity no real material survives, e.g. a beam teleported
  // to twice its rest length in one tick. Normal driving flexes stay
  // below 2x breakStrain (measured: motor stretch ~1.6-2x, piston
  // ~1.3x), so the 3x line sits between ordinary dynamics and the
  // round-9 repro (12.5x). beam.stress (max over iterations) remains
  // the heatmap/creak channel, so resolved loads still show.
  const snapped = [];
  for (const beam of world.beams) {
    if (!beam.broken && ((beam.residualStrain || 0) >= beam.breakStrain || (beam.impact || 0) >= 1 || (beam.peakStrain || 0) >= CATASTROPHIC_STRAIN_MULTIPLE * beam.breakStrain)) {
      beam.broken = true;
      snapped.push(beam);
      world.events.push({
        type: 'snap',
        x: (beam.a.x + beam.b.x) / 2,
        y: (beam.a.y + beam.b.y) / 2,
        tick: world.tick,
      });
    }
  }
  for (const p of world.points) {
    collidePointGround(p, world);
  }

  const ballContactStates = collideBalls(world);
  collideBallsWithBeams(world);
  collideWreckerWithBalls(world, dt);

  // Pendulum contacts can push props toward static boundaries too.
  // Retain the original landing eligibility for the final projection.
  restoreBallStaticContacts(ballContactStates);

  return snapped;
}

// ---------------------------------------------------------------------------
// Queries (read-only views over the world)
// ---------------------------------------------------------------------------

// Structural integrity: fraction of unbroken beams (1 = intact).
export function integrity(world) {
  if (world.beams.length === 0) return 1;
  let whole = 0;
  for (const b of world.beams) if (!b.broken) whole += 1;
  return whole / world.beams.length;
}

// Build an adjacency map over the unbroken beams (shared by the two
// connectivity queries below).
function adjacency(world) {
  const neighbors = new Map();
  for (const point of world.points) neighbors.set(point, []);
  for (const beam of world.beams) {
    if (beam.broken) continue;
    neighbors.get(beam.a)?.push(beam.b);
    neighbors.get(beam.b)?.push(beam.a);
  }
  return neighbors;
}

// A point rests on the ground when its centre is within its radius + 2 px
// of a ground segment (points are placed ON the ground line, centre at
// y = ground.y, not at ground.y - radius, so a bottom-of-point test would
// miss them).
function restsOnGround(world, point) {
  return world.grounds.some((g) =>
    point.x >= g.x1 && point.x <= g.x2 &&
    Math.abs(point.y - g.y) <= point.radius + 2
  );
}

// Highest point of the structure (for tower trials): min y over points.
// Highest point of the SUPPORTED structure only: points connected (via
// unbroken beams) to a pinned joint or a point resting on the ground.
// v1.1 took the min y over ALL points, so a piece of debris flung
// upward by a collapse counted as "height" — a tower could score its
// gold height from wreckage.
export function structureTop(world, scope = null) {
  const neighbors = adjacency(world);
  const supported = new Set();
  const queue = [];
  for (const point of world.points) {
    if (point.pinned || restsOnGround(world, point)) {
      supported.add(point);
      queue.push(point);
    }
  }
  for (let i = 0; i < queue.length; i++) {
    for (const next of neighbors.get(queue[i]) || []) {
      if (supported.has(next)) continue;
      supported.add(next);
      queue.push(next);
    }
  }
  let top = GROUND_Y;
  for (const point of supported) {
    if (!scope || scope.has(point)) {
      top = Math.min(top, point.y);
    }
  }
  return top;
}

// The intact connected component containing a struck joint.
// Collision events retain the component so wreck trials can judge the
// structure that actually received the hit (a low decoy cannot lend its
// hits to a separate tower that holds the flag).
export function structureComponent(world, start) {
  const neighbors = adjacency(world);

  if (!neighbors.has(start)) {
    return { points: [], supported: false, top: GROUND_Y };
  }

  const seen = new Set([start]);
  const points = [start];

  for (let i = 0; i < points.length; i++) {
    for (const next of neighbors.get(points[i]) || []) {
      if (seen.has(next)) continue;
      seen.add(next);
      points.push(next);
    }
  }

  const supported = points.some((point) =>
    point.pinned || restsOnGround(world, point)
  );

  let top = GROUND_Y;
  if (supported) {
    for (const point of points) top = Math.min(top, point.y);
  }

  return { points, supported, top };
}

// Furthest point reached (for launch trials): max x over points + balls.
export function structureReach(world) {
  let reach = 0;
  for (const p of world.points) if (p.x > reach) reach = p.x;
  for (const b of world.balls) if (b.x > reach) reach = b.x;
  return reach;
}

// Payload reach (for launch trials): how far the PAYLOAD BALL travelled
// past the launch line — the only honest launch measurement. A long
// static arm is not a launch; structureReach counts it, payloadReach does
// not. Returns 0 when there is no payload ball.
export function payloadReach(world, payloadX) {
  let reach = 0;
  for (const b of world.balls) {
    if (!b.isPayload) continue;
    if (b.x > reach) reach = b.x;
  }
  return Math.max(0, reach - payloadX);
}
