/**
 * The ctrlDom() plugin and a stock Testing Library package named directly in `setupFiles`, under a
 * real Vitest run (spawned): Vitest resolves those entries itself, without `resolve.alias`. An
 * @ctrl/dom addition, not a spec; what it relies on:
 *
 * Vitest setup files — https://vitest.dev/config/#setupfiles
 * Vitest projects — https://vitest.dev/guide/projects
 * jest-dom with Vitest — https://github.com/testing-library/jest-dom#with-vitest
 */
import { execFileSync } from "node:child_process";
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";

const require = createRequire(import.meta.url);
const cli = join(dirname(require.resolve("vitest/package.json")), "vitest.mjs");
const config = join(import.meta.dirname, "setup-files/vitest.config.ts");

/** One run of the fixture's four projects, which run the same one-test file. */
function fixture(testingLibrary: boolean, pool: string): number {
  using out = mkdtempDisposableSync(join(tmpdir(), "ctrl-dom-setup-files-"));
  const file = join(out.path, "run.json");
  execFileSync(
    process.execPath,
    [
      cli,
      "run",
      "--config",
      config,
      "--maxWorkers=1",
      "--reporter=json",
      `--outputFile.json=${file}`,
      `--pool=${pool}`,
    ],
    { encoding: "utf8", env: { ...process.env, FIXTURE_TESTING_LIBRARY: testingLibrary ? "1" : "0" } },
  );
  const json = JSON.parse(readFileSync(file, "utf8")) as { numPassedTests: number };
  return json.numPassedTests;
}

describe("setupFiles: ['@testing-library/jest-dom/vitest'] under ctrlDom()", () => {
  test.each(["forks", "vmThreads"])("every project gets @ctrl/dom's matchers (%s)", (pool) => {
    expect(fixture(true, pool)).toBe(4);
  });

  test("testingLibrary: false keeps stock jest-dom", () => {
    expect(fixture(false, "forks")).toBe(4);
  });
});
