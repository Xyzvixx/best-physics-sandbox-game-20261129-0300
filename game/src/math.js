// SCRAPFORGE — math.js (v2 re-author)
// Tiny vector helpers for the physics engine. Plain functions over {x, y}
// objects — no allocations in the hot loop beyond the point structs the
// engine already owns. None of these read the clock or the network, so
// they are safe inside the deterministic simulation.

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function dist(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  return Math.sqrt(dx * dx + dy * dy);
}

export function distSq(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

// Distance from point (px, py) to segment (ax, ay)-(bx, by), with the
// closest point on the segment returned in `out` ({x, y}). The returned
// distance is what the ball/beam capsule tests and the wrecker use; the
// `out` point is what the rolling-support test compares against.
export function closestOnSegment(px, py, ax, ay, bx, by, out) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > 0) {
    t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
    t = clamp(t, 0, 1);
  }
  out.x = ax + dx * t;
  out.y = ay + dy * t;
  return dist(px, py, out.x, out.y);
}

// Segment intersection: returns {x, y} where segments (a,b) and (c,d) cross,
// or null. Used by the builder to reject crossing placements.
export function segmentIntersection(ax, ay, bx, by, cx, cy, dx, dy) {
  const d1x = bx - ax;
  const d1y = by - ay;
  const d2x = dx - cx;
  const d2y = dy - cy;
  const denom = d1x * d2y - d1y * d2x;
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((cx - ax) * d2y - (cy - ay) * d2x) / denom;
  const u = ((cx - ax) * d1y - (cy - ay) * d1x) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: ax + t * d1x, y: ay + t * d1y };
}

// Rotate point (px, py) around centre (cx, cy) by angle radians.
export function rotatePoint(px, py, cx, cy, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = px - cx;
  const dy = py - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

// Smoothstep for eased UI animation (menus, medals, banners only — never
// used inside the deterministic simulation).
export function smoothstep(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

// The world IS canvas coordinates (1280x800, Y down) — no camera transform
// in v1. These two helpers exist so a camera can be added without touching
// call sites; they are identity transforms for now.
export function worldToScreen(wx, wy) {
  return { x: wx, y: wy };
}

export function screenToWorld(sx, sy) {
  return { x: sx, y: sy };
}

// Format helpers for the HUD: thousands separators and mm:ss timers.
export function formatScore(n) {
  return Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}
