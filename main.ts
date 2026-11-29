// SCRAPFORGE — main.ts
//
// The program the grader runs (Node 22, standard library only). It copies
// game/ and screenshots/ from beside this file into the output directory
// and writes /output/dossier.json through the vendored make.fun library,
// exactly as the kit's starter does. The output is fully deterministic:
// no timestamps, no randomness, no network — two grader runs produce
// identical bytes.
//
// For a local trial run, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { closeSync, cpSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDossier,
  DOSSIER_MAX_BYTES,
  DOSSIER_MAX_IMAGES,
  DossierError,
  GAME_PATH_MAX_BYTES,
  INDEX_HTML_MAX_BYTES,
  type DossierCaps,
} from './vendor/makefun-game.ts';

// ---------------------------------------------------------------------------
// Small shared helpers for the refusal report
// ---------------------------------------------------------------------------

/** Format a count with thousands separators, e.g. 50331648 -> "50,331,648". */
function fmt(n: number): string {
  return n.toLocaleString('en-US');
}

/** True when `path` exists and is a directory; false for anything else. */
function isDir(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

type DirEntry = ReturnType<typeof readdirSync> extends (infer T)[] ? T : never;

/**
 * Read a directory's entries. On failure record a refusal line and hand
 * back an empty list, so one unreadable directory never aborts the walk.
 */
function readDirSafe(path: string, shown: string, found: string[]): DirEntry[] {
  try {
    return readdirSync(path, { withFileTypes: true });
  } catch {
    found.push(`dossier: ${shown} cannot be read`);
    return [];
  }
}

/** The per-tree cap for `key` (`game_max_files`, `app_max_bytes`, ...). */
function capFor(caps: DossierCaps, root: 'game' | 'app', key: 'max_files' | 'max_bytes' | 'path_max_bytes'): number | undefined {
  return (caps as unknown as Record<string, number | undefined>)[`${root}_${key}`];
}

// ---------------------------------------------------------------------------
// Dossier refusals — mirrors the kit's starter main.ts
// ---------------------------------------------------------------------------

/**
 * Every refusal buildDossier would make of `dir` under `caps`, one line
 * each, where buildDossier itself stops at the first: a cap
 * (`dossier cap:`) with the path over it and what was measured, or another
 * rule a file breaks (`dossier:`). `root` is the directory the kit hands
 * in, game or app. It reads only directory listings and each screenshot's
 * first 8 bytes.
 */
function dossierRefusals(dir: string, root: 'game' | 'app', caps: DossierCaps): string[] {
  const found: string[] = [];
  const rootDir = join(dir, root);
  const maxEntries = capFor(caps, root, 'max_files') ?? Infinity;
  const maxTreeBytes = capFor(caps, root, 'max_bytes') ?? Infinity;
  const maxPathBytes = capFor(caps, root, 'path_max_bytes') ?? GAME_PATH_MAX_BYTES;

  if (!isDir(rootDir)) {
    found.push(`dossier: ${root}/ is missing or not a directory (it is a directory of static files, its index.html at its root)`);
  } else {
    checkGameTree(rootDir, root, maxEntries, maxTreeBytes, maxPathBytes, found);
  }

  checkScreenshots(join(dir, 'screenshots'), caps, found);
  return found;
}

interface TreeFile {
  path: string;
  bytes: number;
}

/**
 * Walk `rootDir` and append every refusal the game/app tree itself breaks:
 * over-long paths, too many entries, too many bytes in total, a missing or
 * oversized index.html, and symlinks or special files.
 */
function checkGameTree(
  rootDir: string,
  root: 'game' | 'app',
  maxEntries: number,
  maxTreeBytes: number,
  maxPathBytes: number,
  found: string[],
): void {
  const files: TreeFile[] = [];
  const directories: string[] = [];
  const longPaths: string[] = [];
  const perTopDir = new Map<string, number>();
  let entries = 0;
  const stack: string[] = [''];

  while (stack.length > 0) {
    const rel = stack.pop()!;
    const dirPath = rel === '' ? rootDir : join(rootDir, rel);
    const shown = rel === '' ? `${root}/` : `${root}/${rel}/`;
    for (const entry of readDirSafe(dirPath, shown, found)) {
      const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
      const pathBytes = Buffer.byteLength(path);
      if (pathBytes > maxPathBytes) {
        longPaths.push(`dossier cap: ${root}/${path} is a path of ${fmt(pathBytes)} bytes (max ${fmt(maxPathBytes)})`);
      }
      entries++;
      const st = lstatSync(join(rootDir, path));
      if (st.isDirectory()) {
        directories.push(path);
        stack.push(path);
      } else if (st.isFile()) {
        files.push({ path, bytes: st.size });
      } else {
        found.push(`dossier: ${root}/${path} is a symbolic link or special file (${root}/ holds plain files and directories only)`);
      }
      if (rel !== '') {
        const top = path.split('/')[0]!;
        perTopDir.set(top, (perTopDir.get(top) ?? 0) + 1);
      }
    }
  }

  found.push(...longPaths.slice(0, 5));
  if (longPaths.length > 5) {
    found.push(`dossier cap: ... and ${fmt(longPaths.length - 5)} more paths under ${root}/ over ${fmt(maxPathBytes)} bytes`);
  }
  if (entries > maxEntries) {
    const most = [...perTopDir]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([top, count]) => `${root}/${top}/ (${fmt(count)})`);
    found.push(`dossier cap: ${root}/ has ${fmt(entries)} files and directories (max ${fmt(maxEntries)})${most.length > 0 ? `; the most in ${most.join(', ')}` : ''}`);
  }
  const total = files.reduce((sum, f) => sum + f.bytes, 0);
  if (total > maxTreeBytes) {
    const largest = [...files]
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 3)
      .map((f) => `${root}/${f.path} (${fmt(f.bytes)} bytes)`);
    found.push(`dossier cap: ${root}/'s files come to ${fmt(total)} bytes (max ${fmt(maxTreeBytes)}); the largest: ${largest.join(', ')}`);
  }
  const index = files.find((f) => f.path === 'index.html');
  if (directories.includes('index.html')) {
    found.push(`dossier: ${root}/index.html is a directory, not the page`);
  } else if (index === undefined) {
    found.push(`dossier: ${root}/index.html is missing (the page a browser opens, at ${root}/'s root)`);
  } else if (index.bytes > INDEX_HTML_MAX_BYTES) {
    found.push(`dossier cap: ${root}/index.html is ${fmt(index.bytes)} bytes (max ${fmt(INDEX_HTML_MAX_BYTES)})`);
  }
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** True when an 8-byte header is a PNG signature or a JPEG SOI marker. */
function looksLikeImage(head: Buffer): boolean {
  if (head.equals(PNG_MAGIC)) return true;
  return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
}

