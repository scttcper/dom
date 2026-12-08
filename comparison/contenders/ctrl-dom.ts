// @ctrl/dom from this repository's built dist/ bundles (`pnpm build`). Two contenders share the DOM:
//
//   ctrl-dom        the environment alone; stock @testing-library/* (swap only the DOM)
//   ctrl-dom-stack  plus @ctrl/dom's Testing Library, user-event and jest-dom (the whole stack)

import { execFileSync } from "node:child_process";
import { existsSync, statSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Contender } from "./types.ts";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const domDist = (file: string) => join(repoRoot, "packages/dom/dist", file);
const jestEnvDist = join(repoRoot, "packages/jest-environment/dist/index.js");

const environment = domDist("vitest-environment/index.js");
const external = [/[\\/]packages[\\/]dom[\\/]dist[\\/]/];

// Jest: the environment bundle plus @ctrl/dom's preset moduleNameMapper for the full stack.
const preset = createRequire(import.meta.url)(join(repoRoot, "packages/dom/jest-preset.cjs")) as {
  moduleNameMapper: Record<string, string>;
};

function version(): string {
  const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim();
  const dirty =
    execFileSync("git", ["status", "--porcelain", "--untracked-files=no", "--", "packages"], {
      cwd: repoRoot,
      encoding: "utf8",
    }).trim() !== "";
  return `${sha}${dirty ? "+changes" : ""}`;
}

/** Every bundle exists and is newer than its package's sources. */
function check(): void {
  for (const [name, entry, srcDir] of [
    ["@ctrl/dom", domDist("dom/index.js"), join(repoRoot, "packages/dom/src")],
    ["@ctrl/dom-jest-environment", jestEnvDist, join(repoRoot, "packages/jest-environment/src")],
  ]) {
    if (!existsSync(entry)) throw new Error(`${name}: ${entry} is missing — run \`pnpm build\` first`);
    const newest = Math.max(
      ...readdirSync(srcDir, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => statSync(join(e.parentPath, e.name)).mtimeMs),
    );
    if (newest > statSync(entry).mtimeMs) {
      throw new Error(`${name}: dist/ is older than src/ — run \`pnpm build\` first`);
    }
  }
}

const loadEnvironment = async () => (await import(pathToFileURL(environment).href)).default;

export const ctrlDom: Contender = {
  id: "ctrl-dom",
  label: "ctrl-dom",
  version,
  environment,
  external,
  loadEnvironment,
  imports: { react: "@testing-library/react", userEvent: "@testing-library/user-event" },
  check,
  jest: {
    label: () => `@ctrl/dom-jest-environment ${version()}`,
    testEnvironment: jestEnvDist,
  },
};

export const ctrlDomStack: Contender = {
  id: "ctrl-dom-stack",
  label: "ctrl-dom + its Testing Library",
  version,
  environment,
  external,
  alias: [
    { find: /^@testing-library\/react$/, replacement: domDist("react/index.js") },
    { find: /^@testing-library\/dom$/, replacement: domDist("testing-library/index.js") },
    { find: /^@testing-library\/user-event$/, replacement: domDist("user-event/index.js") },
    { find: /^@testing-library\/jest-dom\/vitest$/, replacement: domDist("jest-dom/vitest.js") },
  ],
  loadEnvironment,
  imports: { react: "@ctrl/dom/react", userEvent: "@ctrl/dom/user-event" },
  sameDomAs: "ctrl-dom",
  check,
  jest: {
    label: () => `@ctrl/dom-jest-environment + its Testing Library ${version()}`,
    testEnvironment: jestEnvDist,
    moduleNameMapper: preset.moduleNameMapper,
  },
};
