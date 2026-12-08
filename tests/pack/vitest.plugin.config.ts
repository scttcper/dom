// @ctrl/dom's and @ctrl/sentry-tests' README setups together. Spotlight at a closed local port
// turns sentry-tests on, so its runner and reporter load from the packed files, while every send
// fails fast without a network.
import { defineConfig } from "vitest/config";
import { ctrlDom } from "@ctrl/dom/vitest";
import { sentryTests } from "@ctrl/sentry-tests/vitest";

export default defineConfig({
  plugins: [ctrlDom(), sentryTests({ spotlight: "http://127.0.0.1:9/stream" })],
  test: { include: ["stock.test.tsx"] },
});
