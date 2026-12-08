import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = fileURLToPath(new URL('../', import.meta.url));

export interface WorkspaceExport {
  specifier: string;
  source: string;
  dist: string;
}

export interface WorkspacePackage {
  name: string;
  dirName: string;
  dir: string;
  exports: WorkspaceExport[];
}

const PACKAGE_DIRS = ['dom', 'jest-environment', 'sentry-tests'];

const readJson = (path: string): Record<string, any> => JSON.parse(readFileSync(path, 'utf8'));
const targetOf = (raw: unknown): string | undefined => {
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'object' && raw !== null) {
    const obj = raw as Record<string, any>;
    return obj.import?.default ?? obj.default;
  }
  return undefined;
};

let cached: WorkspacePackage[] | undefined;

export function workspacePackages(): WorkspacePackage[] {
  if (cached) return cached;
  cached = PACKAGE_DIRS.map((dirName) => {
    const dir = join(repoRoot, 'packages', dirName);
    const pkg = readJson(join(dir, 'package.json'));
    const pubExports = pkg.publishConfig?.exports ?? {};
    const exports: WorkspaceExport[] = [];
    for (const [key, raw] of Object.entries<unknown>(pkg.exports ?? {})) {
      const sourceRel = targetOf(raw);
      if (!sourceRel?.endsWith('.ts')) continue;
      const distRel = targetOf(pubExports[key]);
      if (!distRel) continue;
      exports.push({
        specifier: key === '.' ? pkg.name : `${pkg.name}/${key.slice(2)}`,
        source: join(dir, sourceRel),
        // For @ctrl/dom `.` and `./internal`, bench/comparison load the DOM entry directly (not the bridge).
        dist: join(dir, distRel.replace(/^\.\/dist\/bridge\/(index|internal)\.js$/, './dist/dom/$1.js')),
      });
    }
    return { name: pkg.name, dirName, dir, exports };
  });
  return cached;
}

export function distMapEnv(): { CTRL_DOM_DIST_MAP: string } {
  const map: Record<string, string> = {};
  for (const pkg of workspacePackages()) for (const e of pkg.exports) map[e.specifier] = e.dist;
  return { CTRL_DOM_DIST_MAP: JSON.stringify(map) };
}
