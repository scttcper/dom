import { defineProject } from "vitest/config";
import { fastForks } from "vitest-pool-fastforks";
import { ctrlDom } from "@ctrl/dom/vitest";

// Layout-lite integration (docs/layout.md): React virtualizers and positioning code on @ctrl/dom
// with `environmentOptions["ctrl-dom"].layout = "lite"`. jsdom has no layout, so unlike
// react/**/*.test.tsx these files run on @ctrl/dom only.
export default defineProject({
  plugins: [ctrlDom({ testingLibrary: false })],
  resolve: { dedupe: ["react", "react-dom"] },
  test: {
    pool: fastForks(),
    // One @ctrl/dom module instance for the environment and the tests (see vitest.react-ctrl-dom.config.ts).
    server: {
      deps: {
        external: [
          /\/packages\/dom\/(?:dist\/(?:dom|bridge|vitest-environment|register)\/|src\/(?!aria|jest-dom|react|testing-library|user-event))/,
        ],
      },
    },
    name: "compat:layout",
    include: ["layout/**/*.test.{ts,tsx}"],
    environment: "ctrl-dom",
    environmentOptions: { "ctrl-dom": { layout: "lite" } },
    setupFiles: ["./react/setup.ts"],
    env: { COMPAT_ENGINE: "ctrl-dom" },
  },
});
