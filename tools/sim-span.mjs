// Node sim of the span shot (re-authored for repo-v2): compile the span
// bridge, drive the 720 kg cart across it (mirrors boot.js driveCart),
// log cart + bridge state. Prints measured ticks/positions.
import { stepWorld, integrity } from '../game/src/physics.js';
import { compileBuild } from '../game/src/build.js';
import { spanBridgeBlueprint } from '../game/src/blueprints.js';
import { TRIAL_CONTRACTS_12, groundsForTrial, cartSpec } from '../game/src/yards.js';
import { GROUND_Y } from '../game/src/config.js';
import { clamp } from '../game/src/math.js';

const trial = TRIAL_CONTRACTS_12.find((t) => t.id === 'trial-03');
console.log('trial', trial.id, 'gap', JSON.stringify(trial.gap), 'cartSpec', JSON.stringify(cartSpec(trial)));

const session = { placed: spanBridgeBlueprint(), uidCounter: 1000 };
const world = compileBuild(session, { grounds: groundsForTrial(trial), windTarget: trial.wind || 0 }, 0x53435250 ^ 3);
console.log('points', world.points.length, 'beams', world.beams.length);
const pinnedCount = world.points.filter((p) => p.invMass === 0).length;
console.log('pinned points', pinnedCount);
console.log('initial point Y range:', Math.min(...world.points.map((p) => p.y)), '-', Math.max(...world.points.map((p) => p.y)));
console.log('initial points:', world.points.map((p) => `(${p.x.toFixed(0)},${p.y.toFixed(0)},m=${(1 / p.invMass).toFixed(0)})`).join(' '));

// Mirror boot.js startRun cart creation.
const spec = cartSpec(trial);
const cart = { x: spec.x, y: spec.y, px: spec.x, py: spec.y, r: spec.radius, massKg: spec.massKg };
world.balls.push(cart);
const cartMassKg = 720;
let cartCrossed = false;
let fell = false;
const dt = 1 / 60;
for (let tick = 1; tick <= 1800; tick++) {
  // Mirror driveCart.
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
    const speed = clamp(170 - cartMassKg * 0.075, 60, 170);
    cart.px = cart.x - speed * dt;
  }
  stepWorld(world, dt);
  const brokenNow = world.beams.filter((b) => b.broken);
  if (brokenNow.length > 0 && tick <= 180) {
    const last = brokenNow[brokenNow.length - 1];
    console.log(`tick ${tick} BROKE beam kind=${last.kind} rest=${last.rest.toFixed(0)} a=(${last.a.x.toFixed(0)},${last.a.y.toFixed(0)}) b=(${last.b.x.toFixed(0)},${last.b.y.toFixed(0)}) totalBroken=${brokenNow.length}`);
  }
  const [gapStart, gapEnd] = trial.gap;
  if (cart.x > gapStart && cart.x < gapEnd && cart.y > GROUND_Y + 60 && !cartCrossed) { fell = true; break; }
  if (cart.x > gapEnd + 20) { cartCrossed = true; }
  if (tick % 120 === 0 || tick === 1 || cartCrossed) {
    const broken = world.beams.filter((b) => b.broken).length;
    const maxStress = world.beams.reduce((m, b) => Math.max(m, b.stress || 0), 0);
    console.log(`tick ${tick} cart=(${cart.x.toFixed(0)},${cart.y.toFixed(0)}) grounded=${grounded} broken=${broken} integrity=${integrity(world).toFixed(2)} maxStress=${maxStress.toFixed(2)} crossed=${cartCrossed}`);
    if (cartCrossed) break;
  }
}
console.log('RESULT crossed=', cartCrossed, 'fell=', fell, 'final cart=(', cart.x.toFixed(0), ',', cart.y.toFixed(0), ')');
