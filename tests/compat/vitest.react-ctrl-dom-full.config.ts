import { defineProject } from "vitest/config";
import { fastForks } from "vitest-pool-fastforks";
import { ctrlDom } from "@ctrl/dom/vitest";
import { include, ourTestingLibrary } from "./vitest.react.shared.ts";

export default defineProject({
  plugins: [ctrlDom({ testingLibrary: false })],
  resolve: { alias: ourTestingLibrary, dedupe: ["react", "react-dom"] },
  test: {
    pool: fastForks(),
    // Load @ctrl/dom and the environment natively (Node strips types) so the environment and the
    // tests share ONE @ctrl/dom module instance (Vite would otherwise inline a second copy).
    server: {
      deps: {
        external: [
          /\/packages\/dom\/(?:dist\/(?:dom|bridge|vitest-environment|register)\/|src\/(?!aria|jest-dom|react|testing-library|user-event))/,
        ],
      },
    },
    name: "compat:react-ctrl-dom-full",
    include,
    environment: "ctrl-dom",
    setupFiles: ["./react/setup.ts"],
    env: { COMPAT_ENGINE: "ctrl-dom-full" },
  },
});
