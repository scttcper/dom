import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts", "src/matchers.ts", "src/vitest.ts", "src/jest-globals.ts"],
  format: ["esm", "cjs"],
  dts: false,
});
