// SCRAPFORGE — math.js
//
// Small pure helpers shared by the engine, the builder and the renderer.
// Nothing here keeps state or touches the DOM, so every function is safe
// to call from a test harness or a hot loop. All coordinates are canvas
// pixels; all times are seconds.

// Bound a value to [lo, hi]. Used everywhere a ratio or a timer must stay
// inside a sane range (score components, hold timers, segment fractions).
export function clamp(value, lo, hi) {
  if (value < lo) return lo;
  if (value > hi) return hi;
  return value;
}

// Straight-line distance between two points, in px.
export function dist(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

// Format a score (or a score component) with thousands separators:
// 51997 -> "51,997", 486247 -> "486,247". Built by hand rather than by
// locale so the HUD reads identically on every machine — a locale that
// groups by something else would change the visible score text.
export function formatScore(score) {
  // A non-finite input (NaN, Infinity) has no meaningful text; show 0
  // rather than leaking "NaN" onto the HUD.
  const whole = Number.isFinite(score) ? Math.round(score) : 0;
  const negative = whole < 0;
  const digits = String(Math.abs(whole));
  let grouped = '';
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) grouped += ',';
    grouped += digits[i];
  }
  return (negative ? '-' : '') + grouped;
}

// Format a duration in seconds as m:ss, the way the trial HUD shows its
// countdown: 35 -> "0:35", 60 -> "1:00", 125 -> "2:05". Fractions of a
// second are dropped (the HUD ticks once a second), and a negative input
// is treated as zero rather than showing a negative clock.
export function formatTime(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${rest < 10 ? '0' : ''}${rest}`;
}

// Closest point on the segment (x1, y1)-(x2, y2) to the point (px, py).
// Writes the closest point into `out` ({x, y}) and returns the distance
// from (px, py) to it. The projection fraction is clamped to [0, 1], so
// a point past either end snaps to that end instead of to the infinite
// line. A zero-length segment degenerates to its single endpoint.
//
// Callers: ball-vs-beam capsules, the wrecking ball's beam contacts,
// and part targeting in the builder (a beam's midpoint is 48 px from
// either end, so endpoint distance alone would miss it).
export function closestOnSegment(px, py, x1, y1, x2, y2, out) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy;
  let nearestX;
  let nearestY;
  if (lengthSquared === 0) {
    nearestX = x1;
    nearestY = y1;
  } else {
    const t = clamp(((px - x1) * dx + (py - y1) * dy) / lengthSquared, 0, 1);
    nearestX = x1 + t * dx;
    nearestY = y1 + t * dy;
  }
  if (out) {
    out.x = nearestX;
    out.y = nearestY;
  }
  return Math.hypot(px - nearestX, py - nearestY);
}
