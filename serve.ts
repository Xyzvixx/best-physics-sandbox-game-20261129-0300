// A tiny static server for game/ (Node 22, standard library only), so an
// entry can be played locally without a build step:
//
//   node serve.ts            # serves game/ on http://localhost:8080
//   node serve.ts --port 9000
//
// It sends the MIME types a browser game needs, refuses any path outside
// game/, and otherwise does nothing clever: this is a development
// convenience, not a web server for the internet.

import { createReadStream, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// MIME types a browser game needs, keyed by lowercase file extension.
// Anything unlisted falls back to application/octet-stream.
const MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.txt': 'text/plain; charset=utf-8',
};

const FALLBACK_MIME = 'application/octet-stream';
const DEFAULT_PORT = 8080;

/** The `--port N` argument, or the default when absent or out of range. */
function parsePort(argv: string[]): number {
  const at = argv.indexOf('--port');
  const wanted = at === -1 ? DEFAULT_PORT : Number(argv[at + 1]);
  if (Number.isInteger(wanted) && wanted > 0 && wanted < 65536) return wanted;
  return DEFAULT_PORT;
}

/**
 * Resolve a request path to a file inside `root`, or null when the path
 * escapes the root (directory traversal). A trailing slash serves the
 * directory's index.html.
 */
function resolveFile(root: string, rawPath: string): string | null {
  let pathname = rawPath;
  if (pathname.endsWith('/')) pathname += 'index.html';
  const file = resolve(join(root, normalize(pathname)));
  if (file !== root && !file.startsWith(root + sep)) return null;
  return file;
}

/** Send a short plain-text error and stop handling this request. */
function fail(response: ServerResponse, status: number, message: string): void {
  response.writeHead(status).end(message);
}

/** Serve one request: decode the path, guard the root, stream the file. */
function handle(root: string, request: IncomingMessage, response: ServerResponse): void {
  const url = new URL(request.url ?? '/', 'http://localhost');
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    fail(response, 400, 'bad request');
    return;
  }
  const file = resolveFile(root, pathname);
  if (file === null) {
    fail(response, 403, 'forbidden');
    return;
  }
  let size: number;
  try {
    const stats = statSync(file);
    if (!stats.isFile()) throw new Error('not a file');
    size = stats.size;
  } catch {
    fail(response, 404, 'not found');
    return;
  }
  response.writeHead(200, {
    'content-type': MIME[extname(file).toLowerCase()] ?? FALLBACK_MIME,
    'content-length': size,
    'cache-control': 'no-store',
  });
  createReadStream(file).pipe(response);
}

const root = resolve(fileURLToPath(new URL('./game', import.meta.url)));
const port = parsePort(process.argv.slice(2));

createServer((request, response) => handle(root, request, response)).listen(
  port,
  '127.0.0.1',
  () => {
    console.log(`game/ is on http://localhost:${port}`);
  },
);
