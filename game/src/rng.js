// SCRAPFORGE — rng.js (v2 re-author)
// Deterministic seeded RNG (mulberry32). The whole simulation — gusts,
// wobble, trial shuffles — draws from one seeded stream per run, so a
// given seed always replays the same collapse. Never use Math.random() in
// sim code; every random draw must come from a stream created here.

// Core generator: a function returning a float in [0, 1). The seed is
// coerced to an unsigned 32-bit integer, so negative or oversized seeds
// still produce a valid stream.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Small helper: a seeded RNG object with the helpers the game needs.
export function makeRng(seed) {
  const next = mulberry32(seed);
  return {
    next,
    // Float in [min, max).
    range(min, max) {
      return min + (max - min) * next();
    },
    // Integer in [min, max] inclusive.
    int(min, max) {
      return min + Math.floor(next() * (max - min + 1));
    },
    // Pick one element of an array.
    pick(items) {
      return items[Math.floor(next() * items.length)];
    },
    // True with probability p.
    chance(p) {
      return next() < p;
    },
  };
}

// Hash a short string into a 32-bit seed (for trial ids like "trial-07").
// FNV-1a, kept identical to v1 so existing trial seeds replay exactly.
export function hashSeed(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Derive a stream seed from a base seed and a fixed integer stream id, so
// simulation, cosmetic and audio streams never share numbers.
export function deriveSeed(seed, streamId) {
  let h = (seed >>> 0) ^ Math.imul(streamId + 1, 2654435761);
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  return h >>> 0;
}

// Short hex hash of a value (for shot state hashes in metadata). A
// two-word mix (cyrb53-style) over the JSON text, rendered as 16 hex chars.
export function hashState(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}
