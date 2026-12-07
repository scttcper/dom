// Workspace package discovery shared by the build (build.ts), the release assembly and the
// "dist" bench configurations (bench/lib/dist-hooks.ts), so all agree on where each export's
// bundle lives.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = fileURLToPath(new URL("../", import.meta.url));
export const packagesDir = join(repoRoot, "packages");

export interface WorkspaceExport {
  /** Full specifier, e.g. "@ctrl/dom/internal". */
  specifier: string;
  /** Absolute path of the TypeScript source entry. */
  source: string;
  /** Entry name inside dist/, e.g. "internal" → dist/internal.js. */
  entryName: string;
  /** Absolute path of the bundled entry. */
  dist: string;
}

export interface WorkspacePackage {
  /** The published name: @ctrl/dom's members are its subpaths ("@ctrl/dom/aria"). */
  name: string;
  /** Directory name under packages/ (e.g. "aria", "jest-environment"). */
  dirName: string;
  dir: string;
  /** True for packages bundled inside @ctrl/dom (no `name` of their own). */
  isMember: boolean;
  /** True when the package ships a CLI `bin`. */
  hasBin: boolean;
  /** True when publishConfig.exports declares a CommonJS `require` target. */
  hasCjs: boolean;
  exports: WorkspaceExport[];
  /** Every module the build bundles: the exports, plus a command's `bin` and the modules it hands other programs by path. */
  entries: { entryName: string; source: string }[];
}

function hasRequireExport(pkg: Record<string, any>): boolean {
  const pubExports = pkg.publishConfig?.exports;
  if (pubExports == null || typeof pubExports !== "object") return false;
  return Object.values<unknown>(pubExports).some((v) => typeof v === "object" && v !== null && "require" in v);
}

/** A string target, or the `import`/`default` branch of a conditional export. */
function resolveTarget(raw: unknown): string | undefined {
  if (typeof raw === "string") return raw;
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    return resolveTarget(o.import) ?? resolveTarget(o.node) ?? resolveTarget(o.default);
  }
  return undefined;
}

/**
 * A command's member (one with a `bin`, packages/cli) ships inside @ctrl/dom without adding
 * subpaths: its `exports` are the modules it passes to other programs by path (the test runners'
 * reporters), bundled next to the `bin` entry.
 */
function commandEntries(dir: string, pkg: Record<string, any>): { entryName: string; source: string }[] {
  const targets = [...Object.values<unknown>(pkg.bin ?? {}), ...Object.values<unknown>(pkg.exports ?? {})];
  return targets.map(resolveTarget).flatMap((target) => {
    if (target === undefined) return [];
    const source = join(dir, target);
    return [{ entryName: relative(join(dir, "src"), source).replace(/\.ts$/, ""), source }];
  });
}

/**
 * @ctrl/dom's members (packages without a name of their own) by what they export, from the root
 * package.json, which is @ctrl/dom inside the workspace: "./packages/aria/src/index.ts" → "@ctrl/dom/aria".
 */
function rootSpecifiers(): Map<string, string> {
  const root = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
  const out = new Map<string, string>();
  for (const [key, raw] of Object.entries<unknown>(root.exports ?? {})) {
    const target = resolveTarget(raw);
    if (target !== undefined) out.set(join(repoRoot, target), key === "." ? root.name : `${root.name}/${key.slice(2)}`);
  }
  return out;
}

export function workspacePackages(): WorkspacePackage[] {
  const out: WorkspacePackage[] = [];
  const members = rootSpecifiers();
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(packagesDir, entry.name);
    const pkgPath = join(dir, "package.json");
    if (!existsSync(pkgPath)) continue;
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    const isMember = pkg.name === undefined;
    const hasCjs = hasRequireExport(pkg);
    if (pkg.bin !== undefined) {
      out.push({
        name: entry.name,
        dirName: entry.name,
        dir,
        isMember,
        hasBin: true,
        hasCjs,
        exports: [],
        entries: commandEntries(dir, pkg),
      });
      continue;
    }
    const exportsField: Record<string, unknown> =
      typeof pkg.exports === "string" ? { ".": pkg.exports } : (pkg.exports ?? {});
    const exports: WorkspaceExport[] = [];
    for (const [key, raw] of Object.entries(exportsField)) {
      const target = resolveTarget(raw);
      if (target === undefined || !target.endsWith(".ts") || target.endsWith(".d.ts")) continue;
      const source = join(dir, target);
      const rel = relative(join(dir, "src"), source).replace(/\.ts$/, "");
      const specifier =
        pkg.name !== undefined ? (key === "." ? pkg.name : `${pkg.name}/${key.slice(2)}`) : members.get(source);
      if (specifier === undefined)
        throw new Error(`packages/${entry.name} exports ${key}, which the root package.json (@ctrl/dom) does not`);
      exports.push({
        specifier,
        source,
        entryName: rel,
        dist: join(dir, "dist", `${rel}.js`),
      });
    }
    out.push({
      name: pkg.name ?? exports.find((e) => e.entryName === "index")?.specifier ?? exports[0]?.specifier ?? entry.name,
      dirName: entry.name,
      dir,
      isMember,
      hasBin: false,
      hasCjs,
      exports,
      entries: exports.map(({ entryName, source }) => ({ entryName, source })),
    });
  }
  return out;
}

/** Directory names under packages/ that ship inside @ctrl/dom (`dom` first, then alphabetical). */
export function memberPackageDirs(includeBin = true): string[] {
  return workspacePackages()
    .filter((p) => p.isMember && (includeBin || !p.hasBin))
    .map((p) => p.dirName)
    .sort((a, b) => (a === "dom" ? -1 : b === "dom" ? 1 : a.localeCompare(b)));
}

/** CTRL_DOM_DIST_MAP for lib/dist-preload.js: every workspace export's specifier → its bundle. */
export function distMapEnv(): { CTRL_DOM_DIST_MAP: string } {
  const map: Record<string, string> = {};
  for (const pkg of workspacePackages()) for (const e of pkg.exports) map[e.specifier] = e.dist;
  return { CTRL_DOM_DIST_MAP: JSON.stringify(map) };
}
