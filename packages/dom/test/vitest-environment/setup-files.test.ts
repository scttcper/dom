/**
 * The ctrlDom() plugin and a stock Testing Library package named directly in `setupFiles`, under a
 * real Vitest run (spawned): Vitest resolves those entries itself, without `resolve.alias`. An
 * @ctrl/dom addition, not a spec; what it relies on:
 *
 * Vitest setup files — https://vitest.dev/config/#setupfiles
 * Vitest projects — https://vitest.dev/guide/projects
 * jest-dom with Vitest — https://github.com/testing-library/jest-dom#with-vitest
 */
import { spawnSync } from "node:child_process";
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";

const require = createRequire(import.meta.url);
const cli = join(dirname(require.resolve("vitest/package.json")), "vitest.mjs");
const config = join(import.meta.dirname, "setup-files/vitest.config.ts");

/** One run of the fixture's four projects, which run the same one-test file. */
function fixture(testingLibrary: "0" | "1", args: string[]): { passed: number; failed: number } {
  using out = mkdtempDisposableSync(join(tmpdir(), "ctrl-dom-setup-files-"));
  const file = join(out.path, "run.json");
  spawnSync(
    process.execPath,
    [cli, "run", "--config", config, "--maxWorkers=1", "--reporter=json", `--outputFile.json=${file}`, ...args],
    { encoding: "utf8", env: { ...process.env, FIXTURE_TESTING_LIBRARY: testingLibrary } },
  );
  const json = JSON.parse(readFileSync(file, "utf8")) as { numPassedTests: number; numFailedTests: number };
  return { passed: json.numPassedTests, failed: json.numFailedTests };
}

describe("setupFiles: ['@testing-library/jest-dom/vitest'] under ctrlDom()", () => {
  test.each([["--pool=forks"], ["--pool=vmThreads"]])(
    "every project gets @ctrl/dom's matchers, wherever its entry comes from (%s)",
    (arg) => {
      expect(fixture("1", [arg])).toEqual({ passed: 4, failed: 0 });
    },
  );

  test("the fixture does detect stock jest-dom: `testingLibrary: false` leaves it in place", () => {
    expect(fixture("0", [])).toEqual({ passed: 0, failed: 4 });
  });
});
