import { defineProject } from "vitest/config";
import { fastForks } from "vitest-pool-fastforks";

// register() installs on the worker's real global, so these tests run in Vitest's node
// environment; the node:test and bun test runs are spawned as child processes.
export default defineProject({
  test: {
    pool: fastForks(),
    name: "@ctrl/dom/register",
    include: ["**/*.test.ts"],
    exclude: ["fixtures/**"],
    environment: "node",
    server: {
      deps: {
        external: [
          /\/packages\/dom\/(?:dist\/(?:dom|bridge|vitest-environment|register)\/|src\/(?!aria|jest-dom|react|testing-library|user-event))/,
        ],
      },
    },
  },
});
