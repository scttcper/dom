import { defineConfig } from "vitest/config";

// No NODE_COMPILE_CACHE: it paid ~11% of a run on `forks`, but on fastforks, whose processes
// keep compiled code across files, the whole suite ran ~6% faster without it (bench/README.md).

export default defineConfig({
  test: {
    // Config files rather than `packages/*`: a directory glob also matches the short-lived
    // `.watchman-cookie-*` files watchman drops in watched directories, which fails startup.
    // Projects from config files don't inherit a root `pool`, so each sets `pool: fastForks()`
    // (vitest-pool-fastforks): the same isolation per file as `forks`, ~15% faster here.
    // VITEST_POOL_FASTFORKS=0 runs them on `forks`.
    projects: ["packages/*/vitest.config.ts", "tests/compat/vitest.*.config.ts"],
    // Vitest's end-of-run hints suggest `isolate: false` and VM pools; a fresh module graph and
    // environment per test file is what these tests check, so the hints are noise here.
    experimental: { diagnostics: false },
  },
});
