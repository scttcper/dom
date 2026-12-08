import { defineProject } from "vitest/config";
import { fastForks } from "vitest-pool-fastforks";

export default defineProject({
  test: {
    pool: fastForks(),
    name: "@ctrl/dom-jest-environment",
    include: ["test/**/*.test.{ts,tsx}"],
  },
});
