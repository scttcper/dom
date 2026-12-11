import { defineConfig } from "tsdown";
import { baseConfig, buildTsconfig } from "../../tsdown.base.ts";

// Four builds into one dist/, which tsdown cleans once before any of them. What reads across all
// four (bridges, .d.cts mirrors, relative self-imports and self-requires, the DOM namespace as a
// plain object) is scripts/postbuild.ts, chained after
// `tsdown` in package.json.
export default defineConfig([
  {
    ...baseConfig,
    // Core DOM: hundreds of class methods without explicit return types, so keep tsrs here.
    // Built once as CJS (`dist/src-*.cjs`) so workers can load it via `vm.Script` V8 bytecode
    // caching (`v8-cache.ts`); postbuild.ts writes the thin ESM re-export wrappers `dist/dom/*.js`.
    entry: {
      "dom/index": "src/index.ts",
      "dom/internal": "src/internal.ts",
    },
    format: ["cjs"],
    dts: { generator: "tsrs", tsconfig: buildTsconfig },
  },
  {
    ...baseConfig,
    // Dual-format packages with tsdown-emitted ESM + CJS declarations via oxc.
    entry: {
      "aria/index": "src/aria/index.ts",
      "aria/internal": "src/aria/internal.ts",
      "react/index": "src/react/index.ts",
      "react/pure": "src/react/pure.ts",
      "react/dont-cleanup-after-each": "src/react/dont-cleanup-after-each.ts",
      "v8-cache": "src/window/v8-cache.ts",
    },
    format: ["esm", "cjs"],
  },
  {
    ...baseConfig,
    // ESM-only environment & register entries with oxc declarations.
    entry: {
      "register/index": "src/register/index.ts",
      "register/pure": "src/register/pure.ts",
      "vitest-environment/index": "src/vitest-environment/index.ts",
      "vitest-environment/plugin": "src/vitest-environment/plugin.ts",
      "vitest-environment/failure-snapshot": "src/vitest-environment/failure-snapshot.ts",
      "vitest-environment/jsx-runtime": "src/vitest-environment/jsx-runtime.ts",
      "vitest-environment/jsx-dev-runtime": "src/vitest-environment/jsx-dev-runtime.ts",
      "vitest-environment/shared-workers": "src/vitest-environment/shared-workers.ts",
    },
  },
  {
    ...baseConfig,
    // Dual-format packages with hand-maintained upstream-identical typings under types/.
    entry: {
      "jest-dom/index": "src/jest-dom/index.ts",
      "jest-dom/matchers": "src/jest-dom/matchers.ts",
      "jest-dom/vitest": "src/jest-dom/vitest.ts",
      "jest-dom/jest-globals": "src/jest-dom/jest-globals.ts",
      "testing-library/index": "src/testing-library/index.ts",
      "testing-library/agent": "src/testing-library/agent.ts",
      "user-event/index": "src/user-event/index.ts",
    },
    format: ["esm", "cjs"],
    dts: false,
    copy: ["jest-dom", "testing-library", "user-event"].map((sub) => ({
      from: `types/${sub}`,
      to: `dist/${sub}`,
      rename: "types",
    })),
  },
]);
