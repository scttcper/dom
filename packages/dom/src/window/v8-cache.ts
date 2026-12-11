// Persistent read-mostly V8 bytecode cache (`vm.Script` `cachedData`) for large CommonJS bundles
// (`@ctrl/dom`'s ~950 KB core chunk and `react-dom-client.development.js`'s ~1.2 MB dev bundle).
//
// Unlike Node's global `NODE_COMPILE_CACHE` — which caches every module in every worker and flushes
// on exit (missed under Vitest 4's SIGTERM worker teardown, and contention-heavy under Vitest 5) —
// this caches only large static CJS files (>= 64 KB) into `os.tmpdir()/ctrl-dom-v8-cache/`. The
// `.v8c` file is written once atomically on first miss (or pre-warmed by the Vitest plugin before
// workers fork); workers only read it (~0.17 ms) and never flush on exit.

import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import vm from "node:vm";

const MIN_CACHE_BYTES = 64 * 1024;
const CACHE_DIR = join(tmpdir(), "ctrl-dom-v8-cache", `${process.versions.v8}-${process.arch}`);
let cacheDirReady = false;

interface NodeModuleStatic {
  new (
    id: string,
    parent?: unknown,
  ): {
    id: string;
    filename: string;
    loaded: boolean;
    exports: unknown;
    paths: string[];
  };
  wrap(script: string): string;
  _cache: Record<string, { exports: unknown }>;
  _nodeModulePaths(from: string): string[];
}

const NodeModule = Module as unknown as NodeModuleStatic;

/** Fast 64-bit FNV-1a hex hash (avoids loading `node:crypto` on startup). */
function hashKey(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x01000193);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

function cachePathFor(filename: string, size: number, mtimeMs: number): string {
  return join(CACHE_DIR, `${hashKey(`${filename}:${size}:${Math.trunc(mtimeMs)}`)}.v8c`);
}

function writeCacheAtomic(cachePath: string, data: Buffer): void {
  if (data.length === 0) return;
  try {
    if (!cacheDirReady) {
      mkdirSync(CACHE_DIR, { recursive: true });
      cacheDirReady = true;
    }
    const tmp = `${cachePath}.${process.pid}.tmp`;
    writeFileSync(tmp, data);
    renameSync(tmp, cachePath);
  } catch {
    // Read-only filesystem, race, or sandbox: silently skip caching.
  }
}

function compileCjs(filename: string, size: number, mtimeMs: number): vm.Script {
  const code = NodeModule.wrap(readFileSync(filename, "utf8"));
  const cachePath = cachePathFor(filename, size, mtimeMs);
  let cachedData: Buffer | undefined;
  try {
    cachedData = readFileSync(cachePath);
  } catch {
    // Cache miss — compile and populate below.
  }
  const script = new vm.Script(code, { filename, cachedData });
  if (cachedData === undefined || (script.cachedDataRejected && process.execArgv.length === 0)) {
    writeCacheAtomic(cachePath, script.createCachedData());
  }
  return script;
}

/**
 * Compile (without executing) a large CJS file to populate its `.v8c` bytecode cache ahead of time
 * (called from Vitest's main process before workers fork).
 */
export function warmCjsFile(filename: string): void {
  if (process.env.CTRL_DOM_V8_CACHE === "0" || typeof NodeModule?.wrap !== "function") return;
  try {
    const stat = statSync(filename);
    if (stat.size < MIN_CACHE_BYTES) return;
    const cachePath = cachePathFor(filename, stat.size, stat.mtimeMs);
    try {
      statSync(cachePath);
      return;
    } catch {
      // Missing — build cache now.
    }
    compileCjs(filename, stat.size, stat.mtimeMs);
  } catch {
    // Best-effort warmup only.
  }
}

function loadFile(filename: string, hostCache: Record<string, { exports: unknown }>): unknown {
  const existing = hostCache[filename];
  if (existing !== undefined) return existing.exports;
  let size: number;
  let mtimeMs: number;
  try {
    const stat = statSync(filename);
    size = stat.size;
    mtimeMs = stat.mtimeMs;
  } catch {
    return createRequire(filename)(filename);
  }
  const localReq = createRequire(filename);
  // Wrap relative requires so tiny entry wrappers (like `react-dom/client.js` or `dom/index.cjs`)
  // still route their giant `./cjs/react-dom-client.development.js` or `../src-*.cjs` child
  // through the bytecode cache.
  const wrappedRequire = Object.assign(
    (id: string): unknown => {
      if (id.startsWith(".")) {
        const resolved = localReq.resolve(id);
        if (resolved.endsWith(".js") || resolved.endsWith(".cjs")) {
          return loadFile(resolved, hostCache);
        }
      }
      return localReq(id);
    },
    { resolve: localReq.resolve, cache: localReq.cache, main: localReq.main, extensions: localReq.extensions },
  );

  const mod = new NodeModule(filename);
  mod.filename = filename;
  mod.paths = NodeModule._nodeModulePaths(dirname(filename));
  hostCache[filename] = mod;
  try {
    const script =
      size >= MIN_CACHE_BYTES
        ? compileCjs(filename, size, mtimeMs)
        : new vm.Script(NodeModule.wrap(readFileSync(filename, "utf8")), { filename });
    const compiled = script.runInThisContext() as (
      exports: unknown,
      require: NodeRequire,
      module: unknown,
      filename: string,
      dirname: string,
    ) => void;
    compiled.call(mod.exports, mod.exports, wrappedRequire as unknown as NodeRequire, mod, filename, dirname(filename));
    mod.loaded = true;
    return mod.exports;
  } catch (error) {
    delete hostCache[filename];
    throw error;
  }
}

/**
 * Load a CommonJS module using Node's `require.cache` and the persistent V8 bytecode cache for any
 * file >= 64 KB in its relative entry chain. Falls back to plain `createRequire` under custom
 * module registries (Jest, Vitest VM pools) or when `CTRL_DOM_V8_CACHE=0`.
 */
export function requireCached(fromUrlOrPath: string | URL, specifier: string): unknown {
  const req = createRequire(fromUrlOrPath);
  const hostCache = NodeModule?._cache;
  if (
    process.env.CTRL_DOM_V8_CACHE === "0" ||
    typeof NodeModule?.wrap !== "function" ||
    hostCache === undefined ||
    req.cache !== hostCache
  ) {
    return req(specifier);
  }
  const resolved = req.resolve(specifier);
  if (!resolved.endsWith(".js") && !resolved.endsWith(".cjs")) return req(specifier);
  return loadFile(resolved, hostCache);
}
