// Fixture project for test/setup-files.test.ts: stock jest-dom named directly in `setupFiles`, as
// its README suggests, in each place a project can get the entry from.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { ctrlDom } from "../../../src/vitest-environment/plugin.ts";

const include = ["jest-dom.fixture.ts"];

export default defineConfig({
  plugins: [ctrlDom({ testingLibrary: process.env.FIXTURE_TESTING_LIBRARY !== "0" })],
  test: {
    root: fileURLToPath(new URL(".", import.meta.url)),
    projects: [
      // Shares this config's Vite server, so no plugin's `config` hook runs for it.
      { test: { name: "shared server, string", include, setupFiles: "@testing-library/jest-dom/vitest" } },
      { test: { name: "shared server, array", include, setupFiles: ["@testing-library/jest-dom/vitest"] } },
      // `@testing-library/jest-dom` extends the global `expect`.
      { test: { name: "globals", include, globals: true, setupFiles: ["@testing-library/jest-dom"] } },
      // A plugin of its own gives a project its own server.
      {
        extends: true,
        plugins: [
          {
            name: "adds-a-setup-file",
            enforce: "post",
            config: () => ({ test: { setupFiles: ["@testing-library/jest-dom/vitest"] } }),
          },
        ],
        test: { name: "own server, added by a later plugin", include },
      },
    ],
  },
});
