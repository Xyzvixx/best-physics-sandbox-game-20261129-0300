// Node sim of the trial-12 shot (re-authored for repo-v2): grand span +
// 1,440 kg cart + wrecking ball. Logs cart progress, ball contact,
// breaks, integrity. Prints measured ticks/hits.
import { stepWorld, integrity } from '../game/src/physics.js';
import { compileBuild } from '../game/src/build.js';
import { grandSpanBlueprint } from '../game/src/blueprints.js';
import { TRIAL_CONTRACTS_12, groundsForTrial, cartSpec } from '../game/src/yards.js';
import { GROUND_Y } from '../game/src/config.js';
import { clamp } from '../game/src/math.js';

const trial = TRIAL_CONTRACTS_12.find((t) => t.id === 'trial-12');
console.log('trial', trial.id, 'wrecker', JSON.stringify(trial.wrecker));

const session = { placed: grandSpanBlueprint(), uidCounter: 1000 };
const world = compileBuild(session, { grounds: groundsForTrial(trial), windTarget: trial.wind || 0 }, 0x53435250 ^ 12);
console.log('points', world.points.length, 'beams', world.beams.length);

const spec = cartSpec(trial, 1440);
const cart = { x: spec.x, y: spec.y, px: spec.x, py: spec.y, r: spec.radius, massKg: 1440, isCart: true };
world.balls.push(cart);
const wreckSpec = trial.wrecker;
const swingAngle = -0.96;
world.wrecker = {
  ax: wreckSpec.ax, ay: wreckSpec.ay, chain: wreckSpec.chain, radius: 26, mass: wreckSpec.mass,
  point: { x: wreckSpec.ax + Math.sin(swingAngle) * wreckSpec.chain, y: wreckSpec.ay + Math.cos(swingAngle) * wreckSpec.chain, px: 0, py: 0, invMass: 1 / 60, radius: 26, pinned: false },
  released: false, releaseAt: 2,
};
world.wrecker.point.px = world.wrecker.point.x;
world.wrecker.point.py = world.wrecker.point.y;

let hits = 0;
let elapsed = 0;
let crossed = false;
let fell = false;
const dt = 1 / 60;
for (let tick = 1; tick <= 3600; tick++) {
  const w = world.wrecker;
  if (!w.released && elapsed >= w.releaseAt) w.released = true;
  if (!w.released) {
    w.point.x = w.ax + Math.sin(-0.96) * w.chain;
    w.point.y = w.ay + Math.cos(-0.96) * w.chain;
    w.point.px = w.point.x;
    w.point.py = w.point.y;
  }
  let grounded = false;
  for (const g of world.grounds) {
    if (cart.x >= g.x1 && cart.x <= g.x2 && Math.abs(cart.y + cart.r - g.y) <= 6) { grounded = true; break; }
  }
  if (!grounded) {
    for (const beam of world.beams) {
      if (beam.broken) continue;
      const dx = cart.x - (beam.a.x + beam.b.x) / 2;
      const dy = cart.y - (beam.a.y + beam.b.y) / 2;
      if (Math.abs(dx) < 60 && Math.abs(dy) < cart.r + 8) { grounded = true; break; }
    }
  }
  if (grounded) {
    const speed = clamp(170 - 1440 * 0.075, 60, 170);
    cart.px = cart.x - speed * dt;
  }
  stepWorld(world, dt);
  elapsed += dt;
  for (const ev of world.events) if (ev.type === 'wreck-hit') hits += 1;
  if (tick >= 150 && tick <= 175) {
    let minD = Infinity;
    let minPt = null;
    for (const p of world.points) {
      const d = Math.hypot(w.point.x - p.x, w.point.y - p.y);
      if (d < minD) { minD = d; minPt = p; }
    }
    console.log(`tick ${tick} ball=(${w.point.x.toFixed(1)},${w.point.y.toFixed(1)}) minD=${minD.toFixed(1)} nearest=(${minPt.x.toFixed(0)},${minPt.y.toFixed(0)}) hits=${hits}`);
  }
  const [gapStart, gapEnd] = trial.gap;
  if (cart.x > gapStart && cart.x < gapEnd && cart.y > GROUND_Y + 60 && !crossed) { fell = true; break; }
  if (cart.x > gapEnd + 20) { crossed = true; }
  if (tick % 120 === 0 || crossed || fell) {
    const broken = world.beams.filter((b) => b.broken).length;
    console.log(`tick ${tick} cart=(${cart.x.toFixed(0)},${cart.y.toFixed(0)}) ball=(${w.point.x.toFixed(0)},${w.point.y.toFixed(0)}) hits=${hits} broken=${broken} integrity=${integrity(world).toFixed(2)} crossed=${crossed}`);
    if (crossed || fell) break;
  }
}
console.log('RESULT crossed=', crossed, 'fell=', fell, 'hits=', hits);
