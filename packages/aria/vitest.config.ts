import { defineProject } from "vitest/config";
import { fastForks } from "vitest-pool-fastforks";

export default defineProject({
  test: {
    pool: fastForks(),
    name: "@ctrl/dom/aria",
    include: ["test/**/*.test.{ts,tsx}", "src/**/*.test.{ts,tsx}"],
  },
});
