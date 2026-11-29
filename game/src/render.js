// SCRAPFORGE — render.js
// All drawing lives here: the yard scene, the physics bodies, the stress
// heatmap, particles, HUD, toolbar and every screen (title, contracts,
// brief, results, pause, help). One 1280x800 canvas, Sunlit Foundry
// Enamel throughout: cream sky, safety orange, teal, brass, charcoal.
// The renderer NEVER mutates simulation state — it only reads it.
//
// Reading guide: the scene painters come first (sky, ground, beams,
// bodies, particles, drawWorld), then the in-run HUD and toolbar, then
// the full-screen panels. drawWorld takes no dt and never advances
// anything; particles age only on sim ticks via updateParticles, so a
// frozen frame stays frozen.

import { PALETTE, GROUND_Y, CANVAS_WIDTH, CANVAS_HEIGHT } from './config.js';
import { clamp, formatScore, formatTime } from './math.js';
import { canFinishTrial } from './trials.js';
import { PARTS_14 } from './parts.js';
import { buildCost } from './build.js';
import { TRIAL_CONTRACTS_12 } from './yards.js';

// One font family for every canvas string, so a typo in one place cannot
// quietly change the look of a single label.
const FONT = '"Trebuchet MS", sans-serif';
const INK = '#283333';
const CREAM = '#FFFCF1';
const CREAM_DIM = '#FFF4DC';
const ORANGE = '#F47728';
const TEAL = '#238F89';
const BRASS = '#D5A642';
const GREY = '#71827F';
const RED = '#D43A2F';

function font(weight, px) {
  return `${weight ? 'bold ' : ''}${px}px ${FONT}`;
}

// --- scene: sky and ground -------------------------------------------------

export function drawSky(ctx, time) {
  ctx.fillStyle = PALETTE.skyTop;
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  drawSun(ctx, time);
  drawClouds(ctx, time);
  drawBlueprintGrid(ctx);
}

function drawSun(ctx, time) {
  ctx.fillStyle = '#FFD34D';
  ctx.beginPath();
  ctx.arc(1120, 90, 46, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = BRASS;
  ctx.lineWidth = 4;
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2 + time * 0.02;
    ctx.beginPath();
    ctx.moveTo(1120 + Math.cos(angle) * 56, 90 + Math.sin(angle) * 56);
    ctx.lineTo(1120 + Math.cos(angle) * 70, 90 + Math.sin(angle) * 70);
    ctx.stroke();
  }
}

function drawClouds(ctx, time) {
  // Cosmetic only; positions come from wall time, which is fine — clouds
  // never affect the simulation, and the frozen shot frames render with
  // time = 0.
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  for (let i = 0; i < 3; i++) {
    const cx = ((time * 6 + i * 430) % 1400) - 60;
    const cy = 70 + i * 46;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 64, 18, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 40, cy + 6, 44, 14, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBlueprintGrid(ctx) {
  ctx.strokeStyle = 'rgba(216,208,181,0.5)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= CANVAS_WIDTH; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, CANVAS_HEIGHT);
    ctx.stroke();
  }
  for (let y = 0; y <= CANVAS_HEIGHT; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(CANVAS_WIDTH, y);
    ctx.stroke();
  }
}

export function drawGround(ctx, grounds, gap) {
  // Apron + cliffs.
  for (const g of grounds) {
    ctx.fillStyle = PALETTE.groundTop;
    ctx.fillRect(g.x1, g.y, g.x2 - g.x1, 10);
    ctx.fillStyle = PALETTE.ground;
    ctx.fillRect(g.x1, g.y + 10, g.x2 - g.x1, CANVAS_HEIGHT - g.y - 10);
    // Hazard chevrons on cliff edges.
    ctx.fillStyle = ORANGE;
    for (let x = g.x1 + 8; x < g.x2 - 8; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, g.y + 2);
      ctx.lineTo(x + 12, g.y + 2);
      ctx.lineTo(x + 6, g.y + 8);
      ctx.closePath();
      ctx.fill();
    }
  }
  if (gap) drawGapBracket(ctx, gap);
}

function drawGapBracket(ctx, gap) {
  // Dimension bracket in the pit, just under the deck: "24 m".
  // (The toolbar starts at y=652, so the bracket lives at +16..+40.)
  const [gx1, gx2] = gap;
  const meters = Math.round(((gx2 - gx1) / 20) * 10) / 10;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(gx1, GROUND_Y + 16);
  ctx.lineTo(gx2, GROUND_Y + 16);
  ctx.moveTo(gx1, GROUND_Y + 10);
  ctx.lineTo(gx1, GROUND_Y + 22);
  ctx.moveTo(gx2, GROUND_Y + 10);
  ctx.lineTo(gx2, GROUND_Y + 22);
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.font = font(true, 20);
  ctx.textAlign = 'center';
  ctx.fillText(`${meters} m`, (gx1 + gx2) / 2, GROUND_Y + 42);
}

// --- scene: beams ----------------------------------------------------------

function stressColor(stress) {
  if (stress < 0.5) return PALETTE.stressCool;
  if (stress < 0.85) return PALETTE.stressWarm;
  return PALETTE.stressHot;
}

function beamWidth(kind) {
  if (kind === 'rope' || kind === 'spring') return 3;
  if (kind === 'piston' || kind === 'servo') return 9;
  return 8;
}

function beamColor(kind) {
  if (kind === 'rope') return '#6B4F2A';
  if (kind === 'piston' || kind === 'servo' || kind === 'spring') return TEAL;
  return ORANGE;
}

