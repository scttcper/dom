import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = fileURLToPath(new URL("../", import.meta.url));

export interface WorkspaceExport {
  specifier: string;
  source: string;
  entryName: string;
  dist: string;
}

export interface WorkspacePackage {
  name: string;
  dirName: string;
  dir: string;
  isMember: boolean;
  hasCjs: boolean;
  exports: WorkspaceExport[];
}

const CJS_MEMBERS = new Set(["aria", "jest-dom", "react", "testing-library", "user-event"]);
const STANDALONE_DIRS = ["jest-environment", "sentry-tests"];

const readJson = (path: string): Record<string, any> => JSON.parse(readFileSync(path, "utf8"));
const targetOf = (raw: unknown): string | undefined =>
  typeof raw === "string"
    ? raw
    : typeof raw === "object" && raw !== null
      ? (raw as Record<string, string>).default
      : undefined;

let cached: WorkspacePackage[] | undefined;

export function workspacePackages(): WorkspacePackage[] {
  if (cached) return cached;

  const byDir = new Map<string, WorkspacePackage>();
  const root = readJson(join(repoRoot, "package.json"));
  for (const [key, raw] of Object.entries<unknown>(root.exports ?? {})) {
    const target = targetOf(raw);
    const match = target?.match(/^\.\/packages\/([^/]+)\/src\/(.+)\.ts$/);
    if (!match) continue;
    const [, dirName, entryName] = match;
    const dir = join(repoRoot, "packages", dirName);
    const specifier = key === "." ? root.name : `${root.name}/${key.slice(2)}`;
    let pkg = byDir.get(dirName);
    if (!pkg) {
      pkg = {
        name: dirName === "dom" ? root.name : `${root.name}/${dirName}`,
        dirName,
        dir,
        isMember: true,
        hasCjs: CJS_MEMBERS.has(dirName),
        exports: [],
      };
      byDir.set(dirName, pkg);
    }
    pkg.exports.push({
      specifier,
      source: join(repoRoot, target!),
      entryName,
      dist: join(dir, "dist", `${entryName}.js`),
    });
  }

  for (const dirName of STANDALONE_DIRS) {
    const dir = join(repoRoot, "packages", dirName);
    const pkg = readJson(join(dir, "package.json"));
    const exports: WorkspaceExport[] = [];
    for (const [key, raw] of Object.entries<unknown>(pkg.exports ?? {})) {
      const target = targetOf(raw);
      const match = target?.match(/^\.\/src\/(.+)\.ts$/);
      if (!match) continue;
      const entryName = match[1];
      exports.push({
        specifier: key === "." ? pkg.name : `${pkg.name}/${key.slice(2)}`,
        source: join(dir, target!),
        entryName,
        dist: join(dir, "dist", `${entryName}.js`),
      });
    }
    byDir.set(dirName, { name: pkg.name, dirName, dir, isMember: false, hasCjs: false, exports });
  }

  cached = [...byDir.values()].sort((a, b) => a.dirName.localeCompare(b.dirName));
  return cached;
}

export function memberPackageDirs(): string[] {
  return workspacePackages()
    .filter((p) => p.isMember)
    .map((p) => p.dirName)
    .sort((a, b) => (a === "dom" ? -1 : b === "dom" ? 1 : a.localeCompare(b)));
}

export function distMapEnv(): { CTRL_DOM_DIST_MAP: string } {
  const map: Record<string, string> = {};
  for (const pkg of workspacePackages()) for (const e of pkg.exports) map[e.specifier] = e.dist;
  return { CTRL_DOM_DIST_MAP: JSON.stringify(map) };
}
