// Node sim of the wreck shot (re-authored for repo-v2): compile the wreck
// tower, swing the ball, log ball position / hits / snaps / top fall
// every 60 ticks. Prints measured ticks/positions.
import { createWorld, stepWorld } from '../game/src/physics.js';
import { compileBuild } from '../game/src/build.js';
import { wreckTowerBlueprint } from '../game/src/blueprints.js';
import { TRIAL_CONTRACTS_12, groundsForTrial } from '../game/src/yards.js';
import { GRAVITY } from '../game/src/config.js';

const trial = TRIAL_CONTRACTS_12.find((t) => t.id === 'trial-11');
console.log('trial', trial.id, 'wrecker', JSON.stringify(trial.wrecker), 'GRAVITY', GRAVITY);

const session = { placed: wreckTowerBlueprint(), uidCounter: 1000 };
const world = compileBuild(session, { grounds: groundsForTrial(trial), windTarget: trial.wind || 0 }, 0x53435250 ^ 11);
console.log('points', world.points.length, 'beams', world.beams.length);
const initialTop = world.points.reduce((m, p) => Math.min(m, p.y), Infinity);
console.log('initialTop', initialTop);

// Mirror boot.js spawnWrecker.
const spec = trial.wrecker;
const swingAngle = -0.96;
const startX = spec.ax + Math.sin(swingAngle) * spec.chain;
const startY = spec.ay + Math.cos(swingAngle) * spec.chain;
world.wrecker = {
  ax: spec.ax, ay: spec.ay, chain: spec.chain,
  radius: 26, mass: spec.mass,
  point: { x: startX, y: startY, px: startX, py: startY, invMass: 1 / 60, radius: 26, pinned: false },
  released: false, releaseAt: 2,
};

let hits = 0;
let elapsed = 0;
const dt = 1 / 60;
// Track the tower's top-left and base points by initial position.
const topPt = world.points.find((p) => p.x === 560 && Math.abs(p.y - 216) < 1);
const basePt = world.points.find((p) => p.x === 560 && Math.abs(p.y - 600) < 1);
console.log('topPt found', !!topPt, 'basePt found', !!basePt, 'pinned base?', basePt && basePt.invMass);
for (let tick = 1; tick <= 1800; tick++) {
  const w = world.wrecker;
  if (!w.released && elapsed >= w.releaseAt) w.released = true;
  if (!w.released) {
    w.point.x = w.ax + Math.sin(-0.96) * w.chain;
    w.point.y = w.ay + Math.cos(-0.96) * w.chain;
    w.point.px = w.point.x;
    w.point.py = w.point.y;
  }
  const snapped = stepWorld(world, dt);
  elapsed += dt;
  for (const ev of world.events) if (ev.type === 'wreck-hit') hits += 1;
  if (tick % 120 === 0 || tick === 1 || tick === 10 || tick === 30 || tick === 60) {
    const top = world.points.reduce((m, p) => Math.min(m, p.y), Infinity);
    const broken = world.beams.filter((b) => b.broken).length;
    const maxStress = world.beams.reduce((m, b) => Math.max(m, b.stress || 0), 0);
    console.log(`tick ${tick} ball=(${w.point.x.toFixed(0)},${w.point.y.toFixed(0)}) released=${w.released} hits=${hits} broken=${broken} top=${top.toFixed(0)} (fall ${(top - initialTop).toFixed(0)}) topPt=(${topPt ? topPt.x.toFixed(0) : '?'},${topPt ? topPt.y.toFixed(0) : '?'}) basePt=(${basePt ? basePt.x.toFixed(0) : '?'},${basePt ? basePt.y.toFixed(0) : '?'}) maxStress=${maxStress.toFixed(2)}`);
  }
}