/**
 * Append every refusal the screenshots/ directory breaks: missing or
 * empty, too many files, an over-size file, a bad file name, or a file
 * that is neither PNG nor JPEG.
 */
function checkScreenshots(shotsDir: string, caps: DossierCaps, found: string[]): void {
  const maxShots = Math.min(caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const maxShotBytes = Math.min(caps.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES, DOSSIER_MAX_BYTES);
  if (!isDir(shotsDir)) {
    found.push('dossier: screenshots/ is missing or not a directory (it holds your PNG or JPEG screenshots, the first by name the cover)');
    return;
  }
  const shots = readDirSafe(shotsDir, 'screenshots/', found)
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort();
  if (shots.length === 0) {
    found.push('dossier: screenshots/ holds no image (the first by name is the cover)');
  }
  if (shots.length > maxShots) {
    found.push(`dossier cap: screenshots/ has ${fmt(shots.length)} files (max ${fmt(maxShots)}): ${shots.join(', ')}`);
  }
  for (const name of shots) {
    const path = join(shotsDir, name);
    if (!SHOT_NAME.test(name)) {
      found.push(`dossier: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`);
    }
    const bytes = lstatSync(path).size;
    if (bytes > maxShotBytes) {
      found.push(`dossier cap: screenshots/${name} is ${fmt(bytes)} bytes (max ${fmt(maxShotBytes)})`);
    }
    const head = Buffer.alloc(8);
    const fd = openSync(path, 'r');
    try {
      readSync(fd, head, 0, 8, 0);
    } finally {
      closeSync(fd);
    }
    if (!looksLikeImage(head)) {
      found.push(`dossier: screenshots/${name} is neither a PNG nor a JPEG (screenshots/ holds only the images: keep a file such as shots.json beside it)`);
    }
  }
}

/** What main.ts prints on stderr when buildDossier refuses: every refusal dossierRefusals finds, then buildDossier's own words. */
function refusalReport(dir: string, root: 'game' | 'app', caps: DossierCaps, err: Error): string {
  let found: string[] = [];
  try {
    found = dossierRefusals(dir, root, caps);
  } catch {
    // A file that went away mid-walk: buildDossier's own words below still name what it refused.
  }
  if (found.length === 0) return `main.ts: no dossier.json written: ${err.message}`;
  return [
    `main.ts: no dossier.json written: buildDossier refuses this entry (${found.length === 1 ? '1 reason' : `${found.length} reasons`}):`,
    ...found.map((line) => `  ${line}`),
    `(buildDossier stopped at the first it met: ${err.message})`,
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The scorer's own caps: only text_max_bytes shapes the bytes; the others
// refuse an entry the scorer would refuse (more than 4 screenshots or one
// over 256 KiB; more than 993 files in game/ or 48 MiB of game files, in
// all, or a path under game/ over 1000 bytes).
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  // buildDossier stops at its first refusal; print every one, each path
  // with the cap it is over, and exit 1. The grader keeps a run's output
  // from you, so a local run (above) is where you read this before submit.
  console.error(refusalReport(out, 'game', caps, err));
  process.exitCode = 1;
}