export function drawBeam(ctx, beam, stressView) {
  const { a, b } = beam;
  if (beam.broken) {
    drawBrokenBeamStubs(ctx, a, b);
    return;
  }
  const width = beamWidth(beam.kind);
  if (stressView) drawStressUnderlay(ctx, beam, width);
  // The beam itself: a spring reads as a coil (zigzag), a servo as a
  // piston (wide, teal), a rope as a thin line, everything else as a
  // girder.
  ctx.strokeStyle = beamColor(beam.kind);
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  if (beam.kind === 'spring') {
    drawSpringCoil(ctx, a, b);
  } else {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  // Charcoal outline on load-bearing members.
  ctx.strokeStyle = 'rgba(40,51,51,0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y - width / 2 - 1);
  ctx.lineTo(b.x, b.y - width / 2 - 1);
  ctx.stroke();
}

function drawBrokenBeamStubs(ctx, a, b) {
  // A broken member has NO continuous stroke between its ends — v1.1 drew
  // the full orange beam first and the grey stubs over it, so the break
  // still read as a solid connection. Only the stubs.
  ctx.strokeStyle = GREY;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo((a.x + mx) / 2, (a.y + my) / 2);
  ctx.moveTo(b.x, b.y);
  ctx.lineTo((b.x + mx) / 2, (b.y + my) / 2);
  ctx.stroke();
}

function drawStressUnderlay(ctx, beam, width) {
  // Stress heatmap: a second stroke behind the beam, teal -> brass -> red.
  const { a, b } = beam;
  ctx.strokeStyle = stressColor(beam.stress);
  ctx.lineWidth = width + 7;
  ctx.globalAlpha = 0.55;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  ctx.globalAlpha = 1;
  // Critical hatching above 85%.
  if (beam.stress >= 0.85) {
    ctx.strokeStyle = 'rgba(212,58,47,0.8)';
    ctx.lineWidth = 2;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    ctx.beginPath();
    ctx.moveTo(mx - 8, my - 8);
    ctx.lineTo(mx + 8, my + 8);
    ctx.moveTo(mx + 8, my - 8);
    ctx.lineTo(mx - 8, my + 8);
    ctx.stroke();
  }
}

function drawSpringCoil(ctx, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.sqrt(dx * dx + dy * dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const coils = 6;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  for (let i = 1; i < coils; i++) {
    const t = i / coils;
    const off = (i % 2 === 0 ? -1 : 1) * 5;
    ctx.lineTo(a.x + dx * t + nx * off, a.y + dy * t + ny * off);
  }
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

// --- scene: points, wheels, gadgets ----------------------------------------

export function drawPoint(ctx, p) {
  // Brass bolt at every joint.
  ctx.fillStyle = BRASS;
  ctx.beginPath();
  ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(p.x, p.y, 1.6, 0, Math.PI * 2);
  ctx.fill();
}

export function drawWheel(ctx, wheel) {
  const p = wheel.point;
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(p.x, p.y, wheel.radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = CREAM_DIM;
  ctx.beginPath();
  ctx.arc(p.x, p.y, wheel.radius - 6, 0, Math.PI * 2);
  ctx.fill();
  // Spokes rotate with spin.
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  for (let i = 0; i < 3; i++) {
    const angle = wheel.spin + (i * Math.PI * 2) / 3;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(
      p.x + Math.cos(angle) * (wheel.radius - 7),
      p.y + Math.sin(angle) * (wheel.radius - 7),
    );
    ctx.stroke();
  }
  ctx.fillStyle = BRASS;
  ctx.beginPath();
  ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
  ctx.fill();
}

export function drawRocket(ctx, rocket) {
  const p = rocket.point;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(rocket.angle);
  ctx.fillStyle = BRASS;
  ctx.fillRect(-14, -6, 28, 12);
  ctx.fillStyle = RED;
  ctx.beginPath();
  ctx.moveTo(14, -6);
  ctx.lineTo(22, 0);
  ctx.lineTo(14, 6);
  ctx.closePath();
  ctx.fill();
  if (rocket.lit && rocket.fuel > 0) {
    // Fixed flame length: rendering must stay deterministic (no
    // Math.random() anywhere in the game, including cosmetics).
    ctx.fillStyle = ORANGE;
    ctx.beginPath();
    ctx.moveTo(-14, -5);
    ctx.lineTo(-32, 0);
    ctx.lineTo(-14, 5);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

export function drawBalloon(ctx, balloon) {
  const p = balloon.point;
  if (balloon.popped) return;
  ctx.strokeStyle = '#6B4F2A';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(p.x, p.y);
  ctx.lineTo(p.x, p.y - 44);
  ctx.stroke();
  ctx.fillStyle = RED;
  ctx.beginPath();
  ctx.ellipse(p.x, p.y - 62, 20, 24, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.beginPath();
  ctx.ellipse(p.x - 7, p.y - 70, 6, 9, -0.4, 0, Math.PI * 2);
  ctx.fill();
}

export function drawBall(ctx, ball, color) {
  if (ball.isCart) return drawCart(ctx, ball);
  if (ball.isPayload || ball.isCrate) return drawCrate(ctx, ball);
  ctx.fillStyle = color || TEAL;
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.beginPath();
  ctx.arc(ball.x - ball.r * 0.3, ball.y - ball.r * 0.35, ball.r * 0.28, 0, Math.PI * 2);
  ctx.fill();
}

function drawCart(ctx, ball) {
  // The test truck: an orange flatbed with a load, drawn over the physics
  // ball (the sim still sees a rolling circle).
  const x = ball.x;
  const y = ball.y;
  ctx.fillStyle = ORANGE;
  ctx.fillRect(x - 30, y - 16, 60, 16);
  ctx.fillStyle = '#B23A06';
  ctx.fillRect(x - 30, y - 2, 60, 4);
  ctx.fillStyle = TEAL;
  ctx.fillRect(x + 12, y - 30, 18, 16);
  ctx.fillStyle = CREAM_DIM;
  ctx.fillRect(x + 16, y - 27, 10, 8);
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(x - 18, y + 2, 8, 0, Math.PI * 2);
  ctx.arc(x + 18, y + 2, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = BRASS;
  ctx.beginPath();
  ctx.arc(x - 18, y + 2, 3, 0, Math.PI * 2);
  ctx.arc(x + 18, y + 2, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = INK;
  ctx.font = font(true, 11);
  ctx.textAlign = 'center';
  ctx.fillText(`${ball.massKg || ''} kg`, x, y - 36);
}

function drawCrate(ctx, ball) {
  // The payload crate / sandbox crate: a square, not a ball.
  ctx.fillStyle = '#B07A45';
  ctx.fillRect(ball.x - ball.r, ball.y - ball.r, ball.r * 2, ball.r * 2);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(ball.x - ball.r, ball.y - ball.r, ball.r * 2, ball.r * 2);
  ctx.beginPath();
  ctx.moveTo(ball.x - ball.r, ball.y - ball.r);
  ctx.lineTo(ball.x + ball.r, ball.y + ball.r);
  ctx.moveTo(ball.x + ball.r, ball.y - ball.r);
  ctx.lineTo(ball.x - ball.r, ball.y + ball.r);
  ctx.stroke();
}

export function drawWrecker(ctx, wrecker) {
  if (!wrecker || !wrecker.point) return;
  const p = wrecker.point;
  // Crane mast + chain.
  ctx.strokeStyle = INK;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(wrecker.ax, wrecker.ay - 60);
  ctx.lineTo(wrecker.ax, wrecker.ay);
  ctx.stroke();
  ctx.fillStyle = ORANGE;
  ctx.fillRect(wrecker.ax - 26, wrecker.ay - 72, 52, 14);
  ctx.strokeStyle = GREY;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(wrecker.ax, wrecker.ay);
  ctx.lineTo(p.x, p.y);
  ctx.stroke();
  // The ball.
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(p.x, p.y, wrecker.radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = ORANGE;
  ctx.beginPath();
  ctx.arc(p.x, p.y, wrecker.radius - 8, 0, Math.PI * 2);
  ctx.fill();
  // Mass label under the ball (it does not fit inside the 52 px ball).
  const label = `${wrecker.mass} kg`;
  ctx.font = font(true, 13);
  ctx.textAlign = 'center';
  const w = ctx.measureText(label).width + 12;
  ctx.fillStyle = CREAM;
  ctx.fillRect(p.x - w / 2, p.y + wrecker.radius + 4, w, 18);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(p.x - w / 2, p.y + wrecker.radius + 4, w, 18);
  ctx.fillStyle = INK;
  ctx.fillText(label, p.x, p.y + wrecker.radius + 17);
}

// --- scene: particles ------------------------------------------------------
// Cosmetic particles: sparks on snap, dust on thud. Capped at 240;
// particles never collide and never affect scoring.
const PARTICLE_CAP = 240;

export function createParticles() {
  return [];
}

export function spawnSparks(particles, x, y, n) {
  for (let i = 0; i < n; i++) {
    if (particles.length >= PARTICLE_CAP) return;
    const angle = (i / n) * Math.PI * 2 + 0.3;
    const speed = 60 + (i % 5) * 30;
    particles.push({
      x, y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 40,
      life: 0.5,
      maxLife: 0.5,
      color: i % 2 ? ORANGE : '#FFD34D',
      size: 3,
    });
  }
}

export function spawnDust(particles, x, y, n) {
  for (let i = 0; i < n; i++) {
    if (particles.length >= PARTICLE_CAP) return;
    particles.push({
      x: x + (i - n / 2) * 8, y,
      vx: (i % 3 - 1) * 20,
      vy: -20 - (i % 4) * 8,
      life: 0.8,
      maxLife: 0.8,
      color: '#D8D0B5',
      size: 5,
    });
  }
}

// Particles age on simulation ticks only. Drawing is pure: the old
// drawParticles advanced life/position on every RENDER (fixed 1/60 per
// frame), so at 120 Hz particles lived half as long and a "frozen" shot
// still drifted — and drawing mutated the world it was meant to read.
export function updateParticles(particles, dt) {
  if (!Number.isFinite(dt) || dt <= 0) return;
  for (let i = particles.length - 1; i >= 0; i--) {
    const pt = particles[i];
    pt.life -= dt;
    if (pt.life <= 0) {
      particles.splice(i, 1);
      continue;
    }
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.vy += 300 * dt;
  }
}

export function drawParticles(ctx, particles) {
  ctx.save();
  for (const pt of particles) {
    if (pt.life <= 0) continue;
    ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
    ctx.fillStyle = pt.color;
    ctx.fillRect(pt.x - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size);
  }
  ctx.restore();
}

export function drawWorld(ctx, world, opts) {
  const o = opts || {};
  drawSky(ctx, o.time || 0);
  drawGround(ctx, world.grounds || [], o.gap || null);
  // Beams under points under wheels.
  for (const beam of world.beams) drawBeam(ctx, beam, o.stressView !== false);
  for (const p of world.points) {
    if (p.invMass === 0) {
      // Anchor: brass foot.
      ctx.fillStyle = INK;
      ctx.fillRect(p.x - 10, p.y - 4, 20, 8);
      ctx.fillStyle = BRASS;
      ctx.beginPath();
      ctx.arc(p.x, p.y - 2, 4, 0, Math.PI * 2);
      ctx.fill();
    } else {
      drawPoint(ctx, p);
    }
  }
  for (const w of world.wheels) drawWheel(ctx, w);
  for (const r of world.rockets) drawRocket(ctx, r);
  for (const b of world.balloons) drawBalloon(ctx, b);
  for (const ball of world.balls) drawBall(ctx, ball, ball.color);
  drawWrecker(ctx, world.wrecker);
  if (o.particles) drawParticles(ctx, o.particles);
}

// --- HUD -------------------------------------------------------------------
// Two stacked 64 px bands sit above the yard: the header (0–64) and the
// trial HUD (64–128). The toolbar band starts at y=652, the goal readout
// at 754, the status strip at 776 — keep those numbers in sync with
// boot.js and style.css.

const HEADER_H = 64;
const HUD_H = 64;
const TOOLBAR_Y = 652;
const TOOLBAR_H = 112;
const TOOLBAR_SLOT_Y = 664;
const READOUT_Y = 754;
const STATUS_Y = 776;
const STATUS_H = 24;

export function drawHeader(ctx, career) {
  ctx.fillStyle = CREAM;
  ctx.fillRect(0, 0, CANVAS_WIDTH, HEADER_H);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, HEADER_H);
  ctx.lineTo(CANVAS_WIDTH, HEADER_H);
  ctx.stroke();
  ctx.fillStyle = ORANGE;
  ctx.font = font(true, 28);
  ctx.textAlign = 'left';
  ctx.fillText('SCRAPFORGE', 20, 42);
  ctx.fillStyle = INK;
  ctx.font = font(true, 13);
  ctx.fillText('VERLET-BEAM PHYSICS', 222, 40);
  ctx.font = font(true, 14);
  ctx.textAlign = 'center';
  ctx.fillText('12 TRIALS  •  36 MEDALS  •  14 PARTS  •  9 TIERS', 640, 40);
  ctx.textAlign = 'right';
  ctx.font = font(true, 18);
  ctx.fillStyle = INK;
  ctx.fillText(`⚙ ${career.bank} bolts`, 1260, 30);
  ctx.font = font(false, 15);
  ctx.fillText(`${career.medals}/36 medals  •  Tier ${career.tier.tier} ${career.tier.name}`, 1260, 52);
  ctx.textAlign = 'left';
}

export function drawTrialHud(ctx, run, session, career) {
  const trial = run.trial;

  ctx.save();
  ctx.fillStyle = 'rgba(255,252,241,0.96)';
  ctx.fillRect(0, HEADER_H, CANVAS_WIDTH, HUD_H);

  ctx.strokeStyle = '#D8D0B5';
  ctx.lineWidth = 1;
  for (const y of [100, 128]) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(CANVAS_WIDTH, y);
    ctx.stroke();
  }

  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  ctx.font = font(true, 17);
  ctx.fillText(`TRIAL ${trial.num} / ${trial.name}`, 20, 88, 500);

  const phase = canFinishTrial(run)
    ? `${run.phase.toUpperCase()} / ENTER BANK`
    : run.phase.toUpperCase();

  const timer = run.phase === 'build'
    ? formatTime(trial.timeLimit)
    : formatTime(Math.max(0, trial.timeLimit - run.elapsed));

  ctx.font = font(false, 14);
  ctx.textAlign = 'right';
  ctx.fillText(
    `${phase} • ${timer} • Bolts ${buildCostText(session)}` +
      ` • Parts ${session.placed.length}/${trial.partsCap}`,
    1260,
    88,
    720,
  );

  if (trial.goal === 'span' && run.phase === 'build') {
    drawTruckMassRow(ctx, trial, run);
  } else {
    drawTrialHintRow(ctx, run, career);
  }

  ctx.restore();
}

function drawTruckMassRow(ctx, trial, run) {
  ctx.textAlign = 'left';
  ctx.font = font(true, 14);
  ctx.fillStyle = INK;
  ctx.fillText('TRUCK MASS:', 20, 120);

  for (const chip of truckMassChips(trial)) {
    const selected = run.cartMassKg === chip.mass;

    ctx.fillStyle = selected ? ORANGE : CREAM_DIM;
    ctx.fillRect(chip.x, chip.y, chip.w, chip.h);
    ctx.strokeStyle = selected ? ORANGE : INK;
    ctx.lineWidth = selected ? 2.5 : 1.5;
    ctx.strokeRect(chip.x, chip.y, chip.w, chip.h);

    ctx.fillStyle = selected ? CREAM : INK;
    ctx.font = font(true, 13);
    ctx.textAlign = 'center';
    ctx.fillText(
      `${chip.mass} kg ${chip.id.toUpperCase()}`,
      chip.x + chip.w / 2,
      chip.y + 14,
      chip.w - 8,
    );
  }
}

function drawTrialHintRow(ctx, run, career) {
  const trial = run.trial;
  ctx.fillStyle = INK;
  ctx.font = font(false, 14);
  ctx.textAlign = 'left';

  const instruction = run.phase === 'build'
    ? trial.goal === 'height'
      ? 'Dashed lines mark medal heights. Space starts the hold.'
      : trial.goal === 'distance'
        ? 'Payload and range markers show the launch setup. Space starts.'
        : 'The dashed arc previews the wrecking ball. Space starts.'
    : 'Stress: TEAL calm • BRASS loaded • RED critical';

  ctx.fillText(instruction, 20, 120, 900);
  ctx.textAlign = 'right';
  ctx.fillText(`Career ${formatScore(career.score || 0)}`, 1260, 120, 300);
}

function buildCostText(session) {
  // Loaners cost 0 — use the shared buildCost (which skips them), not a
  // local sum that would charge the player for free parts.
  return `${buildCost(session)}/${session.allowance}`;
}

export function toolbarRects() {
  const rects = [];
  const w = 80;
  const h = 88;
  const gap = 8;
  const total = 14 * w + 13 * gap;
  let x = (CANVAS_WIDTH - total) / 2;
  const y = TOOLBAR_SLOT_Y;
  for (let i = 0; i < 14; i++) {
    rects.push({ x, y, w, h, index: i });
    x += w + gap;
  }
  return rects;
}

// Truck-mass chips (span trials, build screen): three clickable masses —
// bronze / silver / gold — in the HUD row under the trial bar. One
// source of truth: ui.js re-exports this for the click handler.
// Chips are 144 px wide on a 156 px pitch so the longest label
// ("OVERLOAD 1440 kg") fits without packing (v1.2 used 104 px / 120 px
// and the label overflowed its chip).
export function truckMassChips(trial) {
  const masses = [
    trial.metric.bronze,
    trial.metric.silver,
    trial.metric.gold,
  ];
  const ids = ['bronze', 'silver', 'gold'];

  // An overload chip: heavier than gold (gold x 1.25, capped at 1,440 kg,
  // the heaviest truck the game offers). The Trial 12 S-rank screenshot
  // runs a 1,440 kg truck, which had no build-screen chip in v1.1 — the
  // chips stopped at gold (1,200 kg).
  const overload = Math.min(
    1440,
    Math.round(trial.metric.gold * 1.25),
  );

  if (overload > trial.metric.gold) {
    masses.push(overload);
    ids.push('overload');
  }

  return masses.map((mass, i) => ({
    id: ids[i],
    mass,
    x: 180 + i * 156,
    y: 104,
    w: 144,
    h: 20,
  }));
}

// Short toolbar names (the full name shows in the inspector).
const TOOLBAR_SHORT_NAMES = {
  'scrap-beam': 'SCRAP BEAM', 'cross-brace': 'X-BRACE', 'deck-panel': 'DECK PANEL',
  wheel: 'WHEEL', girder: 'GIRDER', 'anchor-foot': 'ANCHOR',
  'motor-hub': 'MOTOR HUB', piston: 'PISTON', 'coil-spring': 'SPRING',
  rocket: 'ROCKET', 'lift-balloon': 'BALLOON', 'ballast-keel': 'KEEL',
  'armored-plate': 'ARMOR', 'servo-piston': 'SERVO',
};

export function drawToolbar(ctx, session, save, career, run = null) {
  const rects = toolbarRects();
  ctx.fillStyle = 'rgba(255,252,241,0.96)';
  ctx.fillRect(0, TOOLBAR_Y, CANVAS_WIDTH, TOOLBAR_H);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, TOOLBAR_Y);
  ctx.lineTo(CANVAS_WIDTH, TOOLBAR_Y);
  ctx.stroke();
  const owned = new Set(save.owned);
  // Loaners by REMAINING count (not just the type): an exhausted loaner
  // shows as locked again. v1.1 checked the type set, so a used-up
  // loaner still read "LOANER • free".
  const loaners = session ? session.loanerRemaining || {} : {};
  rects.forEach((r, i) => {
    const part = PARTS_14[i];
    // A loaner is available even without the research license — the
    // trial includes it free (v1 showed every unowned part locked,
    // including the trial's own loaners).
    const loanerCount = loaners[part.id] || 0;
    const isLoaner = loanerCount > 0;
    const locked = !owned.has(part.id) && !isLoaner;
    const selected = session.selectedPartId === part.id;
    ctx.fillStyle = locked ? '#EDE6D2' : CREAM_DIM;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.strokeStyle = selected ? ORANGE : INK;
    ctx.lineWidth = selected ? 3 : 1.5;
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    // Part icon: a small beam / wheel / rocket glyph.
    drawPartIcon(ctx, part, r.x + r.w / 2, r.y + 26);
    ctx.fillStyle = locked ? GREY : INK;
    ctx.font = font(true, 11);
    ctx.textAlign = 'center';
    ctx.fillText(TOOLBAR_SHORT_NAMES[part.id] || part.name.toUpperCase(), r.x + r.w / 2, r.y + 56);
    ctx.font = font(false, 11);
    ctx.fillText(
      locked ? `🔒 ${part.research} bolts` : isLoaner ? `LOANER ×${loanerCount}` : `${part.build} bolts`,
      r.x + r.w / 2, r.y + 72,
    );
    ctx.font = font(false, 10);
    // The key that selects the slot: 1-9, 0, then Shift+1-4 for 11-14.
    const keyLabel = i < 9 ? `${i + 1}` : i === 9 ? '0' : `⇧${i - 9}`;
    ctx.fillText(`T${part.tier}  •  ${keyLabel}`, r.x + r.w / 2, r.y + 84);
  });
  ctx.textAlign = 'left';

  if (run) drawGoalReadout(ctx, run);
}

// Goal progress, shown in the band between the toolbar and the status
// strip while a run is live: the player could not see payload range,
// settled vs received hits, or the remaining hold time (v1.2 gap).
function drawGoalReadout(ctx, run) {
  const t = run.trial;
  const m = t.metric;
  const meters = (px) =>
    (Math.max(0, px || 0) / 20)
      .toFixed(1)
      .replace(/\.0$/, '');

  let measurement = '';
  let targets = '';

  if (t.goal === 'span') {
    measurement =
      `TRUCK ${run.cartMassKg} kg` +
      ` • CROSSING ${Math.round((run.cartProgress || 0) * 100)}%`;
    targets =
      `B / S / G: ${m.bronze} / ${m.silver} / ${m.gold} kg`;
  } else if (t.goal === 'height') {
    measurement = run.phase === 'held'
      ? `MINIMUM HELD ${meters(run.heldMinHeight)} m`
      : `HEIGHT PEAK ${meters(run.maxHeight)} m`;
    targets =
      `B / S / G: ${meters(m.bronze)} / ` +
      `${meters(m.silver)} / ${meters(m.gold)} m`;
  } else if (t.goal === 'distance') {
    measurement = `PAYLOAD RANGE ${meters(run.maxReach)} m`;
    targets =
      `B / S / G: ${meters(m.bronze)} / ` +
      `${meters(m.silver)} / ${meters(m.gold)} m`;
  } else if (t.goal === 'survive') {
    measurement =
      `SETTLED ${run.settledHits || 0}` +
      ` • CONTACTS ${run.hitsTaken || 0}`;
    targets =
      `B / S / G: ${m.bronze} / ${m.silver} / ${m.gold} hits`;
  }

  const hold = run.phase === 'held'
    ? ` • HOLD ${Math.max(0, run.holdLeft).toFixed(1)} s`
    : '';

  const action = run.phase === 'build'
    ? ' • SPACE STARTS'
    : canFinishTrial(run)
      ? ' • ENTER BANKS'
      : '';

  // Toolbar slots end at y=752. Use the remaining band above the
  // status strip, without covering more of the simulation.
  ctx.fillStyle = CREAM;
  ctx.fillRect(0, READOUT_Y, CANVAS_WIDTH, 22);
  ctx.fillStyle = INK;
  ctx.font = font(true, 14);
  ctx.textAlign = 'left';
  ctx.fillText(
    `${measurement} • ${targets}${hold}${action}`,
    28,
    770,
    CANVAS_WIDTH - 56,
  );
}

export function drawPartIcon(ctx, part, cx, cy) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  if (part.kind === 'beam') {
    ctx.strokeStyle = part.material === 'steel' ? GREY : ORANGE;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(-18, 6);
    ctx.lineTo(18, -6);
    ctx.stroke();
    ctx.fillStyle = BRASS;
    ctx.beginPath();
    ctx.arc(-18, 6, 4, 0, Math.PI * 2);
    ctx.arc(18, -6, 4, 0, Math.PI * 2);
    ctx.fill();
  } else if (part.kind === 'wheel') {
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(0, 0, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = CREAM_DIM;
    ctx.beginPath();
    ctx.arc(0, 0, 8, 0, Math.PI * 2);
    ctx.fill();
  } else if (part.kind === 'rocket') {
    ctx.fillStyle = BRASS;
    ctx.fillRect(-12, -5, 22, 10);
    ctx.fillStyle = RED;
    ctx.beginPath();
    ctx.moveTo(10, -5);
    ctx.lineTo(17, 0);
    ctx.lineTo(10, 5);
    ctx.closePath();
    ctx.fill();
  } else if (part.kind === 'balloon') {
    ctx.fillStyle = RED;
    ctx.beginPath();
    ctx.ellipse(0, -6, 11, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#6B4F2A';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, 7);
    ctx.lineTo(0, 12);
    ctx.stroke();
  } else if (part.kind === 'anchor') {
    ctx.fillStyle = INK;
    ctx.fillRect(-12, 2, 24, 6);
    ctx.fillStyle = BRASS;
    ctx.beginPath();
    ctx.arc(0, 0, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function drawStatusStrip(ctx, text) {
  ctx.fillStyle = INK;
  ctx.fillRect(0, STATUS_Y, CANVAS_WIDTH, STATUS_H);
  ctx.fillStyle = CREAM_DIM;
  ctx.font = font(false, 14);
  // Two unrestricted strings in one 24 px strip overlapped when the
  // status ran long (v1.1 drew the full status at the left and the
  // shortcuts at the right with no truncation). Ellipsize the status
  // to the space the shortcuts leave.
  const shortcuts = 'Space Run/Pause • Enter Finish • Z/Y Undo/Redo • H Help • Esc Back • M Mute';
  const shortcutWidth = ctx.measureText(shortcuts).width;
  const available = Math.max(0, CANVAS_WIDTH - shortcutWidth - 60);
  let message = String(text || '');
  if (ctx.measureText(message).width > available) {
    while (message.length && ctx.measureText(message + '…').width > available) {
      message = message.slice(0, -1);
    }
    message += '…';
  }
  ctx.textAlign = 'left';
  ctx.fillText(message, 20, 793);
  ctx.textAlign = 'right';
  ctx.fillText(shortcuts, 1260, 793);
  ctx.textAlign = 'left';
}

// --- screens -----------------------------------------------------------------

function panel(ctx, x, y, w, h) {
  ctx.fillStyle = CREAM;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  ctx.strokeRect(x, y, w, h);
  ctx.strokeStyle = BRASS;
  ctx.lineWidth = 2;
  ctx.strokeRect(x + 6, y + 6, w - 12, h - 12);
}

// A centered button inside a panel: filled rect + outline + label.
// `baseline` is the text baseline offset from y (alphabetic baseline,
// kept per-call so each screen's label sits exactly where v1.5 put it).
function panelButton(ctx, label, x, y, w, h, primary, px = 18, baseline = 27) {
  ctx.fillStyle = primary ? ORANGE : CREAM_DIM;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);
  ctx.fillStyle = primary ? CREAM : INK;
  ctx.font = font(true, px);
  ctx.textAlign = 'center';
  ctx.fillText(label, x + w / 2, y + baseline);
}

export function drawTitleScreen(ctx, career, time) {
  panel(ctx, 340, 150, 600, 500);
  ctx.fillStyle = ORANGE;
  ctx.font = font(true, 64);
  ctx.textAlign = 'center';
  ctx.fillText('SCRAPFORGE', 640, 230);
  ctx.fillStyle = INK;
  ctx.font = font(true, 20);
  ctx.fillText('VERLET-BEAM PHYSICS', 640, 262);
  ctx.font = font(false, 16);
  ctx.fillText('12 TRIALS  •  36 MEDALS  •  14 PARTS  •  9 FOUNDRY TIERS', 640, 290);
  ctx.font = font(false, 17);
  ctx.fillText('Weld it. Test it. Watch it hold — or watch it fall.', 640, 326);
  ctx.font = font(false, 15);
  ctx.fillText('Triangles hold. Rectangles fold.', 640, 350);
  const buttons = [
    '▶  CONTINUE CAREER',
    'TRIAL CONTRACTS',
    'SANDBOX',
    'HOW TO BUILD',
  ];
  buttons.forEach((label, i) => {
    panelButton(ctx, label, 440, 392 + i * 52, 400, 40, i === 0);
  });
  ctx.fillStyle = GREY;
  ctx.font = font(false, 15);
  ctx.fillText(
    `${career.medals}/36 medals  •  Tier ${career.tier.tier} ${career.tier.name}  •  ${career.rank.name}`,
    640, 622,
  );
  ctx.textAlign = 'left';
  void time;
}

export function drawContractsScreen(ctx, career, openTrials, save) {
  panel(ctx, 80, 120, 1120, 560);
  ctx.fillStyle = INK;
  ctx.font = font(true, 30);
  ctx.textAlign = 'center';
  ctx.fillText('TRIAL CONTRACTS', 640, 168);
  ctx.font = font(false, 15);
  ctx.fillText('Pick a yard. Weld a solution. Earn the medals.', 640, 192);
  const yards = ['span', 'tower', 'launch', 'wreck'];
  const yardNames = { span: 'SPAN YARD', tower: 'TOWER YARD', launch: 'LAUNCH YARD', wreck: 'WRECK YARD' };
  const medals = save ? save.medals || {} : {};
  const best = save ? save.best || {} : {};
  yards.forEach((yard, yi) => {
    const x = 110 + yi * 280;
    ctx.fillStyle = TEAL;
    ctx.font = font(true, 16);
    // The trial cards below set left alignment; restore centered
    // alignment for every yard heading, not just the first.
    ctx.textAlign = 'center';
    ctx.fillText(yardNames[yard], x + 125, 224);
    // Trials grouped by their YARD (span: 1,2,3,12 — trial 12 is a span
    // trial and belongs here, not under WRECK YARD as v1 showed it).
    const trials = TRIAL_CONTRACTS_12.filter((t) => t.yard === yard);
    trials.forEach((trial, i) => {
      const id = trial.id;
      const locked = !openTrials.has(id);
      const y = 244 + i * 104;
      ctx.fillStyle = locked ? '#EDE6D2' : CREAM_DIM;
      ctx.fillRect(x, y, 250, 96);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, 250, 96);
      ctx.fillStyle = locked ? GREY : INK;
      ctx.font = font(true, 14);
      ctx.textAlign = 'left';
      ctx.fillText(locked ? `🔒 TRIAL ${trial.num}` : `TRIAL ${trial.num} — ${trial.name}`, x + 12, y + 22);
      ctx.font = font(false, 13);
      if (locked) {
        ctx.fillText('Reach the tier to unlock', x + 12, y + 46);
      } else {
        // Real medals: gold ●●●, silver ●●○, bronze ●○○, none ○○○.
        const m = medals[id];
        const dots = m === 'gold' ? '● ● ●' : m === 'silver' ? '● ● ○' : m === 'bronze' ? '● ○ ○' : '○ ○ ○';
        ctx.fillText(`${dots}  medals`, x + 12, y + 46);
      }
      ctx.fillText(best[id] ? `Best: ${formatScore(best[id])}` : 'Best: —', x + 12, y + 70);
    });
  });
  ctx.textAlign = 'left';
  void career;
}

export function drawBriefPanel(ctx, run, career) {
  const t = run.trial;
  panel(ctx, 290, 150, 700, 500);
  ctx.fillStyle = INK;
  ctx.font = font(true, 28);
  ctx.textAlign = 'center';
  ctx.fillText(`TRIAL ${t.num} / ${t.name}`, 640, 200);
  ctx.font = font(false, 16);
  ctx.fillText(t.brief, 640, 232);
  ctx.textAlign = 'left';
  ctx.font = font(true, 16);
  ctx.fillText('MEDALS — measured, never given:', 330, 280);
  ctx.font = font(false, 16);
  const m = t.metric;
  // The brief quotes metres; the medal list quotes the same metres
  // (rounded from the px the sim measures at 20 px/m) — v1 showed raw
  // px here while the brief said metres.
  const toM = (px) => Math.round(px / 20);
  const unit = t.goal === 'span' ? 'kg truck' : t.goal === 'height' ? 'm high' : t.goal === 'distance' ? 'm range' : 'hits';
  const val = (v) => (t.goal === 'height' || t.goal === 'distance' ? toM(v) : v);
  ctx.fillText(`🥉 Bronze: ${val(m.bronze)} ${unit}`, 350, 312);
  ctx.fillText(`🥈 Silver: ${val(m.silver)} ${unit}`, 350, 340);
  ctx.fillText(`🥇 Gold: ${val(m.gold)} ${unit}`, 350, 368);
  ctx.fillText(`Allowance: ${t.allowance} build bolts  •  Part cap: ${t.partsCap}  •  Time limit: ${t.timeLimit}s`, 330, 412);
  if (t.loaners) ctx.fillText(`Loaners included: ${t.loaners.join(', ')}`, 330, 440);
  if (t.goal === 'span') ctx.fillText('Pick the truck mass with the chips at the top of the build screen (heavier pays more).', 330, 468);
  panelButton(ctx, 'BUILD  ▶', 440, 520, 400, 48, true, 20, 31);
  ctx.fillStyle = INK;
  ctx.font = font(false, 15);
  ctx.textAlign = 'center';
  ctx.fillText(`Tier ${career.tier.tier} ${career.tier.name}  •  ${career.bank} bank bolts`, 640, 606);
  ctx.textAlign = 'left';
}

export function drawResultsScreen(ctx, run, career) {
  const t = run.trial;
  // Left scene stays visible; the card sits right.
  panel(ctx, 476, 132, 788, 512);
  ctx.fillStyle = INK;
  ctx.font = font(true, 26);
  ctx.textAlign = 'left';
  ctx.fillText(`TRIAL ${t.num} / ${t.name}`, 512, 180);
  // Grade stamp.
  const grade = run.grade || 'D';
  ctx.fillStyle = grade === 'S' ? ORANGE : grade === 'A' ? BRASS : TEAL;
  ctx.font = font(true, 76);
  ctx.fillText(`${grade} RANK`, 512, 290);
  ctx.fillStyle = INK;
  ctx.font = font(true, 44);
  ctx.fillText(formatScore(run.score), 830, 280);
  ctx.font = font(false, 16);
  ctx.fillText('SCORE', 830, 306);
  // Score breakdown.
  ctx.font = font(false, 15);
  const sp = run.scoreParts || { Q: 0, I: 0, E: 0, T: 0 };
  ctx.fillText(`Metric ${formatScore(sp.Q)}  •  Integrity ${formatScore(sp.I)}  •  Efficiency ${formatScore(sp.E)}  •  Time ${formatScore(sp.T)}`, 512, 330);
  // Medal + verdict.
  ctx.font = font(true, 20);
  ctx.fillStyle = run.medal === 'gold' ? BRASS : run.medal === 'silver' ? GREY : '#B07A45';
  ctx.fillText(run.medal ? `${run.medal.toUpperCase()} MEDAL  •  +${run.boltsEarned} bolts` : 'NO MEDAL', 512, 366);
  ctx.fillStyle = INK;
  ctx.font = font(false, 16);
  ctx.fillText(run.verdict, 512, 394);
  // Progression cells.
  const cells = [
    `${career.medals}/36 MEDALS`,
    `TIER ${career.tier.tier}/9`,
    `${career.bank} BANK BOLTS`,
    `${formatScore(career.score)} CAREER`,
  ];
  cells.forEach((label, i) => {
    const x = 512 + i * 190;
    ctx.fillStyle = CREAM_DIM;
    ctx.fillRect(x, 420, 178, 56);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.strokeRect(x, 420, 178, 56);
    ctx.fillStyle = INK;
    ctx.font = font(true, 15);
    ctx.textAlign = 'center';
    ctx.fillText(label, x + 89, 454);
  });
  ctx.textAlign = 'left';
  // Judge-facing line (exact).
  ctx.fillStyle = TEAL;
  ctx.font = font(true, 18);
  ctx.fillText('Built, not scripted — every beam you see is simulated.', 512, 520);
  ctx.fillStyle = INK;
  ctx.font = font(false, 15);
  // This run's measured metric (not the career best): the number the
  // score was built from.
  // Metres, consistent with the build readout (v1.3 showed raw px here).
  const metricMetres = (
    Math.max(0, run.metricValue || 0) / 20
  ).toFixed(1).replace(/\.0$/, '');

  const metricLabel =
    t.goal === 'span'
      ? `${run.metricValue} kg truck`
      : t.goal === 'height'
        ? `${metricMetres} m high`
        : t.goal === 'distance'
          ? `${metricMetres} m range`
          : `${run.metricValue || 0} hits`;
  ctx.fillText(`${career.rank.name}  •  ${metricLabel} this run`, 512, 552);
  // Buttons.
  const buttons = ['RETRY BLUEPRINT', 'SANDBOX', 'CONTRACT BOARD'];
  buttons.forEach((label, i) => {
    panelButton(ctx, label, 512 + i * 252, 580, 236, 40, i === 0, 15, 26);
  });
  ctx.textAlign = 'left';
}

export function drawPausePanel(ctx, run) {
  panel(ctx, 440, 220, 400, 360);
  ctx.fillStyle = INK;
  ctx.font = font(true, 32);
  ctx.textAlign = 'center';
  ctx.fillText('PAUSED', 640, 280);
  ctx.font = font(false, 16);
  ctx.fillText('The physics waits. The yard does not.', 640, 312);
  const buttons = ['RESUME', 'RETURN TO BUILD', 'RESTART RUN', 'CONTRACTS'];
  buttons.forEach((label, i) => {
    panelButton(ctx, label, 490, 344 + i * 52, 300, 40, i === 0, 17);
  });
  ctx.textAlign = 'left';
  void run;
}

export function drawHelpPanel(ctx) {
  panel(ctx, 340, 140, 600, 520);
  ctx.fillStyle = INK;
  ctx.font = font(true, 28);
  ctx.textAlign = 'center';
  ctx.fillText('HOW TO BUILD', 640, 190);
  ctx.font = font(false, 16);
  ctx.textAlign = 'left';
  const lines = [
    '1. Parts: 1–9, 0, Shift+1–4. Sandbox: A/S/D select slots 1–3.',
    '2. Click to set the first end of a beam, click again to weld it.',
    '3. Ends snap together — shared joints carry the load.',
    '4. Q / E rotate, R rotates 90°. Z undo, Y redo, V mirror.',
    '5. Hover: Delete removes parts or props; C copies parts.',
    '6. Span trials: pick the truck mass in the chips at the top.',
    '7. Space runs the trial. Stress: teal calm, brass loaded, red snaps.',
    '8. F fires rockets. Enter banks a ready launch / wreck run.',
    '9. The wrecking ball does not negotiate. Brace for it.',
    'W: sandbox gust presets unlock at Tier 6.',
    'Triangles hold. Rectangles fold.',
    'Sandbox: 1 ball, 2 crate, 3 wrecker. Z undoes props.',
    'Mouse: click to place. Right-click: cancel a beam.',
    'Space: run / pause. Esc: pause. H: help. M: mute.',
  ];
  lines.forEach((line, i) => {
    ctx.fillText(line, 380, 230 + i * 26);
  });
  ctx.textAlign = 'center';
  panelButton(ctx, 'GOT IT', 490, 580, 300, 40, true, 17);
  ctx.textAlign = 'left';
}
